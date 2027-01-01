import { eventChestNumber } from '../lib/chestAllocation';
import express from 'express';
import { Prisma } from '@prisma/client';
import { prisma, pool, formatDateOnly, isUniqueViolation, isRosterLockedError } from '../db/database';
import { authenticateToken, requireAdmin } from '../middleware/auth';
import { logAction } from '../middleware/audit';
import { invalidateCachePrefix } from '../lib/cache';
import { checkParticipationLimits, classifyEventBucket } from '../lib/participationLimits';
import { getEventGender, validateSportEventDivision } from '../lib/sportsRules';
import { disabledEventTypes, disabledTypeError, eventTypeOfCategory } from '../lib/eventTypeSwitches';
import { baseEventName, divisionCategoryName, divisionEventName, EVENT_DIVISIONS, isEventType, EventDivision } from '../lib/eventDivisions';

const router = express.Router();

function parseOptionalDate(val: any): Date | null {
  if (!val || typeof val !== 'string' || !val.trim()) return null;
  const s = val.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt;
}

function formatEventRow(e: any) {
  const out: any = {
    ...e,
    date: formatDateOnly(e.date),
    registration_deadline: formatDateOnly(e.registration_deadline),
    results_finalized: e.results_finalized ? 1 : 0,
    is_active: e.is_active ? 1 : 0,
    judge_count: e.judge_count !== undefined ? Number(e.judge_count) : undefined,
    participant_count: e.participant_count !== undefined ? Number(e.participant_count) : undefined,
  };
  if (out.allowed_semesters && typeof out.allowed_semesters === 'string') {
    try {
      out.allowed_semesters = JSON.parse(out.allowed_semesters);
    } catch {
      out.allowed_semesters = [];
    }
  }
  if (out.allowed_departments && typeof out.allowed_departments === 'string') {
    try {
      out.allowed_departments = JSON.parse(out.allowed_departments);
    } catch {
      out.allowed_departments = [];
    }
  }
  return out;
}

