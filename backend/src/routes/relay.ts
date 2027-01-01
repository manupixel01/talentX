import { allocateEventChestNumbers, ChestAllocationError } from '../lib/chestAllocation';
import express from 'express';
import { Prisma } from '@prisma/client';
import { prisma, pool, formatDateOnly, isRosterLockedError } from '../db/database';
import { authenticateToken } from '../middleware/auth';
import { logAction } from '../middleware/audit';
import { invalidateCachePrefix } from '../lib/cache';
import { getRelayTeamSize, isRelayEvent, lockStudents } from '../lib/participationLimits';
import { getEventGender } from '../lib/sportsRules';
import { disabledTypeError, eventTypeOfCategory } from '../lib/eventTypeSwitches';

const router = express.Router();

interface VerifiedTutor {
  id: number;
  user_id: number;
  name: string;
  department_code: string;
  department_name: string;
}

async function requireVerifiedTutor(req: any, res: express.Response, next: express.NextFunction) {
  if (!req.user || req.user.role !== 'tutor') {
    return res.status(403).json({ error: 'Only authenticated department tutors can manage relay registrations' });
  }
  try {
    const tutor = await prisma.tutor.findUnique({
      where: { user_id: Number(req.user.id) },
      select: {
        id: true,
        user_id: true,
        name: true,
        department_code: true,
        department_name: true,
        user: { select: { is_active: true } },
      },
    });
    if (!tutor || !tutor.user.is_active || !tutor.department_code) {
      return res.status(403).json({ error: 'Tutor department is not configured or account is inactive' });
    }
    req.tutor = {
      id: tutor.id,
      user_id: tutor.user_id,
      name: tutor.name,
      department_code: tutor.department_code,
      department_name: tutor.department_name,
    } satisfies VerifiedTutor;
    next();
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
}

async function verifyClientDepartmentOverride(
  body: any,
  tutorDeptCode: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const rawCode =
    typeof body?.department_code === 'string'
      ? body.department_code
      : typeof body?.departmentCode === 'string'
        ? body.departmentCode
        : '';
  if (rawCode.trim() && rawCode.trim().toUpperCase() !== tutorDeptCode) {
    return { ok: false, error: `Tutors can only manage relay teams for their own department (${tutorDeptCode})` };
  }
  if (body?.department_id !== undefined && body?.department_id !== null && body?.department_id !== '') {
    const deptId = Number(body.department_id);
    if (!Number.isInteger(deptId) || deptId <= 0) {
      return { ok: false, error: `Tutors can only manage relay teams for their own department (${tutorDeptCode})` };
    }
    const dept = await prisma.department.findUnique({ where: { id: deptId }, select: { code: true } });
    if (!dept || dept.code !== tutorDeptCode) {
      return { ok: false, error: `Tutors can only manage relay teams for their own department (${tutorDeptCode})` };
    }
  }
  return { ok: true };
}

function parseJsonArray<T = any>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function checkStudentEventEligibility(
  event: { name: string; category_name?: string; allowed_semesters: string | null; allowed_departments: string | null },
  student: { name: string; gender: string | null; semester: number; department_code: string | null },
  tutorDeptCode: string
): string | null {
  if (student.department_code !== tutorDeptCode) {
    return `You can only add students from your own department (${tutorDeptCode})`;
  }
  const allowedDepts = parseJsonArray<string>(event.allowed_departments);
  if (allowedDepts.length > 0 && !allowedDepts.includes(tutorDeptCode)) {
    return `Your department (${tutorDeptCode}) is not eligible for this event`;
  }
  const requiredGender = getEventGender(event.category_name, event.name);
  if (requiredGender === 'male' && student.gender !== 'male') {
    return `This event is restricted to boys (${student.name} is not eligible)`;
  }
  if (requiredGender === 'female' && student.gender !== 'female') {
    return `This event is restricted to girls (${student.name} is not eligible)`;
  }
  const allowedSems = parseJsonArray<number>(event.allowed_semesters);
  if (allowedSems.length > 0 && !allowedSems.includes(student.semester)) {
    return `Event is restricted to specific semesters (${student.name} is in Semester ${student.semester || 1})`;
  }
  return null;
}

async function resolveSubmittedStudents(
  tx: Prisma.TransactionClient,
  body: any,
  tutorDeptCode: string
): Promise<
  | {
      ok: true;
      students: Array<{
        id: number;
        name: string;
        prn: string;
        department_code: string | null;
        semester: number;
        gender: string | null;
      }>;
    }
  | { ok: false; status: number; error: string }
> {
  const hasIds = Array.isArray(body?.studentIds);
  const hasPrns = Array.isArray(body?.prns);

  if (!hasIds && !hasPrns) {
    return { ok: false, status: 400, error: 'studentIds or prns array is required' };
  }

  let resolvedRows: Array<{
    id: number;
    name: string;
    prn: string;
    department_code: string | null;
    semester: number;
    gender: string | null;
    is_active: boolean;
    approval_status: string;
  }> = [];

  if (hasIds) {
    const rawIds: unknown[] = body.studentIds;
    const parsedIds = rawIds.map((v) => Number(v));
    if (parsedIds.some((n) => !Number.isInteger(n) || n <= 0)) {
      return { ok: false, status: 400, error: 'All studentIds must be positive integers' };
    }
    if (new Set(parsedIds).size !== parsedIds.length) {
      return { ok: false, status: 400, error: 'Duplicate students are not allowed in a relay team' };
    }
    if (parsedIds.length === 0) {
      return { ok: false, status: 400, error: 'At least one student is required' };
    }

    await lockStudents(tx, parsedIds);
    const dbStudents = await tx.student.findMany({
      where: { id: { in: parsedIds } },
      select: {
        id: true,
        name: true,
        prn: true,
        department_code: true,
        semester: true,
        gender: true,
        user: { select: { is_active: true, approval_status: true } },
      },
    });
    const byId = new Map(dbStudents.map((s) => [s.id, s]));
    for (const sid of parsedIds) {
      const s = byId.get(sid);
      if (!s || !s.user.is_active || s.user.approval_status !== 'approved') {
        return { ok: false, status: 404, error: `No active approved student found with ID ${sid}` };
      }
      resolvedRows.push({
        id: s.id,
        name: s.name,
        prn: s.prn,
        department_code: s.department_code,
        semester: s.semester,
        gender: s.gender,
        is_active: s.user.is_active,
        approval_status: s.user.approval_status,
      });
    }
  } else {
    const rawPrns: unknown[] = body.prns;
    const cleanPrns = rawPrns.map((p) => String(p || '').trim());
    if (cleanPrns.some((p) => !p)) {
      return { ok: false, status: 400, error: 'All PRNs must be non-empty strings' };
    }
    const upperPrns = cleanPrns.map((p) => p.toUpperCase());
    if (new Set(upperPrns).size !== upperPrns.length) {
      return { ok: false, status: 400, error: 'Duplicate students are not allowed in a relay team' };
    }
    if (cleanPrns.length === 0) {
      return { ok: false, status: 400, error: 'At least one student is required' };
    }

    const dbStudents = await tx.$queryRaw<
      Array<{
        id: number;
        name: string;
        prn: string;
        department_code: string | null;
        semester: number;
        gender: string | null;
        is_active: boolean;
        approval_status: string;
      }>
    >(
      Prisma.sql`
        SELECT s.id, s.name, s.prn, s.department_code, s.semester, s.gender,
               u.is_active, u.approval_status
        FROM students s
        JOIN users u ON u.id = s.user_id
        WHERE UPPER(s.prn) IN (${Prisma.join(upperPrns)})
      `
    );
    const byUpperPrn = new Map(dbStudents.map((s) => [s.prn.toUpperCase(), s]));
    const orderedIds: number[] = [];
    for (const up of upperPrns) {
      const s = byUpperPrn.get(up);
      if (!s || !s.is_active || s.approval_status !== 'approved') {
        return { ok: false, status: 404, error: `No active approved student found with PRN: ${up}` };
      }
      orderedIds.push(s.id);
      resolvedRows.push(s);
    }
    await lockStudents(tx, orderedIds);
  }

  for (const s of resolvedRows) {
    if (s.department_code !== tutorDeptCode) {
      return {
        ok: false,
        status: 403,
        error: `You can only add students from your own department (${tutorDeptCode})`,
      };
    }
  }

  return { ok: true, students: resolvedRows };
}

async function hydrateRelayTeam(groupId: number, client: Pick<typeof pool, 'query'> = pool) {
  const { rows: groups } = await client.query(
    `SELECT gr.*, e.name AS event_name, e.group_size, c.name AS category_name,
            sl.name AS leader_name, sl.prn AS leader_prn, sl.department_code
     FROM group_registrations gr
     JOIN events e ON e.id = gr.event_id
     JOIN categories c ON c.id = e.category_id
     JOIN students sl ON sl.id = gr.leader_student_id
     WHERE gr.id = $1`,
    [groupId]
  );
  const group = groups[0];
  if (!group) return null;

  const { rows: members } = await client.query(
    `SELECT gm.id, gm.student_id, gm.status, gm.responded_at,
            s.name, s.prn, s.chest_number, s.department_code, s.semester, s.gender
     FROM group_members gm
     JOIN students s ON s.id = gm.student_id
     WHERE gm.group_id = $1
     ORDER BY gm.id ASC`,
    [groupId]
  );

  return {
    ...group,
    required_team_size: getRelayTeamSize(group.event_name, group.group_size),
    members,
  };
}

router.use(authenticateToken, requireVerifiedTutor);

router.get('/events', async (req: any, res) => {
  const tutor: VerifiedTutor = req.tutor;
  try {
    const { rows: events } = await pool.query(
      `SELECT e.*, c.name AS category_name, c.color AS category_color,
              COALESCE(er_counts.cnt, 0)::int AS participant_count
       FROM events e
       JOIN categories c ON c.id = e.category_id
       LEFT JOIN (
         SELECT event_id, COUNT(*)::int AS cnt
         FROM event_registrations
         WHERE status IN ('registered', 'confirmed', 'pending_group')
         GROUP BY event_id
       ) er_counts ON er_counts.event_id = e.id
       WHERE e.is_active = true
       ORDER BY e.id ASC`
    );

    const relayEvents = events
      .filter((e) => isRelayEvent(e.category_name, e.name, e.group_size))
      .map((e) => ({
        ...e,
        date: formatDateOnly(e.date),
        registration_deadline: formatDateOnly(e.registration_deadline),
        allowed_semesters: parseJsonArray<number>(e.allowed_semesters),
        allowed_departments: parseJsonArray<string>(e.allowed_departments),
        required_team_size: getRelayTeamSize(e.name, e.group_size),
      }));

    const eventIds = relayEvents.map((e) => e.id);
    const teamsByEvent = new Map<number, any[]>();
    if (eventIds.length > 0) {
      const { rows: teamRows } = await pool.query(
        `SELECT gr.id, gr.event_id
         FROM group_registrations gr
         JOIN students sl ON sl.id = gr.leader_student_id
         WHERE gr.event_id = ANY($1::int[])
           AND gr.status != 'cancelled'
           AND sl.department_code = $2
         ORDER BY gr.id ASC`,
        [eventIds, tutor.department_code]
      );
      for (const tr of teamRows) {
        const hydrated = await hydrateRelayTeam(tr.id);
        if (hydrated) {
          const list = teamsByEvent.get(tr.event_id) || [];
          list.push(hydrated);
          teamsByEvent.set(tr.event_id, list);
        }
      }
    }

    res.json({
      department_code: tutor.department_code,
      department_name: tutor.department_name,
      events: relayEvents.map((e) => ({
        ...e,
        teams: teamsByEvent.get(e.id) || [],
      })),
    });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/events/:eventId/eligible-students', async (req: any, res) => {
  const tutor: VerifiedTutor = req.tutor;
  const eventId = Number(req.params.eventId);
  if (!Number.isInteger(eventId) || eventId <= 0) {
    return res.status(400).json({ error: 'Invalid event ID' });
  }

  try {
    const { rows: eventRows } = await pool.query(
      `SELECT e.*, c.name AS category_name
       FROM events e
       JOIN categories c ON c.id = e.category_id
       WHERE e.id = $1 AND e.is_active = true`,
      [eventId]
    );
    const event = eventRows[0];
    if (!event) return res.status(404).json({ error: 'Event not found' });
    if (!isRelayEvent(event.category_name, event.name, event.group_size)) {
      return res.status(400).json({ error: 'This is not a relay event' });
    }

    const allowedDepts = parseJsonArray<string>(event.allowed_departments);
    if (allowedDepts.length > 0 && !allowedDepts.includes(tutor.department_code)) {
      return res.json({ department_code: tutor.department_code, department_eligible: false, students: [] });
    }

    const { rows: students } = await pool.query(
      `SELECT s.id, s.student_id, s.prn, s.name, s.chest_number, s.department_code, s.semester, s.gender,
              EXISTS (
                SELECT 1 FROM event_registrations er
                WHERE er.event_id = $2
                  AND er.student_id = s.id
                  AND er.status NOT IN ('withdrawn', 'cancelled')
              ) AS already_registered
       FROM students s
       JOIN users u ON u.id = s.user_id
       WHERE s.department_code = $1
         AND u.is_active = true
         AND u.approval_status = 'approved'
       ORDER BY s.name ASC`,
      [tutor.department_code, eventId]
    );

    const eligible = students.filter((s) => checkStudentEventEligibility(event, s, tutor.department_code) === null);
    res.json({
      department_code: tutor.department_code,
      department_eligible: true,
      required_team_size: getRelayTeamSize(event.name, event.group_size),
      students: eligible,
    });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/events/:eventId/teams', async (req: any, res) => {
  const tutor: VerifiedTutor = req.tutor;
  const eventId = Number(req.params.eventId);
  if (!Number.isInteger(eventId) || eventId <= 0) {
    return res.status(400).json({ error: 'Invalid event ID' });
  }

  try {
    const { rows: eventRows } = await pool.query(
      `SELECT e.id, e.name, e.group_size, c.name AS category_name
       FROM events e
       JOIN categories c ON c.id = e.category_id
       WHERE e.id = $1 AND e.is_active = true`,
      [eventId]
    );
    const event = eventRows[0];
    if (!event) return res.status(404).json({ error: 'Event not found' });
    if (!isRelayEvent(event.category_name, event.name, event.group_size)) {
      return res.status(400).json({ error: 'This is not a relay event' });
    }

    const { rows: teamRows } = await pool.query(
      `SELECT gr.id
       FROM group_registrations gr
       JOIN students sl ON sl.id = gr.leader_student_id
       WHERE gr.event_id = $1 AND gr.status != 'cancelled' AND sl.department_code = $2
       ORDER BY gr.id ASC`,
      [eventId, tutor.department_code]
    );

    const teams = await Promise.all(teamRows.map((tr) => hydrateRelayTeam(tr.id)));
    res.json(teams.filter(Boolean));
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/events/:eventId/teams', async (req: any, res) => {
  const tutor: VerifiedTutor = req.tutor;
  const eventId = Number(req.params.eventId);
  if (!Number.isInteger(eventId) || eventId <= 0) {
    return res.status(400).json({ error: 'Invalid event ID' });
  }

  try {
    const deptCheck = await verifyClientDepartmentOverride(req.body, tutor.department_code);
    if (!deptCheck.ok) {
      return res.status(403).json({ error: deptCheck.error });
    }

    const outcome = await prisma.$transaction(
      async (tx) => {
        const dbTutor = await tx.tutor.findUnique({
          where: { user_id: tutor.user_id },
          select: { department_code: true },
        });
        if (!dbTutor?.department_code) {
          return { errorStatus: 403 as const, error: 'Tutor department is not configured' };
        }
        const tutorDeptCode = dbTutor.department_code;

        const eventRows = await tx.$queryRaw<
          Array<{
            id: number;
            name: string;
            group_size: number;
            max_participants: number;
            status: string;
            is_active: boolean;
            results_finalized: boolean;
            registration_deadline: Date | string | null;
            allowed_semesters: string | null;
            allowed_departments: string | null;
            category_name: string;
          }>
        >(
          Prisma.sql`
            SELECT e.id, e.name, e.group_size, e.max_participants, e.status, e.is_active,
                   e.results_finalized, e.registration_deadline, e.allowed_semesters,
                   e.allowed_departments, c.name AS category_name
            FROM events e
            JOIN categories c ON c.id = e.category_id
            WHERE e.id = ${eventId} AND e.is_active = true
            FOR UPDATE OF e
          `
        );
        const event = eventRows[0];
        if (!event) return { errorStatus: 404 as const, error: 'Event not found' };
        if (!isRelayEvent(event.category_name, event.name, event.group_size)) {
          return { errorStatus: 400 as const, error: 'This is not a relay event' };
        }
        const typeError = await disabledTypeError(tx, eventTypeOfCategory(event.category_name));
        if (typeError) return { errorStatus: 403 as const, error: typeError };
        if (event.results_finalized) {
          return { errorStatus: 409 as const, error: 'Results have already been finalized for this event' };
        }
        const existingScore = await tx.score.findFirst({ where: { event_id: eventId }, select: { id: true } });
        if (existingScore) {
          return { errorStatus: 409 as const, error: 'Event roster is locked after scoring begins' };
        }
        if (event.status !== 'upcoming') {
          return { errorStatus: 400 as const, error: 'Event is not upcoming' };
        }
        const deadlineStr = formatDateOnly(event.registration_deadline);
        if (deadlineStr && deadlineStr < new Date().toISOString().slice(0, 10)) {
          return { errorStatus: 400 as const, error: 'Registration deadline for this event has passed' };
        }

        const allowedDepts = parseJsonArray<string>(event.allowed_departments);
        if (allowedDepts.length > 0 && !allowedDepts.includes(tutorDeptCode)) {
          return {
            errorStatus: 400 as const,
            error: `Event is restricted to specific departments. Your department (${tutorDeptCode}) is not eligible.`,
          };
        }

        const resolved = await resolveSubmittedStudents(tx, req.body, tutorDeptCode);
        if (!resolved.ok) {
          return { errorStatus: resolved.status, error: resolved.error };
        }

        const requiredSize = getRelayTeamSize(event.name, event.group_size);
        if (resolved.students.length !== requiredSize) {
          return {
            errorStatus: 400 as const,
            error: `Relay team requires exactly ${requiredSize} member(s); received ${resolved.students.length}`,
          };
        }

        for (const s of resolved.students) {
          const eligErr = checkStudentEventEligibility(event, s, tutorDeptCode);
          if (eligErr) {
            return { errorStatus: 400 as const, error: eligErr };
          }
        }

        for (const s of resolved.students) {
          const existingReg = await tx.eventRegistration.findUnique({
            where: { student_id_event_id: { student_id: s.id, event_id: eventId } },
            select: { status: true },
          });
          if (existingReg && !['withdrawn', 'cancelled'].includes(existingReg.status)) {
            return { errorStatus: 409 as const, error: `${s.name} is already registered in this relay event` };
          }
        }

        const currentCount = await tx.eventRegistration.count({
          where: {
            event_id: eventId,
            status: { notIn: ['withdrawn', 'cancelled'] },
          },
        });
        if (currentCount + requiredSize > Number(event.max_participants)) {
          return { errorStatus: 400 as const, error: 'Not enough spots available for this relay team' };
        }

        const rawTeamName = typeof req.body?.team_name === 'string' ? req.body.team_name.trim() : '';
        let teamName = rawTeamName;
        if (teamName) {
          const dupTeam = await tx.groupRegistration.findFirst({
            where: {
              event_id: eventId,
              status: { not: 'cancelled' },
              team_name: { equals: teamName, mode: 'insensitive' },
            },
            select: { id: true },
          });
          if (dupTeam) {
            return { errorStatus: 400 as const, error: 'This team name is already taken for this event' };
          }
        } else {
          const deptTeamCount = await tx.groupRegistration.count({
            where: {
              event_id: eventId,
              status: { not: 'cancelled' },
              leader: { department_code: tutorDeptCode },
            },
          });
          teamName = deptTeamCount === 0 ? `${tutorDeptCode} Relay Team` : `${tutorDeptCode} Relay Team ${deptTeamCount + 1}`;
        }

        await allocateEventChestNumbers(tx, resolved.students.map(s => s.id), eventId);
        const leaderStudent = resolved.students[0];
        const cancelledGroup = await tx.groupRegistration.findFirst({
          where: { event_id: eventId, leader_student_id: leaderStudent.id, status: 'cancelled' },
          select: { id: true },
        });
        if (cancelledGroup) {
          await tx.eventRegistration.updateMany({
            where: { group_reg_id: cancelledGroup.id },
            data: { group_reg_id: null },
          });
          await tx.groupMember.deleteMany({ where: { group_id: cancelledGroup.id } });
          await tx.groupRegistration.delete({ where: { id: cancelledGroup.id } });
        }

        const now = new Date();
        const group = await tx.groupRegistration.create({
          data: {
            event_id: eventId,
            leader_student_id: leaderStudent.id,
            team_name: teamName,
            status: 'complete',
          },
        });

        for (const s of resolved.students) {
          await tx.groupMember.create({
            data: { group_id: group.id, student_id: s.id, status: 'accepted', responded_at: now },
          });
          await tx.eventRegistration.upsert({
            where: { student_id_event_id: { student_id: s.id, event_id: eventId } },
            update: { group_reg_id: group.id, status: 'registered', approval_status: 'approved', registered_at: now },
            create: {
              student_id: s.id,
              event_id: eventId,
              group_reg_id: group.id,
              status: 'registered',
              approval_status: 'approved',
            },
          });
        }

        return { ok: true as const, groupId: group.id, tutorDeptCode };
      },
      { timeout: 10000 }
    );

    if (!('ok' in outcome) || outcome.groupId === undefined) {
      return res.status(('errorStatus' in outcome && outcome.errorStatus) || 400).json({
        error: ('error' in outcome && outcome.error) || 'Failed',
      });
    }

    await logAction(
      req.user.id,
      'CREATE',
      'relay_registrations',
      String(outcome.groupId),
      `Tutor (${outcome.tutorDeptCode}) registered relay team for event ${eventId}`
    );
    invalidateCachePrefix('points:');
    const hydrated = await hydrateRelayTeam(outcome.groupId);
    res.status(201).json(hydrated);
  } catch (e: any) {
    res.status(e instanceof ChestAllocationError || isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.put('/teams/:groupId', async (req: any, res) => {
  const tutor: VerifiedTutor = req.tutor;
  const groupId = Number(req.params.groupId);
  if (!Number.isInteger(groupId) || groupId <= 0) {
    return res.status(400).json({ error: 'Invalid group ID' });
  }

  try {
    const deptCheck = await verifyClientDepartmentOverride(req.body, tutor.department_code);
    if (!deptCheck.ok) {
      return res.status(403).json({ error: deptCheck.error });
    }

    const groupLookup = await prisma.groupRegistration.findUnique({
      where: { id: groupId },
      select: { id: true, event_id: true },
    });
    if (!groupLookup) return res.status(404).json({ error: 'Relay team not found' });

    const outcome = await prisma.$transaction(
      async (tx) => {
        const dbTutor = await tx.tutor.findUnique({
          where: { user_id: tutor.user_id },
          select: { department_code: true },
        });
        if (!dbTutor?.department_code) {
          return { errorStatus: 403 as const, error: 'Tutor department is not configured' };
        }
        const tutorDeptCode = dbTutor.department_code;

        const eventRows = await tx.$queryRaw<
          Array<{
            id: number;
            name: string;
            group_size: number;
            max_participants: number;
            status: string;
            is_active: boolean;
            results_finalized: boolean;
            registration_deadline: Date | string | null;
            allowed_semesters: string | null;
            allowed_departments: string | null;
            category_name: string;
          }>
        >(
          Prisma.sql`
            SELECT e.id, e.name, e.group_size, e.max_participants, e.status, e.is_active,
                   e.results_finalized, e.registration_deadline, e.allowed_semesters,
                   e.allowed_departments, c.name AS category_name
            FROM events e
            JOIN categories c ON c.id = e.category_id
            WHERE e.id = ${groupLookup.event_id}
            FOR UPDATE OF e
          `
        );
        const event = eventRows[0];
        if (!event || !event.is_active) return { errorStatus: 404 as const, error: 'Event not found' };
        if (!isRelayEvent(event.category_name, event.name, event.group_size)) {
          return { errorStatus: 400 as const, error: 'This is not a relay event' };
        }

        const lockedGroups = await tx.$queryRaw<
          Array<{ id: number; event_id: number; leader_student_id: number; status: string; team_name: string | null }>
        >(
          Prisma.sql`SELECT id, event_id, leader_student_id, status, team_name FROM group_registrations WHERE id = ${groupId} FOR UPDATE`
        );
        const group = lockedGroups[0];
        if (!group || group.status === 'cancelled') {
          return { errorStatus: 404 as const, error: 'Relay team not found' };
        }

        const leaderStudent = await tx.student.findUnique({
          where: { id: group.leader_student_id },
          select: { department_code: true },
        });
        if (!leaderStudent || leaderStudent.department_code !== tutorDeptCode) {
          return { errorStatus: 403 as const, error: 'You can only manage relay teams for your own department' };
        }

        if (event.results_finalized) {
          return { errorStatus: 409 as const, error: 'Results have already been finalized for this event' };
        }
        const existingScore = await tx.score.findFirst({ where: { event_id: event.id }, select: { id: true } });
        if (existingScore) {
          return { errorStatus: 409 as const, error: 'Event roster is locked after scoring begins' };
        }
        if (event.status !== 'upcoming') {
          return { errorStatus: 400 as const, error: 'Event is not upcoming' };
        }
        const deadlineStr = formatDateOnly(event.registration_deadline);
        if (deadlineStr && deadlineStr < new Date().toISOString().slice(0, 10)) {
          return { errorStatus: 400 as const, error: 'Registration deadline for this event has passed' };
        }

        const existingMembers = await tx.groupMember.findMany({
          where: { group_id: group.id },
          select: { student_id: true },
        });
        await lockStudents(
          tx,
          existingMembers.map((m) => m.student_id)
        );

        const resolved = await resolveSubmittedStudents(tx, req.body, tutorDeptCode);
        if (!resolved.ok) {
          return { errorStatus: resolved.status, error: resolved.error };
        }

        const requiredSize = getRelayTeamSize(event.name, event.group_size);
        if (resolved.students.length !== requiredSize) {
          return {
            errorStatus: 400 as const,
            error: `Relay team requires exactly ${requiredSize} member(s); received ${resolved.students.length}`,
          };
        }

        for (const s of resolved.students) {
          const eligErr = checkStudentEventEligibility(event, s, tutorDeptCode);
          if (eligErr) {
            return { errorStatus: 400 as const, error: eligErr };
          }
        }

        const existingMemberSet = new Set(existingMembers.map((m) => m.student_id));
        const newIds = resolved.students.map((s) => s.id);
        const newIdSet = new Set(newIds);

        for (const s of resolved.students) {
          if (existingMemberSet.has(s.id)) continue;
          const otherReg = await tx.eventRegistration.findUnique({
            where: { student_id_event_id: { student_id: s.id, event_id: event.id } },
            select: { status: true, group_reg_id: true },
          });
          if (otherReg && !['withdrawn', 'cancelled'].includes(otherReg.status) && otherReg.group_reg_id !== group.id) {
            return { errorStatus: 409 as const, error: `${s.name} is already registered in another relay team for this event` };
          }
        }

        const currentEventRegs = await tx.eventRegistration.count({
          where: { event_id: event.id, status: { notIn: ['withdrawn', 'cancelled'] } },
        });
        const addedSlots = newIds.filter((id) => !existingMemberSet.has(id)).length;
        const removedSlots = existingMembers.filter((m) => !newIdSet.has(m.student_id)).length;
        if (currentEventRegs + addedSlots - removedSlots > Number(event.max_participants)) {
          return { errorStatus: 400 as const, error: 'Not enough spots available for this relay team' };
        }

        const nextTeamName =
          typeof req.body?.team_name === 'string' && req.body.team_name.trim()
            ? req.body.team_name.trim()
            : group.team_name;
        if (nextTeamName) {
          const dupTeam = await tx.groupRegistration.findFirst({
            where: {
              event_id: event.id,
              id: { not: group.id },
              status: { not: 'cancelled' },
              team_name: { equals: nextTeamName, mode: 'insensitive' },
            },
            select: { id: true },
          });
          if (dupTeam) {
            return { errorStatus: 400 as const, error: 'This team name is already taken for this event' };
          }
        }

        const removedIds = existingMembers.map((m) => m.student_id).filter((id) => !newIdSet.has(id));
        if (removedIds.length > 0) {
          await tx.groupMember.deleteMany({
            where: { group_id: group.id, student_id: { in: removedIds } },
          });
          await tx.eventRegistration.deleteMany({
            where: { event_id: event.id, group_reg_id: group.id, student_id: { in: removedIds } },
          });
        }

        await allocateEventChestNumbers(tx, resolved.students.map(s => s.id), event.id);
        const nextLeaderId = resolved.students[0].id;
        await tx.groupRegistration.update({
          where: { id: group.id },
          data: {
            leader_student_id: nextLeaderId,
            team_name: nextTeamName,
            status: 'complete',
          },
        });

        const now = new Date();
        for (const s of resolved.students) {
          await tx.groupMember.upsert({
            where: { group_id_student_id: { group_id: group.id, student_id: s.id } },
            update: { status: 'accepted', responded_at: now },
            create: { group_id: group.id, student_id: s.id, status: 'accepted', responded_at: now },
          });
          await tx.eventRegistration.upsert({
            where: { student_id_event_id: { student_id: s.id, event_id: event.id } },
            update: { group_reg_id: group.id, status: 'registered', approval_status: 'approved', registered_at: now },
            create: {
              student_id: s.id,
              event_id: event.id,
              group_reg_id: group.id,
              status: 'registered',
              approval_status: 'approved',
            },
          });
        }

        return { ok: true as const, groupId: group.id, eventId: event.id, tutorDeptCode };
      },
      { timeout: 10000 }
    );

    if (!('ok' in outcome) || outcome.groupId === undefined) {
      return res.status(('errorStatus' in outcome && outcome.errorStatus) || 400).json({
        error: ('error' in outcome && outcome.error) || 'Failed',
      });
    }

    await logAction(
      req.user.id,
      'UPDATE',
      'relay_registrations',
      String(outcome.groupId),
      `Tutor (${outcome.tutorDeptCode}) updated relay team for event ${outcome.eventId}`
    );
    invalidateCachePrefix('points:');
    res.json(await hydrateRelayTeam(outcome.groupId));
  } catch (e: any) {
    res.status(e instanceof ChestAllocationError || isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/teams/:groupId/members', async (req: any, res) => {
  const tutor: VerifiedTutor = req.tutor;
  const groupId = Number(req.params.groupId);
  if (!Number.isInteger(groupId) || groupId <= 0) {
    return res.status(400).json({ error: 'Invalid group ID' });
  }

  try {
    const deptCheck = await verifyClientDepartmentOverride(req.body, tutor.department_code);
    if (!deptCheck.ok) {
      return res.status(403).json({ error: deptCheck.error });
    }

    const bodyForSingle: any = {};
    if (req.body?.studentId !== undefined) bodyForSingle.studentIds = [req.body.studentId];
    else if (req.body?.prn !== undefined) bodyForSingle.prns = [req.body.prn];
    else return res.status(400).json({ error: 'studentId or prn is required' });

    const groupLookup = await prisma.groupRegistration.findUnique({
      where: { id: groupId },
      select: { id: true, event_id: true },
    });
    if (!groupLookup) return res.status(404).json({ error: 'Relay team not found' });

    const outcome = await prisma.$transaction(
      async (tx) => {
        const dbTutor = await tx.tutor.findUnique({
          where: { user_id: tutor.user_id },
          select: { department_code: true },
        });
        if (!dbTutor?.department_code) {
          return { errorStatus: 403 as const, error: 'Tutor department is not configured' };
        }
        const tutorDeptCode = dbTutor.department_code;

        const eventRows = await tx.$queryRaw<
          Array<{
            id: number;
            name: string;
            group_size: number;
            max_participants: number;
            status: string;
            is_active: boolean;
            results_finalized: boolean;
            registration_deadline: Date | string | null;
            allowed_semesters: string | null;
            allowed_departments: string | null;
            category_name: string;
          }>
        >(
          Prisma.sql`
            SELECT e.id, e.name, e.group_size, e.max_participants, e.status, e.is_active,
                   e.results_finalized, e.registration_deadline, e.allowed_semesters,
                   e.allowed_departments, c.name AS category_name
            FROM events e
            JOIN categories c ON c.id = e.category_id
            WHERE e.id = ${groupLookup.event_id}
            FOR UPDATE OF e
          `
        );
        const event = eventRows[0];
        if (!event || !event.is_active) return { errorStatus: 404 as const, error: 'Event not found' };
        if (!isRelayEvent(event.category_name, event.name, event.group_size)) {
          return { errorStatus: 400 as const, error: 'This is not a relay event' };
        }
        const typeError = await disabledTypeError(tx, eventTypeOfCategory(event.category_name));
        if (typeError) return { errorStatus: 403 as const, error: typeError };

        const lockedGroups = await tx.$queryRaw<
          Array<{ id: number; event_id: number; leader_student_id: number; status: string }>
        >(
          Prisma.sql`SELECT id, event_id, leader_student_id, status FROM group_registrations WHERE id = ${groupId} FOR UPDATE`
        );
        const group = lockedGroups[0];
        if (!group || group.status === 'cancelled') {
          return { errorStatus: 404 as const, error: 'Relay team not found' };
        }

        const leaderStudent = await tx.student.findUnique({
          where: { id: group.leader_student_id },
          select: { department_code: true },
        });
        if (!leaderStudent || leaderStudent.department_code !== tutorDeptCode) {
          return { errorStatus: 403 as const, error: 'You can only manage relay teams for your own department' };
        }

        if (event.results_finalized) {
          return { errorStatus: 409 as const, error: 'Results have already been finalized for this event' };
        }
        const existingScore = await tx.score.findFirst({ where: { event_id: event.id }, select: { id: true } });
        if (existingScore) {
          return { errorStatus: 409 as const, error: 'Event roster is locked after scoring begins' };
        }
        if (event.status !== 'upcoming') {
          return { errorStatus: 400 as const, error: 'Event is not upcoming' };
        }

        const resolved = await resolveSubmittedStudents(tx, bodyForSingle, tutorDeptCode);
        if (!resolved.ok) {
          return { errorStatus: resolved.status, error: resolved.error };
        }
        const target = resolved.students[0];

        const eligErr = checkStudentEventEligibility(event, target, tutorDeptCode);
        if (eligErr) {
          return { errorStatus: 400 as const, error: eligErr };
        }

        const currentMembers = await tx.groupMember.findMany({
          where: { group_id: group.id },
          select: { student_id: true },
        });
        if (currentMembers.some((m) => m.student_id === target.id)) {
          return { errorStatus: 409 as const, error: `${target.name} is already a member of this relay team` };
        }

        const requiredSize = getRelayTeamSize(event.name, event.group_size);
        if (currentMembers.length >= requiredSize) {
          return {
            errorStatus: 400 as const,
            error: `Relay team already has the maximum ${requiredSize} members`,
          };
        }

        const existingReg = await tx.eventRegistration.findUnique({
          where: { student_id_event_id: { student_id: target.id, event_id: event.id } },
          select: { status: true },
        });
        if (existingReg && !['withdrawn', 'cancelled'].includes(existingReg.status)) {
          return { errorStatus: 409 as const, error: `${target.name} is already registered in this relay event` };
        }

        const currentEventRegs = await tx.eventRegistration.count({
          where: { event_id: event.id, status: { notIn: ['withdrawn', 'cancelled'] } },
        });
        if (currentEventRegs + 1 > Number(event.max_participants)) {
          return { errorStatus: 400 as const, error: 'Event is full' };
        }

        await allocateEventChestNumbers(tx, [target.id], event.id);
        const now = new Date();
        const nextCount = currentMembers.length + 1;
        const isComplete = nextCount === requiredSize;
        const regStatus = isComplete ? 'registered' : 'pending_group';

        await tx.groupMember.create({
          data: { group_id: group.id, student_id: target.id, status: 'accepted', responded_at: now },
        });
        await tx.eventRegistration.upsert({
          where: { student_id_event_id: { student_id: target.id, event_id: event.id } },
          update: { group_reg_id: group.id, status: regStatus, approval_status: 'approved', registered_at: now },
          create: {
            student_id: target.id,
            event_id: event.id,
            group_reg_id: group.id,
            status: regStatus,
            approval_status: 'approved',
          },
        });

        if (isComplete) {
          await tx.groupRegistration.update({ where: { id: group.id }, data: { status: 'complete' } });
          await tx.eventRegistration.updateMany({
            where: { event_id: event.id, group_reg_id: group.id, status: 'pending_group' },
            data: { status: 'registered' },
          });
        }

        return { ok: true as const, groupId: group.id, targetId: target.id, tutorDeptCode };
      },
      { timeout: 10000 }
    );

    if (!('ok' in outcome) || outcome.groupId === undefined) {
      return res.status(('errorStatus' in outcome && outcome.errorStatus) || 400).json({
        error: ('error' in outcome && outcome.error) || 'Failed',
      });
    }

    await logAction(
      req.user.id,
      'UPDATE',
      'relay_registrations',
      String(outcome.groupId),
      `Tutor (${outcome.tutorDeptCode}) added student ${outcome.targetId} to relay team ${outcome.groupId}`
    );
    invalidateCachePrefix('points:');
    res.status(201).json(await hydrateRelayTeam(outcome.groupId));
  } catch (e: any) {
    res.status(e instanceof ChestAllocationError || isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.delete('/teams/:groupId/members/:studentId', async (req: any, res) => {
  const tutor: VerifiedTutor = req.tutor;
  const groupId = Number(req.params.groupId);
  const targetStudentId = Number(req.params.studentId);
  if (!Number.isInteger(groupId) || groupId <= 0 || !Number.isInteger(targetStudentId) || targetStudentId <= 0) {
    return res.status(400).json({ error: 'Invalid group ID or student ID' });
  }

  try {
    const groupLookup = await prisma.groupRegistration.findUnique({
      where: { id: groupId },
      select: { id: true, event_id: true },
    });
    if (!groupLookup) return res.status(404).json({ error: 'Relay team not found' });

    const outcome = await prisma.$transaction(
      async (tx) => {
        const dbTutor = await tx.tutor.findUnique({
          where: { user_id: tutor.user_id },
          select: { department_code: true },
        });
        if (!dbTutor?.department_code) {
          return { errorStatus: 403 as const, error: 'Tutor department is not configured' };
        }
        const tutorDeptCode = dbTutor.department_code;

        const eventRows = await tx.$queryRaw<
          Array<{
            id: number;
            name: string;
            group_size: number;
            status: string;
            is_active: boolean;
            results_finalized: boolean;
            category_name: string;
          }>
        >(
          Prisma.sql`
            SELECT e.id, e.name, e.group_size, e.status, e.is_active, e.results_finalized, c.name AS category_name
            FROM events e
            JOIN categories c ON c.id = e.category_id
            WHERE e.id = ${groupLookup.event_id}
            FOR UPDATE OF e
          `
        );
        const event = eventRows[0];
        if (!event || !event.is_active) return { errorStatus: 404 as const, error: 'Event not found' };
        if (!isRelayEvent(event.category_name, event.name, event.group_size)) {
          return { errorStatus: 400 as const, error: 'This is not a relay event' };
        }

        const lockedGroups = await tx.$queryRaw<
          Array<{ id: number; event_id: number; leader_student_id: number; status: string }>
        >(
          Prisma.sql`SELECT id, event_id, leader_student_id, status FROM group_registrations WHERE id = ${groupId} FOR UPDATE`
        );
        const group = lockedGroups[0];
        if (!group || group.status === 'cancelled') {
          return { errorStatus: 404 as const, error: 'Relay team not found' };
        }

        const leaderStudent = await tx.student.findUnique({
          where: { id: group.leader_student_id },
          select: { department_code: true },
        });
        if (!leaderStudent || leaderStudent.department_code !== tutorDeptCode) {
          return { errorStatus: 403 as const, error: 'You can only manage relay teams for your own department' };
        }

        if (event.results_finalized) {
          return { errorStatus: 409 as const, error: 'Results have already been finalized for this event' };
        }
        const existingScore = await tx.score.findFirst({ where: { event_id: event.id }, select: { id: true } });
        if (existingScore) {
          return { errorStatus: 409 as const, error: 'Event roster is locked after scoring begins' };
        }
        if (event.status !== 'upcoming') {
          return { errorStatus: 400 as const, error: 'Event is not upcoming' };
        }

        const members = await tx.groupMember.findMany({
          where: { group_id: group.id },
          orderBy: { id: 'asc' },
          select: { student_id: true },
        });
        await lockStudents(
          tx,
          members.map((m) => m.student_id)
        );

        if (!members.some((m) => m.student_id === targetStudentId)) {
          return { errorStatus: 404 as const, error: 'Student is not a member of this relay team' };
        }

        await tx.groupMember.delete({
          where: { group_id_student_id: { group_id: group.id, student_id: targetStudentId } },
        });
        await tx.eventRegistration.deleteMany({
          where: { event_id: event.id, group_reg_id: group.id, student_id: targetStudentId },
        });

        const remaining = members.filter((m) => m.student_id !== targetStudentId);
        if (remaining.length === 0) {
          await tx.groupRegistration.update({ where: { id: group.id }, data: { status: 'cancelled' } });
          return { ok: true as const, cancelled: true, groupId: group.id, tutorDeptCode };
        }

        const requiredSize = getRelayTeamSize(event.name, event.group_size);
        const nextStatus = remaining.length >= requiredSize ? 'complete' : 'pending';
        await tx.groupRegistration.update({
          where: { id: group.id },
          data: {
            leader_student_id:
              group.leader_student_id === targetStudentId ? remaining[0].student_id : group.leader_student_id,
            status: nextStatus,
          },
        });
        if (nextStatus === 'pending') {
          await tx.eventRegistration.updateMany({
            where: { event_id: event.id, group_reg_id: group.id, status: { in: ['registered', 'confirmed'] } },
            data: { status: 'pending_group' },
          });
        }

        return { ok: true as const, cancelled: false, groupId: group.id, tutorDeptCode };
      },
      { timeout: 10000 }
    );

    if (!('ok' in outcome) || outcome.groupId === undefined) {
      return res.status(('errorStatus' in outcome && outcome.errorStatus) || 400).json({
        error: ('error' in outcome && outcome.error) || 'Failed',
      });
    }

    await logAction(
      req.user.id,
      'DELETE',
      'relay_registrations',
      `${outcome.groupId}-${targetStudentId}`,
      `Tutor (${outcome.tutorDeptCode}) removed student ${targetStudentId} from relay team ${outcome.groupId}`
    );
    invalidateCachePrefix('points:');
    if (outcome.cancelled) {
      return res.json({ success: true, cancelled: true });
    }
    res.json(await hydrateRelayTeam(outcome.groupId));
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.delete('/teams/:groupId', async (req: any, res) => {
  const tutor: VerifiedTutor = req.tutor;
  const groupId = Number(req.params.groupId);
  if (!Number.isInteger(groupId) || groupId <= 0) {
    return res.status(400).json({ error: 'Invalid group ID' });
  }

  try {
    const groupLookup = await prisma.groupRegistration.findUnique({
      where: { id: groupId },
      select: { id: true, event_id: true },
    });
    if (!groupLookup) return res.status(404).json({ error: 'Relay team not found' });

    const outcome = await prisma.$transaction(
      async (tx) => {
        const dbTutor = await tx.tutor.findUnique({
          where: { user_id: tutor.user_id },
          select: { department_code: true },
        });
        if (!dbTutor?.department_code) {
          return { errorStatus: 403 as const, error: 'Tutor department is not configured' };
        }
        const tutorDeptCode = dbTutor.department_code;

        const eventRows = await tx.$queryRaw<
          Array<{
            id: number;
            name: string;
            group_size: number;
            status: string;
            is_active: boolean;
            results_finalized: boolean;
            category_name: string;
          }>
        >(
          Prisma.sql`
            SELECT e.id, e.name, e.group_size, e.status, e.is_active, e.results_finalized, c.name AS category_name
            FROM events e
            JOIN categories c ON c.id = e.category_id
            WHERE e.id = ${groupLookup.event_id}
            FOR UPDATE OF e
          `
        );
        const event = eventRows[0];
        if (!event || !event.is_active) return { errorStatus: 404 as const, error: 'Event not found' };
        if (!isRelayEvent(event.category_name, event.name, event.group_size)) {
          return { errorStatus: 400 as const, error: 'This is not a relay event' };
        }

        const lockedGroups = await tx.$queryRaw<
          Array<{ id: number; event_id: number; leader_student_id: number; status: string }>
        >(
          Prisma.sql`SELECT id, event_id, leader_student_id, status FROM group_registrations WHERE id = ${groupId} FOR UPDATE`
        );
        const group = lockedGroups[0];
        if (!group || group.status === 'cancelled') {
          return { errorStatus: 404 as const, error: 'Relay team not found' };
        }

        const leaderStudent = await tx.student.findUnique({
          where: { id: group.leader_student_id },
          select: { department_code: true },
        });
        if (!leaderStudent || leaderStudent.department_code !== tutorDeptCode) {
          return { errorStatus: 403 as const, error: 'You can only manage relay teams for your own department' };
        }

        if (event.results_finalized) {
          return { errorStatus: 409 as const, error: 'Results have already been finalized for this event' };
        }
        const existingScore = await tx.score.findFirst({ where: { event_id: event.id }, select: { id: true } });
        if (existingScore) {
          return { errorStatus: 409 as const, error: 'Event roster is locked after scoring begins' };
        }

        await tx.groupRegistration.update({ where: { id: group.id }, data: { status: 'cancelled' } });
        await tx.eventRegistration.deleteMany({
          where: { event_id: event.id, group_reg_id: group.id },
        });

        return { ok: true as const, groupId: group.id, tutorDeptCode };
      },
      { timeout: 10000 }
    );

    if (!('ok' in outcome) || outcome.groupId === undefined) {
      return res.status(('errorStatus' in outcome && outcome.errorStatus) || 400).json({
        error: ('error' in outcome && outcome.error) || 'Failed',
      });
    }

    await logAction(
      req.user.id,
      'DELETE',
      'relay_registrations',
      String(outcome.groupId),
      `Tutor (${outcome.tutorDeptCode}) cancelled relay team ${outcome.groupId}`
    );
    invalidateCachePrefix('points:');
    res.json({ success: true });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

export default router;
