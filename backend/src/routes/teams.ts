import express from 'express';
import { disabledTypeError, eventTypeOfSport } from '../lib/eventTypeSwitches';
import { Prisma } from '@prisma/client';
import { prisma, pool, isUniqueViolation } from '../db/database';
import { authenticateToken, requireStudent } from '../middleware/auth';
import { logAction } from '../middleware/audit';
import { DEPARTMENTS } from '../lib/studentLogic';
import { createNotification, getStudentUserId, getTeamMemberUserIds, notifyUsers } from '../lib/notifications';
import { getCached, setCached, invalidateCachePrefix } from '../lib/cache';
import {
  DEFAULT_TEAM_MAX_MEMBERS,
  DEFAULT_TEAM_SPORTS,
  getSportTeamLimit,
  normalizeSportTeamLimits,
} from '../lib/sportsRules';

const router = express.Router();

type TeamSettingsDb = typeof prisma | Prisma.TransactionClient;

async function getTeamSettings(db: TeamSettingsDb = prisma) {
  const rows = await db.systemSetting.findMany({
    where: { key: { in: ['default_team_max_members', 'team_max_members_by_sport', 'allow_team_leave', 'supported_sports'] } },
    select: { key: true, value: true },
  });
  const map = new Map(rows.map((r) => [r.key, r.value || '']));
  let sports: string[] = DEFAULT_TEAM_SPORTS;
  try {
    const parsed = JSON.parse(map.get('supported_sports') || '[]');
    if (Array.isArray(parsed) && parsed.length > 0) sports = parsed;
  } catch { /* fallback */ }
  const defaultMaxMembers = Math.max(2, Math.min(50, parseInt(map.get('default_team_max_members') || String(DEFAULT_TEAM_MAX_MEMBERS), 10) || DEFAULT_TEAM_MAX_MEMBERS));
  const maxMembersBySport = normalizeSportTeamLimits(sports, defaultMaxMembers, map.get('team_max_members_by_sport'));
  const allowTeamLeave = map.get('allow_team_leave') !== 'false';
  return { sports, defaultMaxMembers, maxMembersBySport, allowTeamLeave };
}

