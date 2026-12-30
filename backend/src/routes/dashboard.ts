import express from 'express';
import { prisma, pool, formatDateOnly, isRosterLockedError } from '../db/database';
import { authenticateToken, requireAdmin, requireStudent } from '../middleware/auth';
import { DEPARTMENTS } from '../lib/studentLogic';
import analyticsRouter from './analytics';
import { TRACK_CATEGORY_SQL } from '../lib/sportsRules';
import { getCached, setCached } from '../lib/cache';

const router = express.Router();
router.use('/admin-analytics', analyticsRouter);

type RequestCounts = { total: number; pending: number; approved: number; rejected: number };
type DashboardCounts = { studentAccountRequests: number; withdrawalRequests: number; total: number;
  studentApprovals: RequestCounts; eventWithdrawals: RequestCounts };

router.get('/pending-counts', authenticateToken, requireAdmin, async (_req, res) => {
  const cacheKey = 'dashboard:pending-counts';
  const cached = getCached<DashboardCounts>(cacheKey);
  if (cached) return res.json(cached);
  try {
    const [students, withdrawals] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE u.approval_status = 'pending')::int AS pending,
        COUNT(*) FILTER (WHERE u.approval_status = 'approved')::int AS approved,
        COUNT(*) FILTER (WHERE u.approval_status = 'rejected')::int AS rejected
        FROM users u JOIN students s ON s.user_id = u.id WHERE u.role = 'student'
          AND (u.student_approval_requested_at IS NOT NULL OR u.approval_status IN ('pending', 'rejected'))`),
      pool.query(`SELECT COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
        COUNT(*) FILTER (WHERE status = 'approved')::int AS approved,
        COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected FROM withdrawal_requests`),
    ]);
    const studentApprovals: RequestCounts = students.rows[0];
    const eventWithdrawals: RequestCounts = withdrawals.rows[0];
    res.json(setCached(cacheKey, {
      studentAccountRequests: studentApprovals.pending, withdrawalRequests: eventWithdrawals.pending,
      total: studentApprovals.pending + eventWithdrawals.pending, studentApprovals, eventWithdrawals,
    }, 5000));
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

router.get('/', authenticateToken, async (req: any, res) => {
  try {
    if (req.user.role === 'admin' || req.user.role === 'superadmin' || req.user.role === 'owner') {
      const [
        entityRes,
        deptCount,
        eventAggRes,
        tourneyAggRes,
        recentActivityRes,
        topStudentsRes,
        eventsByCategoryRes,
        recentRegsRes,
        studentsByDeptRes,
        studentsBySemRes,
        deptPartRes,
        teamStatsRes,
        standingsRes,
      ] = await Promise.all([
        pool.query(`
          SELECT
            (SELECT COUNT(*)::int FROM students s JOIN users u ON u.id = s.user_id WHERE u.is_active = true) AS "totalStudents",
            (SELECT COUNT(*)::int FROM admins a JOIN users u ON u.id = a.user_id WHERE u.role <> 'owner') AS "totalAdmins",
            (SELECT COUNT(*)::int FROM judges WHERE is_active = true) AS "totalJudges",
            (SELECT COUNT(*)::int FROM certificates WHERE status = 'valid') AS "certificatesIssued",
            (SELECT COUNT(*)::int FROM sports_teams WHERE status = 'active') AS "totalTeams",
            (SELECT COUNT(*)::int FROM sports_team_members tm JOIN sports_teams t ON t.id = tm.team_id WHERE t.status = 'active' AND tm.status = 'accepted') AS "totalTeamMembers"
        `),
        prisma.department.count({ where: { is_active: true } }),
        pool.query(`
          SELECT
            COUNT(*)::int AS "totalEvents",
            COALESCE(SUM(CASE WHEN c.name ~* '^Arts([[:space:]–-]|$)' THEN 1 ELSE 0 END), 0)::int AS "artEvents",
            COALESCE(SUM(CASE WHEN c.name ~* '^Sports([[:space:]–-]|$)' OR c.name ILIKE 'Badminton %' THEN 1 ELSE 0 END), 0)::int AS "sportsEvents",
            COALESCE(SUM(CASE WHEN ${TRACK_CATEGORY_SQL} THEN 1 ELSE 0 END), 0)::int AS "trackEvents",
            COALESCE(SUM(CASE WHEN e.status = 'upcoming' THEN 1 ELSE 0 END), 0)::int AS "upcomingEvents",
            COALESCE(SUM(CASE WHEN e.status = 'completed' THEN 1 ELSE 0 END), 0)::int AS "completedEvents"
          FROM events e
          JOIN categories c ON e.category_id = c.id
          WHERE e.is_active = true
        `),
        pool.query(`
          SELECT
            COUNT(*)::int AS "totalTournaments",
            COALESCE(SUM(CASE WHEN status = 'ongoing' THEN 1 ELSE 0 END), 0)::int AS "ongoingTournaments",
            COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0)::int AS "completedTournaments"
          FROM tournaments
          WHERE status != 'cancelled'
        `),
        pool.query(`
          SELECT a.*, ${
            req.user.role === 'owner'
              ? 'u.username'
              : `CASE WHEN u.role = 'owner' THEN '[OWNER]' ELSE u.username END AS username`
          }
          FROM audit_logs a
          LEFT JOIN users u ON a.user_id = u.id
          ORDER BY a.created_at DESC
          LIMIT 10
        `),
        pool.query(`
          SELECT s.id AS student_id, s.name AS student_name, s.chest_number, s.department_code,
                 COALESCE(SUM(r.points_awarded), 0)::int AS total_points
          FROM students s
          JOIN users u ON u.id = s.user_id
          LEFT JOIN results r ON r.student_id = s.id AND r.finalized = true
          WHERE u.is_active = true
          GROUP BY s.id, s.name, s.chest_number, s.department_code
          ORDER BY total_points DESC, s.name ASC
          LIMIT 5
        `),
        pool.query(`
          SELECT c.name, COUNT(e.id)::int AS count
          FROM categories c
          LEFT JOIN events e ON e.category_id = c.id AND e.is_active = true
          WHERE c.is_active = true
          GROUP BY c.id, c.name
        `),
        pool.query(`
          SELECT er.*, s.name AS student_name, e.name AS event_name
          FROM event_registrations er
          JOIN students s ON er.student_id = s.id
          JOIN events e ON er.event_id = e.id
          ORDER BY er.registered_at DESC
          LIMIT 5
        `),
        pool.query(`
          SELECT department_code AS name, COUNT(id)::int AS count
          FROM students
          WHERE department_code IS NOT NULL
          GROUP BY department_code
        `),
        pool.query(`
          SELECT 'Semester ' || semester AS name, COUNT(id)::int AS count
          FROM students
          GROUP BY semester
        `),
        pool.query(`
          SELECT s.department_code,
                 COALESCE(MAX(s.department_name), s.department_code) AS department_name,
                 COUNT(DISTINCT s.id)::int AS student_count,
                 COUNT(DISTINCT CASE WHEN er.status IN ('registered','confirmed') THEN er.id END)::int AS approved_registrations,
                 COALESCE(tc.team_count, 0)::int AS team_count,
                 COALESCE(dp.total_points, 0)::int AS total_points
          FROM students s
          LEFT JOIN event_registrations er ON er.student_id = s.id
          LEFT JOIN (
            SELECT department_code, COUNT(*)::int AS team_count
            FROM sports_teams
            WHERE status = 'active'
            GROUP BY department_code
          ) tc ON tc.department_code = s.department_code
          LEFT JOIN (
            SELECT s2.department_code, SUM(r.points_awarded)::int AS total_points
            FROM results r
            JOIN students s2 ON s2.id = r.student_id
            WHERE r.finalized = true
            GROUP BY s2.department_code
          ) dp ON dp.department_code = s.department_code
          WHERE s.department_code IS NOT NULL
          GROUP BY s.department_code, tc.team_count, dp.total_points
          ORDER BY approved_registrations DESC, total_points DESC
        `),
        pool.query(`
          SELECT t.sport,
                 COUNT(DISTINCT t.id)::int AS team_count,
                 COUNT(DISTINCT CASE WHEN tm.status = 'accepted' THEN tm.id END)::int AS member_count
          FROM sports_teams t
          LEFT JOIN sports_team_members tm ON tm.team_id = t.id
          WHERE t.status = 'active'
          GROUP BY t.sport
          ORDER BY team_count DESC, t.sport ASC
        `),
        pool.query(`
          SELECT t.id AS tournament_id, t.name AS tournament_name, t.sport, t.format, t.status,
                 st.name AS team_name, st.department_code,
                 tt.matches_played, tt.wins, tt.draws, tt.losses, tt.points,
                 (tt.goals_for - tt.goals_against)::int AS goal_difference
          FROM tournament_teams tt
          JOIN tournaments t ON t.id = tt.tournament_id
          JOIN sports_teams st ON st.id = tt.team_id
          WHERE t.status IN ('ongoing', 'completed') AND tt.status = 'registered'
          ORDER BY t.id DESC, tt.points DESC, goal_difference DESC, tt.wins DESC
          LIMIT 12
        `),
      ]);

      const entityCounts = entityRes.rows[0];
      const eventAgg = eventAggRes.rows[0];
      const tourneyAgg = tourneyAggRes.rows[0];
      const topStudents = topStudentsRes.rows.map((row, idx) => ({ ...row, rank: idx + 1 }));

      return res.json({
        totalStudents: entityCounts.totalStudents,
        totalDepartments: deptCount || DEPARTMENTS.length,
        totalAdmins: entityCounts.totalAdmins,
        totalJudges: entityCounts.totalJudges,
        totalEvents: eventAgg.totalEvents,
        artEvents: eventAgg.artEvents,
        sportsEvents: eventAgg.sportsEvents,
        trackEvents: eventAgg.trackEvents,
        upcomingEvents: eventAgg.upcomingEvents,
        completedEvents: eventAgg.completedEvents,
        certificatesIssued: entityCounts.certificatesIssued,
        totalTournaments: tourneyAgg.totalTournaments,
        ongoingTournaments: tourneyAgg.ongoingTournaments,
        completedTournaments: tourneyAgg.completedTournaments,
        totalTeams: entityCounts.totalTeams,
        totalTeamMembers: entityCounts.totalTeamMembers,
        recentActivity: recentActivityRes.rows,
        topStudents,
        eventsByCategory: eventsByCategoryRes.rows,
        recentRegistrations: recentRegsRes.rows,
        studentsByDepartment: studentsByDeptRes.rows,
        studentsBySemester: studentsBySemRes.rows,
        departmentParticipation: deptPartRes.rows,
        teamStats: teamStatsRes.rows,
        tournamentStandings: standingsRes.rows,
      });
    }

    if (req.user.role === 'tutor') {
      const deptCode = req.user.departmentCode;
      if (!deptCode) return res.status(403).json({ error: 'Tutor department is not configured' });

      const [
        totalStudents,
        pendingStudentApprovals,
        deptRegsRes,
        deptPointsRes,
        deptTeamsRes,
        deptTourneysRes,
        partStudentsRes,
      ] = await Promise.all([
        prisma.student.count({ where: { department_code: deptCode } }),
        prisma.user.count({
          where: { role: 'student', approval_status: 'pending', student: { department_code: deptCode } },
        }),
        pool.query(
          `SELECT COUNT(*)::int AS c
           FROM event_registrations er
           JOIN students s ON s.id = er.student_id
           WHERE s.department_code = $1 AND er.status IN ('registered','confirmed')`,
          [deptCode]
        ),
        pool.query(
          `SELECT COALESCE(SUM(r.points_awarded), 0)::int AS c
           FROM results r
           JOIN students s ON s.id = r.student_id
           WHERE s.department_code = $1 AND r.finalized = true`,
          [deptCode]
        ),
        pool.query(
          `SELECT t.*, sc.name AS captain_name, sc.prn AS captain_prn,
                  (SELECT COUNT(*)::int FROM sports_team_members tm WHERE tm.team_id = t.id AND tm.status = 'accepted') AS member_count,
                  (SELECT COUNT(*)::int FROM sports_team_members tm WHERE tm.team_id = t.id AND tm.status = 'pending') AS pending_count
           FROM sports_teams t
           JOIN students sc ON sc.id = t.captain_student_id
           WHERE t.department_code = $1 AND t.status = 'active'
           ORDER BY t.created_at DESC`,
          [deptCode]
        ),
        pool.query(
          `SELECT DISTINCT tr.id, tr.name, tr.sport, tr.format, tr.status, tr.created_at,
                  st.name AS team_name, tt.matches_played, tt.wins, tt.draws, tt.losses, tt.points
           FROM tournament_teams tt
           JOIN tournaments tr ON tr.id = tt.tournament_id
           JOIN sports_teams st ON st.id = tt.team_id
           WHERE st.department_code = $1 AND tt.status = 'registered' AND tr.status != 'cancelled'
           ORDER BY tr.created_at DESC`,
          [deptCode]
        ),
        pool.query(
          `SELECT s.id, s.name, s.prn, s.chest_number, s.semester,
                  COUNT(DISTINCT CASE WHEN er.status IN ('registered','confirmed') THEN er.id END)::int AS events_count,
                  COALESCE((SELECT SUM(r.points_awarded)::int FROM results r WHERE r.student_id = s.id AND r.finalized = true), 0) AS total_points
           FROM students s
           LEFT JOIN event_registrations er ON er.student_id = s.id
           WHERE s.department_code = $1
           GROUP BY s.id, s.name, s.prn, s.chest_number, s.semester
           ORDER BY total_points DESC, events_count DESC, s.name ASC
           LIMIT 10`,
          [deptCode]
        ),
      ]);

      return res.json({
        departmentCode: deptCode,
        departmentName: req.user.departmentName,
        totalStudents,
        pendingStudentApprovals,
        departmentRegistrations: Number(deptRegsRes.rows[0]?.c || 0),
        departmentPoints: Number(deptPointsRes.rows[0]?.c || 0),
        departmentTeams: deptTeamsRes.rows,
        departmentTournaments: deptTourneysRes.rows,
        participatingStudents: partStudentsRes.rows,
      });
    }

    if (req.user.role === 'judge') {
      const judge = await prisma.judge.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true } });
      if (!judge) return res.status(404).json({ error: 'Judge not found' });

      const [assignedRes, pendingRes, submittedRes, matchesRes] = await Promise.all([
        pool.query(
          `SELECT e.*, c.name AS category_name,
                  CASE WHEN e.results_finalized THEN 1 ELSE 0 END AS results_finalized,
                  CASE WHEN e.is_active THEN 1 ELSE 0 END AS is_active,
                  (SELECT COUNT(*)::int FROM event_registrations er WHERE er.event_id = e.id AND er.status IN ('registered','confirmed')) AS participant_count,
                  CASE WHEN EXISTS(SELECT 1 FROM scores s WHERE s.event_id = e.id AND s.judge_id = ja.judge_id AND s.submitted = true) THEN 1 ELSE 0 END AS is_submitted
           FROM judge_assignments ja
           JOIN events e ON ja.event_id = e.id
           JOIN categories c ON c.id = e.category_id
           WHERE ja.judge_id = $1 AND e.is_active = true
           ORDER BY COALESCE(e.date, DATE '9999-12-31') ASC`,
          [judge.id]
        ),
        pool.query(
          `SELECT COUNT(DISTINCT e.id)::int AS c
           FROM judge_assignments ja
           JOIN events e ON ja.event_id = e.id
           WHERE ja.judge_id = $1 AND e.is_active = true AND e.results_finalized = false AND e.status != 'cancelled'
             AND NOT EXISTS (SELECT 1 FROM scores s WHERE s.event_id = e.id AND s.judge_id = ja.judge_id AND s.submitted = true)`,
          [judge.id]
        ),
        pool.query(
          'SELECT COUNT(DISTINCT event_id)::int AS c FROM scores WHERE judge_id = $1 AND submitted = true',
          [judge.id]
        ),
        pool.query(
          `SELECT tm.*, CASE WHEN tm.is_draw THEN 1 ELSE 0 END AS is_draw,
                  t.name AS tournament_name, t.sport, t.format,
                  ta.name AS team_a_name, tb.name AS team_b_name, tw.name AS winner_name
           FROM tournament_matches tm
           JOIN tournaments t ON t.id = tm.tournament_id
           LEFT JOIN sports_teams ta ON ta.id = tm.team_a_id
           LEFT JOIN sports_teams tb ON tb.id = tm.team_b_id
           LEFT JOIN sports_teams tw ON tw.id = tm.winner_team_id
           WHERE tm.official_id = $1 AND t.status != 'cancelled' AND tm.status != 'bye'
           ORDER BY COALESCE(tm.match_date, DATE '9999-12-31') ASC, COALESCE(tm.match_time, '23:59') ASC`,
          [judge.id]
        ),
      ]);

      const assignedEvents = assignedRes.rows.map((e) => ({ ...e, date: formatDateOnly(e.date) }));
      const upcomingEvents = assignedEvents.filter((e: any) => e.status === 'upcoming' || e.status === 'ongoing');
      const assignedMatches = matchesRes.rows.map((m) => ({ ...m, match_date: formatDateOnly(m.match_date) }));

      return res.json({
        totalEvents: assignedEvents.length,
        assignedEvents,
        upcomingEvents,
        pendingScores: Number(pendingRes.rows[0]?.c || 0),
        submittedCount: Number(submittedRes.rows[0]?.c || 0),
        assignedMatches,
      });
    }

    if (req.user.role === 'student') {
      const { rows: stuRows } = await pool.query(
        `SELECT s.*,
                COALESCE((SELECT SUM(points_awarded)::int FROM results WHERE student_id = s.id AND finalized = true), 0) AS total_points
         FROM students s
         WHERE s.user_id = $1`,
        [req.user.id]
      );
      const student = stuRows[0];
      if (!student) return res.status(404).json({ error: 'Student not found' });
      student.date_of_birth = formatDateOnly(student.date_of_birth);

      const [
        regCount,
        regSummaryRes,
        upcomingEventsRes,
        resultsRes,
        certificatesCount,
        allRanksRes,
        myTeamsRes,
        pendingInvitesRes,
        upcomingMatchesRes,
        personalActivityRes,
      ] = await Promise.all([
        prisma.eventRegistration.count({
          where: {
            student_id: student.id,
            status: { in: ['registered', 'confirmed', 'pending_group'] },
          },
        }),
        pool.query(
          `SELECT
             COUNT(CASE WHEN status IN ('registered','confirmed') THEN 1 END)::int AS approved,
             0::int AS pending,
             0::int AS rejected,
             COUNT(*)::int AS total
           FROM event_registrations
           WHERE student_id = $1`,
          [student.id]
        ),
        pool.query(
          `SELECT e.*, CASE WHEN e.results_finalized THEN 1 ELSE 0 END AS results_finalized,
                  er.approval_status, er.status AS registration_status, c.name AS category_name
           FROM event_registrations er
           JOIN events e ON er.event_id = e.id
           JOIN categories c ON c.id = e.category_id
           WHERE er.student_id = $1 AND e.status IN ('upcoming','ongoing')
             AND er.status IN ('registered','confirmed','pending_group','withdrawal_pending')
           ORDER BY COALESCE(e.date, DATE '9999-12-31') ASC`,
          [student.id]
        ),
        pool.query(
          `SELECT r.*, CASE WHEN r.finalized THEN 1 ELSE 0 END AS finalized,
                  e.name AS event_name, c.name AS category_name
           FROM results r
           JOIN events e ON r.event_id = e.id
           JOIN categories c ON c.id = e.category_id
           WHERE r.student_id = $1 AND r.finalized = true
           ORDER BY r.finalized_at DESC
           LIMIT 5`,
          [student.id]
        ),
        prisma.certificate.count({ where: { student_id: student.id, status: 'valid' } }),
        pool.query('SELECT student_id FROM results WHERE finalized = true GROUP BY student_id ORDER BY SUM(points_awarded) DESC'),
        pool.query(
          `SELECT t.id, t.name, t.sport, t.department_code, tm.role AS my_role,
                  sc.name AS captain_name,
                  (SELECT COUNT(*)::int FROM sports_team_members m2 WHERE m2.team_id = t.id AND m2.status = 'accepted') AS member_count
           FROM sports_team_members tm
           JOIN sports_teams t ON t.id = tm.team_id
           JOIN students sc ON sc.id = t.captain_student_id
           WHERE tm.student_id = $1 AND tm.status = 'accepted' AND t.status = 'active'
           ORDER BY t.created_at DESC`,
          [student.id]
        ),
        pool.query(
          `SELECT tm.id, t.id AS team_id, t.name AS team_name, t.sport, t.department_code,
                  sc.name AS captain_name, tm.invited_at
           FROM sports_team_members tm
           JOIN sports_teams t ON t.id = tm.team_id
           JOIN students sc ON sc.id = t.captain_student_id
           WHERE tm.student_id = $1 AND tm.status = 'pending' AND t.status = 'active'
           ORDER BY tm.invited_at DESC`,
          [student.id]
        ),
        pool.query(
          `SELECT tm.id, tm.round_name, tm.match_date, tm.match_time, tm.venue, tm.status,
                  t.id AS tournament_id, t.name AS tournament_name, t.sport,
                  ta.name AS team_a_name, tb.name AS team_b_name, st.name AS my_team_name
           FROM sports_team_members stm
           JOIN sports_teams st ON st.id = stm.team_id
           JOIN tournament_matches tm ON (tm.team_a_id = st.id OR tm.team_b_id = st.id)
           JOIN tournaments t ON t.id = tm.tournament_id
           LEFT JOIN sports_teams ta ON ta.id = tm.team_a_id
           LEFT JOIN sports_teams tb ON tb.id = tm.team_b_id
           WHERE stm.student_id = $1 AND stm.status = 'accepted' AND st.status = 'active'
             AND t.status != 'cancelled' AND tm.status IN ('scheduled', 'live')
           ORDER BY COALESCE(tm.match_date, DATE '9999-12-31') ASC, COALESCE(tm.match_time, '23:59') ASC
           LIMIT 8`,
          [student.id]
        ),
        pool.query(
          `SELECT * FROM (
             SELECT 'registration' AS kind, e.name AS title, er.status AS detail, er.registered_at AS timestamp
             FROM event_registrations er JOIN events e ON e.id = er.event_id WHERE er.student_id = $1
             UNION ALL
             SELECT 'team' AS kind, st.name || ' (' || st.sport || ')' AS title, stm.status AS detail, COALESCE(stm.responded_at, stm.invited_at) AS timestamp
             FROM sports_team_members stm JOIN sports_teams st ON st.id = stm.team_id WHERE stm.student_id = $1
           ) AS activity
           ORDER BY timestamp DESC
           LIMIT 10`,
          [student.id]
        ),
      ]);

      const rankIdx = allRanksRes.rows.findIndex((r) => r.student_id === student.id);
      const rank = rankIdx !== -1 ? rankIdx + 1 : 0;

      return res.json({
        profile: student,
        registeredEventsCount: regCount,
        registrationsSummary: regSummaryRes.rows[0],
        upcomingEvents: upcomingEventsRes.rows.map((e) => ({ ...e, date: formatDateOnly(e.date) })),
        upcomingMatches: upcomingMatchesRes.rows.map((m) => ({ ...m, match_date: formatDateOnly(m.match_date) })),
        myTeams: myTeamsRes.rows,
        pendingTeamInvitations: pendingInvitesRes.rows,
        results: resultsRes.rows,
        totalPoints: student.total_points,
        rank,
        certificatesCount,
        personalActivity: personalActivityRes.rows,
      });
    }

    res.status(400).json({ error: 'Invalid role' });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/student-timeline', authenticateToken, requireStudent, async (req: any, res) => {
  const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(req.query.limit as string, 10) || 10));
  const offset = (page - 1) * limit;

  try {
    const student = await prisma.student.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true } });
    if (!student) return res.status(404).json({ error: 'Student not found' });

    const unionSql = `
      SELECT 'reg-' || er.id AS id, 'registration' AS kind,
             'Registered for ' || e.name AS title,
             c.name || ' event registration (' || er.status || ')' AS description,
             er.registered_at AS timestamp
      FROM event_registrations er
      JOIN events e ON e.id = er.event_id
      JOIN categories c ON c.id = e.category_id
      WHERE er.student_id = $1

      UNION ALL

      SELECT 'team-inv-' || stm.id AS id, 'team_invitation' AS kind,
             'Invited to ' || st.name AS title,
             st.sport || ' (' || st.department_code || ') team invitation' AS description,
             stm.invited_at AS timestamp
      FROM sports_team_members stm
      JOIN sports_teams st ON st.id = stm.team_id
      WHERE stm.student_id = $1 AND stm.role != 'captain'

      UNION ALL

      SELECT 'team-res-' || stm.id AS id,
             CASE WHEN stm.status = 'accepted' THEN 'team_accepted' ELSE 'team_' || stm.status END AS kind,
             CASE WHEN stm.status = 'accepted' THEN 'Joined ' || st.name
                  WHEN stm.status = 'rejected' THEN 'Declined ' || st.name
                  ELSE 'Team update: ' || st.name END AS title,
             st.sport || ' membership status: ' || stm.status AS description,
             stm.responded_at AS timestamp
      FROM sports_team_members stm
      JOIN sports_teams st ON st.id = stm.team_id
      WHERE stm.student_id = $1 AND stm.responded_at IS NOT NULL

      UNION ALL

      SELECT 'comp-' || r.id AS id, 'result' AS kind,
             CASE WHEN r.position IN (1,2,3) THEN 'Won #' || r.position || ' in ' || e.name
                  ELSE 'Participated in ' || e.name END AS title,
             c.name || ' · Score ' || ROUND(r.final_score::numeric, 2) ||
             CASE WHEN r.points_awarded > 0 THEN ' · +' || r.points_awarded || ' pts earned' ELSE '' END AS description,
             COALESCE(r.finalized_at, r.created_at) AS timestamp
      FROM results r
      JOIN events e ON e.id = r.event_id
      JOIN categories c ON c.id = e.category_id
      WHERE r.student_id = $1 AND r.finalized = true

      UNION ALL

      SELECT 'cert-' || cert.id AS id, 'certificate' AS kind,
             'Certificate issued: ' || e.name AS title,
             UPPER(cert.cert_type) || ' certificate (' || cert.cert_id || ')' AS description,
             cert.issued_at AS timestamp
      FROM certificates cert
      JOIN events e ON e.id = cert.event_id
      WHERE cert.student_id = $1
    `;

    const [totalRes, dataRes] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS c FROM (${unionSql}) AS timeline`, [student.id]),
      pool.query(
        `SELECT * FROM (${unionSql}) AS timeline
         ORDER BY timestamp DESC
         LIMIT $2 OFFSET $3`,
        [student.id, limit, offset]
      ),
    ]);

    const total = Number(totalRes.rows[0]?.c || 0);
    const data = dataRes.rows;
    res.json({
      data,
      total,
      page,
      limit,
      hasMore: offset + data.length < total,
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
