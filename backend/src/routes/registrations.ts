import express from 'express';
import { Prisma } from '@prisma/client';
import { prisma, pool, formatDateOnly, isUniqueViolation, isRosterLockedError } from '../db/database';
import { authenticateToken, requireAdmin, requireStudent } from '../middleware/auth';
import { logAction } from '../middleware/audit';
import { invalidateCachePrefix } from '../lib/cache';
import { checkParticipationLimits, isRelayEvent, lockStudents } from '../lib/participationLimits';
import { allocateChestNumber, ChestAllocationError, eventChestNumber } from '../lib/chestAllocation';
import { getEventGender } from '../lib/sportsRules';
import { disabledTypeError, eventTypeOfCategory } from '../lib/eventTypeSwitches';

const router = express.Router();

type WithdrawalDecision = 'approve' | 'reject';

async function decideWithdrawal(eventId: number, studentId: number, decision: WithdrawalDecision, reason: string | null, actorId: number, requestId?: number) {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{
      id: number;
      student_id: number;
      event_id: number;
      status: string;
      student_name: string;
      user_id: number;
      event_name: string;
      withdrawal_reason: string | null;
      withdrawal_requested_at: Date | null;
    }>>(Prisma.sql`
      SELECT er.id, er.student_id, er.event_id, er.status, er.withdrawal_reason, er.withdrawal_requested_at,
             s.name AS student_name, s.user_id, e.name AS event_name
      FROM event_registrations er
      JOIN students s ON s.id = er.student_id
      JOIN events e ON e.id = er.event_id
      WHERE er.event_id = ${eventId} AND er.student_id = ${studentId}
      FOR UPDATE OF er
    `);
    const registration = rows[0];
    if (!registration) return { status: 404 as const, error: 'Registration not found' };
    if (registration.status !== 'withdrawal_pending') {
      return { status: 409 as const, error: 'Request already handled' };
    }

    const nextStatus = decision === 'approve' ? 'withdrawn' : 'registered';
    const pending = await tx.withdrawalRequest.findFirst({ where: { registration_id: registration.id, status: 'pending' } });
    if (requestId !== undefined && (!pending || pending.id !== requestId)) {
      return { status: 409 as const, error: 'Request already handled' };
    }
    // Older clients or imports may have created a pending registration without a history row.
    const history = pending || await tx.withdrawalRequest.create({ data: {
      registration_id: registration.id, status: 'pending', reason: registration.withdrawal_reason,
      requested_at: registration.withdrawal_requested_at || new Date(),
    } });
    const decidedAt = new Date();
    await tx.eventRegistration.update({
      where: { student_id_event_id: { student_id: studentId, event_id: eventId } },
      data: {
        status: nextStatus,
        withdrawal_decided_by: actorId,
        withdrawal_decided_at: decidedAt,
        rejection_reason: decision === 'reject' ? reason : null,
      },
    });
    await tx.withdrawalRequest.update({ where: { id: history.id }, data: {
      status: decision === 'approve' ? 'approved' : 'rejected', decided_by: actorId,
      decided_at: decidedAt, rejection_reason: decision === 'reject' ? reason : null,
    } });
    await tx.notification.create({ data: {
      user_id: registration.user_id, type: decision === 'approve' ? 'withdrawal_approved' : 'withdrawal_rejected',
      title: decision === 'approve' ? 'Withdrawal Approved' : 'Withdrawal Rejected',
      message: decision === 'approve' ? `Your withdrawal request for ${registration.event_name} was approved.`
        : `Your withdrawal request for ${registration.event_name} was rejected. Reason: ${reason}`,
      link: '/student/registrations', entity_type: 'event_registration', entity_id: `${eventId}-${studentId}`,
    } });
    await logAction(actorId, `withdrawal_${decision}`, 'event_registration', `${eventId}-${studentId}`,
      `Student ${studentId} withdrawal ${decision} for event ${eventId}${reason ? `; reason: ${reason}` : ''}`, tx, {
        eventId,
        reason: reason || undefined,
        changeData: { student_id: studentId, event_id: eventId, old_status: 'withdrawal_pending', new_status: nextStatus },
      });
    return { status: 200 as const, registration, nextStatus };
  });
}

