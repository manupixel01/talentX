import express from 'express';
import { prisma, pool, formatDateOnly } from '../db/database';
import { authenticateToken, requireAdmin } from '../middleware/auth';
import { logAction } from '../middleware/audit';
import { isTrackCategory } from '../lib/sportsRules';
import { disabledEventTypes, eventTypeOfCategory } from '../lib/eventTypeSwitches';

const router = express.Router();

const VALID_TYPES = ['arts', 'sports', 'track', 'tournament', 'deadline', 'general'] as const;

function isValidIsoDate(val: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const [y, m, d] = val.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function toUtcDate(val: string): Date {
  const [y, m, d] = val.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function parseMinutes(t?: string | null): number | null {
  if (!t || !/^\d{2}:\d{2}$/.test(t.trim())) return null;
  const [hh, mm] = t.trim().split(':').map(Number);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

function timesOverlap(s1: number, e1: number, s2: number, e2: number): boolean {
  return s1 < e2 && s2 < e1;
}

async function checkVenueScheduleOverlap(params: {
  date: string;
  startTime?: string | null;
  endTime?: string | null;
  venue?: string | null;
  excludeCalendarId?: number;
}): Promise<string | null> {
  const cleanVenue = params.venue?.trim().toLowerCase();
  const startMin = parseMinutes(params.startTime);
  if (!cleanVenue || startMin === null) return null;
  const endMin = parseMinutes(params.endTime) ?? startMin + 60;

  const calParams: any[] = [params.date, cleanVenue];
  const excludeClause = params.excludeCalendarId ? (calParams.push(params.excludeCalendarId), `AND id != $${calParams.length}`) : '';

  const [calRes, evRes, matchRes] = await Promise.all([
    pool.query(
      `SELECT id, title, start_time, end_time
       FROM calendar_events
       WHERE is_active = true AND event_date = $1::date AND LOWER(TRIM(venue)) = $2 ${excludeClause}`,
      calParams
    ),
    pool.query(
      `SELECT id, name, time
       FROM events
       WHERE is_active = true AND status != 'cancelled' AND date = $1::date AND LOWER(TRIM(venue)) = $2`,
      [params.date, cleanVenue]
    ),
    pool.query(
      `SELECT tm.id, tm.round_name, tm.match_time, t.name AS tournament_name
       FROM tournament_matches tm
       JOIN tournaments t ON t.id = tm.tournament_id
       WHERE t.status != 'cancelled' AND tm.status NOT IN ('bye','cancelled') AND tm.match_date = $1::date AND LOWER(TRIM(tm.venue)) = $2`,
      [params.date, cleanVenue]
    ),
  ]);

  for (const row of calRes.rows) {
    const rs = parseMinutes(row.start_time);
    if (rs === null) continue;
    const re = parseMinutes(row.end_time) ?? rs + 60;
    if (timesOverlap(startMin, endMin, rs, re)) {
      return `Schedule overlaps with calendar event "${row.title}" at ${params.venue} (${row.start_time})`;
    }
  }

  for (const row of evRes.rows) {
    const rs = parseMinutes(row.time);
    if (rs === null) continue;
    if (timesOverlap(startMin, endMin, rs, rs + 60)) {
      return `Schedule overlaps with event "${row.name}" at ${params.venue} (${row.time})`;
    }
  }

  for (const row of matchRes.rows) {
    const rs = parseMinutes(row.match_time);
    if (rs === null) continue;
    if (timesOverlap(startMin, endMin, rs, rs + 60)) {
      return `Schedule overlaps with match "${row.tournament_name} (${row.round_name})" at ${params.venue} (${row.match_time})`;
    }
  }

  return null;
}

function mapCategoryToType(categoryName: string): string {
  const lower = (categoryName || '').toLowerCase();
  if (lower.includes('art')) return 'arts';
  if (isTrackCategory(categoryName || '')) return 'track';
  if (lower.includes('sport') || lower.includes('badminton')) return 'sports';
  return 'general';
}

function serializeCalendarRow(c: any) {
  return {
    ...c,
    event_date: formatDateOnly(c.event_date),
    end_date: formatDateOnly(c.end_date),
    is_active: c.is_active ? 1 : 0,
  };
}

router.get('/', authenticateToken, async (req: any, res) => {
  const department = typeof req.query.department === 'string' ? req.query.department.trim().toUpperCase() : '';
  const eventType = typeof req.query.event_type === 'string' ? req.query.event_type.trim().toLowerCase() : '';
  const exactDate = typeof req.query.date === 'string' ? req.query.date.trim() : '';
  const fromDate = typeof req.query.from === 'string' ? req.query.from.trim() : '';
  const toDate = typeof req.query.to === 'string' ? req.query.to.trim() : '';
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

  try {
    const items: any[] = [];

    const [calRes, evRes, matchRes, tourneyRes] = await Promise.all([
      pool.query(
        `SELECT * FROM calendar_events
         WHERE is_active = true
         ORDER BY event_date ASC, COALESCE(start_time, '23:59') ASC`
      ),
      pool.query(
        `SELECT e.*, c.name AS category_name
         FROM events e
         JOIN categories c ON c.id = e.category_id
         WHERE e.is_active = true`
      ),
      pool.query(
        `SELECT tm.*, t.name AS tournament_name, t.sport, t.format, t.department_scope,
                ta.name AS team_a_name, ta.department_code AS team_a_dept,
                tb.name AS team_b_name, tb.department_code AS team_b_dept
         FROM tournament_matches tm
         JOIN tournaments t ON t.id = tm.tournament_id
         LEFT JOIN sports_teams ta ON ta.id = tm.team_a_id
         LEFT JOIN sports_teams tb ON tb.id = tm.team_b_id
         WHERE t.status != 'cancelled' AND tm.status NOT IN ('bye','cancelled') AND tm.match_date IS NOT NULL`
      ),
      pool.query(
        `SELECT t.*
         FROM tournaments t
         WHERE t.status != 'cancelled' AND t.start_date IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM tournament_matches tm WHERE tm.tournament_id = t.id AND tm.match_date IS NOT NULL)`
      ),
    ]);

    if (req.user.role === 'student') {
      // Students keep seeing switched-off events they already joined.
      const [disabled, joined] = await Promise.all([
        disabledEventTypes(prisma),
        prisma.eventRegistration.findMany({
          where: { student: { user_id: Number(req.user.id) }, status: { notIn: ['withdrawn', 'cancelled'] } },
          select: { event_id: true },
        }),
      ]);
      const joinedIds = new Set(joined.map(r => r.event_id));
      evRes.rows = evRes.rows.filter((e: any) => {
        const type = eventTypeOfCategory(e.category_name);
        return joinedIds.has(e.id) || !type || !disabled.has(type);
      });
    }

    for (const c of calRes.rows) {
      const dStr = formatDateOnly(c.event_date);
      const endStr = formatDateOnly(c.end_date) || dStr;
      items.push({
        uid: `cal-${c.id}`,
        source: 'calendar',
        calendar_id: c.id,
        title: c.title,
        event_type: c.event_type,
        department_code: c.department_code || null,
        allowed_departments: c.department_code ? [c.department_code] : [],
        date: dStr,
        end_date: endStr,
        start_time: c.start_time || null,
        end_time: c.end_time || null,
        venue: c.venue || null,
        description: c.description || null,
        status: 'scheduled',
        editable: true,
      });
    }

    for (const e of evRes.rows) {
      let allowedDepts: string[] = [];
      if (e.allowed_departments) {
        try {
          const parsed = JSON.parse(e.allowed_departments);
          if (Array.isArray(parsed)) allowedDepts = parsed;
        } catch { /* ignore */ }
      }
      const mappedType = mapCategoryToType(e.category_name);
      const dateStr = formatDateOnly(e.date);
      const deadlineStr = formatDateOnly(e.registration_deadline);
      if (dateStr) {
        items.push({
          uid: `event-${e.id}`,
          source: 'event',
          event_id: e.id,
          title: e.name,
          event_type: mappedType,
          category_name: e.category_name,
          department_code: allowedDepts.length === 1 ? allowedDepts[0] : null,
          allowed_departments: allowedDepts,
          date: dateStr,
          end_date: dateStr,
          start_time: e.time || null,
          end_time: null,
          venue: e.venue || null,
          description: `${e.category_name} · Max ${e.max_participants} participants`,
          status: e.status,
          editable: false,
        });
      }
      if (deadlineStr) {
        items.push({
          uid: `deadline-${e.id}`,
          source: 'deadline',
          event_id: e.id,
          title: `Registration Deadline: ${e.name}`,
          event_type: 'deadline',
          category_name: e.category_name,
          department_code: allowedDepts.length === 1 ? allowedDepts[0] : null,
          allowed_departments: allowedDepts,
          date: deadlineStr,
          end_date: deadlineStr,
          start_time: '23:59',
          end_time: null,
          venue: e.venue || 'Online Portal',
          description: `Final date to register for ${e.name}`,
          status: e.status,
          editable: false,
        });
      }
    }

    for (const m of matchRes.rows) {
      const depts = [m.team_a_dept, m.team_b_dept].filter(Boolean);
      const mDate = formatDateOnly(m.match_date);
      items.push({
        uid: `match-${m.id}`,
        source: 'tournament_match',
        tournament_id: m.tournament_id,
        match_id: m.id,
        title: `${m.tournament_name}: ${m.team_a_name || 'TBD'} vs ${m.team_b_name || 'TBD'}`,
        event_type: 'tournament',
        sport: m.sport,
        department_code: depts.length === 1 ? depts[0] : null,
        allowed_departments: depts,
        date: mDate,
        end_date: mDate,
        start_time: m.match_time || null,
        end_time: null,
        venue: m.venue || null,
        description: `${m.sport} · ${m.round_name}`,
        status: m.status,
        editable: false,
      });
    }

    for (const t of tourneyRes.rows) {
      let scope: string[] = [];
      if (t.department_scope) {
        try {
          const parsed = JSON.parse(t.department_scope);
          if (Array.isArray(parsed)) scope = parsed;
        } catch { /* ignore */ }
      }
      const startStr = formatDateOnly(t.start_date);
      const endStr = formatDateOnly(t.end_date) || startStr;
      items.push({
        uid: `tourney-${t.id}`,
        source: 'tournament',
        tournament_id: t.id,
        title: `${t.name} (${t.sport})`,
        event_type: 'tournament',
        sport: t.sport,
        department_code: scope.length === 1 ? scope[0] : null,
        allowed_departments: scope,
        date: startStr,
        end_date: endStr,
        start_time: null,
        end_time: null,
        venue: t.venue || null,
        description: `${t.format} tournament`,
        status: t.status,
        editable: false,
      });
    }

    const filtered = items.filter((item) => {
      if (eventType && item.event_type !== eventType) return false;
      if (department) {
        const depts: string[] = item.allowed_departments || [];
        if (depts.length > 0 && !depts.includes(department)) return false;
      }
      if (exactDate && item.date !== exactDate) return false;
      if (fromDate && item.date < fromDate) return false;
      if (toDate && item.date > toDate) return false;
      if (search) {
        const hay = `${item.title} ${item.venue || ''} ${item.description || ''} ${item.event_type}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    filtered.sort(
      (a, b) =>
        String(a.date).localeCompare(String(b.date)) ||
        String(a.start_time || '23:59').localeCompare(String(b.start_time || '23:59')) ||
        String(a.title).localeCompare(String(b.title))
    );

    res.json(filtered);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/', authenticateToken, requireAdmin, async (req: any, res) => {
  const { title, event_type, department_code, event_date, end_date, start_time, end_time, venue, description } = req.body || {};

  if (typeof title !== 'string' || title.trim().length < 2) {
    return res.status(400).json({ error: 'Event title is required' });
  }
  if (!VALID_TYPES.includes(event_type)) {
    return res.status(400).json({ error: 'Invalid calendar event type' });
  }
  if (typeof event_date !== 'string' || !isValidIsoDate(event_date.trim())) {
    return res.status(400).json({ error: 'Valid event_date (YYYY-MM-DD) is required' });
  }
  if (end_date) {
    if (typeof end_date !== 'string' || !isValidIsoDate(end_date.trim())) {
      return res.status(400).json({ error: 'Invalid end_date format (YYYY-MM-DD)' });
    }
    if (end_date.trim() < event_date.trim()) {
      return res.status(400).json({ error: 'End date cannot be earlier than start date' });
    }
  }
  if (start_time && parseMinutes(start_time) === null) {
    return res.status(400).json({ error: 'Invalid start_time (expected HH:MM)' });
  }
  if (end_time && parseMinutes(end_time) === null) {
    return res.status(400).json({ error: 'Invalid end_time (expected HH:MM)' });
  }
  if (start_time && end_time && parseMinutes(end_time)! <= parseMinutes(start_time)!) {
    return res.status(400).json({ error: 'End time must be after start time' });
  }

  try {
    const overlapError = await checkVenueScheduleOverlap({
      date: event_date.trim(),
      startTime: start_time,
      endTime: end_time,
      venue,
    });
    if (overlapError) {
      return res.status(409).json({ error: overlapError });
    }

    const yearRow = await prisma.systemSetting.findUnique({ where: { key: 'academic_year' }, select: { value: true } });
    const created = await prisma.calendarEvent.create({
      data: {
        title: title.trim(),
        event_type,
        department_code: department_code ? String(department_code).trim().toUpperCase() : null,
        event_date: toUtcDate(event_date.trim()),
        end_date: end_date ? toUtcDate(end_date.trim()) : toUtcDate(event_date.trim()),
        start_time: start_time?.trim() || null,
        end_time: end_time?.trim() || null,
        venue: venue?.trim() || null,
        description: description?.trim() || null,
        academic_year: yearRow?.value || '2026-2027',
        created_by: req.user.id,
      },
    });

    await logAction(req.user.id, 'CREATE', 'calendar_events', String(created.id), `Scheduled calendar item "${title.trim()}" on ${event_date.trim()}`);
    res.status(201).json(serializeCalendarRow(created));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.put('/:id', authenticateToken, requireAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid calendar event ID' });
  try {
    const existing = await prisma.calendarEvent.findFirst({ where: { id, is_active: true } });
    if (!existing) return res.status(404).json({ error: 'Calendar event not found' });

    const { title, event_type, department_code, event_date, end_date, start_time, end_time, venue, description } = req.body || {};
    const nextTitle = typeof title === 'string' && title.trim() ? title.trim() : existing.title;
    const nextType = event_type !== undefined ? event_type : existing.event_type;
    if (!VALID_TYPES.includes(nextType)) return res.status(400).json({ error: 'Invalid calendar event type' });

    const existingDateStr = formatDateOnly(existing.event_date)!;
    const nextDate = event_date !== undefined ? String(event_date).trim() : existingDateStr;
    if (!isValidIsoDate(nextDate)) return res.status(400).json({ error: 'Invalid event_date (YYYY-MM-DD)' });

    const existingEndStr = formatDateOnly(existing.end_date);
    const nextEndDate = end_date !== undefined ? (end_date ? String(end_date).trim() : nextDate) : existingEndStr;
    if (nextEndDate && (!isValidIsoDate(nextEndDate) || nextEndDate < nextDate)) {
      return res.status(400).json({ error: 'End date must be valid and on or after event_date' });
    }

    const nextStart = start_time !== undefined ? start_time?.trim() || null : existing.start_time;
    const nextEnd = end_time !== undefined ? end_time?.trim() || null : existing.end_time;
    if (nextStart && parseMinutes(nextStart) === null) return res.status(400).json({ error: 'Invalid start_time' });
    if (nextEnd && parseMinutes(nextEnd) === null) return res.status(400).json({ error: 'Invalid end_time' });
    if (nextStart && nextEnd && parseMinutes(nextEnd)! <= parseMinutes(nextStart)!) {
      return res.status(400).json({ error: 'End time must be after start time' });
    }

    const nextVenue = venue !== undefined ? venue?.trim() || null : existing.venue;
    const overlapError = await checkVenueScheduleOverlap({
      date: nextDate,
      startTime: nextStart,
      endTime: nextEnd,
      venue: nextVenue,
      excludeCalendarId: existing.id,
    });
    if (overlapError) return res.status(409).json({ error: overlapError });

    const updated = await prisma.calendarEvent.update({
      where: { id: existing.id },
      data: {
        title: nextTitle,
        event_type: nextType,
        department_code:
          department_code !== undefined ? (department_code ? String(department_code).trim().toUpperCase() : null) : existing.department_code,
        event_date: toUtcDate(nextDate),
        end_date: nextEndDate ? toUtcDate(nextEndDate) : null,
        start_time: nextStart,
        end_time: nextEnd,
        venue: nextVenue,
        description: description !== undefined ? description?.trim() || null : existing.description,
      },
    });

    await logAction(req.user.id, 'UPDATE', 'calendar_events', String(existing.id), `Updated calendar event "${nextTitle}"`);
    res.json(serializeCalendarRow(updated));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.delete('/:id', authenticateToken, requireAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid calendar event ID' });
  try {
    const info = await prisma.calendarEvent.updateMany({ where: { id, is_active: true }, data: { is_active: false } });
    if (info.count === 0) return res.status(404).json({ error: 'Calendar event not found' });
    await logAction(req.user.id, 'DELETE', 'calendar_events', String(id), `Removed calendar event #${id}`);
    res.json({ success: true });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
