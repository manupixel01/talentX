import express from 'express';
import { pool, formatDateOnly, isRosterLockedError } from '../db/database';
import { authenticateToken, requireAdmin, requireStudentManager } from '../middleware/auth';
import { TRACK_CATEGORY_SQL } from '../lib/sportsRules';

const router = express.Router();

function sendRows(req: any, res: any, rows: any[]) {
  if (req.query.page !== undefined || req.query.limit !== undefined) {
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.max(1, Math.min(500, parseInt(String(req.query.limit || '50'), 10) || 50));
    const offset = (page - 1) * limit;
    return res.json({ data: rows.slice(offset, offset + limit), total: rows.length, page, limit });
  }
  return res.json(rows);
}

router.get('/students', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { rows: results } = await pool.query(
      `SELECT s.id, s.student_id, s.prn, s.name, s.chest_number, s.department_code AS class_course, s.semester,
              COALESCE(SUM(r.points_awarded), 0)::int AS total_points,
              COALESCE(er_counts.event_count, 0)::int AS event_count
       FROM students s
       LEFT JOIN results r ON r.student_id = s.id AND r.finalized = true
       LEFT JOIN (
         SELECT er.student_id, COUNT(*)::int AS event_count
         FROM event_registrations er
         JOIN events e ON e.id = er.event_id
         WHERE er.status NOT IN ('withdrawn', 'cancelled') AND e.is_active = true
         GROUP BY er.student_id
       ) er_counts ON er_counts.student_id = s.id
       GROUP BY s.id, s.student_id, s.prn, s.name, s.chest_number, s.department_code, s.semester, er_counts.event_count
       ORDER BY total_points DESC`
    );
    let rank = 1;
    results.forEach((r) => (r.rank = rank++));
    sendRows(req, res, results);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/events', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { rows: events } = await pool.query(
      `SELECT e.*,
              CASE WHEN e.results_finalized THEN 1 ELSE 0 END AS results_finalized,
              CASE WHEN e.is_active THEN 1 ELSE 0 END AS is_active,
              c.name AS category_name,
              COALESCE(ja_counts.judge_count, 0)::int AS judge_count,
              COALESCE(er_counts.participant_count, 0)::int AS participant_count
       FROM events e
       JOIN categories c ON e.category_id = c.id
       LEFT JOIN (
         SELECT event_id, COUNT(*)::int AS judge_count
         FROM judge_assignments
         GROUP BY event_id
       ) ja_counts ON ja_counts.event_id = e.id
       LEFT JOIN (
         SELECT event_id, COUNT(*)::int AS participant_count
         FROM event_registrations
         WHERE status IN ('registered','confirmed','pending_group')
         GROUP BY event_id
       ) er_counts ON er_counts.event_id = e.id`
    );
    sendRows(
      req,
      res,
      events.map((e) => ({
        ...e,
        date: formatDateOnly(e.date),
        registration_deadline: formatDateOnly(e.registration_deadline),
      }))
    );
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/results', authenticateToken, requireAdmin, async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT r.*, CASE WHEN r.finalized THEN 1 ELSE 0 END AS finalized,
              e.name AS event_name, s.name AS student_name, s.chest_number, s.department_code AS department
       FROM results r
       JOIN events e ON r.event_id = e.id
       JOIN students s ON r.student_id = s.id
       WHERE r.finalized = true
       ORDER BY e.name ASC, r.position ASC`
    );
    res.json(rows);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/points', authenticateToken, requireStudentManager, async (req: any, res) => {
  if (req.user.role === 'tutor' && !req.user.departmentCode) {
    return res.status(403).json({ error: 'Tutor department is not configured' });
  }
  const dept =
    req.user.role === 'tutor'
      ? req.user.departmentCode
      : typeof req.query.department === 'string'
        ? req.query.department.trim().toUpperCase()
        : '';

  try {
    const params: any[] = [];
    let where = 'WHERE u.is_active = true';
    if (dept) {
      params.push(dept);
      where += ` AND s.department_code = $${params.length}`;
    }

    const { rows: results } = await pool.query(
      `SELECT s.id AS student_id, s.name AS student_name, s.prn, s.chest_number,
              s.department_code AS class_course, s.department_name,
              COALESCE(SUM(CASE WHEN c.name ~* '^Arts([[:space:]–-]|$)' THEN r.points_awarded ELSE 0 END), 0)::int AS arts_points,
              COALESCE(SUM(CASE WHEN c.name ~* '^Sports([[:space:]–-]|$)' OR c.name ILIKE 'Badminton %' THEN r.points_awarded ELSE 0 END), 0)::int AS sports_points,
              COALESCE(SUM(CASE WHEN ${TRACK_CATEGORY_SQL} THEN r.points_awarded ELSE 0 END), 0)::int AS track_points,
              COALESCE(SUM(r.points_awarded) FILTER (WHERE e.id IS NOT NULL), 0)::int AS total_points
       FROM students s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN results r ON r.student_id = s.id AND r.finalized = true
       LEFT JOIN events e ON r.event_id = e.id AND e.is_active = true
       LEFT JOIN categories c ON e.category_id = c.id
       ${where}
       GROUP BY s.id, s.name, s.prn, s.chest_number, s.department_code, s.department_name
       ORDER BY total_points DESC, s.name ASC`,
      params
    );
    let currentRank = 0;
    let lastPts: number | null = null;
    results.forEach((r, idx) => {
      if (lastPts === null || r.total_points !== lastPts) {
        currentRank = idx + 1;
        lastPts = r.total_points;
      }
      r.rank = currentRank;
    });
    res.json(results);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/certificates', authenticateToken, requireAdmin, async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT c.*, CASE WHEN c.is_printed THEN 1 ELSE 0 END AS is_printed,
              s.name AS student_name, s.chest_number, e.name AS event_name
       FROM certificates c
       JOIN students s ON c.student_id = s.id
       JOIN events e ON c.event_id = e.id`
    );
    res.json(rows);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/judges', authenticateToken, requireAdmin, async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT j.id, j.name, j.email, j.phone,
              CASE WHEN j.is_active THEN 1 ELSE 0 END AS is_active,
              (SELECT COUNT(*)::int FROM judge_assignments ja WHERE ja.judge_id = j.id) AS assigned_events_count
       FROM judges j`
    );
    res.json(rows);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/department-participation', authenticateToken, requireStudentManager, async (req: any, res) => {
  if (req.user.role === 'tutor' && !req.user.departmentCode) {
    return res.status(403).json({ error: 'Tutor department is not configured' });
  }
  const dept = req.user.role === 'tutor' ? req.user.departmentCode : '';
  try {
    const params: any[] = [];
    const deptFilter = dept ? (params.push(dept), `AND s.department_code = $${params.length}`) : '';
    const { rows } = await pool.query(
      `SELECT s.department_code,
              COALESCE(MAX(s.department_name), s.department_code) AS department_name,
              COUNT(DISTINCT s.id)::int AS total_students,
              COUNT(DISTINCT CASE WHEN er.status IN ('registered','confirmed') AND e.is_active = true THEN er.student_id END)::int AS active_event_participants,
              COUNT(DISTINCT CASE WHEN er.status IN ('registered','confirmed') AND e.is_active = true THEN er.id END)::int AS approved_registrations,
              (SELECT COUNT(*)::int FROM sports_teams st WHERE st.department_code = s.department_code AND st.status = 'active') AS sports_teams,
              (SELECT COUNT(DISTINCT tm.student_id)::int FROM sports_team_members tm JOIN sports_teams st2 ON st2.id = tm.team_id WHERE st2.department_code = s.department_code AND st2.status = 'active' AND tm.status = 'accepted') AS team_players,
              COALESCE((SELECT SUM(r.points_awarded)::int FROM results r JOIN students s4 ON s4.id = r.student_id JOIN events e4 ON e4.id = r.event_id WHERE s4.department_code = s.department_code AND r.finalized = true AND e4.is_active = true), 0) AS total_points
       FROM students s
       LEFT JOIN event_registrations er ON er.student_id = s.id
       LEFT JOIN events e ON e.id = er.event_id
       WHERE s.department_code IS NOT NULL ${deptFilter}
       GROUP BY s.department_code
       ORDER BY total_points DESC, approved_registrations DESC`,
      params
    );
    res.json(rows);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/team-stats', authenticateToken, requireStudentManager, async (req: any, res) => {
  if (req.user.role === 'tutor' && !req.user.departmentCode) {
    return res.status(403).json({ error: 'Tutor department is not configured' });
  }
  const dept =
    req.user.role === 'tutor'
      ? req.user.departmentCode
      : typeof req.query.department === 'string'
        ? req.query.department.trim().toUpperCase()
        : '';
  try {
    const params: any[] = [];
    let where = "WHERE t.status = 'active'";
    if (dept) {
      params.push(dept);
      where += ` AND t.department_code = $${params.length}`;
    }

    const { rows } = await pool.query(
      `SELECT t.id, t.name AS team_name, t.sport, t.department_code, t.department_name,
              sc.name AS captain_name, sc.prn AS captain_prn, t.max_members,
              COUNT(DISTINCT CASE WHEN tm.status = 'accepted' THEN tm.id END)::int AS accepted_members,
              COUNT(DISTINCT CASE WHEN tm.status = 'pending' THEN tm.id END)::int AS pending_invites,
              (SELECT COUNT(*)::int FROM tournament_teams tt WHERE tt.team_id = t.id AND tt.status = 'registered') AS tournaments_entered,
              COALESCE((SELECT SUM(tt.wins)::int FROM tournament_teams tt WHERE tt.team_id = t.id), 0) AS tournament_wins
       FROM sports_teams t
       JOIN students sc ON sc.id = t.captain_student_id
       LEFT JOIN sports_team_members tm ON tm.team_id = t.id
       ${where}
       GROUP BY t.id, t.name, t.sport, t.department_code, t.department_name, sc.name, sc.prn, t.max_members
       ORDER BY t.sport ASC, t.department_code ASC, t.name ASC`,
      params
    );
    res.json(rows);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/tournament-results', authenticateToken, requireStudentManager, async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT tr.id, tr.name AS tournament_name, tr.sport, tr.format, tr.status,
              tr.start_date, tr.end_date, tr.venue,
              (SELECT COUNT(*)::int FROM tournament_teams tt WHERE tt.tournament_id = tr.id AND tt.status = 'registered') AS registered_teams,
              (SELECT COUNT(*)::int FROM tournament_matches tm WHERE tm.tournament_id = tr.id AND tm.status = 'completed') AS completed_matches,
              (SELECT COUNT(*)::int FROM tournament_matches tm WHERE tm.tournament_id = tr.id AND tm.status != 'bye') AS total_matches,
              w.name AS winner_team, w.department_code AS winner_department,
              ru.name AS runner_up_team, ru.department_code AS runner_up_department
       FROM tournaments tr
       LEFT JOIN sports_teams w ON w.id = tr.winner_team_id
       LEFT JOIN sports_teams ru ON ru.id = tr.runner_up_team_id
       WHERE tr.status != 'cancelled'
       ORDER BY tr.created_at DESC`
    );
    res.json(rows.map((r) => ({ ...r, start_date: formatDateOnly(r.start_date), end_date: formatDateOnly(r.end_date) })));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/student-performance', authenticateToken, requireStudentManager, async (req: any, res) => {
  if (req.user.role === 'tutor' && !req.user.departmentCode) {
    return res.status(403).json({ error: 'Tutor department is not configured' });
  }
  const dept =
    req.user.role === 'tutor'
      ? req.user.departmentCode
      : typeof req.query.department === 'string'
        ? req.query.department.trim().toUpperCase()
        : '';
  try {
    const params: any[] = [];
    let where = 'WHERE u.is_active = true';
    if (dept) {
      params.push(dept);
      where += ` AND s.department_code = $${params.length}`;
    }

    const { rows } = await pool.query(
      `SELECT s.id, s.student_id, s.prn, s.name, s.chest_number, s.department_code, s.semester,
              COUNT(DISTINCT CASE WHEN er.status IN ('registered','confirmed') THEN er.event_id END)::int AS events_participated,
              COUNT(DISTINCT CASE WHEN r.position = 1 AND r.finalized = true THEN r.id END)::int AS first_places,
              COUNT(DISTINCT CASE WHEN r.position = 2 AND r.finalized = true THEN r.id END)::int AS second_places,
              COUNT(DISTINCT CASE WHEN r.position = 3 AND r.finalized = true THEN r.id END)::int AS third_places,
              COALESCE(res_sum.total_points, 0)::int AS total_points,
              COALESCE(cert_cnt.certificates_count, 0)::int AS certificates_count,
              COALESCE(team_cnt.active_teams, 0)::int AS active_teams
       FROM students s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN event_registrations er ON er.student_id = s.id
       LEFT JOIN results r ON r.student_id = s.id
       LEFT JOIN (
         SELECT student_id, SUM(points_awarded)::int AS total_points
         FROM results WHERE finalized = true
         GROUP BY student_id
       ) res_sum ON res_sum.student_id = s.id
       LEFT JOIN (
         SELECT student_id, COUNT(*)::int AS certificates_count
         FROM certificates
         GROUP BY student_id
       ) cert_cnt ON cert_cnt.student_id = s.id
       LEFT JOIN (
         SELECT tm.student_id, COUNT(*)::int AS active_teams
         FROM sports_team_members tm
         JOIN sports_teams st ON st.id = tm.team_id
         WHERE tm.status = 'accepted' AND st.status = 'active'
         GROUP BY tm.student_id
       ) team_cnt ON team_cnt.student_id = s.id
       ${where}
       GROUP BY s.id, s.student_id, s.prn, s.name, s.chest_number, s.department_code, s.semester,
                res_sum.total_points, cert_cnt.certificates_count, team_cnt.active_teams
       ORDER BY total_points DESC, events_participated DESC, s.name ASC`,
      params
    );
    sendRows(req, res, rows);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