function validateWithdrawalDecision(decision: any, rawReason: any): { decision?: WithdrawalDecision; reason?: string | null; error?: string } {
  if (decision !== 'approve' && decision !== 'reject') return { error: 'Decision must be approve or reject' };
  if (rawReason !== undefined && (typeof rawReason !== 'string' || rawReason.trim().length > 300)) {
    return { error: 'Reason must be 300 characters or fewer' };
  }
  const reason = typeof rawReason === 'string' ? rawReason.trim() : '';
  if (decision === 'reject' && reason.length < 5) return { error: 'A rejection reason of at least 5 characters is required' };
  return { decision, reason: reason || null };
}

router.get('/withdrawals', authenticateToken, requireAdmin, async (req, res) => {
  const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '20'), 10) || 20));
  const status = String(req.query.status || 'pending');
  if (!['pending', 'approved', 'rejected'].includes(status)) return res.status(400).json({ error: 'Invalid status' });
  const conditions = [`wr.status = '${status}'`];
  const params: any[] = [];
  const addFilter = (condition: (placeholder: string) => string, value: unknown) => {
    params.push(value);
    conditions.push(condition(`$${params.length}`));
  };

  if (req.query.event_id !== undefined && req.query.event_id !== '') {
    const eventId = Number(req.query.event_id);
    if (!Number.isInteger(eventId) || eventId <= 0) return res.status(400).json({ error: 'Invalid event_id' });
    addFilter((p) => `er.event_id = ${p}`, eventId);
  }
  if (req.query.department) {
    const department = String(req.query.department).trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,16}$/.test(department)) return res.status(400).json({ error: 'Invalid department' });
    addFilter((p) => `s.department_code = ${p}`, department);
  }
  if (req.query.semester !== undefined && req.query.semester !== '') {
    const semester = Number(req.query.semester);
    if (!Number.isInteger(semester) || semester < 1 || semester > 6) return res.status(400).json({ error: 'Invalid semester' });
    addFilter((p) => `s.semester = ${p}`, semester);
  }
  if (req.query.search) {
    const search = `%${String(req.query.search).trim().slice(0, 100)}%`;
    addFilter((p) => `(s.name ILIKE ${p} OR s.prn ILIKE ${p} OR e.name ILIKE ${p})`, search);
  }

  const from = `FROM withdrawal_requests wr
    JOIN event_registrations er ON er.id = wr.registration_id
    JOIN students s ON s.id = er.student_id
    JOIN events e ON e.id = er.event_id
    JOIN categories c ON c.id = e.category_id
    WHERE ${conditions.join(' AND ')}`;
  try {
    const offset = (page - 1) * limit;
    const [count, rows] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS count ${from}`, params),
      pool.query(`SELECT wr.id, wr.status, wr.decided_at, wr.rejection_reason, er.event_id, er.student_id, s.name AS student_name, s.prn, ${eventChestNumber()} AS chest_number,
          s.department_code AS department, s.semester, e.name AS event_name, c.name AS category_name,
          e.date AS event_date, wr.requested_at, wr.reason
        ${from} ORDER BY wr.requested_at DESC, wr.id DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]),
    ]);
    res.json({ data: rows.rows.map((row) => ({ ...row, event_date: formatDateOnly(row.event_date) })), total: Number(count.rows[0]?.count || 0), page, limit });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.put('/withdrawals/:eventId/:studentId', authenticateToken, requireAdmin, async (req: any, res) => {
  const eventId = Number(req.params.eventId);
  const studentId = Number(req.params.studentId);
  if (!Number.isInteger(eventId) || eventId <= 0 || !Number.isInteger(studentId) || studentId <= 0) {
    return res.status(404).json({ error: 'Registration not found' });
  }
  const validation = validateWithdrawalDecision(req.body?.decision, req.body?.reason);
  if (validation.error || !validation.decision) return res.status(400).json({ error: validation.error });
  try {
    const outcome = await decideWithdrawal(eventId, studentId, validation.decision, validation.reason || null, Number(req.user.id), req.body?.requestId === undefined ? undefined : Number(req.body.requestId));
    if (outcome.status !== 200) return res.status(outcome.status).json({ error: outcome.error });
    invalidateCachePrefix('points:', 'dashboard:pending-counts');
    res.json({ success: true, status: outcome.nextStatus });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/withdrawals/bulk', authenticateToken, requireAdmin, async (req: any, res) => {
  const items = req.body?.items;
  if (!Array.isArray(items) || items.length === 0 || items.length > 100) {
    return res.status(400).json({ error: 'Supply between 1 and 100 withdrawal decisions' });
  }
  let hadSuccess = false;
  const results = [];
  for (const item of items) {
    const eventId = Number(item?.eventId);
    const studentId = Number(item?.studentId);
    const validation = validateWithdrawalDecision(item?.decision, item?.reason);
    if (!Number.isInteger(eventId) || eventId <= 0 || !Number.isInteger(studentId) || studentId <= 0 || validation.error || !validation.decision) {
      results.push({ eventId, studentId, success: false, error: validation.error || 'Invalid event or student ID' });
      continue;
    }
    try {
      const outcome = await decideWithdrawal(eventId, studentId, validation.decision, validation.reason || null, Number(req.user.id), item?.requestId === undefined ? undefined : Number(item.requestId));
      if (outcome.status !== 200) {
        results.push({ eventId, studentId, success: false, error: outcome.error, status: outcome.status });
        continue;
      }
      hadSuccess = true;
      results.push({ eventId, studentId, success: true, status: outcome.nextStatus });
    } catch (e: any) {
      results.push({ eventId, studentId, success: false, error: 'Failed to process withdrawal' });
    }
  }
  if (hadSuccess) invalidateCachePrefix('points:', 'dashboard:pending-counts');
  res.json({ results, successCount: results.filter((result) => result.success).length, failureCount: results.filter((result) => !result.success).length });
});

router.get('/', authenticateToken, requireAdmin, async (req, res) => {
  const search = req.query.search as string;
  const eventId = req.query.event_id as string;
  const eventIdsRaw = req.query.event_ids as string;
  const status = req.query.status as string;
  const department = req.query.department as string;
  const semester = req.query.semester as string;
  const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
  const limit = Math.min(10000, Math.max(1, parseInt(req.query.limit as string, 10) || 50));
  const offset = (page - 1) * limit;

  try {
    const conditions: string[] = ['1=1'];
    const params: any[] = [];

    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(`(s.name ILIKE $${idx} OR s.prn ILIKE $${idx} OR e.name ILIKE $${idx} OR ${eventChestNumber()} ILIKE $${idx})`);
    }
    if (eventId) {
      const eventNum = Number(eventId);
      if (!Number.isInteger(eventNum) || eventNum <= 0) return res.status(400).json({ error: 'Invalid event_id' });
      params.push(eventNum);
      conditions.push(`er.event_id = $${params.length}`);
    }
    if (eventIdsRaw) {
      const parsedIds = String(eventIdsRaw)
        .split(',')
        .map((v) => Number(v.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
      if (parsedIds.length === 0) return res.status(400).json({ error: 'Invalid event_ids' });
      params.push(Array.from(new Set(parsedIds)));
      conditions.push(`er.event_id = ANY($${params.length}::int[])`);
    }
    if (status) {
      params.push(status);
      conditions.push(`er.status = $${params.length}`);
    }
    if (department) {
      params.push(department);
      conditions.push(`s.department_code = $${params.length}`);
    }
    if (semester) {
      const semNum = Number(semester);
      if (!Number.isInteger(semNum) || semNum <= 0) return res.status(400).json({ error: 'Invalid semester' });
      params.push(semNum);
      conditions.push(`s.semester = $${params.length}`);
    }

    const baseQuery = `
      FROM event_registrations er
      JOIN students s ON er.student_id = s.id
      JOIN events e ON er.event_id = e.id
      JOIN categories c ON e.category_id = c.id
      LEFT JOIN group_registrations gr ON gr.id = er.group_reg_id AND gr.event_id = er.event_id
      LEFT JOIN students sl ON sl.id = gr.leader_student_id
      WHERE ${conditions.join(' AND ')}
    `;

    const orderClause = eventIdsRaw
      ? `ORDER BY er.event_id ASC, COALESCE(gr.team_name, '') ASC, er.group_reg_id ASC NULLS LAST, ${eventChestNumber()} ASC NULLS LAST, s.name ASC`
      : `ORDER BY er.registered_at DESC`;

    const [totalRes, regsRes] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS c ${baseQuery}`, params),
      pool.query(
        `SELECT er.*,
                (SELECT wr.id FROM withdrawal_requests wr WHERE wr.registration_id = er.id AND wr.status = 'pending') AS withdrawal_request_id,
                s.name AS student_name,
                s.prn,
                ${eventChestNumber()} AS chest_number,
                s.department_code AS department,
                s.department_code,
                s.department_name,
                s.semester,
                e.name AS event_name,
                e.group_size AS event_group_size,
                c.name AS category_name,
                gr.team_name,
                gr.status AS group_status,
                sl.name AS group_leader_name
         ${baseQuery}
         ${orderClause}
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      ),
    ]);

    res.json({
      data: regsRes.rows,
      total: Number(totalRes.rows[0]?.c || 0),
      page,
      limit,
    });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/event/:eventId', authenticateToken, async (req: any, res) => {
  if (!['admin', 'superadmin', 'owner', 'judge'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const eventId = Number(req.params.eventId);
  if (!Number.isInteger(eventId) || eventId <= 0) return res.status(400).json({ error: 'Invalid event ID' });

  try {
    if (req.user.role === 'judge') {
      const judge = await prisma.judge.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true, is_active: true } });
      const assign =
        judge && judge.is_active
          ? await prisma.judgeAssignment.findUnique({
              where: { judge_id_event_id: { judge_id: judge.id, event_id: eventId } },
              select: { id: true },
            })
          : null;
      if (!assign) return res.status(403).json({ error: 'Not assigned to this event' });

      const { rows } = await pool.query(
        `SELECT er.*, s.name AS student_name, ${eventChestNumber()} AS chest_number,
                (SELECT wr.id FROM withdrawal_requests wr WHERE wr.registration_id = er.id AND wr.status = 'pending') AS withdrawal_request_id,
                gr.team_name, gr.status AS group_status
         FROM event_registrations er
         JOIN students s ON er.student_id = s.id
         JOIN events e ON e.id = er.event_id
         LEFT JOIN group_registrations gr ON gr.id = er.group_reg_id AND gr.event_id = er.event_id
         WHERE er.event_id = $1
         ORDER BY COALESCE(gr.team_name, '') ASC, er.group_reg_id ASC NULLS LAST, ${eventChestNumber()} ASC NULLS LAST, s.name ASC`,
        [eventId]
      );
      return res.json(rows);
    }

    const { rows } = await pool.query(
      `SELECT er.*,
              s.name AS student_name,
              s.prn,
              ${eventChestNumber()} AS chest_number,
              s.department_code AS department,
              s.department_code,
              s.department_name,
              s.semester,
              gr.team_name,
              gr.status AS group_status,
              sl.name AS group_leader_name
       FROM event_registrations er
       JOIN students s ON er.student_id = s.id
       JOIN events e ON e.id = er.event_id
       LEFT JOIN group_registrations gr ON gr.id = er.group_reg_id AND gr.event_id = er.event_id
       LEFT JOIN students sl ON sl.id = gr.leader_student_id
       WHERE er.event_id = $1
       ORDER BY COALESCE(gr.team_name, '') ASC, er.group_reg_id ASC NULLS LAST, ${eventChestNumber()} ASC NULLS LAST, s.name ASC`,
      [eventId]
    );
    res.json(rows);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/event/:eventId', authenticateToken, requireStudent, async (req: any, res) => {
  const eventId = Number(req.params.eventId);
  if (!Number.isInteger(eventId) || eventId <= 0) return res.status(400).json({ error: 'Invalid event ID' });
  try {
    const student = await prisma.student.findUnique({
      where: { user_id: Number(req.user.id) },
      select: { id: true, gender: true, semester: true, department_code: true },
    });
    if (!student) return res.status(404).json({ error: 'Student profile not found' });

    const outcome = await prisma.$transaction(
      async (tx) => {
        const eventRows = await tx.$queryRaw<
          Array<{
            id: number;
            name: string;
            status: string;
            allowed_semesters: string | null;
            allowed_departments: string | null;
            max_participants: number;
            group_size: number;
            registration_deadline: Date | string | null;
            category_name: string;
            academic_year: string | null;
          }>
        >(
          Prisma.sql`
            SELECT e.id, e.name, e.status, e.allowed_semesters, e.allowed_departments,
                   e.max_participants, e.group_size, e.registration_deadline,
                   c.name AS category_name, e.academic_year
            FROM events e
            JOIN categories c ON c.id = e.category_id
            WHERE e.id = ${eventId} AND e.is_active = true
            FOR UPDATE OF e
          `
        );
        const event = eventRows[0];
        if (!event) return { errorStatus: 404, error: 'Event not found' };
        const typeError = await disabledTypeError(tx, eventTypeOfCategory(event.category_name));
        if (typeError) return { errorStatus: 403, error: typeError };

        if (isRelayEvent(event.category_name, event.name, event.group_size)) {
          return {
            errorStatus: 403,
            error: 'Students cannot register for relay events directly. Only department tutors can manage relay teams.',
          };
        }

        if (Number(event.group_size || 1) > 1) {
          return {
            errorStatus: 400,
            error: 'This is a group event. Register as a team using group registration.',
          };
        }

        const deadlineStr = formatDateOnly(event.registration_deadline);
        if (deadlineStr && deadlineStr < new Date().toISOString().slice(0, 10)) {
          return { errorStatus: 400, error: 'Registration deadline for this event has passed' };
        }

        const requiredGender = getEventGender(event.category_name, event.name);
        if (requiredGender && student.gender !== requiredGender) {
          return { errorStatus: 400, error: requiredGender === 'male' ? 'This event is restricted to boys' : 'This event is restricted to girls' };
        }

        if (event.allowed_semesters) {
          try {
            const allowed = JSON.parse(event.allowed_semesters);
            if (Array.isArray(allowed) && allowed.length > 0 && !allowed.includes(student.semester)) {
              return {
                errorStatus: 400,
                error: `Event is restricted to specific semesters. You are in Semester ${student.semester || 1}.`,
              };
            }
          } catch { /* ignore */ }
        }

        if (event.allowed_departments) {
          try {
            const allowedDepts = JSON.parse(event.allowed_departments);
            if (Array.isArray(allowedDepts) && allowedDepts.length > 0 && !allowedDepts.includes(student.department_code)) {
              return {
                errorStatus: 400,
                error: `Event is restricted to specific departments. Your department (${student.department_code || 'None'}) is not eligible.`,
              };
            }
          } catch { /* ignore */ }
        }

        if (event.status !== 'upcoming') return { errorStatus: 400, error: 'Event is not upcoming' };

        await lockStudents(tx, [student.id]);

        const existing = await tx.eventRegistration.findUnique({
          where: { student_id_event_id: { student_id: student.id, event_id: eventId } },
          select: { status: true },
        });

        if (existing && !['withdrawn', 'cancelled'].includes(existing.status)) {
          if (existing.status === 'pending_group') {
            return { errorStatus: 409, error: 'You already have a pending group registration for this event' };
          }
          return { errorStatus: 409, error: 'You are already registered for this event' };
        }

        const activeCount = await tx.eventRegistration.count({
          where: {
            event_id: eventId,
            status: { notIn: ['withdrawn', 'cancelled'] },
          },
        });
        if (activeCount >= Number(event.max_participants)) {
          return { errorStatus: 400, error: 'Event is full' };
        }

        const limitCheck = await checkParticipationLimits(tx, {
          students: [{ id: student.id }],
          categoryName: event.category_name,
          groupSize: event.group_size,
          eventName: event.name,
          excludeEventId: eventId,
          lock: false,
        });
        if (!limitCheck.ok) {
          return { errorStatus: 400, error: limitCheck.error };
        }

        await allocateChestNumber(tx, student.id, event.academic_year || undefined);
        if (existing && ['withdrawn', 'cancelled'].includes(existing.status)) {
          await tx.eventRegistration.update({
            where: { student_id_event_id: { student_id: student.id, event_id: eventId } },
            data: { status: 'registered', approval_status: 'approved', group_reg_id: null, registered_at: new Date() },
          });
        } else {
          await tx.eventRegistration.create({
            data: { student_id: student.id, event_id: eventId, status: 'registered', approval_status: 'approved' },
          });
        }
        return { ok: true };
      },
      { timeout: 10000 }
    );

    if ('errorStatus' in outcome && outcome.errorStatus) {
      return res.status(outcome.errorStatus).json({ error: outcome.error });
    }

    await logAction(req.user.id, 'CREATE', 'event_registrations', `${student.id}-${eventId}`, 'Registered for event');
    invalidateCachePrefix('points:');
    res.status(201).json({
      success: true,
      status: 'registered',
      approval_status: 'approved',
      message: 'Successfully registered for event.',
    });
  } catch (e: any) {
    if (e instanceof ChestAllocationError) return res.status(409).json({ error: e.message });
    if (isUniqueViolation(e)) return res.status(409).json({ error: 'You are already registered for this event' });
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.delete('/event/:eventId', authenticateToken, requireStudent, async (req: any, res) => {
  const eventId = Number(req.params.eventId);
  if (!Number.isInteger(eventId) || eventId <= 0) return res.status(400).json({ error: 'Invalid event ID' });
  const rawReason = req.body?.reason;
  const reason = typeof rawReason === 'string' ? rawReason.trim() : '';
  if (reason.length < 5 || reason.length > 300) {
    return res.status(400).json({ error: 'A withdrawal reason of 5 to 300 characters is required' });
  }
  try {
    const student = await prisma.student.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true, name: true } });
    if (!student) return res.status(404).json({ error: 'Not registered' });

    const ev = await prisma.event.findUnique({
      where: { id: eventId },
      select: { name: true, group_size: true, category: { select: { name: true } } },
    });
    if (ev && isRelayEvent(ev.category?.name, ev.name, ev.group_size)) {
      return res.status(403).json({ error: 'Relay team memberships can only be modified by your department tutor.' });
    }

    const outcome = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: number; status: string }>>(Prisma.sql`
        SELECT id, status FROM event_registrations
        WHERE student_id = ${student.id} AND event_id = ${eventId}
        FOR UPDATE
      `);
      if (!rows[0]) return { errorStatus: 404 as const, error: 'Not registered' };
      if (rows[0].status !== 'registered') return { errorStatus: 409 as const, error: 'Cannot withdraw while registration is in another state' };
      await tx.eventRegistration.update({
        where: { student_id_event_id: { student_id: student.id, event_id: eventId } },
        data: {
          status: 'withdrawal_pending',
          withdrawal_reason: reason,
          withdrawal_requested_at: new Date(),
          withdrawal_decided_by: null,
          withdrawal_decided_at: null,
          rejection_reason: null,
        },
      });
      await tx.withdrawalRequest.create({ data: { registration_id: rows[0].id, status: 'pending', reason } });
      const admins = await tx.user.findMany({ where: { role: { in: ['admin', 'superadmin', 'owner'] }, is_active: true }, select: { id: true, role: true } });
      if (admins.length) await tx.notification.createMany({ data: admins.map(admin => ({
        user_id: admin.id, type: 'withdrawal_requested', title: 'Withdrawal Request',
        message: `${student.name} requested withdrawal from ${ev?.name || 'an event'}`,
        link: `/${admin.role}/withdrawals`, entity_type: 'event_registration', entity_id: `${eventId}-${student.id}`,
      })) });
      await logAction(req.user.id, 'withdrawal_requested', 'event_registration', `${eventId}-${student.id}`,
        `Student ${student.id} requested withdrawal from event ${eventId}${reason ? `; reason: ${reason}` : ''}`, tx, {
          actorRole: req.user.role,
          eventId,
          reason: reason || undefined,
          changeData: { student_id: student.id, event_id: eventId, old_status: 'registered', new_status: 'withdrawal_pending' },
        });
      return { ok: true as const };
    });
    if ('errorStatus' in outcome && outcome.errorStatus) return res.status(outcome.errorStatus).json({ error: outcome.error });
    invalidateCachePrefix('dashboard:pending-counts');
    res.json({ success: true });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/me', authenticateToken, requireStudent, async (req: any, res) => {
  try {
    const student = await prisma.student.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true } });
    if (!student) return res.status(404).json({ error: 'Student not found' });

    const { rows } = await pool.query(
      `SELECT er.*, e.name AS event_name, e.date, c.name AS category_name, gr.team_name,
              COALESCE((SELECT json_agg(json_build_object('id', wr.id, 'status', wr.status, 'reason', wr.reason,
                'requested_at', wr.requested_at, 'decided_at', wr.decided_at, 'rejection_reason', wr.rejection_reason)
                ORDER BY wr.requested_at DESC, wr.id DESC)
                FROM withdrawal_requests wr WHERE wr.registration_id = er.id), '[]'::json) AS withdrawal_history
       FROM event_registrations er
       JOIN events e ON er.event_id = e.id
       JOIN categories c ON e.category_id = c.id
       LEFT JOIN group_registrations gr ON gr.id = er.group_reg_id AND gr.event_id = e.id
       WHERE er.student_id = $1`,
      [student.id]
    );
    res.json(rows.map((r) => ({ ...r, date: formatDateOnly(r.date) })));
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/student/:studentId', authenticateToken, async (req: any, res) => {
  const targetStudentId = Number(req.params.studentId);
  if (!Number.isInteger(targetStudentId) || targetStudentId <= 0) return res.status(400).json({ error: 'Invalid student ID' });
  try {
    if (!['student', 'tutor', 'admin', 'superadmin', 'owner'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (req.user.role === 'student') {
      const student = await prisma.student.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true } });
      if (!student || student.id !== targetStudentId) return res.status(403).json({ error: 'Forbidden' });
    }
    if (req.user.role === 'tutor') {
      const target = await prisma.student.findUnique({ where: { id: targetStudentId }, select: { department_code: true } });
      if (!target || target.department_code !== req.user.departmentCode) {
        return res.status(403).json({ error: 'You can only view registrations for students in your assigned department' });
      }
    }

    const { rows } = await pool.query(
      `SELECT er.*, e.name AS event_name, e.date, c.name AS category_name, gr.team_name
       FROM event_registrations er
       JOIN events e ON er.event_id = e.id
       JOIN categories c ON e.category_id = c.id
       LEFT JOIN group_registrations gr ON gr.id = er.group_reg_id AND gr.event_id = e.id
       WHERE er.student_id = $1`,
      [targetStudentId]
    );
    res.json(rows.map((r) => ({ ...r, date: formatDateOnly(r.date) })));
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.put('/event/:eventId/student/:studentId', authenticateToken, requireAdmin, async (req: any, res) => {
  const eventId = Number(req.params.eventId);
  const studentId = Number(req.params.studentId);
  if (!Number.isInteger(eventId) || eventId <= 0 || !Number.isInteger(studentId) || studentId <= 0) {
    return res.status(404).json({ error: 'Registration not found' });
  }
  const { status } = req.body || {};

  if (!['registered', 'confirmed', 'withdrawn'].includes(status)) {
    return res.status(400).json({ error: 'Invalid registration status' });
  }
  try {
    const outcome = await prisma.$transaction(
      async (tx) => {
        const eventRows = await tx.$queryRaw<
          Array<{
            id: number;
            name: string;
            max_participants: number;
            group_size: number;
            status: string;
            is_active: boolean;
            category_name: string;
            academic_year: string | null;
          }>
        >(
          Prisma.sql`
            SELECT e.id, e.name, e.max_participants, e.group_size, e.status, e.is_active,
                   c.name AS category_name, e.academic_year
            FROM events e
            JOIN categories c ON c.id = e.category_id
            WHERE e.id = ${eventId}
            FOR UPDATE OF e
          `
        );
        const ev = eventRows[0];
        if (!ev) return { errorStatus: 404, error: 'Registration not found' };

        await lockStudents(tx, [studentId]);

        await tx.$queryRaw`SELECT id FROM event_registrations WHERE event_id = ${eventId} AND student_id = ${studentId} FOR UPDATE`;
        const reg = await tx.eventRegistration.findUnique({
          where: { student_id_event_id: { student_id: studentId, event_id: eventId } },
          select: { status: true },
        });
        if (!reg) return { errorStatus: 404, error: 'Registration not found' };
        if (reg.status === 'withdrawal_pending') {
          return { errorStatus: 409, error: 'Use the withdrawal decision endpoint for pending requests' };
        }
        if (status === 'withdrawn' && reg.status === 'withdrawn') {
          return { errorStatus: 409, error: 'Registration is already withdrawn' };
        }
        const isReactivating = ['withdrawn', 'cancelled'].includes(reg.status) && ['registered', 'confirmed'].includes(status);
        if (isReactivating) {
          if (isRelayEvent(ev.category_name, ev.name, ev.group_size)) {
            return { errorStatus: 403, error: 'Only department tutors can add students to relay teams.' };
          }
          if (!ev.is_active || ev.status === 'cancelled') {
            return { errorStatus: 400, error: 'Event is not active' };
          }
          const participant = await tx.student.findUnique({ where: { id: studentId }, select: { gender: true } });
          const requiredGender = getEventGender(ev.category_name, ev.name);
          if (requiredGender && participant?.gender !== requiredGender) {
            return { errorStatus: 400, error: requiredGender === 'male' ? 'This event is restricted to boys' : 'This event is restricted to girls' };
          }
          const activeCount = await tx.eventRegistration.count({
            where: { event_id: eventId, status: { notIn: ['withdrawn', 'cancelled'] } },
          });
          if (activeCount >= Number(ev.max_participants)) {
            return { errorStatus: 400, error: 'Event is full' };
          }
          const limitCheck = await checkParticipationLimits(tx, {
            students: [{ id: studentId }],
            categoryName: ev.category_name,
            groupSize: ev.group_size,
            eventName: ev.name,
            excludeEventId: eventId,
            lock: false,
          });
          if (!limitCheck.ok) {
            return { errorStatus: 400, error: limitCheck.error };
          }
          await allocateChestNumber(tx, studentId, ev.academic_year || undefined);
        }

        await tx.eventRegistration.update({
          where: { student_id_event_id: { student_id: studentId, event_id: eventId } },
          data: { status },
        });
        return { ok: true };
      },
      { timeout: 10000 }
    );

    if ('errorStatus' in outcome && outcome.errorStatus) {
      return res.status(outcome.errorStatus).json({ error: outcome.error });
    }

    invalidateCachePrefix('points:');
    res.json({ success: true, status });
  } catch (e: any) {
    res.status(e instanceof ChestAllocationError || isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

export default router;
