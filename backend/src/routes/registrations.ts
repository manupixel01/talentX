import express from 'express';
import { Prisma } from '@prisma/client';
import { prisma, pool, formatDateOnly, isUniqueViolation, isRosterLockedError } from '../db/database';
import { authenticateToken, requireAdmin, requireStudent } from '../middleware/auth';
import { logAction } from '../middleware/audit';
import { createNotification, getStudentUserId } from '../lib/notifications';
import { invalidateCachePrefix } from '../lib/cache';
import { checkParticipationLimits, isRelayEvent, lockStudents } from '../lib/participationLimits';
import { getEventGender } from '../lib/sportsRules';

const router = express.Router();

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
      conditions.push(`(s.name ILIKE $${idx} OR s.prn ILIKE $${idx} OR e.name ILIKE $${idx} OR s.chest_number ILIKE $${idx})`);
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
      ? `ORDER BY er.event_id ASC, COALESCE(gr.team_name, '') ASC, er.group_reg_id ASC NULLS LAST, s.chest_number ASC NULLS LAST, s.name ASC`
      : `ORDER BY er.registered_at DESC`;

    const [totalRes, regsRes] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS c ${baseQuery}`, params),
      pool.query(
        `SELECT er.*,
                s.name AS student_name,
                s.prn,
                s.chest_number,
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
        `SELECT er.*, s.name AS student_name, s.chest_number,
                gr.team_name, gr.status AS group_status
         FROM event_registrations er
         JOIN students s ON er.student_id = s.id
         LEFT JOIN group_registrations gr ON gr.id = er.group_reg_id AND gr.event_id = er.event_id
         WHERE er.event_id = $1
         ORDER BY COALESCE(gr.team_name, '') ASC, er.group_reg_id ASC NULLS LAST, s.chest_number ASC NULLS LAST, s.name ASC`,
        [eventId]
      );
      return res.json(rows);
    }

    const { rows } = await pool.query(
      `SELECT er.*,
              s.name AS student_name,
              s.prn,
              s.chest_number,
              s.department_code AS department,
              s.department_code,
              s.department_name,
              s.semester,
              gr.team_name,
              gr.status AS group_status,
              sl.name AS group_leader_name
       FROM event_registrations er
       JOIN students s ON er.student_id = s.id
       LEFT JOIN group_registrations gr ON gr.id = er.group_reg_id AND gr.event_id = er.event_id
       LEFT JOIN students sl ON sl.id = gr.leader_student_id
       WHERE er.event_id = $1
       ORDER BY COALESCE(gr.team_name, '') ASC, er.group_reg_id ASC NULLS LAST, s.chest_number ASC NULLS LAST, s.name ASC`,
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
          }>
        >(
          Prisma.sql`
            SELECT e.id, e.name, e.status, e.allowed_semesters, e.allowed_departments,
                   e.max_participants, e.group_size, e.registration_deadline,
                   c.name AS category_name
            FROM events e
            JOIN categories c ON c.id = e.category_id
            WHERE e.id = ${eventId} AND e.is_active = true
            FOR UPDATE OF e
          `
        );
        const event = eventRows[0];
        if (!event) return { errorStatus: 404, error: 'Event not found' };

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
    if (isUniqueViolation(e)) return res.status(409).json({ error: 'You are already registered for this event' });
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.delete('/event/:eventId', authenticateToken, requireStudent, async (req: any, res) => {
  const eventId = Number(req.params.eventId);
  if (!Number.isInteger(eventId) || eventId <= 0) return res.status(400).json({ error: 'Invalid event ID' });
  try {
    const student = await prisma.student.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true } });
    if (!student) return res.status(404).json({ error: 'Not registered' });

    const ev = await prisma.event.findUnique({
      where: { id: eventId },
      select: { name: true, group_size: true, category: { select: { name: true } } },
    });
    if (ev && isRelayEvent(ev.category?.name, ev.name, ev.group_size)) {
      return res.status(403).json({ error: 'Relay team memberships can only be modified by your department tutor.' });
    }

    const reg = await prisma.eventRegistration.findUnique({
      where: { student_id_event_id: { student_id: student.id, event_id: eventId } },
      select: { status: true },
    });
    if (!reg) return res.status(404).json({ error: 'Not registered' });
    if (reg.status !== 'registered') return res.status(400).json({ error: 'Cannot withdraw' });

    await prisma.eventRegistration.update({
      where: { student_id_event_id: { student_id: student.id, event_id: eventId } },
      data: { status: 'withdrawal_pending' },
    });
    await logAction(req.user.id, 'UPDATE', 'event_registrations', `${student.id}-${eventId}`, 'Requested withdrawal from event');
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
      `SELECT er.*, e.name AS event_name, e.date, c.name AS category_name, gr.team_name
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
          }>
        >(
          Prisma.sql`
            SELECT e.id, e.name, e.max_participants, e.group_size, e.status, e.is_active,
                   c.name AS category_name
            FROM events e
            JOIN categories c ON c.id = e.category_id
            WHERE e.id = ${eventId}
            FOR UPDATE OF e
          `
        );
        const ev = eventRows[0];
        if (!ev) return { errorStatus: 404, error: 'Registration not found' };

        await lockStudents(tx, [studentId]);

        const reg = await tx.eventRegistration.findUnique({
          where: { student_id_event_id: { student_id: studentId, event_id: eventId } },
          select: { status: true },
        });
        if (!reg) return { errorStatus: 404, error: 'Registration not found' };
        if (status === 'withdrawn' && reg.status === 'withdrawn') {
          return { errorStatus: 409, error: 'Registration is already withdrawn' };
        }
        if (status === 'registered' && reg.status !== 'withdrawal_pending') {
          return { errorStatus: 409, error: 'No pending withdrawal request to reject' };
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
        }

        await tx.eventRegistration.update({
          where: { student_id_event_id: { student_id: studentId, event_id: eventId } },
          data: { status },
        });
        return { ok: true, prevStatus: reg.status, eventName: ev.name };
      },
      { timeout: 10000 }
    );

    if ('errorStatus' in outcome && outcome.errorStatus) {
      return res.status(outcome.errorStatus).json({ error: outcome.error });
    }

    if (outcome.prevStatus === 'withdrawal_pending' && (status === 'withdrawn' || status === 'registered')) {
      const studentUserId = await getStudentUserId(studentId);
      if (studentUserId) {
        const approved = status === 'withdrawn';
        await createNotification({
          userId: studentUserId,
          type: approved ? 'withdrawal_approved' : 'withdrawal_rejected',
          title: approved ? 'Withdrawal Approved' : 'Withdrawal Rejected',
          message: approved
            ? `Your withdrawal request for ${outcome.eventName || 'an event'} was approved.`
            : `Your withdrawal request for ${outcome.eventName || 'an event'} was rejected.`,
          link: '/student/registrations',
          entityType: 'event_registration',
          entityId: `${eventId}-${studentId}`,
        });
      }
    }

    invalidateCachePrefix('points:');
    res.json({ success: true, status });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

export default router;