async function lockTeamLimits(tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT id FROM system_settings WHERE key = 'team_max_members_by_sport' FOR UPDATE`;
}

async function getStudentByUserId(userId: number) {
  const { rows } = await pool.query(
    `SELECT s.id, s.user_id, s.name, s.prn, s.chest_number, s.department_code, s.department_name, s.semester
     FROM students s
     JOIN users u ON u.id = s.user_id
     WHERE s.user_id = $1 AND u.is_active = true`,
    [userId]
  );
  return rows[0];
}

async function hydrateTeam(team: any, settings?: Awaited<ReturnType<typeof getTeamSettings>>) {
  const currentSettings = settings || await getTeamSettings();
  const { rows: members } = await pool.query(
    `SELECT tm.id, tm.team_id, tm.student_id, tm.role, tm.status, tm.invited_at, tm.responded_at,
            s.name AS student_name, s.prn, s.chest_number, s.department_code, s.semester
     FROM sports_team_members tm
     JOIN students s ON s.id = tm.student_id
     WHERE tm.team_id = $1 AND tm.status IN ('accepted', 'pending')
     ORDER BY CASE tm.role WHEN 'captain' THEN 0 ELSE 1 END,
              CASE tm.status WHEN 'accepted' THEN 0 ELSE 1 END,
              s.name ASC`,
    [team.id]
  );
  const acceptedCount = members.filter((m) => m.status === 'accepted').length;
  const pendingCount = members.filter((m) => m.status === 'pending').length;
  return {
    ...team,
    max_members: getSportTeamLimit(team.sport, currentSettings.maxMembersBySport, currentSettings.defaultMaxMembers),
    allow_member_leave: Boolean(team.allow_member_leave),
    member_count: acceptedCount,
    pending_count: pendingCount,
    members,
  };
}

async function canManageTeam(user: any, team: any): Promise<boolean> {
  if (user.role === 'admin' || user.role === 'superadmin' || user.role === 'owner') return true;
  if (user.role === 'tutor') return Boolean(user.departmentCode && user.departmentCode === team.department_code);
  if (user.role === 'student') {
    const me = await getStudentByUserId(user.id);
    return Boolean(me && me.id === team.captain_student_id);
  }
  return false;
}

router.get('/sports', authenticateToken, async (_req, res) => {
  try {
    const cacheKey = 'teams:sports';
    const cached = getCached<any>(cacheKey);
    if (cached) {
      res.set('Cache-Control', 'private, max-age=30');
      return res.json(cached);
    }
    const [settings, dbDepts] = await Promise.all([
      getTeamSettings(),
      prisma.department.findMany({ where: { is_active: true }, orderBy: { id: 'asc' }, select: { code: true, name: true } }),
    ]);
    const payload = {
      ...settings,
      departments: dbDepts.length > 0 ? dbDepts : DEPARTMENTS,
    };
    setCached(cacheKey, payload, 60_000);
    res.set('Cache-Control', 'private, max-age=30');
    res.json(payload);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/my', authenticateToken, requireStudent, async (req: any, res) => {
  try {
    const me = await getStudentByUserId(req.user.id);
    if (!me) return res.status(404).json({ error: 'Student profile not found' });
    const settings = await getTeamSettings();

    const { rows: teams } = await pool.query(
      `SELECT DISTINCT t.*, sc.name AS captain_name, sc.prn AS captain_prn, sc.chest_number AS captain_chest,
              tm.role AS my_role, tm.status AS my_status
       FROM sports_teams t
       JOIN sports_team_members tm ON tm.team_id = t.id
       JOIN students sc ON sc.id = t.captain_student_id
       WHERE tm.student_id = $1 AND tm.status = 'accepted' AND t.status = 'active'
       ORDER BY t.created_at DESC`,
      [me.id]
    );

    res.json(await Promise.all(teams.map((team) => hydrateTeam(team, settings))));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/my-invitations', authenticateToken, requireStudent, async (req: any, res) => {
  try {
    const me = await getStudentByUserId(req.user.id);
    if (!me) return res.status(404).json({ error: 'Student profile not found' });

    const { rows } = await pool.query(
      `SELECT tm.id AS member_id, tm.team_id, tm.invited_at, tm.status,
              t.name AS team_name, t.sport, t.department_code, t.department_name, t.max_members,
              sc.name AS captain_name, sc.prn AS captain_prn, sc.chest_number AS captain_chest,
              (SELECT COUNT(*)::int FROM sports_team_members m2 WHERE m2.team_id = t.id AND m2.status = 'accepted') AS member_count
       FROM sports_team_members tm
       JOIN sports_teams t ON t.id = tm.team_id
       JOIN students sc ON sc.id = t.captain_student_id
       WHERE tm.student_id = $1 AND tm.status = 'pending' AND t.status = 'active'
       ORDER BY tm.invited_at DESC`,
      [me.id]
    );
    const settings = await getTeamSettings();
    res.json(rows.map((row) => ({
      ...row,
      max_members: getSportTeamLimit(row.sport, settings.maxMembersBySport, settings.defaultMaxMembers),
    })));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/lookup-prn/:prn', authenticateToken, async (req: any, res) => {
  if (!['student', 'tutor', 'admin', 'superadmin', 'owner'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const prn = String(req.params.prn || '').trim();
  if (!/^[A-Za-z0-9-]{3,32}$/.test(prn)) {
    return res.status(400).json({ error: 'Invalid PRN format' });
  }

  try {
    const { rows } = await pool.query(
      `SELECT s.id, s.name, s.prn, s.department_code, s.department_name, s.semester, s.chest_number
       FROM students s
       JOIN users u ON u.id = s.user_id
       WHERE LOWER(s.prn) = LOWER($1) AND u.is_active = true AND u.approval_status = 'approved'`,
      [prn]
    );
    const student = rows[0];
    if (!student) return res.status(404).json({ error: 'No active approved student found with this PRN' });

    if (req.user.role === 'tutor' && student.department_code !== req.user.departmentCode) {
      return res.status(403).json({ error: 'Student belongs to a different department' });
    }
    if (req.user.role === 'student') {
      const me = await getStudentByUserId(req.user.id);
      if (!me || student.department_code !== me.department_code) {
        return res.status(403).json({ error: 'You can only invite students from your own department' });
      }
      return res.json({
        id: student.id,
        name: student.name,
        prn: student.prn,
        department_code: student.department_code,
        semester: student.semester,
      });
    }

    res.json(student);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/', authenticateToken, async (req: any, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const sport = typeof req.query.sport === 'string' ? req.query.sport.trim() : '';
  const department = typeof req.query.department === 'string' ? req.query.department.trim().toUpperCase() : '';
  const status = typeof req.query.status === 'string' ? req.query.status.trim() : 'active';
  const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string, 10) || 20));
  const offset = (page - 1) * limit;

  try {
    const conditions: string[] = ['1=1'];
    const params: any[] = [];

    if (status && status !== 'all') {
      params.push(status);
      conditions.push(`t.status = $${params.length}`);
    }
    if (sport) {
      params.push(sport);
      conditions.push(`t.sport = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(`(t.name ILIKE $${idx} OR t.sport ILIKE $${idx} OR sc.name ILIKE $${idx} OR sc.prn ILIKE $${idx})`);
    }

    if (!['admin', 'superadmin', 'owner', 'tutor', 'student'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (req.user.role === 'tutor') {
      if (!req.user.departmentCode) return res.status(403).json({ error: 'Tutor department is not configured' });
      params.push(req.user.departmentCode);
      conditions.push(`t.department_code = $${params.length}`);
    } else if (req.user.role === 'student') {
      const me = await getStudentByUserId(req.user.id);
      if (!me) return res.status(404).json({ error: 'Student profile not found' });
      params.push(me.department_code);
      conditions.push(`t.department_code = $${params.length}`);
    } else if (department) {
      params.push(department);
      conditions.push(`t.department_code = $${params.length}`);
    }

    const base = `FROM sports_teams t JOIN students sc ON sc.id = t.captain_student_id WHERE ${conditions.join(' AND ')}`;
    const [totalRes, rowsRes] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS c ${base}`, params),
      pool.query(
        `SELECT t.*, sc.name AS captain_name, sc.prn AS captain_prn, sc.chest_number AS captain_chest
         ${base}
         ORDER BY t.created_at DESC, t.id DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      ),
    ]);

    const settings = await getTeamSettings();
    const hydrated = await Promise.all(rowsRes.rows.map((team) => hydrateTeam(team, settings)));
    res.json({ data: hydrated, total: Number(totalRes.rows[0]?.c || 0), page, limit });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/:id', authenticateToken, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Team not found' });
  try {
    const { rows } = await pool.query(
      `SELECT t.*, sc.name AS captain_name, sc.prn AS captain_prn, sc.chest_number AS captain_chest
       FROM sports_teams t
       JOIN students sc ON sc.id = t.captain_student_id
       WHERE t.id = $1`,
      [id]
    );
    const team = rows[0];
    if (!team) return res.status(404).json({ error: 'Team not found' });

    if (!['admin', 'superadmin', 'owner', 'tutor', 'student'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (req.user.role === 'tutor' && team.department_code !== req.user.departmentCode) {
      return res.status(403).json({ error: 'Forbidden for teams outside your department' });
    }
    if (req.user.role === 'student') {
      const me = await getStudentByUserId(req.user.id);
      if (!me || me.department_code !== team.department_code) {
        return res.status(403).json({ error: 'Forbidden for teams outside your department' });
      }
    }

    res.json(await hydrateTeam(team));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/', authenticateToken, async (req: any, res) => {
  if (!['student', 'tutor', 'admin', 'superadmin', 'owner'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const { name, sport, department_code, captain_prn, allow_member_leave } = req.body || {};
  if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 80) {
    return res.status(400).json({ error: 'Team name must be between 2 and 80 characters' });
  }
  if (typeof sport !== 'string' || sport.trim().length < 2 || sport.trim().length > 50) {
    return res.status(400).json({ error: 'Valid sport is required' });
  }
  if (/\brelay\b/i.test(sport.trim()) && req.user.role !== 'tutor') {
    return res.status(403).json({ error: 'Only department tutors can manage relay teams' });
  }

  try {
    const typeError = await disabledTypeError(prisma, eventTypeOfSport(sport));
    if (typeError) return res.status(403).json({ error: typeError });
    const settings = await getTeamSettings();
    const allowLeave = allow_member_leave === undefined ? settings.allowTeamLeave : Boolean(allow_member_leave);

    let deptCode = '';
    let deptName = '';
    let captain: any = null;

    if (req.user.role === 'student') {
      const me = await getStudentByUserId(req.user.id);
      if (!me) return res.status(404).json({ error: 'Student profile not found' });
      if (!me.department_code) return res.status(400).json({ error: 'Your student profile has no department assigned' });
      deptCode = me.department_code;
      deptName = me.department_name || DEPARTMENTS.find((d) => d.code === deptCode)?.name || deptCode;
      captain = me;
    } else {
      const requestedDept = typeof department_code === 'string' ? department_code.trim().toUpperCase() : '';
      if (!['admin', 'superadmin', 'owner', 'tutor', 'student'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (req.user.role === 'tutor') {
        const dbTutor = await prisma.tutor.findUnique({
          where: { user_id: Number(req.user.id) },
          select: { department_code: true },
        });
        if (!dbTutor?.department_code) return res.status(403).json({ error: 'Tutor department is not configured' });
        if (requestedDept && requestedDept !== dbTutor.department_code) {
          return res.status(403).json({ error: 'Tutors can only create teams in their assigned department' });
        }
        deptCode = dbTutor.department_code;
      } else {
        deptCode = requestedDept;
      }
      const deptObj =
        (await prisma.department.findUnique({ where: { code: deptCode }, select: { code: true, name: true } })) ||
        DEPARTMENTS.find((d) => d.code === deptCode);
      if (!deptObj) return res.status(400).json({ error: 'Select a valid department' });
      deptName = deptObj.name;

      if (typeof captain_prn !== 'string' || !captain_prn.trim()) {
        return res.status(400).json({ error: 'Captain PRN is required' });
      }
      const { rows: capRows } = await pool.query(
        `SELECT s.* FROM students s
         JOIN users u ON u.id = s.user_id
         WHERE LOWER(s.prn) = LOWER($1) AND u.is_active = true AND u.approval_status = 'approved'`,
        [captain_prn.trim()]
      );
      captain = capRows[0];
      if (!captain) return res.status(404).json({ error: 'No active approved student found with that captain PRN' });
      if (captain.department_code !== deptCode) {
        return res.status(400).json({ error: `Captain must belong to ${deptCode}` });
      }
    }

    const cleanSport = sport.trim();
    const cleanName = name.trim();

    const txOutcome = await prisma.$transaction(async (tx) => {
      await lockTeamLimits(tx);
      const currentSettings = await getTeamSettings(tx);
      const maxMembers = getSportTeamLimit(cleanSport, currentSettings.maxMembersBySport, currentSettings.defaultMaxMembers);
      const conflictRows: Array<{ name: string }> = await tx.$queryRaw`
        SELECT t.name
        FROM sports_team_members tm
        JOIN sports_teams t ON t.id = tm.team_id
        WHERE tm.student_id = ${captain.id} AND tm.status = 'accepted' AND t.status = 'active' AND LOWER(t.sport) = LOWER(${cleanSport})
      `;
      if (conflictRows[0]) {
        return {
          errorStatus: 409 as const,
          error: `${captain.name} is already a member of active ${cleanSport} team "${conflictRows[0].name}"`,
        };
      }

      const team = await tx.sportsTeam.create({
        data: {
          name: cleanName,
          sport: cleanSport,
          department_code: deptCode,
          department_name: deptName,
          captain_student_id: captain.id,
          max_members: maxMembers,
          allow_member_leave: allowLeave,
          created_by: req.user.id,
        },
      });

      await tx.sportsTeamMember.create({
        data: {
          team_id: team.id,
          student_id: captain.id,
          role: 'captain',
          status: 'accepted',
          invited_by: req.user.id,
          responded_at: new Date(),
        },
      });

      await logAction(req.user.id, 'CREATE', 'sports_teams', String(team.id), `Created ${cleanSport} team ${cleanName} (${deptCode})`, tx);
      return { id: team.id };
    });

    if ('errorStatus' in txOutcome && txOutcome.errorStatus) {
      return res.status(txOutcome.errorStatus).json({ error: txOutcome.error });
    }
    const createdId = txOutcome.id;

    if (req.user.role !== 'student' && captain.user_id !== req.user.id) {
      await createNotification({
        userId: captain.user_id,
        type: 'team_created',
        title: 'Assigned as Team Captain',
        message: `You have been appointed captain of ${cleanName} (${cleanSport} - ${deptCode}).`,
        link: '/student/teams',
        entityType: 'sports_team',
        entityId: createdId,
      });
    }

    const { rows: teamRows } = await pool.query(
      `SELECT t.*, sc.name AS captain_name, sc.prn AS captain_prn, sc.chest_number AS captain_chest
       FROM sports_teams t
       JOIN students sc ON sc.id = t.captain_student_id
       WHERE t.id = $1`,
      [createdId]
    );
    invalidateCachePrefix('points:');
    res.status(201).json(await hydrateTeam(teamRows[0]));
  } catch (e: any) {
    if (isUniqueViolation(e)) {
      return res.status(409).json({ error: 'Only one active team is allowed for each department and sport' });
    }
    res.status(500).json({ error: e.message });
  }
});

router.put('/:id', authenticateToken, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Team not found' });
  try {
    const team = await prisma.sportsTeam.findUnique({ where: { id } });
    if (!team) return res.status(404).json({ error: 'Team not found' });
    if (!(await canManageTeam(req.user, team))) return res.status(403).json({ error: 'Forbidden' });

    const { name, max_members, allow_member_leave, status, captain_prn } = req.body || {};
    if (max_members !== undefined) {
      if (!['admin', 'superadmin', 'owner'].includes(req.user.role)) {
        return res.status(403).json({ error: 'Only Admin or Superadmin can change sport team limits' });
      }
      return res.status(400).json({ error: 'Team limits are configured per sport in Team Management settings' });
    }

    let nextCaptainId = team.captain_student_id;
    let newCaptainUserId: number | null = null;
    if (typeof captain_prn === 'string' && captain_prn.trim() && ['admin', 'superadmin', 'owner', 'tutor'].includes(req.user.role)) {
      const { rows } = await pool.query(
        `SELECT s.id, s.user_id, s.department_code
         FROM students s
         JOIN users u ON u.id = s.user_id
         WHERE LOWER(s.prn) = LOWER($1) AND u.is_active = true AND u.approval_status = 'approved'`,
        [captain_prn.trim()]
      );
      const candidate = rows[0];
      if (!candidate) return res.status(404).json({ error: 'Captain student PRN not found' });
      if (candidate.department_code !== team.department_code) {
        return res.status(400).json({ error: `Captain must belong to ${team.department_code}` });
      }
      const inTeam = await prisma.sportsTeamMember.findUnique({
        where: { team_id_student_id: { team_id: team.id, student_id: candidate.id } },
        select: { status: true },
      });
      if (!inTeam || inTeam.status !== 'accepted') {
        return res.status(400).json({ error: 'New captain must already be an accepted member of the team' });
      }
      nextCaptainId = candidate.id;
      newCaptainUserId = candidate.user_id;
    }

    const nextName = typeof name === 'string' && name.trim() ? name.trim() : team.name;
    const nextAllowLeave = allow_member_leave !== undefined ? Boolean(allow_member_leave) : team.allow_member_leave;
    const nextStatus =
      (status === 'active' || status === 'inactive') && ['admin', 'superadmin', 'owner', 'tutor'].includes(req.user.role)
        ? status
        : team.status;

    if (nextStatus === 'inactive' && team.status === 'active') {
      const inActiveTournament = await prisma.tournamentTeam.findFirst({
        where: {
          team_id: team.id,
          status: 'registered',
          tournament: { status: { in: ['draft', 'registration_open', 'ongoing'] } },
        },
        select: { id: true },
      });
      if (inActiveTournament) {
        return res.status(409).json({ error: 'Withdraw the team from active tournaments before deactivating it' });
      }
    }
    if (nextStatus === 'active' && team.status !== 'active') {
      const conflicts: Array<{ student_name: string; team_name: string }> = await pool
        .query(
          `SELECT s.name AS student_name, t2.name AS team_name
           FROM sports_team_members tm1
           JOIN students s ON s.id = tm1.student_id
           JOIN sports_team_members tm2 ON tm2.student_id = tm1.student_id AND tm2.team_id != tm1.team_id AND tm2.status = 'accepted'
           JOIN sports_teams t2 ON t2.id = tm2.team_id AND t2.status = 'active' AND LOWER(t2.sport) = LOWER($2)
           WHERE tm1.team_id = $1 AND tm1.status = 'accepted'
           LIMIT 1`,
          [team.id, team.sport]
        )
        .then((r) => r.rows);
      if (conflicts[0]) {
        return res.status(409).json({
          error: `${conflicts[0].student_name} already belongs to active ${team.sport} team "${conflicts[0].team_name}"`,
        });
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.sportsTeam.update({
        where: { id: team.id },
        data: {
          name: nextName,
          allow_member_leave: nextAllowLeave,
          status: nextStatus,
          captain_student_id: nextCaptainId,
        },
      });
      if (nextCaptainId !== team.captain_student_id) {
        await tx.sportsTeamMember.updateMany({
          where: { team_id: team.id, student_id: team.captain_student_id },
          data: { role: 'member' },
        });
        await tx.sportsTeamMember.updateMany({
          where: { team_id: team.id, student_id: nextCaptainId },
          data: { role: 'captain' },
        });
      }
      await logAction(req.user.id, 'UPDATE', 'sports_teams', String(team.id), `Updated team ${nextName}`, tx);
    });
    invalidateCachePrefix('points:');

    if (newCaptainUserId && nextCaptainId !== team.captain_student_id) {
      await createNotification({
        userId: newCaptainUserId,
        type: 'team_captain_assigned',
        title: 'Captain Role Assigned',
        message: `You are now the captain of ${nextName} (${team.sport}).`,
        link: '/student/teams',
        entityType: 'sports_team',
        entityId: team.id,
      });
    }

    const { rows: updatedRows } = await pool.query(
      `SELECT t.*, sc.name AS captain_name, sc.prn AS captain_prn, sc.chest_number AS captain_chest
       FROM sports_teams t
       JOIN students sc ON sc.id = t.captain_student_id
       WHERE t.id = $1`,
      [team.id]
    );
    res.json(await hydrateTeam(updatedRows[0]));
  } catch (e: any) {
    if (isUniqueViolation(e)) {
      return res.status(409).json({ error: 'Another team in this department and sport already uses that name' });
    }
    res.status(500).json({ error: e.message });
  }
});

router.post('/:id/invite', authenticateToken, async (req: any, res) => {
  const id = Number(req.params.id);
  const prn = typeof req.body?.prn === 'string' ? req.body.prn.trim() : '';
  if (!prn) return res.status(400).json({ error: 'Student PRN is required' });

  try {
    const team = await prisma.sportsTeam.findFirst({ where: { id, status: 'active' } });
    if (!team) return res.status(404).json({ error: 'Active team not found' });
    const typeError = await disabledTypeError(prisma, eventTypeOfSport(team.sport));
    if (typeError) return res.status(403).json({ error: typeError });
    if (/\brelay\b/i.test(team.sport) && req.user.role !== 'tutor') {
      return res.status(403).json({ error: 'Only department tutors can add members to relay teams' });
    }
    if (!(await canManageTeam(req.user, team))) {
      return res.status(403).json({ error: 'Only the team captain, department tutor, or admin can invite members' });
    }

    const { rows: stuRows } = await pool.query(
      `SELECT s.*, u.is_active, u.approval_status
       FROM students s
       JOIN users u ON u.id = s.user_id
       WHERE LOWER(s.prn) = LOWER($1)`,
      [prn]
    );
    const student = stuRows[0];
    if (!student || !student.is_active || student.approval_status !== 'approved') {
      return res.status(404).json({ error: 'No active approved student found with that PRN' });
    }
    if (student.department_code !== team.department_code) {
      return res.status(403).json({
        error: `Student belongs to ${student.department_code || 'another department'}, but this team is restricted to ${team.department_code}`,
      });
    }

    const existingInThisTeam = await prisma.sportsTeamMember.findUnique({
      where: { team_id_student_id: { team_id: team.id, student_id: student.id } },
    });
    if (existingInThisTeam) {
      if (existingInThisTeam.status === 'accepted') {
        return res.status(409).json({ error: 'Student is already a member of this team' });
      }
      if (existingInThisTeam.status === 'pending') {
        return res.status(409).json({ error: 'An invitation is already pending for this student' });
      }
    }

    const { rows: otherRows } = await pool.query(
      `SELECT t.name
       FROM sports_team_members tm
       JOIN sports_teams t ON t.id = tm.team_id
       WHERE tm.student_id = $1 AND tm.team_id != $2 AND tm.status = 'accepted' AND t.status = 'active' AND LOWER(t.sport) = LOWER($3)`,
      [student.id, team.id, team.sport]
    );
    if (otherRows[0]) {
      return res.status(409).json({ error: `${student.name} is already a member of ${team.sport} team "${otherRows[0].name}"` });
    }

    await prisma.$transaction(async (tx) => {
      await lockTeamLimits(tx);
      await tx.$queryRaw`SELECT id FROM sports_teams WHERE id = ${team.id} FOR UPDATE`;
      const currentTeam = await tx.sportsTeam.findUnique({ where: { id: team.id }, select: { sport: true, status: true } });
      if (!currentTeam || currentTeam.status !== 'active') {
        throw Object.assign(new Error('Active team not found'), { statusCode: 404 });
      }
      const currentSettings = await getTeamSettings(tx);
      const effectiveMax = getSportTeamLimit(currentTeam.sport, currentSettings.maxMembersBySport, currentSettings.defaultMaxMembers);
      const occupied = await tx.sportsTeamMember.count({
        where: { team_id: team.id, status: { in: ['accepted', 'pending'] } },
      });
      if (occupied >= effectiveMax) {
        throw Object.assign(new Error(`Team has reached its maximum size limit (${effectiveMax})`), { statusCode: 409 });
      }
      const current = await tx.sportsTeamMember.findUnique({
        where: { team_id_student_id: { team_id: team.id, student_id: student.id } },
      });
      if (current?.status === 'accepted' || current?.status === 'pending') {
        throw Object.assign(new Error(current.status === 'accepted' ? 'Student is already a member of this team' : 'An invitation is already pending for this student'), { statusCode: 409 });
      }
      if (current) {
        await tx.sportsTeamMember.update({
          where: { id: current.id },
          data: { status: 'pending', role: 'member', invited_by: req.user.id, invited_at: new Date(), responded_at: null },
        });
      } else {
        await tx.sportsTeamMember.create({
          data: { team_id: team.id, student_id: student.id, role: 'member', status: 'pending', invited_by: req.user.id },
        });
      }
    });

    await createNotification({
      userId: student.user_id,
      type: 'team_invitation',
      title: 'Sports Team Invitation',
      message: `You were invited to join ${team.name} (${team.sport} · ${team.department_code}).`,
      link: '/student/teams',
      entityType: 'sports_team',
      entityId: team.id,
    });

    await logAction(req.user.id, 'INVITE', 'sports_team_members', `${team.id}-${student.id}`, `Invited PRN ${student.prn} to team ${team.name}`);
    res.status(201).json({ success: true, message: `Invitation sent to ${student.name}` });
  } catch (e: any) {
    res.status(e.statusCode || (isUniqueViolation(e) ? 409 : 500)).json({
      error: !e.statusCode && isUniqueViolation(e) ? 'A conflicting team membership already exists' : e.message,
    });
  }
});

router.post('/:id/respond', authenticateToken, requireStudent, async (req: any, res) => {
  const id = Number(req.params.id);
  const action = req.body?.action;
  if (action !== 'accept' && action !== 'reject') {
    return res.status(400).json({ error: 'action must be "accept" or "reject"' });
  }

  try {
    const me = await getStudentByUserId(req.user.id);
    if (!me) return res.status(404).json({ error: 'Student profile not found' });

    const team = await prisma.sportsTeam.findFirst({ where: { id, status: 'active' } });
    if (!team) return res.status(404).json({ error: 'Active team not found' });
    if (action === 'accept') {
      const typeError = await disabledTypeError(prisma, eventTypeOfSport(team.sport));
      if (typeError) return res.status(403).json({ error: typeError });
    }
    if (/\brelay\b/i.test(team.sport)) {
      return res.status(403).json({ error: 'Students cannot modify relay team memberships' });
    }

    const membership = await prisma.sportsTeamMember.findUnique({
      where: { team_id_student_id: { team_id: team.id, student_id: me.id } },
    });
    if (!membership || membership.status !== 'pending') {
      return res.status(404).json({ error: 'No pending invitation found for this team' });
    }

    const nextStatus = action === 'accept' ? 'accepted' : 'rejected';
    await prisma.$transaction(async (tx) => {
      if (action === 'accept') {
        await lockTeamLimits(tx);
        await tx.$queryRaw`SELECT id FROM sports_teams WHERE id = ${team.id} FOR UPDATE`;
        const currentTeam = await tx.sportsTeam.findUnique({ where: { id: team.id }, select: { sport: true, department_code: true, status: true } });
        if (!currentTeam || currentTeam.status !== 'active') {
          throw Object.assign(new Error('Active team not found'), { statusCode: 404 });
        }
        if (me.department_code !== team.department_code) {
          throw Object.assign(new Error('Your department does not match this team'), { statusCode: 403 });
        }
        const currentSettings = await getTeamSettings(tx);
        const effectiveMax = getSportTeamLimit(currentTeam.sport, currentSettings.maxMembersBySport, currentSettings.defaultMaxMembers);
        const acceptedCount = await tx.sportsTeamMember.count({ where: { team_id: team.id, status: { in: ['accepted', 'pending'] } } });
        if (acceptedCount > effectiveMax) {
          throw Object.assign(new Error('This team is already full'), { statusCode: 409 });
        }
        const conflicts: Array<{ name: string }> = await tx.$queryRaw`
          SELECT t.name
          FROM sports_team_members tm
          JOIN sports_teams t ON t.id = tm.team_id
          WHERE tm.student_id = ${me.id} AND tm.team_id != ${team.id} AND tm.status = 'accepted' AND t.status = 'active' AND LOWER(t.sport) = LOWER(${team.sport})
        `;
        if (conflicts[0]) {
          throw Object.assign(new Error(`You already belong to active ${team.sport} team "${conflicts[0].name}"`), { statusCode: 409 });
        }
      }

      const updated = await tx.sportsTeamMember.updateMany({
        where: { id: membership.id, status: 'pending' },
        data: { status: nextStatus, responded_at: new Date() },
      });
      if (updated.count === 0) {
        throw Object.assign(new Error('No pending invitation found for this team'), { statusCode: 404 });
      }
      await logAction(req.user.id, 'UPDATE', 'sports_team_members', String(membership.id), `Student ${nextStatus} invitation for team ${team.name}`, tx);
    });

    const captainUserId = await getStudentUserId(team.captain_student_id);
    if (captainUserId) {
      await createNotification({
        userId: captainUserId,
        type: action === 'accept' ? 'team_invite_accepted' : 'team_invite_rejected',
        title: `Team Invitation ${action === 'accept' ? 'Accepted' : 'Rejected'}`,
        message: `${me.name} (${me.prn}) ${action === 'accept' ? 'joined' : 'declined'} ${team.name}.`,
        link: '/student/teams',
        entityType: 'sports_team',
        entityId: team.id,
      });
    }

    res.json({ success: true, status: nextStatus });
  } catch (e: any) {
    res.status(e?.statusCode || 500).json({ error: e.message });
  }
});

router.post('/:id/leave', authenticateToken, requireStudent, async (req: any, res) => {
  const id = Number(req.params.id);
  try {
    const me = await getStudentByUserId(req.user.id);
    if (!me) return res.status(404).json({ error: 'Student profile not found' });

    const team = await prisma.sportsTeam.findFirst({ where: { id, status: 'active' } });
    if (!team) return res.status(404).json({ error: 'Active team not found' });
    if (/\brelay\b/i.test(team.sport)) {
      return res.status(403).json({ error: 'Relay team memberships can only be modified by your department tutor' });
    }

    const settings = await getTeamSettings();
    if (!settings.allowTeamLeave || !team.allow_member_leave) {
      return res.status(403).json({ error: 'Leaving teams is currently disabled by policy' });
    }
    if (team.captain_student_id === me.id) {
      return res.status(400).json({ error: 'Team captains cannot leave without reassigning captaincy or deleting the team' });
    }

    const membership = await prisma.sportsTeamMember.findFirst({
      where: { team_id: team.id, student_id: me.id, status: 'accepted' },
      select: { id: true },
    });
    if (!membership) return res.status(404).json({ error: 'You are not an active member of this team' });

    await prisma.sportsTeamMember.update({
      where: { id: membership.id },
      data: { status: 'left', responded_at: new Date() },
    });

    const captainUserId = await getStudentUserId(team.captain_student_id);
    if (captainUserId) {
      await createNotification({
        userId: captainUserId,
        type: 'team_member_left',
        title: 'Team Member Left',
        message: `${me.name} left ${team.name}.`,
        link: '/student/teams',
        entityType: 'sports_team',
        entityId: team.id,
      });
    }

    await logAction(req.user.id, 'LEAVE', 'sports_team_members', String(membership.id), `Student left team ${team.name}`);
    res.json({ success: true });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.delete('/:id/members/:studentId', authenticateToken, async (req: any, res) => {
  const id = Number(req.params.id);
  const targetStudentId = Number(req.params.studentId);
  try {
    const team = await prisma.sportsTeam.findUnique({ where: { id } });
    if (!team) return res.status(404).json({ error: 'Team not found' });
    if (/\brelay\b/i.test(team.sport) && req.user.role !== 'tutor') {
      return res.status(403).json({ error: 'Only department tutors can manage relay team members' });
    }
    if (!(await canManageTeam(req.user, team))) {
      return res.status(403).json({ error: 'Only the team captain, department tutor, or admin can remove members' });
    }
    if (targetStudentId === team.captain_student_id) {
      return res.status(400).json({ error: 'Cannot remove the team captain directly' });
    }

    const membership = await prisma.sportsTeamMember.findFirst({
      where: { team_id: team.id, student_id: targetStudentId, status: { in: ['accepted', 'pending'] } },
    });
    if (!membership) return res.status(404).json({ error: 'Member or pending invitation not found' });

    await prisma.sportsTeamMember.update({
      where: { id: membership.id },
      data: { status: 'removed', responded_at: new Date() },
    });

    const studentUserId = await getStudentUserId(targetStudentId);
    if (studentUserId) {
      await createNotification({
        userId: studentUserId,
        type: 'team_member_removed',
        title: membership.status === 'pending' ? 'Team Invitation Cancelled' : 'Removed from Sports Team',
        message:
          membership.status === 'pending'
            ? `Your pending invitation to ${team.name} was cancelled.`
            : `You were removed from ${team.name} (${team.sport}).`,
        link: '/student/teams',
        entityType: 'sports_team',
        entityId: team.id,
      });
    }

    await logAction(req.user.id, 'REMOVE', 'sports_team_members', `${team.id}-${targetStudentId}`, `Removed student ${targetStudentId} from team ${team.name}`);
    res.json({ success: true });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.delete('/:id', authenticateToken, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Team not found' });
  try {
    const team = await prisma.sportsTeam.findUnique({ where: { id } });
    if (!team) return res.status(404).json({ error: 'Team not found' });
    if (!(await canManageTeam(req.user, team))) return res.status(403).json({ error: 'Forbidden' });

    const inTournament = await prisma.tournamentTeam.findFirst({
      where: {
        team_id: team.id,
        status: 'registered',
        tournament: { status: { in: ['draft', 'registration_open', 'ongoing'] } },
      },
      select: { id: true },
    });
    if (inTournament) {
      return res.status(409).json({ error: 'Withdraw the team from registered tournaments before deactivating it' });
    }

    const memberUserIds = await getTeamMemberUserIds(team.id);
    await prisma.$transaction(async (tx) => {
      await tx.sportsTeam.update({ where: { id: team.id }, data: { status: 'inactive' } });
      await logAction(req.user.id, 'DEACTIVATE', 'sports_teams', String(team.id), `Deactivated team ${team.name}`, tx);
    });

    await notifyUsers(memberUserIds, {
      type: 'team_disbanded',
      title: 'Team Deactivated',
      message: `${team.name} (${team.sport}) has been deactivated.`,
      link: '/student/teams',
      entityType: 'sports_team',
      entityId: team.id,
    });

    invalidateCachePrefix('points:');
    res.json({ success: true });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
