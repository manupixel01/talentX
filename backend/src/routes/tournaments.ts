import express from 'express';
import { disabledTypeError, eventTypeOfSport } from '../lib/eventTypeSwitches';
import { Prisma } from '@prisma/client';
import { prisma, pool, formatDateOnly } from '../db/database';
import { authenticateToken, requireAdmin } from '../middleware/auth';
import { logAction } from '../middleware/audit';
import { getTeamMemberUserIds, notifyUsers } from '../lib/notifications';
import { invalidateCachePrefix } from '../lib/cache';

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

function parseScope(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getRoundName(roundNum: number, totalRounds: number): string {
  const remaining = totalRounds - roundNum;
  if (remaining === 0) return 'Final';
  if (remaining === 1) return 'Semi-Final';
  if (remaining === 2) return 'Quarter-Final';
  return `Round ${roundNum}`;
}

async function recomputeTournamentStandings(tournamentId: number, tx: Prisma.TransactionClient) {
  const tournament = await tx.tournament.findUnique({
    where: { id: tournamentId },
    select: { win_points: true, draw_points: true, loss_points: true },
  });
  if (!tournament) return;

  const teams = await tx.tournamentTeam.findMany({
    where: { tournament_id: tournamentId, status: 'registered' },
    select: { team_id: true },
  });

  const stats = new Map<number, { mp: number; w: number; d: number; l: number; gf: number; ga: number; pts: number }>();
  for (const t of teams) {
    stats.set(t.team_id, { mp: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 });
  }

  const completed = await tx.tournamentMatch.findMany({
    where: {
      tournament_id: tournamentId,
      status: 'completed',
      team_a_id: { not: null },
      team_b_id: { not: null },
    },
    select: { team_a_id: true, team_b_id: true, score_a: true, score_b: true, winner_team_id: true, is_draw: true },
  });

  for (const m of completed) {
    const a = m.team_a_id ? stats.get(m.team_a_id) : undefined;
    const b = m.team_b_id ? stats.get(m.team_b_id) : undefined;
    const sa = Number(m.score_a ?? 0);
    const sb = Number(m.score_b ?? 0);
    if (a) {
      a.mp += 1;
      a.gf += sa;
      a.ga += sb;
      if (m.is_draw) {
        a.d += 1;
        a.pts += tournament.draw_points;
      } else if (m.winner_team_id === m.team_a_id) {
        a.w += 1;
        a.pts += tournament.win_points;
      } else {
        a.l += 1;
        a.pts += tournament.loss_points;
      }
    }
    if (b) {
      b.mp += 1;
      b.gf += sb;
      b.ga += sa;
      if (m.is_draw) {
        b.d += 1;
        b.pts += tournament.draw_points;
      } else if (m.winner_team_id === m.team_b_id) {
        b.w += 1;
        b.pts += tournament.win_points;
      } else {
        b.l += 1;
        b.pts += tournament.loss_points;
      }
    }
  }

  for (const [teamId, s] of stats.entries()) {
    await tx.tournamentTeam.update({
      where: { tournament_id_team_id: { tournament_id: tournamentId, team_id: teamId } },
      data: {
        matches_played: s.mp,
        wins: s.w,
        draws: s.d,
        losses: s.l,
        goals_for: s.gf,
        goals_against: s.ga,
        points: s.pts,
      },
    });
  }
}

async function hydrateTournament(t: any) {
  const [regTeamsRes, matchesRes] = await Promise.all([
    pool.query(
      `SELECT tt.*, st.name AS team_name, st.department_code, st.department_name,
              sc.name AS captain_name, sc.prn AS captain_prn,
              (tt.goals_for - tt.goals_against)::int AS goal_difference
       FROM tournament_teams tt
       JOIN sports_teams st ON st.id = tt.team_id
       JOIN students sc ON sc.id = st.captain_student_id
       WHERE tt.tournament_id = $1 AND tt.status = 'registered'
       ORDER BY tt.points DESC, goal_difference DESC, tt.goals_for DESC, tt.wins DESC, st.name ASC`,
      [t.id]
    ),
    pool.query(
      `SELECT tm.*,
              CASE WHEN tm.is_draw THEN 1 ELSE 0 END AS is_draw,
              ta.name AS team_a_name, ta.department_code AS team_a_dept,
              tb.name AS team_b_name, tb.department_code AS team_b_dept,
              tw.name AS winner_name,
              COALESCE(j.name, tm.official_name) AS resolved_official_name
       FROM tournament_matches tm
       LEFT JOIN sports_teams ta ON ta.id = tm.team_a_id
       LEFT JOIN sports_teams tb ON tb.id = tm.team_b_id
       LEFT JOIN sports_teams tw ON tw.id = tm.winner_team_id
       LEFT JOIN judges j ON j.id = tm.official_id
       WHERE tm.tournament_id = $1
       ORDER BY tm.round_number ASC, tm.match_number ASC`,
      [t.id]
    ),
  ]);

  const registeredTeams = regTeamsRes.rows;
  const matches = matchesRes.rows.map((m) => ({ ...m, match_date: formatDateOnly(m.match_date) }));

  return {
    ...t,
    start_date: formatDateOnly(t.start_date),
    end_date: formatDateOnly(t.end_date),
    department_scope: parseScope(t.department_scope),
    team_count: registeredTeams.length,
    match_count: matches.length,
    teams: registeredTeams,
    standings: registeredTeams,
    matches,
  };
}

router.get('/', authenticateToken, async (req: any, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const sport = typeof req.query.sport === 'string' ? req.query.sport.trim() : '';
  const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
  const format = typeof req.query.format === 'string' ? req.query.format.trim() : '';
  const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string, 10) || 20));
  const offset = (page - 1) * limit;

  try {
    const conditions: string[] = [];
    const params: any[] = [];
    if (status === 'all') {
      conditions.push('1=1');
    } else if (status) {
      params.push(status);
      conditions.push(`t.status = $${params.length}`);
    } else {
      conditions.push("t.status != 'cancelled'");
    }
    if (sport) {
      params.push(sport);
      conditions.push(`t.sport = $${params.length}`);
    }
    if (format) {
      params.push(format);
      conditions.push(`t.format = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(`(t.name ILIKE $${idx} OR t.sport ILIKE $${idx} OR t.venue ILIKE $${idx})`);
    }

    const where = `WHERE ${conditions.join(' AND ')}`;
    const [totalRes, rowsRes] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS c FROM tournaments t ${where}`, params),
      pool.query(
        `SELECT t.*,
                w.name AS winner_team_name, w.department_code AS winner_department,
                ru.name AS runner_up_team_name,
                (SELECT COUNT(*)::int FROM tournament_teams tt WHERE tt.tournament_id = t.id AND tt.status = 'registered') AS team_count,
                (SELECT COUNT(*)::int FROM tournament_matches tm WHERE tm.tournament_id = t.id) AS match_count,
                (SELECT COUNT(*)::int FROM tournament_matches tm WHERE tm.tournament_id = t.id AND tm.status = 'completed') AS completed_match_count
         FROM tournaments t
         LEFT JOIN sports_teams w ON w.id = t.winner_team_id
         LEFT JOIN sports_teams ru ON ru.id = t.runner_up_team_id
         ${where}
         ORDER BY t.created_at DESC, t.id DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      ),
    ]);

    res.json({
      data: rowsRes.rows.map((r) => ({
        ...r,
        start_date: formatDateOnly(r.start_date),
        end_date: formatDateOnly(r.end_date),
        department_scope: parseScope(r.department_scope),
      })),
      total: Number(totalRes.rows[0]?.c || 0),
      page,
      limit,
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/matches/schedule', authenticateToken, async (req: any, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string, 10) || 50));

  try {
    const conditions: string[] = ["t.status != 'cancelled'", "tm.status != 'bye'"];
    const params: any[] = [];
    if (status) {
      params.push(status);
      conditions.push(`tm.status = $${params.length}`);
    }

    if (req.user.role === 'judge') {
      const judge = await prisma.judge.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true } });
      if (!judge) return res.json([]);
      params.push(judge.id);
      conditions.push(`tm.official_id = $${params.length}`);
    }

    params.push(limit);
    const { rows } = await pool.query(
      `SELECT tm.*, CASE WHEN tm.is_draw THEN 1 ELSE 0 END AS is_draw,
              t.name AS tournament_name, t.sport, t.format,
              ta.name AS team_a_name, ta.department_code AS team_a_dept,
              tb.name AS team_b_name, tb.department_code AS team_b_dept,
              tw.name AS winner_name,
              COALESCE(j.name, tm.official_name) AS resolved_official_name
       FROM tournament_matches tm
       JOIN tournaments t ON t.id = tm.tournament_id
       LEFT JOIN sports_teams ta ON ta.id = tm.team_a_id
       LEFT JOIN sports_teams tb ON tb.id = tm.team_b_id
       LEFT JOIN sports_teams tw ON tw.id = tm.winner_team_id
       LEFT JOIN judges j ON j.id = tm.official_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY COALESCE(tm.match_date, DATE '9999-12-31') ASC, COALESCE(tm.match_time, '23:59') ASC, tm.round_number ASC, tm.match_number ASC
       LIMIT $${params.length}`,
      params
    );
    res.json(rows.map((m) => ({ ...m, match_date: formatDateOnly(m.match_date) })));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/:id', authenticateToken, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Tournament not found' });
  try {
    const { rows } = await pool.query(
      `SELECT t.*, w.name AS winner_team_name, w.department_code AS winner_department,
              ru.name AS runner_up_team_name
       FROM tournaments t
       LEFT JOIN sports_teams w ON w.id = t.winner_team_id
       LEFT JOIN sports_teams ru ON ru.id = t.runner_up_team_id
       WHERE t.id = $1`,
      [id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Tournament not found' });
    res.json(await hydrateTournament(rows[0]));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/', authenticateToken, requireAdmin, async (req: any, res) => {
  const { name, sport, format, department_scope, start_date, end_date, venue, max_teams, win_points, draw_points, loss_points, academic_year } =
    req.body || {};
  if (typeof name !== 'string' || name.trim().length < 2) return res.status(400).json({ error: 'Tournament name is required' });
  if (typeof sport !== 'string' || !sport.trim()) return res.status(400).json({ error: 'Sport is required' });
  if (!['knockout', 'league'].includes(format)) return res.status(400).json({ error: 'Format must be knockout or league' });

  const maxTeamsInt = Math.max(2, Math.min(64, parseInt(String(max_teams ?? 16), 10) || 16));
  const winPts = parseInt(String(win_points ?? 3), 10);
  const drawPts = parseInt(String(draw_points ?? 1), 10);
  const lossPts = parseInt(String(loss_points ?? 0), 10);
  const scopeJson =
    Array.isArray(department_scope) && department_scope.length > 0
      ? JSON.stringify(department_scope.map((d: any) => String(d).trim().toUpperCase()).filter(Boolean))
      : null;

  try {
    const typeError = await disabledTypeError(prisma, eventTypeOfSport(sport));
    if (typeError) return res.status(403).json({ error: typeError });
    const created = await prisma.tournament.create({
      data: {
        name: name.trim(),
        sport: sport.trim(),
        format,
        department_scope: scopeJson,
        start_date: parseOptionalDate(start_date),
        end_date: parseOptionalDate(end_date),
        venue: venue?.trim() || null,
        status: 'registration_open',
        max_teams: maxTeamsInt,
        win_points: isNaN(winPts) ? 3 : winPts,
        draw_points: isNaN(drawPts) ? 1 : drawPts,
        loss_points: isNaN(lossPts) ? 0 : lossPts,
        academic_year: typeof academic_year === 'string' && academic_year.trim() ? academic_year.trim() : null,
        created_by: req.user.id,
      },
    });

    invalidateCachePrefix('points:');
    await logAction(req.user.id, 'CREATE', 'tournaments', String(created.id), `Created ${format} tournament ${name.trim()} (${sport.trim()})`);
    res.status(201).json(await hydrateTournament(created));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.put('/:id', authenticateToken, requireAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid tournament ID' });
  try {
    const t = await prisma.tournament.findUnique({ where: { id } });
    if (!t) return res.status(404).json({ error: 'Tournament not found' });

    const { name, start_date, end_date, venue, status, max_teams, department_scope, academic_year } = req.body || {};
    const nextMaxTeams = max_teams !== undefined ? Number(max_teams) : t.max_teams;
    if (!Number.isInteger(nextMaxTeams) || nextMaxTeams < 2 || nextMaxTeams > 128) {
      return res.status(400).json({ error: 'max_teams must be an integer between 2 and 128' });
    }
    const registeredCount = await prisma.tournamentTeam.count({ where: { tournament_id: t.id, status: 'registered' } });
    if (nextMaxTeams < registeredCount) {
      return res.status(409).json({ error: `Cannot reduce max_teams below currently registered teams (${registeredCount})` });
    }
    const nextStatus = ['draft', 'registration_open', 'ongoing', 'completed', 'cancelled'].includes(status) ? status : t.status;
    const normalizedScope = Array.isArray(department_scope)
      ? department_scope.map((s: any) => String(s).trim().toUpperCase()).filter(Boolean)
      : [];
    const nextScope =
      department_scope === undefined
        ? t.department_scope
        : normalizedScope.length > 0
          ? JSON.stringify(normalizedScope)
          : null;

    const updated = await prisma.tournament.update({
      where: { id: t.id },
      data: {
        name: name?.trim() || t.name,
        start_date: start_date !== undefined ? parseOptionalDate(start_date) : t.start_date,
        end_date: end_date !== undefined ? parseOptionalDate(end_date) : t.end_date,
        venue: venue !== undefined ? (venue || null) : t.venue,
        status: nextStatus,
        max_teams: nextMaxTeams,
        department_scope: nextScope,
        academic_year:
          academic_year !== undefined
            ? (typeof academic_year === 'string' && academic_year.trim() ? academic_year.trim() : null)
            : t.academic_year,
      },
    });

    invalidateCachePrefix('points:');
    await logAction(req.user.id, 'UPDATE', 'tournaments', String(t.id), `Updated tournament ${t.name}`);
    res.json(await hydrateTournament(updated));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.delete('/:id', authenticateToken, requireAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid tournament ID' });
  try {
    const t = await prisma.tournament.findUnique({ where: { id } });
    if (!t) return res.status(404).json({ error: 'Tournament not found' });
    await prisma.tournament.update({ where: { id: t.id }, data: { status: 'cancelled' } });
    invalidateCachePrefix('points:');
    await logAction(req.user.id, 'CANCEL', 'tournaments', String(t.id), `Cancelled tournament ${t.name}`);
    res.json({ success: true });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/:id/teams', authenticateToken, async (req: any, res) => {
  const id = Number(req.params.id);
  const teamId = Number(req.body?.team_id ?? req.body?.teamId);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid tournament ID' });
  if (!Number.isInteger(teamId) || teamId <= 0) return res.status(400).json({ error: 'Valid team_id is required' });

  try {
    const tournament = await prisma.tournament.findUnique({ where: { id } });
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
    const typeError = await disabledTypeError(prisma, eventTypeOfSport(tournament.sport));
    if (typeError) return res.status(403).json({ error: typeError });
    if (!['draft', 'registration_open'].includes(tournament.status)) {
      return res.status(409).json({ error: 'Tournament registration is closed' });
    }
    const existingMatches = await prisma.tournamentMatch.count({ where: { tournament_id: tournament.id } });
    if (existingMatches > 0) {
      return res.status(409).json({ error: 'Cannot register teams after fixtures are generated' });
    }

    const team = await prisma.sportsTeam.findFirst({ where: { id: teamId, status: 'active' } });
    if (!team) return res.status(404).json({ error: 'Active sports team not found' });

    if (req.user.role === 'tutor') {
      if (team.department_code !== req.user.departmentCode) {
        return res.status(403).json({ error: 'Tutors can only register teams from their own department' });
      }
    } else if (req.user.role === 'student') {
      const me = await prisma.student.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true } });
      if (!me || me.id !== team.captain_student_id) {
        return res.status(403).json({ error: 'Only the team captain, department tutor, or admin can register this team' });
      }
    } else if (!['admin', 'superadmin', 'owner'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    if (team.sport.toLowerCase() !== tournament.sport.toLowerCase()) {
      return res.status(400).json({ error: `Team sport (${team.sport}) does not match tournament sport (${tournament.sport})` });
    }

    const scope = parseScope(tournament.department_scope);
    if (scope.length > 0 && !scope.includes(team.department_code)) {
      return res.status(400).json({ error: `Department ${team.department_code} is not permitted in this tournament` });
    }

    const regOutcome = await prisma.$transaction(async (tx) => {
      const existing = await tx.tournamentTeam.findUnique({
        where: { tournament_id_team_id: { tournament_id: tournament.id, team_id: team.id } },
      });
      if (existing && existing.status === 'registered') {
        return { errorStatus: 409, error: 'Team is already registered in this tournament' } as const;
      }

      const count = await tx.tournamentTeam.count({ where: { tournament_id: tournament.id, status: 'registered' } });
      if (count >= tournament.max_teams) {
        return { errorStatus: 409, error: 'Tournament has reached maximum team capacity' } as const;
      }

      if (existing) {
        await tx.tournamentTeam.update({
          where: { id: existing.id },
          data: { status: 'registered', seed: count + 1, registered_at: new Date() },
        });
      } else {
        await tx.tournamentTeam.create({
          data: { tournament_id: tournament.id, team_id: team.id, seed: count + 1, status: 'registered' },
        });
      }
      return { errorStatus: null } as const;
    });

    if (regOutcome.errorStatus) {
      return res.status(regOutcome.errorStatus).json({ error: regOutcome.error });
    }

    await logAction(req.user.id, 'REGISTER', 'tournament_teams', `${tournament.id}-${team.id}`, `Registered team ${team.name} in ${tournament.name}`);
    res.status(201).json({ success: true });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.delete('/:id/teams/:teamId', authenticateToken, async (req: any, res) => {
  const id = Number(req.params.id);
  const teamId = Number(req.params.teamId);
  if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(teamId) || teamId <= 0) {
    return res.status(400).json({ error: 'Invalid tournament or team ID' });
  }
  try {
    const tournament = await prisma.tournament.findUnique({ where: { id } });
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
    const existingMatches = await prisma.tournamentMatch.count({ where: { tournament_id: tournament.id } });
    if (existingMatches > 0) return res.status(409).json({ error: 'Cannot withdraw after fixtures have been generated' });

    const team = await prisma.sportsTeam.findUnique({ where: { id: teamId } });
    if (!team) return res.status(404).json({ error: 'Team not found' });

    if (req.user.role === 'tutor' && team.department_code !== req.user.departmentCode) return res.status(403).json({ error: 'Forbidden' });
    if (req.user.role === 'student') {
      const me = await prisma.student.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true } });
      if (!me || me.id !== team.captain_student_id) return res.status(403).json({ error: 'Forbidden' });
    } else if (!['admin', 'superadmin', 'owner', 'tutor'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const info = await prisma.tournamentTeam.updateMany({
      where: { tournament_id: tournament.id, team_id: team.id, status: 'registered' },
      data: { status: 'withdrawn' },
    });
    if (info.count === 0) return res.status(404).json({ error: 'Team registration not found' });

    await logAction(req.user.id, 'WITHDRAW', 'tournament_teams', `${tournament.id}-${team.id}`, `Withdrew team ${team.name}`);
    res.json({ success: true });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/:id/generate-fixtures', authenticateToken, requireAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid tournament ID' });
  try {
    const tournament = await prisma.tournament.findUnique({ where: { id } });
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
    if (tournament.status === 'cancelled' || tournament.status === 'completed') {
      return res.status(409).json({ error: 'Cannot generate fixtures for a completed or cancelled tournament' });
    }

    const existingMatches = await prisma.tournamentMatch.count({ where: { tournament_id: tournament.id } });
    if (existingMatches > 0) {
      return res.status(409).json({ error: 'Fixtures have already been generated for this tournament' });
    }

    const regTeams = await prisma.tournamentTeam.findMany({
      where: { tournament_id: tournament.id, status: 'registered' },
      orderBy: [{ seed: 'asc' }, { id: 'asc' }],
      select: { team_id: true },
    });
    if (regTeams.length < 2) {
      return res.status(400).json({ error: 'At least 2 registered teams are required to generate fixtures' });
    }

    const teamIds = regTeams.map((t) => t.team_id);

    await prisma.$transaction(async (tx) => {
      if (tournament.format === 'knockout') {
        let size = 2;
        while (size < teamIds.length) size *= 2;
        const totalRounds = Math.log2(size);
        const padded: (number | null)[] = [...teamIds];
        while (padded.length < size) padded.push(null);

        const roundMatchIds: number[][] = [];
        for (let r = totalRounds; r >= 1; r--) {
          const matchesInRound = Math.pow(2, totalRounds - r);
          const rName = getRoundName(r, totalRounds);
          const ids: number[] = [];
          const nextRoundIds = roundMatchIds[0] || [];

          for (let m = 0; m < matchesInRound; m++) {
            const nextMatchId = r < totalRounds ? nextRoundIds[Math.floor(m / 2)] : null;
            const nextSlot = r < totalRounds ? (m % 2 === 0 ? 'A' : 'B') : null;
            const createdMatch = await tx.tournamentMatch.create({
              data: {
                tournament_id: tournament.id,
                round_number: r,
                round_name: rName,
                match_number: m + 1,
                match_date: tournament.start_date,
                venue: tournament.venue,
                status: 'scheduled',
                next_match_id: nextMatchId,
                next_slot: nextSlot,
              },
            });
            ids.push(createdMatch.id);
          }
          roundMatchIds.unshift(ids);
        }

        const firstRoundIds = roundMatchIds[0];
        for (let i = 0; i < firstRoundIds.length; i++) {
          const matchId = firstRoundIds[i];
          const teamA = padded[i];
          const teamB = padded[size - 1 - i];

          if (teamA && !teamB) {
            const updatedMatch = await tx.tournamentMatch.update({
              where: { id: matchId },
              data: { team_a_id: teamA, team_b_id: null, winner_team_id: teamA, status: 'bye' },
              select: { next_match_id: true, next_slot: true },
            });
            if (updatedMatch.next_match_id) {
              await tx.tournamentMatch.update({
                where: { id: updatedMatch.next_match_id },
                data: updatedMatch.next_slot === 'A' ? { team_a_id: teamA } : { team_b_id: teamA },
              });
            }
          } else if (!teamA && teamB) {
            const updatedMatch = await tx.tournamentMatch.update({
              where: { id: matchId },
              data: { team_a_id: teamB, team_b_id: null, winner_team_id: teamB, status: 'bye' },
              select: { next_match_id: true, next_slot: true },
            });
            if (updatedMatch.next_match_id) {
              await tx.tournamentMatch.update({
                where: { id: updatedMatch.next_match_id },
                data: updatedMatch.next_slot === 'A' ? { team_a_id: teamB } : { team_b_id: teamB },
              });
            }
          } else {
            await tx.tournamentMatch.update({
              where: { id: matchId },
              data: { team_a_id: teamA, team_b_id: teamB },
            });
          }
        }
      } else {
        const list: (number | null)[] = [...teamIds];
        if (list.length % 2 === 1) list.push(null);
        const n = list.length;
        const rounds = n - 1;
        let matchCounter = 1;

        for (let r = 1; r <= rounds; r++) {
          for (let i = 0; i < n / 2; i++) {
            const a = list[i];
            const b = list[n - 1 - i];
            if (a !== null && b !== null) {
              await tx.tournamentMatch.create({
                data: {
                  tournament_id: tournament.id,
                  round_number: r,
                  round_name: `Matchday ${r}`,
                  match_number: matchCounter++,
                  team_a_id: a,
                  team_b_id: b,
                  match_date: tournament.start_date,
                  venue: tournament.venue,
                  status: 'scheduled',
                },
              });
            }
          }
          const last = list.pop()!;
          list.splice(1, 0, last);
        }
      }

      await tx.tournament.update({ where: { id: tournament.id }, data: { status: 'ongoing' } });
      await logAction(
        req.user.id,
        'GENERATE_FIXTURES',
        'tournaments',
        String(tournament.id),
        `Generated ${tournament.format} fixtures for ${tournament.name}`,
        tx
      );
    });

    const userIdLists = await Promise.all(teamIds.map((tid) => getTeamMemberUserIds(tid)));
    await notifyUsers(userIdLists.flat(), {
      type: 'tournament_schedule',
      title: 'Tournament Fixtures Published',
      message: `Fixtures for ${tournament.name} (${tournament.sport}) are now available.`,
      link: '/student/tournaments',
      entityType: 'tournament',
      entityId: tournament.id,
    });

    const updated = await prisma.tournament.findUnique({ where: { id: tournament.id } });
    res.status(201).json(await hydrateTournament(updated));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

async function completeLeagueIfFinished(tx: any, tournamentId: number) {
  const remaining = await tx.tournamentMatch.count({
    where: { tournament_id: tournamentId, status: { notIn: ['completed', 'bye', 'cancelled'] } },
  });
  if (remaining === 0) {
    const standingsRows = await tx.tournamentTeam.findMany({
      where: { tournament_id: tournamentId, status: 'registered' },
      select: { team_id: true, points: true, goals_for: true, goals_against: true, wins: true },
    });
    standingsRows.sort(
      (x: any, y: any) =>
        y.points - x.points ||
        y.goals_for - y.goals_against - (x.goals_for - x.goals_against) ||
        y.goals_for - x.goals_for ||
        y.wins - x.wins
    );
    await tx.tournament.update({
      where: { id: tournamentId },
      data: {
        winner_team_id: standingsRows[0]?.team_id || null,
        runner_up_team_id: standingsRows[1]?.team_id || null,
        status: 'completed',
      },
    });
  }
}

router.put('/:id/matches/:matchId', authenticateToken, requireAdmin, async (req: any, res) => {
  const tournamentId = Number(req.params.id);
  const matchId = Number(req.params.matchId);
  if (!Number.isInteger(tournamentId) || tournamentId <= 0 || !Number.isInteger(matchId) || matchId <= 0) {
    return res.status(400).json({ error: 'Invalid tournament or match ID' });
  }
  try {
    const tournament = await prisma.tournament.findUnique({ where: { id: tournamentId }, select: { id: true, format: true, status: true } });
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
    if (tournament.status === 'cancelled' || tournament.status === 'completed') {
      return res.status(409).json({ error: 'Cannot edit matches in a completed or cancelled tournament' });
    }
    const match = await prisma.tournamentMatch.findFirst({ where: { id: matchId, tournament_id: tournamentId } });
    if (!match) return res.status(404).json({ error: 'Match not found' });
    if (match.status === 'completed' || match.status === 'bye') {
      return res.status(409).json({ error: 'Cannot reschedule a completed or bye match' });
    }

    const { match_date, match_time, venue, official_id, official_name, status } = req.body || {};
    let resolvedOfficialId = match.official_id;
    let resolvedOfficialName = official_name !== undefined ? official_name?.trim() || null : match.official_name;

    if (official_id !== undefined) {
      if (official_id === null || official_id === '') {
        resolvedOfficialId = null;
      } else {
        const judge = await prisma.judge.findFirst({
          where: { id: Number(official_id), is_active: true },
          select: { id: true, name: true },
        });
        if (!judge) return res.status(404).json({ error: 'Active judge/official not found' });
        resolvedOfficialId = judge.id;
        resolvedOfficialName = judge.name;
      }
    }

    const nextStatus = ['scheduled', 'live', 'cancelled'].includes(status) ? status : match.status;
    await prisma.$transaction(async (tx) => {
      await tx.tournamentMatch.update({
        where: { id: match.id },
        data: {
          match_date: match_date !== undefined ? parseOptionalDate(match_date) : match.match_date,
          match_time: match_time !== undefined ? match_time || null : match.match_time,
          venue: venue !== undefined ? venue?.trim() || null : match.venue,
          official_id: resolvedOfficialId,
          official_name: resolvedOfficialName,
          status: nextStatus,
        },
      });
      if (tournament.format === 'league' && nextStatus === 'cancelled') {
        await completeLeagueIfFinished(tx, tournament.id);
      }
    });

    const userIds = [
      ...(match.team_a_id ? await getTeamMemberUserIds(match.team_a_id) : []),
      ...(match.team_b_id ? await getTeamMemberUserIds(match.team_b_id) : []),
    ];
    await notifyUsers(userIds, {
      type: 'match_update',
      title: 'Match Schedule Updated',
      message: `${match.round_name || 'Match'} updated${match_date ? ` for ${match_date}` : ''}${match_time ? ` at ${match_time}` : ''}${venue ? ` (${venue})` : ''}.`,
      link: '/student/tournaments',
      entityType: 'tournament_match',
      entityId: match.id,
    });

    await logAction(req.user.id, 'UPDATE', 'tournament_matches', String(match.id), `Updated schedule/official for match ${match.id}`);
    const t = await prisma.tournament.findUnique({ where: { id: tournamentId } });
    res.json(await hydrateTournament(t));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/:id/matches/:matchId/result', authenticateToken, async (req: any, res) => {
  const tournamentId = Number(req.params.id);
  const matchId = Number(req.params.matchId);
  if (!Number.isInteger(tournamentId) || tournamentId <= 0 || !Number.isInteger(matchId) || matchId <= 0) {
    return res.status(400).json({ error: 'Invalid tournament or match ID' });
  }
  try {
    const tournament = await prisma.tournament.findUnique({ where: { id: tournamentId } });
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
    if (tournament.status === 'cancelled' || tournament.status === 'completed') {
      return res.status(409).json({ error: 'Cannot record results for a completed or cancelled tournament' });
    }

    const match = await prisma.tournamentMatch.findFirst({ where: { id: matchId, tournament_id: tournamentId } });
    if (!match) return res.status(404).json({ error: 'Match not found' });

    if (req.user.role === 'judge') {
      const judge = await prisma.judge.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true } });
      if (!judge || match.official_id !== judge.id) {
        return res.status(403).json({ error: 'You are not assigned as an official for this match' });
      }
    } else if (!['admin', 'superadmin', 'owner'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    if (!match.team_a_id || !match.team_b_id) {
      return res.status(409).json({ error: 'Both teams must be determined before entering a match result' });
    }
    if (match.status === 'bye' || match.status === 'cancelled') {
      return res.status(409).json({ error: 'Cannot submit result for a bye or cancelled match' });
    }

    const scoreA = Number(req.body?.score_a);
    const scoreB = Number(req.body?.score_b);
    if (!Number.isInteger(scoreA) || scoreA < 0 || !Number.isInteger(scoreB) || scoreB < 0) {
      return res.status(400).json({ error: 'Scores must be non-negative integers' });
    }

    let winnerTeamId: number | null = null;
    let isDraw = false;

    if (scoreA > scoreB) {
      winnerTeamId = match.team_a_id;
    } else if (scoreB > scoreA) {
      winnerTeamId = match.team_b_id;
    } else if (tournament.format === 'knockout') {
      const tieWinner = Number(req.body?.winner_team_id);
      if (tieWinner !== match.team_a_id && tieWinner !== match.team_b_id) {
        return res.status(400).json({ error: 'Knockout matches tied on score require selecting a tie-breaker winner' });
      }
      winnerTeamId = tieWinner;
    } else {
      isDraw = true;
    }

    if (tournament.format === 'knockout' && match.status === 'completed' && match.next_match_id && match.winner_team_id !== winnerTeamId) {
      const downstream = await prisma.tournamentMatch.findUnique({
        where: { id: match.next_match_id },
        select: { status: true },
      });
      if (downstream && downstream.status !== 'scheduled') {
        return res.status(409).json({
          error: 'Cannot change knockout winner because the next-round match has already started or completed',
        });
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.tournamentMatch.update({
        where: { id: match.id },
        data: { score_a: scoreA, score_b: scoreB, winner_team_id: winnerTeamId, is_draw: isDraw, status: 'completed' },
      });

      await recomputeTournamentStandings(tournament.id, tx);

      if (tournament.format === 'knockout') {
        if (match.next_match_id && winnerTeamId) {
          await tx.tournamentMatch.update({
            where: { id: match.next_match_id },
            data: match.next_slot === 'A' ? { team_a_id: winnerTeamId } : { team_b_id: winnerTeamId },
          });
        } else if (!match.next_match_id && winnerTeamId) {
          const runnerUpId = winnerTeamId === match.team_a_id ? match.team_b_id : match.team_a_id;
          await tx.tournament.update({
            where: { id: tournament.id },
            data: { winner_team_id: winnerTeamId, runner_up_team_id: runnerUpId, status: 'completed' },
          });
        }
      } else {
        await completeLeagueIfFinished(tx, tournament.id);
      }

      await logAction(req.user.id, 'RESULT', 'tournament_matches', String(match.id), `Recorded match result ${scoreA}-${scoreB}`, tx);
    });

    invalidateCachePrefix('points:');

    const userIds = [
      ...(await getTeamMemberUserIds(match.team_a_id)),
      ...(await getTeamMemberUserIds(match.team_b_id)),
    ];
    await notifyUsers(userIds, {
      type: 'match_result',
      title: 'Match Result Posted',
      message: `${tournament.name} (${match.round_name}): final score ${scoreA} - ${scoreB}.`,
      link: '/student/tournaments',
      entityType: 'tournament',
      entityId: tournament.id,
    });

    const { rows: updatedRows } = await pool.query(
      `SELECT t.*, w.name AS winner_team_name, w.department_code AS winner_department, ru.name AS runner_up_team_name
       FROM tournaments t
       LEFT JOIN sports_teams w ON w.id = t.winner_team_id
       LEFT JOIN sports_teams ru ON ru.id = t.runner_up_team_id
       WHERE t.id = $1`,
      [tournament.id]
    );
    res.json(await hydrateTournament(updatedRows[0]));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
