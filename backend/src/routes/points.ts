import express from 'express';
import { prisma, pool, isRosterLockedError } from '../db/database';
import { authenticateToken, requireAdmin } from '../middleware/auth';
import { DEPARTMENTS } from '../lib/studentLogic';
import { getCached, setCached } from '../lib/cache';
import { TRACK_CATEGORY_SQL } from '../lib/sportsRules';
import { normalizeCompetitionTieRule, rankByPoints } from '../lib/competition';

const router = express.Router();

async function getDefaultAcademicYear(): Promise<string> {
  const row = await prisma.systemSetting.findUnique({ where: { key: 'academic_year' }, select: { value: true } });
  return row?.value || '2026-2027';
}

router.get('/departments/filters', authenticateToken, async (_req, res) => {
  try {
    const cacheKey = 'points:dept-filters';
    const cached = getCached<any>(cacheKey);
    if (cached) {
      res.set('Cache-Control', 'private, max-age=30');
      return res.json(cached);
    }

    const defaultYear = await getDefaultAcademicYear();
    const [yearsRes, catsRes, eventsRes] = await Promise.all([
      pool.query(
        `SELECT DISTINCT COALESCE(academic_year, $1) AS year FROM events WHERE is_active = true
         UNION
         SELECT DISTINCT COALESCE(academic_year, $1) AS year FROM tournaments WHERE status != 'cancelled'`,
        [defaultYear]
      ),
      pool.query('SELECT id, name, color FROM categories WHERE is_active = true ORDER BY name ASC'),
      pool.query(
        `SELECT e.id, e.name, e.category_id, c.name AS category_name, COALESCE(e.academic_year, $1) AS academic_year
         FROM events e
         JOIN categories c ON c.id = e.category_id
         WHERE e.is_active = true
         ORDER BY e.name ASC`,
        [defaultYear]
      ),
    ]);

    const years = Array.from(new Set([defaultYear, ...yearsRes.rows.map((r) => r.year).filter(Boolean)]))
      .sort()
      .reverse();

    const payload = { years, defaultYear, categories: catsRes.rows, events: eventsRes.rows };
    setCached(cacheKey, payload, 30_000);
    res.set('Cache-Control', 'private, max-age=30');
    res.json(payload);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/departments', authenticateToken, async (req: any, res) => {
  const academicYear = typeof req.query.academic_year === 'string' ? req.query.academic_year.trim() : '';
  const eventIdRaw = typeof req.query.event_id === 'string' ? req.query.event_id.trim() : '';
  const categoryIdRaw = typeof req.query.category_id === 'string' ? req.query.category_id.trim() : '';
  const eventId = eventIdRaw ? Number(eventIdRaw) : null;
  const categoryId = categoryIdRaw ? Number(categoryIdRaw) : null;
  if (eventId !== null && (!Number.isInteger(eventId) || eventId <= 0)) {
    return res.status(400).json({ error: 'Invalid event_id' });
  }
  if (categoryId !== null && (!Number.isInteger(categoryId) || categoryId <= 0)) {
    return res.status(400).json({ error: 'Invalid category_id' });
  }
  const cacheKey = `points:depts:${academicYear}:${eventId || ''}:${categoryId || ''}`;
  const cached = getCached<any[]>(cacheKey);
  if (cached) {
    res.set('Cache-Control', 'private, max-age=15');
    return res.json(cached);
  }

  try {
    const defaultYear = await getDefaultAcademicYear();
    let selectedCategoryName = '';
    if (categoryId) {
      const cat = await prisma.category.findUnique({ where: { id: categoryId }, select: { name: true } });
      selectedCategoryName = cat?.name || '';
    }

    const eventConds: string[] = ['r.finalized = true', 'e.is_active = true', 's.department_code IS NOT NULL'];
    const eventParams: any[] = [];
    if (academicYear) {
      eventParams.push(defaultYear, academicYear);
      eventConds.push(`COALESCE(e.academic_year, $${eventParams.length - 1}) = $${eventParams.length}`);
    }
    if (eventId) {
      eventParams.push(eventId);
      eventConds.push(`e.id = $${eventParams.length}`);
    }
    if (categoryId) {
      eventParams.push(categoryId);
      eventConds.push(`e.category_id = $${eventParams.length}`);
    }

    const { rows: eventAgg } = await pool.query(
      `SELECT s.department_code,
              COALESCE(SUM(CASE WHEN c.name ~* '^Arts([[:space:]–-]|$)' THEN r.points_awarded ELSE 0 END), 0)::int AS arts_points,
              COALESCE(SUM(CASE WHEN (c.name ~* '^(Sports|Track & Field)([[:space:]–-]|$)' OR c.name ILIKE '%athletic%' OR c.name ILIKE '%track%' OR c.name ILIKE 'Badminton %') THEN r.points_awarded ELSE 0 END), 0)::int AS sports_event_points,
              COALESCE(SUM(CASE WHEN ${TRACK_CATEGORY_SQL} THEN r.points_awarded ELSE 0 END), 0)::int AS track_points,
              COALESCE(SUM(CASE WHEN NOT (c.name ~* '^Arts([[:space:]–-]|$)' OR c.name ~* '^(Sports|Track & Field)([[:space:]–-]|$)' OR c.name ILIKE '%athletic%' OR c.name ILIKE '%track%' OR c.name ILIKE 'Badminton %') THEN r.points_awarded ELSE 0 END), 0)::int AS other_points,
              COUNT(DISTINCT CASE WHEN r.position = 1 THEN r.id END)::int AS first_places,
              COUNT(DISTINCT CASE WHEN r.position = 2 THEN r.id END)::int AS second_places,
              COUNT(DISTINCT CASE WHEN r.position = 3 THEN r.id END)::int AS third_places
       FROM results r
       JOIN students s ON s.id = r.student_id
       JOIN events e ON e.id = r.event_id
       JOIN categories c ON c.id = e.category_id
       WHERE ${eventConds.join(' AND ')}
       GROUP BY s.department_code`,
      eventParams
    );
    const eventMap = new Map(eventAgg.map((r) => [r.department_code, r]));

    const includeTournaments =
      !eventId &&
      !/\b(boys|girls)\b/i.test(selectedCategoryName || '') &&
      (!selectedCategoryName ||
        /^Sports\b/i.test(selectedCategoryName) ||
        /athletic|track/i.test(selectedCategoryName));
    const tourneyMap = new Map<string, { tournament_points: number; tournament_wins: number; tournaments_played: number }>();
    if (includeTournaments) {
      const tConds: string[] = ["tr.status != 'cancelled'", "tt.status = 'registered'"];
      const tParams: any[] = [];
      if (academicYear) {
        tParams.push(defaultYear, academicYear);
        tConds.push(`COALESCE(tr.academic_year, $${tParams.length - 1}) = $${tParams.length}`);
      }
      const { rows: tAgg } = await pool.query(
        `SELECT st.department_code,
                COALESCE(SUM(tt.points), 0)::int AS tournament_points,
                COUNT(DISTINCT CASE WHEN tr.winner_team_id = st.id THEN tr.id END)::int AS tournament_wins,
                COUNT(DISTINCT tt.tournament_id)::int AS tournaments_played
         FROM tournament_teams tt
         JOIN tournaments tr ON tr.id = tt.tournament_id
         JOIN sports_teams st ON st.id = tt.team_id
         WHERE ${tConds.join(' AND ')}
         GROUP BY st.department_code`,
        tParams
      );
      for (const row of tAgg) tourneyMap.set(row.department_code, row);
    }

    const regConds: string[] = [
      "er.status IN ('registered','confirmed')",
      'e.is_active = true',
      's.department_code IS NOT NULL',
    ];
    const regParams: any[] = [];
    if (academicYear) {
      regParams.push(defaultYear, academicYear);
      regConds.push(`COALESCE(e.academic_year, $${regParams.length - 1}) = $${regParams.length}`);
    }
    if (eventId) {
      regParams.push(eventId);
      regConds.push(`e.id = $${regParams.length}`);
    }
    if (categoryId) {
      regParams.push(categoryId);
      regConds.push(`e.category_id = $${regParams.length}`);
    }

    const [partRes, studentRes, teamRes, deptsRes] = await Promise.all([
      pool.query(
        `SELECT s.department_code,
                COUNT(DISTINCT s.id)::int AS active_participants,
                COUNT(DISTINCT er.id)::int AS event_registrations
         FROM event_registrations er
         JOIN students s ON s.id = er.student_id
         JOIN events e ON e.id = er.event_id
         WHERE ${regConds.join(' AND ')}
         GROUP BY s.department_code`,
        regParams
      ),
      pool.query(
        `SELECT s.department_code, COUNT(s.id)::int AS student_count
         FROM students s
         JOIN users u ON u.id = s.user_id
         WHERE u.is_active = true AND s.department_code IS NOT NULL
         GROUP BY s.department_code`
      ),
      pool.query(
        `SELECT department_code, COUNT(DISTINCT id)::int AS team_count
         FROM sports_teams
         WHERE status = 'active'
         GROUP BY department_code`
      ),
      prisma.department.findMany({ where: { is_active: true }, orderBy: { id: 'asc' }, select: { code: true, name: true } }),
    ]);

    const partMap = new Map(partRes.rows.map((r) => [r.department_code, r]));
    const stuMap = new Map(studentRes.rows.map((r) => [r.department_code, Number(r.student_count)]));
    const teamMap = new Map(teamRes.rows.map((r) => [r.department_code, Number(r.team_count)]));
    const depts = deptsRes.length > 0 ? deptsRes : DEPARTMENTS;

    const rows = depts.map((dept) => {
      const ev = eventMap.get(dept.code) || {};
      const tr = tourneyMap.get(dept.code) || { tournament_points: 0, tournament_wins: 0, tournaments_played: 0 };
      const pt = partMap.get(dept.code) || { active_participants: 0, event_registrations: 0 };

      const artsPoints = Number(ev.arts_points || 0);
      const sportsEventPoints = Number(ev.sports_event_points || 0);
      const tournamentPoints = Number(tr.tournament_points || 0);
      const sportsPoints = sportsEventPoints + tournamentPoints;
      const otherPoints = Number(ev.other_points || 0);
      const totalPoints = artsPoints + sportsPoints + otherPoints;
      const medalsCount = Number(ev.first_places || 0) + Number(ev.second_places || 0) + Number(ev.third_places || 0);

      return {
        department_code: dept.code,
        department_name: dept.name,
        student_count: stuMap.get(dept.code) || 0,
        active_participants: Number(pt.active_participants || 0),
        event_registrations: Number(pt.event_registrations || 0),
        team_count: teamMap.get(dept.code) || 0,
        arts_points: artsPoints,
        sports_event_points: sportsEventPoints,
        track_points: Number(ev.track_points || 0),
        tournament_points: tournamentPoints,
        sports_points: sportsPoints,
        total_points: totalPoints,
        first_places: Number(ev.first_places || 0),
        second_places: Number(ev.second_places || 0),
        third_places: Number(ev.third_places || 0),
        medals_count: medalsCount,
        tournament_wins: Number(tr.tournament_wins || 0),
        achievements_count: medalsCount + Number(tr.tournament_wins || 0),
        participation_count: Number(pt.event_registrations || 0) + Number(teamMap.get(dept.code) || 0),
      };
    });

    rows.sort(
      (a, b) =>
        b.total_points - a.total_points ||
        b.achievements_count - a.achievements_count ||
        b.participation_count - a.participation_count ||
        a.department_code.localeCompare(b.department_code)
    );

    const tieSetting = await prisma.systemSetting.findUnique({ where: { key: 'competition_tie_rule' }, select: { value: true } });
    const ranked = rankByPoints(rows, normalizeCompetitionTieRule(tieSetting?.value));

    setCached(cacheKey, ranked, 30_000);
    res.set('Cache-Control', 'private, max-age=15');
    res.json(ranked);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/departments/:departmentCode', authenticateToken, async (req: any, res) => {
  const code = String(req.params.departmentCode || '').trim().toUpperCase();
  try {
    const dept =
      (await prisma.department.findUnique({ where: { code }, select: { code: true, name: true } })) ||
      DEPARTMENTS.find((d) => d.code === code);
    if (!dept) return res.status(404).json({ error: 'Department not found' });

    const academicYear = typeof req.query.academic_year === 'string' ? req.query.academic_year.trim() : '';
    const defaultYear = await getDefaultAcademicYear();

    const yearCond = academicYear ? ' AND COALESCE(e.academic_year, $2) = $3' : '';
    const summaryParams = academicYear ? [code, defaultYear, academicYear] : [code];

    const topStuJoinCond = academicYear ? 'AND COALESCE(e.academic_year, $1) = $2' : '';
    const topStuParams = academicYear ? [defaultYear, academicYear, code] : [code];
    const topStuWhereParam = academicYear ? '$3' : '$1';
    const teamYearCond = academicYear ? 'AND COALESCE(tr.academic_year, $2) = $3' : '';

    const [summaryRes, topRes, achRes, teamsRes] = await Promise.all([
      pool.query(
        `SELECT
          COALESCE(SUM(CASE WHEN c.name ~* '^Arts([[:space:]–-]|$)' THEN r.points_awarded ELSE 0 END), 0)::int AS arts_points,
          COALESCE(SUM(CASE WHEN (c.name ~* '^(Sports|Track & Field)([[:space:]–-]|$)' OR c.name ILIKE '%athletic%' OR c.name ILIKE '%track%' OR c.name ILIKE 'Badminton %') THEN r.points_awarded ELSE 0 END), 0)::int AS sports_event_points,
          COALESCE(SUM(CASE WHEN NOT (c.name ~* '^Arts([[:space:]–-]|$)' OR c.name ~* '^(Sports|Track & Field)([[:space:]–-]|$)' OR c.name ILIKE '%athletic%' OR c.name ILIKE '%track%' OR c.name ILIKE 'Badminton %') THEN r.points_awarded ELSE 0 END), 0)::int AS other_points,
          COUNT(DISTINCT CASE WHEN r.position = 1 THEN r.id END)::int AS first_places,
          COUNT(DISTINCT CASE WHEN r.position = 2 THEN r.id END)::int AS second_places,
          COUNT(DISTINCT CASE WHEN r.position = 3 THEN r.id END)::int AS third_places
         FROM results r
         JOIN students s ON s.id = r.student_id
         JOIN users u ON u.id = s.user_id
         JOIN events e ON e.id = r.event_id
         JOIN categories c ON c.id = e.category_id
         WHERE r.finalized = true AND u.is_active = true AND e.is_active = true AND s.department_code = $1 ${yearCond}`,
        summaryParams
      ),
      pool.query(
        `SELECT s.id AS student_id, s.name AS student_name, s.chest_number, s.semester,
                COALESCE(SUM(CASE WHEN e.id IS NOT NULL AND c.name ~* '^Arts([[:space:]–-]|$)' THEN r.points_awarded ELSE 0 END), 0)::int AS arts_points,
                COALESCE(SUM(CASE WHEN e.id IS NOT NULL AND (c.name ~* '^(Sports|Track & Field)([[:space:]–-]|$)' OR c.name ILIKE '%athletic%' OR c.name ILIKE '%track%' OR c.name ILIKE 'Badminton %') THEN r.points_awarded ELSE 0 END), 0)::int AS sports_points,
                COALESCE(SUM(CASE WHEN e.id IS NOT NULL THEN r.points_awarded ELSE 0 END), 0)::int AS total_points
         FROM students s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN results r ON r.student_id = s.id AND r.finalized = true
         LEFT JOIN events e ON e.id = r.event_id AND e.is_active = true ${topStuJoinCond}
         LEFT JOIN categories c ON c.id = e.category_id
         WHERE u.is_active = true AND s.department_code = ${topStuWhereParam}
         GROUP BY s.id, s.name, s.chest_number, s.semester
         ORDER BY total_points DESC, s.name ASC
         LIMIT 15`,
        topStuParams
      ),
      pool.query(
        `SELECT r.id, r.position, r.points_awarded, r.finalized_at,
                s.name AS student_name, s.chest_number,
                e.name AS event_name, c.name AS category_name
         FROM results r
         JOIN students s ON s.id = r.student_id
         JOIN users u ON u.id = s.user_id
         JOIN events e ON e.id = r.event_id
         JOIN categories c ON c.id = e.category_id
         WHERE r.finalized = true AND u.is_active = true AND e.is_active = true AND s.department_code = $1 AND r.position IN (1, 2, 3) ${yearCond}
         ORDER BY r.finalized_at DESC, r.position ASC
         LIMIT 30`,
        summaryParams
      ),
      pool.query(
        `SELECT t.id, t.name, t.sport, sc.name AS captain_name,
                (SELECT COUNT(*)::int FROM sports_team_members tm WHERE tm.team_id = t.id AND tm.status = 'accepted') AS member_count,
                COALESCE((
                  SELECT SUM(tt.points)::int
                  FROM tournament_teams tt
                  JOIN tournaments tr ON tr.id = tt.tournament_id
                  WHERE tt.team_id = t.id AND tt.status = 'registered' AND tr.status != 'cancelled' ${teamYearCond}
                ), 0) AS tournament_points,
                COALESCE((
                  SELECT SUM(tt.wins)::int
                  FROM tournament_teams tt
                  JOIN tournaments tr ON tr.id = tt.tournament_id
                  WHERE tt.team_id = t.id AND tt.status = 'registered' AND tr.status != 'cancelled' ${teamYearCond}
                ), 0) AS tournament_wins
         FROM sports_teams t
         JOIN students sc ON sc.id = t.captain_student_id
         WHERE t.department_code = $1 AND t.status = 'active'
         ORDER BY tournament_points DESC, t.sport ASC`,
        summaryParams
      ),
    ]);

    const summary = summaryRes.rows[0];
    const teams = teamsRes.rows;
    const tournamentPoints = teams.reduce((acc, t) => acc + Number(t.tournament_points || 0), 0);
    const artsPoints = Number(summary?.arts_points || 0);
    const sportsPoints = Number(summary?.sports_event_points || 0) + tournamentPoints;
    const otherPoints = Number(summary?.other_points || 0);

    res.json({
      department_code: dept.code,
      department_name: dept.name,
      arts_points: artsPoints,
      sports_event_points: Number(summary?.sports_event_points || 0),
      tournament_points: tournamentPoints,
      sports_points: sportsPoints,
      total_points: artsPoints + sportsPoints + otherPoints,
      first_places: Number(summary?.first_places || 0),
      second_places: Number(summary?.second_places || 0),
      third_places: Number(summary?.third_places || 0),
      topStudents: topRes.rows,
      achievements: achRes.rows,
      teams,
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/', authenticateToken, requireAdmin, async (req: any, res) => {
  const classCourse = req.query.department_code as string;
  const categoryId = req.query.category_id ? Number(req.query.category_id) : null;
  if (categoryId !== null && (!Number.isInteger(categoryId) || categoryId <= 0)) {
    return res.status(400).json({ error: 'Invalid category_id' });
  }

  try {
    const params: any[] = [];
    let where = 'WHERE 1=1';
    if (classCourse) {
      params.push(classCourse);
      where += ` AND s.department_code = $${params.length}`;
    }
    let eventCategoryFilter = '';
    if (categoryId !== null) {
      params.push(categoryId);
      eventCategoryFilter = ` AND e.category_id = $${params.length}`;
    }

    const { rows: results } = await pool.query(
      `SELECT s.id AS student_id, s.name AS student_name, s.chest_number,
              s.department_code AS class_course,
              COALESCE(SUM(CASE WHEN e.id IS NOT NULL AND c.name ~* '^Arts([[:space:]–-]|$)' THEN r.points_awarded ELSE 0 END), 0)::int AS arts_points,
              COALESCE(SUM(CASE WHEN e.id IS NOT NULL AND (c.name ~* '^Sports([[:space:]–-]|$)' OR c.name ILIKE 'Badminton %') THEN r.points_awarded ELSE 0 END), 0)::int AS sports_points,
              COALESCE(SUM(CASE WHEN e.id IS NOT NULL AND ${TRACK_CATEGORY_SQL} THEN r.points_awarded ELSE 0 END), 0)::int AS track_points,
              COALESCE(SUM(CASE WHEN e.id IS NOT NULL THEN r.points_awarded ELSE 0 END), 0)::int AS total_points
       FROM students s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN results r ON r.student_id = s.id AND r.finalized = true
       LEFT JOIN events e ON r.event_id = e.id AND e.is_active = true${eventCategoryFilter}
       LEFT JOIN categories c ON e.category_id = c.id
       ${where} AND u.is_active = true
       GROUP BY s.id, s.name, s.chest_number, s.department_code
       ORDER BY total_points DESC, s.name ASC`,
      params
    );

    const tieSetting = await prisma.systemSetting.findUnique({ where: { key: 'competition_tie_rule' }, select: { value: true } });
    const rankedResults = rankByPoints(results, normalizeCompetitionTieRule(tieSetting?.value));

    if (req.query.page !== undefined || req.query.limit !== undefined) {
      const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
      const limit = Math.max(1, Math.min(200, parseInt(String(req.query.limit || '50'), 10) || 50));
      const offset = (page - 1) * limit;
      return res.json({ data: rankedResults.slice(offset, offset + limit), total: results.length, page, limit });
    }

    res.json(rankedResults);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/leaderboard', authenticateToken, async (_req, res) => {
  try {
    const { rows: results } = await pool.query(
      `SELECT s.id AS student_id, s.name AS student_name, s.chest_number,
              s.department_code AS class_course,
              COALESCE(SUM(CASE WHEN c.name ~* '^Arts([[:space:]–-]|$)' THEN r.points_awarded ELSE 0 END), 0)::int AS arts_points,
              COALESCE(SUM(CASE WHEN c.name ~* '^Sports([[:space:]–-]|$)' OR c.name ILIKE 'Badminton %' THEN r.points_awarded ELSE 0 END), 0)::int AS sports_points,
              COALESCE(SUM(CASE WHEN ${TRACK_CATEGORY_SQL} THEN r.points_awarded ELSE 0 END), 0)::int AS track_points,
              COALESCE(SUM(r.points_awarded) FILTER (WHERE e.id IS NOT NULL), 0)::int AS total_points
       FROM students s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN results r ON r.student_id = s.id AND r.finalized = true
       LEFT JOIN events e ON r.event_id = e.id AND e.is_active = true
       LEFT JOIN categories c ON e.category_id = c.id
       WHERE u.is_active = true
       GROUP BY s.id, s.name, s.chest_number, s.department_code
       ORDER BY total_points DESC, s.name ASC
       LIMIT 10`
    );
    const tieSetting = await prisma.systemSetting.findUnique({ where: { key: 'competition_tie_rule' }, select: { value: true } });
    res.json(rankByPoints(results, normalizeCompetitionTieRule(tieSetting?.value)));
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/student/:studentId', authenticateToken, async (req: any, res) => {
  const targetStudentId = Number(req.params.studentId);
  if (!Number.isInteger(targetStudentId) || targetStudentId <= 0) {
    return res.status(400).json({ error: 'Invalid student ID' });
  }
  try {
    if (!['student', 'tutor', 'admin', 'superadmin', 'owner'].includes(req.user.role)) return res.status(403).json({ error: 'Forbidden' });
    if (req.user.role === 'student') {
      const student = await prisma.student.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true } });
      if (!student || student.id !== targetStudentId) return res.status(403).json({ error: 'Forbidden' });
    }
    if (req.user.role === 'tutor') {
      const target = await prisma.student.findUnique({ where: { id: targetStudentId }, select: { department_code: true } });
      if (!target || !req.user.departmentCode || target.department_code !== req.user.departmentCode) {
        return res.status(403).json({ error: 'You can only access students in your assigned department' });
      }
    }

    const [breakdownRes, eventsRes] = await Promise.all([
      pool.query(
        `SELECT c.name AS category_name, COALESCE(SUM(r.points_awarded), 0)::int AS total_points
         FROM results r
         JOIN events e ON r.event_id = e.id
         JOIN categories c ON e.category_id = c.id
         WHERE r.student_id = $1 AND r.finalized = true
         GROUP BY c.id, c.name`,
        [targetStudentId]
      ),
      pool.query(
        `SELECT e.name AS event_name, c.name AS category_name, r.points_awarded
         FROM results r
         JOIN events e ON r.event_id = e.id
         JOIN categories c ON e.category_id = c.id
         WHERE r.student_id = $1 AND r.finalized = true`,
        [targetStudentId]
      ),
    ]);

    res.json({ breakdown: breakdownRes.rows, events: eventsRes.rows });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

export default router;