router.get('/', authenticateToken, async (req: any, res) => {
  const categoryId = req.query.category_id as string;
  const status = req.query.status as string;
  const search = req.query.search as string;
  const type = req.query.type as string;
  const department = req.query.department as string;
  const semester = req.query.semester as string;

  try {
    const conditions: string[] = ['e.is_active = true'];
    const params: any[] = [];

    if (categoryId) {
      const catNum = Number(categoryId);
      if (Number.isInteger(catNum) && catNum > 0) {
        params.push(catNum);
        conditions.push(`e.category_id = $${params.length}`);
      }
    }
    if (status) {
      params.push(status);
      conditions.push(`e.status = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(`(e.name ILIKE $${idx} OR e.venue ILIKE $${idx})`);
    }
    if (type === 'individual') conditions.push('e.group_size <= 1');
    else if (type === 'group') conditions.push('e.group_size > 1');

    if (req.user.role === 'judge') {
      params.push(req.user.id);
      conditions.push(
        `e.id IN (SELECT event_id FROM judge_assignments ja JOIN judges j ON ja.judge_id = j.id WHERE j.user_id = $${params.length} AND j.is_active = true)`
      );
    }

    const { rows: events } = await pool.query(
      `SELECT e.*, c.name AS category_name, c.color AS category_color,
              COALESCE(ja_counts.cnt, 0)::int AS judge_count,
              COALESCE(er_counts.cnt, 0)::int AS participant_count
       FROM events e
       JOIN categories c ON e.category_id = c.id
       LEFT JOIN (
         SELECT event_id, COUNT(*)::int AS cnt
         FROM judge_assignments
         GROUP BY event_id
       ) ja_counts ON ja_counts.event_id = e.id
       LEFT JOIN (
         SELECT event_id, COUNT(*)::int AS cnt
         FROM event_registrations
         WHERE status IN ('registered','confirmed','pending_group')
         GROUP BY event_id
       ) er_counts ON er_counts.event_id = e.id
       WHERE ${conditions.join(' AND ')}
       ORDER BY e.id ASC`,
      params
    );

    let finalEvents = events.map(formatEventRow);

    if (department) {
      finalEvents = finalEvents.filter((e) => {
        if (!e.allowed_departments || e.allowed_departments.length === 0) return true;
        return e.allowed_departments.includes(department);
      });
    }

    if (semester) {
      const semNum = parseInt(semester, 10);
      finalEvents = finalEvents.filter((e) => {
        if (!e.allowed_semesters || e.allowed_semesters.length === 0) return true;
        return e.allowed_semesters.includes(semNum);
      });
    }

    if (req.user.role === 'student') {
      const student = await prisma.student.findUnique({
        where: { user_id: Number(req.user.id) },
        select: { id: true, gender: true },
      });
      if (student) {
        finalEvents = finalEvents.filter((e) => {
          const requiredGender = getEventGender(e.category_name, e.name);
          if (requiredGender && student.gender !== requiredGender) return false;
          return true;
        });

        const regs = await prisma.eventRegistration.findMany({
          where: { student_id: student.id, status: { notIn: ['withdrawn', 'cancelled'] } },
          select: { event_id: true, status: true, approval_status: true },
        });
        const regMap = new Map(regs.map((r) => [r.event_id, { status: r.status, approval_status: r.approval_status }]));
        finalEvents.forEach((e) => {
          e.is_registered = regMap.has(e.id);
          e.registration_status = regMap.get(e.id)?.status || null;
          e.approval_status = regMap.get(e.id)?.approval_status || null;
        });
        // Students keep seeing switched-off events they already joined.
        const disabled = await disabledEventTypes(prisma);
        finalEvents = finalEvents.filter((e) => {
          const type = eventTypeOfCategory(e.category_name);
          return e.is_registered || !type || !disabled.has(type);
        });
      }
    }

    if (req.query.page !== undefined || req.query.limit !== undefined) {
      const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
      const limit = Math.max(1, Math.min(200, parseInt(String(req.query.limit || '20'), 10) || 20));
      const offset = (page - 1) * limit;
      return res.json({
        data: finalEvents.slice(offset, offset + limit),
        total: finalEvents.length,
        page,
        limit,
      });
    }

    res.json(finalEvents);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/:id', authenticateToken, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Not found' });

  try {
    const { rows } = await pool.query(
      `SELECT e.*, c.name AS category_name
       FROM events e
       JOIN categories c ON e.category_id = c.id
       WHERE e.id = $1 AND e.is_active = true`,
      [id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Not found' });
    const event = formatEventRow(rows[0]);

    let isAssignedJudge = false;
    if (req.user.role === 'judge') {
      const { rows: jaRows } = await pool.query(
        `SELECT 1 FROM judge_assignments ja
         JOIN judges j ON j.id = ja.judge_id
         WHERE ja.event_id = $1 AND j.user_id = $2 AND j.is_active = true`,
        [event.id, req.user.id]
      );
      isAssignedJudge = jaRows.length > 0;
      if (!isAssignedJudge) {
        return res.status(403).json({ error: 'Not assigned to this event' });
      }
    }

    const canViewRoster = ['admin', 'superadmin', 'owner'].includes(req.user.role) || (req.user.role === 'judge' && isAssignedJudge);

    if (canViewRoster) {
      const [judgesRes, partsRes] = await Promise.all([
        pool.query(
          `SELECT j.id, j.name
           FROM judge_assignments ja
           JOIN judges j ON ja.judge_id = j.id
           WHERE ja.event_id = $1`,
          [event.id]
        ),
        pool.query(
          `SELECT s.id, s.name, ${eventChestNumber()} AS chest_number, er.status AS registration_status, er.approval_status
           FROM event_registrations er
           JOIN students s ON er.student_id = s.id
           JOIN events e ON e.id = er.event_id
           WHERE er.event_id = $1`,
          [event.id]
        ),
      ]);
      event.judges = judgesRes.rows;
      event.participants = partsRes.rows;
    } else {
      event.judges = [];
      event.participants = [];
    }

    if (event.results_finalized) {
      const { rows: resRows } = await pool.query(
        `SELECT s.name, ${eventChestNumber()} AS chest_number, r.final_score, r.position, r.points_awarded
         FROM results r
         JOIN students s ON r.student_id = s.id
         JOIN events e ON e.id = r.event_id
         WHERE r.event_id = $1
         ORDER BY r.position ASC`,
        [event.id]
      );
      event.results_summary = resRows;
    }

    res.json(event);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

class DuplicateEventError extends Error {}

async function ensureUniqueEvent(tx: Prisma.TransactionClient, categoryId: number, year: string | null, eventName: string, excludeId: number | null = null) {
  const name = baseEventName(eventName).toLowerCase();
  const setting = await tx.systemSetting.findUnique({ where: { key: 'academic_year' }, select: { value: true } });
  const defaultYear = setting?.value || '2026-2027';
  const effectiveYear = year || defaultYear;
  const key = JSON.stringify([categoryId, effectiveYear, name]);
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  const suffixPattern = '\\s*[-–—]\\s*(boys|girls)\\s*$';
  const whitespacePattern = '\\s+';
  const duplicates = await tx.$queryRaw<Array<{ id: number }>>`
    SELECT id FROM events WHERE category_id = ${categoryId}
      AND COALESCE(academic_year, ${defaultYear}) = ${effectiveYear}
      AND (${excludeId}::int IS NULL OR id <> ${excludeId}::int)
      AND lower(regexp_replace(regexp_replace(btrim(name), ${suffixPattern}, '', 'i'), ${whitespacePattern}, ' ', 'g')) = ${name}
    LIMIT 1`;
  if (duplicates.length) throw new DuplicateEventError('An event with this name and division already exists for this academic year');
}

async function createUniqueEvent(tx: Prisma.TransactionClient, data: Prisma.EventUncheckedCreateInput) {
  await ensureUniqueEvent(tx, data.category_id, data.academic_year ?? null, data.name);
  return tx.event.create({ data });
}

router.post('/divisions', authenticateToken, requireAdmin, async (req: any, res) => {
  const body = req.body || {};
  const name = typeof body.name === 'string' ? baseEventName(body.name) : '';
  const divisions: EventDivision[] = body.gender === 'Both' ? [...EVENT_DIVISIONS]
    : EVENT_DIVISIONS.includes(body.gender) ? [body.gender] : [];
  if (!name || !isEventType(body.event_type) || !divisions.length) {
    return res.status(400).json({ error: 'Event name, type and gender are required' });
  }
  const type = body.event_type;
  const configurations = divisions.map(division => ({
    division,
    values: { ...body, ...(body.division_overrides?.[division] || {}) },
  }));
  for (const { values } of configurations) {
    const max = Number(values.max_participants ?? 50);
    const group = Number(values.group_size ?? 1);
    const points = [values.first_place_points ?? 5, values.second_place_points ?? 3,
      values.third_place_points ?? 1, values.participation_points ?? 0].map(Number);
    if (!Number.isInteger(max) || max < 1 || !Number.isInteger(group) || group < 1 || points.some(p => !Number.isInteger(p) || p < 0)) {
      return res.status(400).json({ error: 'Invalid participant limits or points' });
    }
    for (const date of [values.date, values.registration_deadline]) {
      if (date && !parseOptionalDate(date)) return res.status(400).json({ error: 'Invalid event date' });
    }
    const error = validateSportEventDivision(divisionCategoryName(type, 'Boys'), group, name);
    if (error) return res.status(400).json({ error });
  }
  try {
    const typeError = await disabledTypeError(prisma, type);
    if (typeError) return res.status(403).json({ error: typeError });
    const created = await prisma.$transaction(async tx => {
      const year = await tx.systemSetting.findUnique({ where: { key: 'academic_year' }, select: { value: true } });
      const result = [];
      for (const { division, values } of configurations) {
        const category = await tx.category.findFirst({ where: { name: divisionCategoryName(type, division), is_active: true } });
        if (!category) throw new Error('Standard event categories are unavailable');
        const event = await createUniqueEvent(tx, {
          name: divisionEventName(name, division), category_id: category.id,
          date: parseOptionalDate(values.date), time: values.time || null, venue: values.venue || null,
          max_participants: Number(values.max_participants ?? 50), group_size: Number(body.group_size ?? 1),
          allowed_semesters: body.allowed_semesters ? JSON.stringify(body.allowed_semesters) : null,
          allowed_departments: body.allowed_departments ? JSON.stringify(body.allowed_departments) : null,
          first_place_points: Number(values.first_place_points ?? 5), second_place_points: Number(values.second_place_points ?? 3),
          third_place_points: Number(values.third_place_points ?? 1), participation_points: Number(values.participation_points ?? 0),
          academic_year: body.academic_year || year?.value || '2026-2027',
          registration_deadline: parseOptionalDate(body.registration_deadline), created_by: req.user.id,
        });
        await logAction(req.user.id, 'CREATE', 'events', String(event.id), `Created event ${event.name}`, tx);
        result.push(event.id);
      }
      return result;
    });
    invalidateCachePrefix('points:');
    return res.status(201).json({ ids: created });
  } catch (e: any) {
    if (e instanceof DuplicateEventError) return res.status(409).json({ error: e.message });
    return res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/', authenticateToken, requireAdmin, async (req: any, res) => {
  const {
    name,
    category_id,
    date,
    time,
    venue,
    max_participants,
    group_size,
    allowed_semesters,
    allowed_departments,
    first_place_points,
    second_place_points,
    third_place_points,
    participation_points,
    academic_year,
    registration_deadline,
  } = req.body || {};
  if (!name || !category_id) return res.status(400).json({ error: 'Name and category are required' });

  const catIdNum = Number(category_id);
  const maxPartNum = max_participants !== undefined ? Number(max_participants) : 50;
  const grpSizeNum = group_size !== undefined ? Number(group_size) : 1;
  const p1 = first_place_points !== undefined ? Number(first_place_points) : 5;
  const p2 = second_place_points !== undefined ? Number(second_place_points) : 3;
  const p3 = third_place_points !== undefined ? Number(third_place_points) : 1;
  const pp = participation_points !== undefined ? Number(participation_points) : 0;
  if (!Number.isInteger(catIdNum) || catIdNum <= 0) return res.status(400).json({ error: 'Valid category_id is required' });
  if (!Number.isInteger(maxPartNum) || maxPartNum < 1) return res.status(400).json({ error: 'max_participants must be at least 1' });
  if (!Number.isInteger(grpSizeNum) || grpSizeNum < 1) return res.status(400).json({ error: 'group_size must be at least 1' });
  if ([p1, p2, p3, pp].some((v) => !Number.isInteger(v) || v < 0)) {
    return res.status(400).json({ error: 'Points values must be non-negative integers' });
  }

  try {
    const category = await prisma.category.findFirst({ where: { id: catIdNum, is_active: true }, select: { id: true, name: true } });
    if (!category) return res.status(400).json({ error: 'Selected category does not exist or is inactive' });
    const typeError = await disabledTypeError(prisma, eventTypeOfCategory(category.name));
    if (typeError) return res.status(403).json({ error: typeError });
    const divisionError = validateSportEventDivision(category.name, grpSizeNum, String(name));
    if (divisionError) return res.status(400).json({ error: divisionError });

    const yearRow = await prisma.systemSetting.findUnique({ where: { key: 'academic_year' }, select: { value: true } });
    const created = await prisma.$transaction(tx => createUniqueEvent(tx, {
        name: String(name).trim(),
        category_id: catIdNum,
        date: parseOptionalDate(date),
        time: time ?? null,
        venue: venue ?? null,
        max_participants: maxPartNum,
        group_size: grpSizeNum,
        allowed_semesters: allowed_semesters ? JSON.stringify(allowed_semesters) : null,
        allowed_departments: allowed_departments ? JSON.stringify(allowed_departments) : null,
        first_place_points: p1,
        second_place_points: p2,
        third_place_points: p3,
        participation_points: pp,
        academic_year: academic_year || yearRow?.value || '2026-2027',
        registration_deadline: parseOptionalDate(registration_deadline),
        created_by: req.user.id,
    }));

    await logAction(req.user.id, 'CREATE', 'events', String(created.id), `Created event ${name}`);
    invalidateCachePrefix('points:');
    res.status(201).json({ id: created.id });
  } catch (e: any) {
    if (e instanceof DuplicateEventError) return res.status(409).json({ error: e.message });
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.put('/:id', authenticateToken, requireAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Not found' });

  try {
    const outcome = await prisma.$transaction(
      async (tx) => {
        const lockedEvents = await tx.$queryRaw<Array<{ id: number }>>(
          Prisma.sql`SELECT id FROM events WHERE id = ${id} FOR UPDATE`
        );
        if (!lockedEvents[0]) return { errorStatus: 404 as const, error: 'Not found' };

        const existingScore = await tx.score.findFirst({ where: { event_id: id }, select: { id: true } });
        if (existingScore) return { errorStatus: 409 as const, error: 'Event rules are locked after scoring begins' };

        const existing = await tx.event.findUnique({ where: { id } });
        if (!existing) return { errorStatus: 404 as const, error: 'Not found' };

        const {
          name,
          category_id,
          date,
          time,
          venue,
          max_participants,
          group_size,
          allowed_semesters,
          allowed_departments,
          status,
          first_place_points,
          second_place_points,
          third_place_points,
          participation_points,
          academic_year,
          registration_deadline,
        } = req.body || {};

        const nextCategoryId = category_id !== undefined ? Number(category_id) : existing.category_id;
        const nextMaxPart = max_participants !== undefined ? Number(max_participants) : existing.max_participants;
        const nextGroupSize = group_size !== undefined ? Number(group_size) : existing.group_size;
        const p1 = first_place_points !== undefined ? Number(first_place_points) : existing.first_place_points;
        const p2 = second_place_points !== undefined ? Number(second_place_points) : existing.second_place_points;
        const p3 = third_place_points !== undefined ? Number(third_place_points) : existing.third_place_points;
        const pp = participation_points !== undefined ? Number(participation_points) : existing.participation_points;
        if (!Number.isInteger(nextCategoryId) || nextCategoryId <= 0) {
          return { errorStatus: 400 as const, error: 'Valid category_id is required' };
        }
        if (!Number.isInteger(nextMaxPart) || nextMaxPart < 1) {
          return { errorStatus: 400 as const, error: 'max_participants must be at least 1' };
        }
        if (!Number.isInteger(nextGroupSize) || nextGroupSize < 1) {
          return { errorStatus: 400 as const, error: 'group_size must be at least 1' };
        }
        if ([p1, p2, p3, pp].some((v) => !Number.isInteger(v) || v < 0)) {
          return { errorStatus: 400 as const, error: 'Points values must be non-negative integers' };
        }

        const cat = await tx.category.findFirst({
          where: { id: nextCategoryId, ...(nextCategoryId !== existing.category_id ? { is_active: true } : {}) },
          select: { id: true, name: true },
        });
        if (nextCategoryId !== existing.category_id && !cat) {
          return { errorStatus: 400 as const, error: 'Selected category does not exist or is inactive' };
        }
        if (nextCategoryId !== existing.category_id) {
          const typeError = await disabledTypeError(tx, eventTypeOfCategory(cat?.name));
          if (typeError) return { errorStatus: 403 as const, error: typeError };
        }
        const nextStatus = status ?? existing.status;
        if (!['upcoming', 'ongoing', 'completed', 'cancelled'].includes(nextStatus)) {
          return { errorStatus: 400 as const, error: 'Invalid event status' };
        }

        const nextName = name !== undefined ? String(name).trim() || existing.name : existing.name;
        const divisionError = nextCategoryId !== existing.category_id || cat?.name !== 'Track & Field'
          ? validateSportEventDivision(cat?.name, nextGroupSize, nextName)
          : null;
        if (divisionError) return { errorStatus: 400 as const, error: divisionError };
        const affectsParticipationBucket =
          nextName !== existing.name ||
          nextCategoryId !== existing.category_id ||
          nextGroupSize !== existing.group_size ||
          (existing.status === 'cancelled' && nextStatus !== 'cancelled');

        if (affectsParticipationBucket && existing.is_active && nextStatus !== 'cancelled') {
          const nextBucket = classifyEventBucket(cat?.name, nextGroupSize, nextName);
          if (nextBucket !== null) {
            const activeRegs = await tx.$queryRaw<Array<{ student_id: number; student_name: string }>>(
              Prisma.sql`
                SELECT er.student_id, s.name AS student_name
                FROM event_registrations er
                JOIN students s ON s.id = er.student_id
                WHERE er.event_id = ${id}
                  AND er.status NOT IN ('withdrawn', 'cancelled')
                  AND er.approval_status != 'rejected'
                  AND (
                    er.group_reg_id IS NULL
                    OR EXISTS (
                      SELECT 1 FROM group_registrations gr
                      WHERE gr.id = er.group_reg_id AND gr.status != 'cancelled'
                    )
                  )
              `
            );

            if (activeRegs.length > 0) {
              const limitCheck = await checkParticipationLimits(tx, {
                students: activeRegs.map((r) => ({ id: r.student_id, name: r.student_name })),
                categoryName: cat?.name,
                groupSize: nextGroupSize,
                eventName: nextName,
                excludeEventId: id,
                lock: true,
              });
              if (!limitCheck.ok) {
                return { errorStatus: 409 as const, error: limitCheck.error };
              }
            }
          }
        }

        const nextYear = academic_year ?? existing.academic_year;
        if (nextCategoryId !== existing.category_id || nextYear !== existing.academic_year || nextName !== existing.name) {
          await ensureUniqueEvent(tx, nextCategoryId, nextYear, nextName, id);
        }
        await tx.event.update({
          where: { id },
          data: {
            name: nextName,
            category_id: nextCategoryId,
            date: date !== undefined ? parseOptionalDate(date) : existing.date,
            time: time !== undefined ? time : existing.time,
            venue: venue !== undefined ? venue : existing.venue,
            max_participants: nextMaxPart,
            group_size: nextGroupSize,
            allowed_semesters: allowed_semesters !== undefined ? (allowed_semesters ? JSON.stringify(allowed_semesters) : null) : existing.allowed_semesters,
            allowed_departments: allowed_departments !== undefined ? (allowed_departments ? JSON.stringify(allowed_departments) : null) : existing.allowed_departments,
            status: nextStatus,
            first_place_points: p1,
            second_place_points: p2,
            third_place_points: p3,
            participation_points: pp,
            academic_year: academic_year ?? existing.academic_year,
            registration_deadline: registration_deadline !== undefined ? parseOptionalDate(registration_deadline) : existing.registration_deadline,
          },
        });

        return { ok: true as const };
      },
      { timeout: 10000 }
    );

    if ('errorStatus' in outcome && outcome.errorStatus) {
      return res.status(outcome.errorStatus).json({ error: outcome.error });
    }

    invalidateCachePrefix('points:');
    await logAction(req.user.id, 'UPDATE', 'events', String(id), `Updated event ${id}`);
    res.json({ success: true });
  } catch (e: any) {
    if (e instanceof DuplicateEventError) return res.status(409).json({ error: e.message });
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.delete('/:id', authenticateToken, requireAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Not found' });
  try {
    const updated = await prisma.event.updateMany({ where: { id, is_active: true }, data: { is_active: false } });
    if (updated.count === 0) return res.status(404).json({ error: 'Not found' });
    invalidateCachePrefix('points:');
    await logAction(req.user.id, 'DELETE', 'events', String(id), `Deactivated event ${id}`);
    res.json({ success: true });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/bulk-delete', authenticateToken, requireAdmin, async (req: any, res) => {
  const { eventIds } = req.body || {};
  if (!Array.isArray(eventIds) || eventIds.length === 0) {
    return res.status(400).json({ error: 'eventIds array is required' });
  }
  const ids = Array.from(new Set(eventIds.map(Number).filter((n) => Number.isInteger(n) && n > 0)));
  if (ids.length === 0) {
    return res.status(400).json({ error: 'No valid event IDs provided' });
  }

  try {
    const updated = await prisma.event.updateMany({ where: { id: { in: ids } }, data: { is_active: false } });
    invalidateCachePrefix('points:');
    await logAction(req.user.id, 'DELETE', 'events', 'multiple', `Bulk deactivated ${updated.count} events`);
    res.json({ success: true, count: updated.count });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/:id/judges', authenticateToken, requireAdmin, async (req: any, res) => {
  const eventId = Number(req.params.id);
  const judgeId = Number(req.body?.judgeId ?? req.body?.judge_id);
  if (!Number.isInteger(eventId) || eventId <= 0 || !Number.isInteger(judgeId) || judgeId <= 0) {
    return res.status(400).json({ error: 'Valid event ID and judgeId required' });
  }

  try {
    const outcome = await prisma.$transaction(async (tx) => {
      const evRows = await tx.$queryRaw<Array<{ id: number; is_active: boolean; status: string }>>(
        Prisma.sql`SELECT id, is_active, status FROM events WHERE id = ${eventId} FOR UPDATE`
      );
      const ev = evRows[0];
      if (!ev || !ev.is_active) {
        return { errorStatus: 404 as const, error: 'Event not found' };
      }

      const judge = await tx.judge.findFirst({ where: { id: judgeId, is_active: true }, select: { id: true } });
      if (!judge) {
        return { errorStatus: 404 as const, error: 'Active judge not found' };
      }

      const count = await tx.judgeAssignment.count({
        where: { event_id: eventId, judge: { is_active: true } },
      });
      if (count >= 5) return { errorStatus: 400 as const, error: 'Maximum 5 judges allowed' };

      await tx.judgeAssignment.create({ data: { judge_id: judgeId, event_id: eventId } });
      await logAction(req.user.id, 'CREATE', 'judge_assignments', `${judgeId}-${eventId}`, `Assigned judge ${judgeId} to event ${eventId}`, tx);
      return { errorStatus: null };
    });

    if (outcome.errorStatus) {
      return res.status(outcome.errorStatus).json({ error: outcome.error });
    }
    res.status(201).json({ success: true });
  } catch (e: any) {
    if (isUniqueViolation(e)) return res.status(400).json({ error: 'Already assigned' });
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.delete('/:id/judges/:judgeId', authenticateToken, requireAdmin, async (req: any, res) => {
  const eventId = Number(req.params.id);
  const judgeId = Number(req.params.judgeId);
  if (!Number.isInteger(eventId) || eventId <= 0 || !Number.isInteger(judgeId) || judgeId <= 0) {
    return res.status(400).json({ error: 'Valid event ID and judgeId required' });
  }
  try {
    await prisma.judgeAssignment.deleteMany({ where: { event_id: eventId, judge_id: judgeId } });
    await logAction(req.user.id, 'DELETE', 'judge_assignments', `${judgeId}-${eventId}`, `Removed judge ${judgeId} from event ${eventId}`);
    res.json({ success: true });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

export default router;
