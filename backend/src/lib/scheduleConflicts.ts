import { Prisma } from '@prisma/client';

export interface ScheduleConflict {
  kind: 'venue' | 'participant';
  source: 'event' | 'calendar' | 'tournament_match';
  record_id: number;
  title: string;
  date: string;
  start_time: string;
  end_time: string;
  venue: string | null;
  students?: string[];
}

interface ScheduleTransaction {
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
  systemSetting: { findUnique(args: any): Promise<{ value: string | null } | null> };
}

export interface ScheduleSlot {
  date: string;
  startTime?: string | null;
  durationMinutes?: number | null;
  venue?: string | null;
  eventId?: number | null;
  calendarId?: number | null;
  studentIds?: number[];
}

export async function lockScheduleMutations(tx: ScheduleTransaction): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(735102)`);
}

export async function getScheduleBufferMinutes(tx: ScheduleTransaction): Promise<number> {
  const setting = await tx.systemSetting.findUnique({ where: { key: 'schedule_buffer_minutes' }, select: { value: true } });
  const parsed = Number(setting?.value);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 240 ? parsed : 0;
}

function parseMinutes(value?: string | null): number | null {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function intervalOverlaps(start: number, end: number, otherStart: number, otherEnd: number, buffer: number): boolean {
  return start < otherEnd + buffer && otherStart < end + buffer;
}

function finishTime(start: number, duration: number): string {
  const total = start + duration;
  const hours = Math.floor(total / 60) % 24;
  const minutes = total % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export async function findScheduleConflicts(tx: ScheduleTransaction, slot: ScheduleSlot): Promise<ScheduleConflict[]> {
  const start = parseMinutes(slot.startTime);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(slot.date) || start === null) return [];
  const duration = Number.isInteger(slot.durationMinutes) && Number(slot.durationMinutes) > 0 && Number(slot.durationMinutes) <= 1440
    ? Number(slot.durationMinutes)
    : 60;
  const buffer = await getScheduleBufferMinutes(tx);
  const targetEnd = start + duration;
  const cleanVenue = slot.venue?.trim().toLowerCase() || '';

  const [calendarRows, eventRows, matchRows] = await Promise.all([
    cleanVenue ? tx.$queryRaw<Array<any>>(Prisma.sql`
      SELECT id, title, TO_CHAR(event_date, 'YYYY-MM-DD') AS date, start_time, end_time, venue
      FROM calendar_events
      WHERE is_active = true AND event_date <= ${slot.date}::date
        AND COALESCE(end_date, event_date) >= ${slot.date}::date
        AND LOWER(TRIM(venue)) = ${cleanVenue}
        ${slot.calendarId ? Prisma.sql`AND id <> ${slot.calendarId}` : Prisma.empty}
    `) : Promise.resolve([]),
    tx.$queryRaw<Array<any>>(Prisma.sql`
      SELECT id, name AS title, TO_CHAR(date, 'YYYY-MM-DD') AS date, time AS start_time,
             duration_minutes, venue
      FROM events
      WHERE is_active = true AND status <> 'cancelled' AND date = ${slot.date}::date
        ${slot.eventId ? Prisma.sql`AND id <> ${slot.eventId}` : Prisma.empty}
        ${cleanVenue ? Prisma.sql`AND LOWER(TRIM(venue)) = ${cleanVenue}` : Prisma.empty}
    `),
    cleanVenue ? tx.$queryRaw<Array<any>>(Prisma.sql`
      SELECT tm.id, (t.name || ' · ' || tm.round_name) AS title,
             TO_CHAR(tm.match_date, 'YYYY-MM-DD') AS date, tm.match_time AS start_time, tm.venue
      FROM tournament_matches tm
      JOIN tournaments t ON t.id = tm.tournament_id
      WHERE t.status <> 'cancelled' AND tm.status NOT IN ('bye','cancelled')
        AND tm.match_date = ${slot.date}::date AND LOWER(TRIM(tm.venue)) = ${cleanVenue}
    `) : Promise.resolve([]),
  ]);

  const conflicts: ScheduleConflict[] = [];
  const venueCandidates = [
    ...calendarRows.map((row) => ({ ...row, source: 'calendar' as const, record_id: row.id, duration: Math.max(1, (parseMinutes(row.end_time) ?? ((parseMinutes(row.start_time) ?? 0) + 60)) - (parseMinutes(row.start_time) ?? 0)) })),
    ...eventRows.filter((row) => cleanVenue).map((row) => ({ ...row, source: 'event' as const, record_id: row.id, duration: row.duration_minutes || 60 })),
    ...matchRows.map((row) => ({ ...row, source: 'tournament_match' as const, record_id: row.id, duration: 60 })),
  ];
  for (const candidate of venueCandidates) {
    const candidateStart = parseMinutes(candidate.start_time);
    if (candidateStart === null || !intervalOverlaps(start, targetEnd, candidateStart, candidateStart + candidate.duration, buffer)) continue;
    conflicts.push({
      kind: 'venue', source: candidate.source, record_id: Number(candidate.record_id), title: String(candidate.title),
      date: String(candidate.date || slot.date), start_time: String(candidate.start_time),
      end_time: finishTime(candidateStart, candidate.duration), venue: candidate.venue || null,
    });
  }

  let studentIds = Array.from(new Set((slot.studentIds || []).filter((id) => Number.isInteger(id) && id > 0)));
  if (studentIds.length === 0 && slot.eventId) {
    const registered = await tx.$queryRaw<Array<{ student_id: number }>>(Prisma.sql`
      SELECT DISTINCT er.student_id
      FROM event_registrations er
      JOIN users u ON u.id = (SELECT s.user_id FROM students s WHERE s.id = er.student_id)
      WHERE er.event_id = ${slot.eventId} AND er.status IN ('registered','confirmed')
        AND er.approval_status <> 'rejected' AND u.is_active = true
        AND (er.group_reg_id IS NULL OR EXISTS (
          SELECT 1 FROM group_registrations g WHERE g.id = er.group_reg_id AND g.status = 'complete'
        ))
    `);
    studentIds = registered.map((row) => Number(row.student_id));
  }
  if (studentIds.length > 0) {
    const participantRows = await tx.$queryRaw<Array<any>>(Prisma.sql`
      SELECT e.id, e.name AS title, TO_CHAR(e.date, 'YYYY-MM-DD') AS date, e.time AS start_time,
             e.duration_minutes, e.venue, ARRAY_AGG(DISTINCT s.name) AS students
      FROM event_registrations er
      JOIN students s ON s.id = er.student_id
      JOIN users u ON u.id = s.user_id AND u.is_active = true
      JOIN events e ON e.id = er.event_id
      WHERE er.student_id IN (${Prisma.join(studentIds)})
        AND er.status IN ('registered','confirmed') AND er.approval_status <> 'rejected'
        AND (er.group_reg_id IS NULL OR EXISTS (
          SELECT 1 FROM group_registrations g WHERE g.id = er.group_reg_id AND g.status = 'complete'
        ))
        AND e.is_active = true AND e.status <> 'cancelled' AND e.date = ${slot.date}::date
        AND e.time IS NOT NULL
        ${slot.eventId ? Prisma.sql`AND e.id <> ${slot.eventId}` : Prisma.empty}
      GROUP BY e.id, e.name, e.date, e.time, e.duration_minutes, e.venue
    `);
    for (const candidate of participantRows) {
      const candidateStart = parseMinutes(candidate.start_time);
      const candidateDuration = Number(candidate.duration_minutes) || 60;
      if (candidateStart === null || !intervalOverlaps(start, targetEnd, candidateStart, candidateStart + candidateDuration, buffer)) continue;
      conflicts.push({
        kind: 'participant', source: 'event', record_id: Number(candidate.id), title: String(candidate.title),
        date: String(candidate.date), start_time: String(candidate.start_time),
        end_time: finishTime(candidateStart, candidateDuration), venue: candidate.venue || null,
        students: Array.isArray(candidate.students) ? candidate.students : [],
      });
    }
  }
  return conflicts;
}

