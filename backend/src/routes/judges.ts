import express from 'express';
import { prisma, pool, isUniqueViolation, isRosterLockedError } from '../db/database';
import { authenticateToken, requireAdmin, requireJudge } from '../middleware/auth';
import { logAction } from '../middleware/audit';
import { hashPassword, validatePasswordStrength } from '../lib/security';

const router = express.Router();

router.get('/', authenticateToken, requireAdmin, async (req, res) => {
  const search = req.query.search as string;
  const status = req.query.status as string;

  try {
    const conditions: string[] = ['1=1'];
    const params: any[] = [];

    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(`(j.name ILIKE $${idx} OR j.phone ILIKE $${idx} OR j.email ILIKE $${idx} OR u.username ILIKE $${idx})`);
    }
    if (status === 'active') conditions.push('u.is_active = true');
    if (status === 'inactive') conditions.push('u.is_active = false');

    const { rows: judges } = await pool.query(
      `SELECT j.id, j.user_id, j.name, j.email, j.phone, j.created_at, j.updated_at,
              u.username,
              CASE WHEN u.is_active THEN 1 ELSE 0 END AS is_active
       FROM judges j
       JOIN users u ON j.user_id = u.id
       WHERE ${conditions.join(' AND ')}
       ORDER BY j.name ASC`,
      params
    );

    const { rows: assignments } = await pool.query(
      `SELECT ja.judge_id, e.id AS event_id, e.name AS event_name, c.name AS category_name
       FROM judge_assignments ja
       JOIN events e ON ja.event_id = e.id
       JOIN categories c ON e.category_id = c.id`
    );

    for (const judge of judges) {
      judge.assigned_events = assignments.filter((a) => a.judge_id === judge.id);
    }
    res.json(judges);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/my/events', authenticateToken, requireJudge, async (req: any, res) => {
  try {
    const judge = await prisma.judge.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true } });
    if (!judge) return res.status(404).json({ error: 'Judge profile not found' });

    const { rows } = await pool.query(
      `SELECT e.*, c.name AS category_name,
              CASE WHEN e.results_finalized THEN 1 ELSE 0 END AS results_finalized,
              CASE WHEN e.is_active THEN 1 ELSE 0 END AS is_active,
              (SELECT COUNT(*)::int FROM event_registrations er WHERE er.event_id = e.id AND er.status IN ('registered','confirmed')) AS participant_count
       FROM judge_assignments ja
       JOIN events e ON ja.event_id = e.id
       JOIN categories c ON e.category_id = c.id
       WHERE ja.judge_id = $1 AND e.is_active = true`,
      [judge.id]
    );
    res.json(rows);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/available-users', authenticateToken, requireAdmin, async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, username, email, username AS name, role
       FROM users
       WHERE role NOT IN ('admin', 'superadmin', 'owner', 'student')
         AND is_active = true
         AND id NOT IN (SELECT user_id FROM judges)`
    );
    res.json(rows);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/my/profile', authenticateToken, requireJudge, async (req: any, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT j.id, j.name, j.email, j.phone, u.username
       FROM judges j
       JOIN users u ON u.id = j.user_id
       WHERE j.user_id = $1`,
      [req.user.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Judge profile not found' });
    res.json(rows[0]);
  } catch {
    res.status(500).json({ error: 'Failed to load judge profile' });
  }
});

router.put('/my/profile', authenticateToken, requireJudge, async (req: any, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
  if (!name || !email || !phone) return res.status(400).json({ error: 'Name, email and phone number are required' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address' });
  if (!/^[+\d][\d\s().-]{5,19}$/.test(phone)) return res.status(400).json({ error: 'Enter a valid phone number' });

  try {
    const judge = await prisma.judge.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true } });
    if (!judge) return res.status(404).json({ error: 'Judge profile not found' });

    await prisma.$transaction(async (tx) => {
      await tx.judge.update({
        where: { id: judge.id },
        data: { name, email: email || null, phone: phone || null },
      });
      await tx.user.update({
        where: { id: Number(req.user.id) },
        data: { email: email || null },
      });
      await logAction(req.user.id, 'UPDATE', 'judge_profile', String(judge.id), 'Judge updated own profile', tx);
    });
    res.json({ success: true, profile: { name, email, phone } });
  } catch (e: any) {
    if (isUniqueViolation(e)) return res.status(409).json({ error: 'That email address is already in use' });
    res.status(500).json({ error: 'Failed to update judge profile' });
  }
});

router.get('/:id', authenticateToken, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Not found' });
  try {
    const { rows } = await pool.query(
      `SELECT j.id, j.user_id, j.name, j.email, j.phone, j.created_at, j.updated_at,
              u.username,
              CASE WHEN u.is_active THEN 1 ELSE 0 END AS is_active
       FROM judges j
       JOIN users u ON j.user_id = u.id
       WHERE j.id = $1`,
      [id]
    );
    const judge = rows[0];
    if (!judge) return res.status(404).json({ error: 'Not found' });

    const { rows: assignedEvents } = await pool.query(
      `SELECT e.id, e.name, c.name AS category_name
       FROM judge_assignments ja
       JOIN events e ON ja.event_id = e.id
       JOIN categories c ON e.category_id = c.id
       WHERE ja.judge_id = $1 AND e.is_active = true`,
      [judge.id]
    );
    judge.assigned_events = assignedEvents;
    res.json(judge);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/', authenticateToken, requireAdmin, async (req: any, res) => {
  const { name, email, phone, username, password, user_id } = req.body || {};
  const hasExistingUserId = user_id !== undefined && user_id !== null && user_id !== '';
  const cleanName = typeof name === 'string' ? name.trim() : '';
  const cleanUsername = typeof username === 'string' ? username.trim() : '';

  if (!cleanName) {
    return res.status(400).json({ error: 'Judge name is required' });
  }
  if (!hasExistingUserId && !cleanUsername) {
    return res.status(400).json({ error: 'Name and username are required for new users' });
  }

  try {
    let initialPassword: string | undefined;
    if (!hasExistingUserId) {
      if (typeof password !== 'string' || password.length === 0) {
        return res.status(400).json({ error: 'Initial password is required' });
      }
      const strengthError = validatePasswordStrength(password);
      if (strengthError) return res.status(400).json({ error: strengthError });
      initialPassword = password;
    }

    let createdError: { status: number; message: string } | null = null;
    let finalUserId = hasExistingUserId ? Number(user_id) : 0;
    const passwordHash = initialPassword ? await hashPassword(initialPassword) : null;

    const createdJudgeId = await prisma.$transaction(async (tx) => {
      if (hasExistingUserId) {
        if (!Number.isInteger(finalUserId) || finalUserId <= 0) {
          createdError = { status: 400, message: 'Invalid user_id' };
          return;
        }
        const user = await tx.user.findUnique({ where: { id: finalUserId }, select: { id: true, role: true } });
        if (!user) {
          createdError = { status: 404, message: 'User not found' };
          return;
        }
        if (user.role !== 'judge') {
          createdError = { status: 400, message: 'Only existing judge accounts can be linked' };
          return;
        }

        const existingJudge = await tx.judge.findUnique({ where: { user_id: finalUserId }, select: { id: true } });
        if (existingJudge) {
          createdError = { status: 409, message: 'User is already a judge' };
          return;
        }
      } else {
        const createdUser = await tx.user.create({
          data: {
            username: cleanUsername,
            email: email || null,
            password_hash: passwordHash!,
            role: 'judge',
            must_change_password: false,
          },
        });
        finalUserId = createdUser.id;
      }

      const createdJudge = await tx.judge.create({
        data: { user_id: finalUserId, name: cleanName, email: email || null, phone: phone || null },
        select: { id: true },
      });
      await logAction(
        req.user.id,
        'CREATE',
        'judges',
        String(createdJudge.id),
        hasExistingUserId ? `Linked judge for user ${finalUserId}` : `Created judge ${cleanUsername} (user ${finalUserId})`,
        tx
      );
      return createdJudge.id;
    });
    if (createdError) return res.status((createdError as any).status).json({ error: (createdError as any).message });
    res.status(201).json({
      success: true,
      id: createdJudgeId,
      user_id: finalUserId,
    });
  } catch (e: any) {
    if (isUniqueViolation(e)) return res.status(409).json({ error: 'Username or email already exists' });
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

/**
 * Reset or change a judge account's password while preserving judge profile and assignments.
 */
async function handleJudgePasswordReset(req: any, res: express.Response) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Judge not found' });

  const rawPassword =
    typeof req.body?.password === 'string'
      ? req.body.password
      : typeof req.body?.newPassword === 'string'
        ? req.body.newPassword
        : '';

  if (!rawPassword) {
    return res.status(400).json({ error: 'New password is required' });
  }
  const strengthError = validatePasswordStrength(rawPassword);
  if (strengthError) {
    return res.status(400).json({ error: strengthError });
  }

  try {
    const judge = await prisma.judge.findUnique({
      where: { id },
      select: {
        id: true,
        user_id: true,
        user: { select: { id: true, role: true, username: true } },
      },
    });
    if (!judge || !judge.user) {
      return res.status(404).json({ error: 'Judge not found' });
    }
    if (judge.user.role === 'owner' || judge.user.role === 'superadmin' || judge.user.role === 'admin') {
      return res.status(403).json({ error: 'Cannot reset this privileged account' });
    }

    const hash = await hashPassword(rawPassword);
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: judge.user_id },
        data: {
          password_hash: hash,
          must_change_password: false,
          failed_login_attempts: 0,
          locked_until: null,
        },
      });
      await tx.session.deleteMany({ where: { user_id: judge.user_id } });
      await logAction(req.user.id, 'reset_judge_password', 'judges', String(judge.id), `Reset password for judge ${judge.user.username}`, tx);
    });

    res.json({
      success: true,
      message: 'Judge password updated and existing sessions invalidated',
    });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
}

router.post('/:id/reset-password', authenticateToken, requireAdmin, handleJudgePasswordReset);
router.put('/:id/password', authenticateToken, requireAdmin, handleJudgePasswordReset);

router.put('/:id', authenticateToken, requireAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Not found' });
  const { name, email, phone, username } = req.body || {};

  try {
    const judge = await prisma.judge.findUnique({
      where: { id },
      select: { user_id: true, name: true, email: true, phone: true },
    });
    if (!judge) return res.status(404).json({ error: 'Not found' });
    if (name !== undefined && !String(name).trim()) {
      return res.status(400).json({ error: 'Judge name cannot be empty' });
    }

    const nextEmail = email !== undefined ? (email ? String(email).trim() : null) : judge.email;
    const nextPhone = phone !== undefined ? (phone ? String(phone).trim() : null) : judge.phone;

    await prisma.$transaction(async (tx) => {
      await tx.judge.update({
        where: { id },
        data: {
          name: name !== undefined ? String(name).trim() : judge.name,
          email: nextEmail,
          phone: nextPhone,
        },
      });
      if (username !== undefined || email !== undefined) {
        await tx.user.update({
          where: { id: judge.user_id },
          data: {
            ...(username ? { username: String(username).trim() } : {}),
            ...(email !== undefined ? { email: nextEmail } : {}),
          },
        });
      }
      await logAction(req.user.id, 'UPDATE', 'judges', String(id), `Updated judge ${id}`, tx);
    });
    res.json({ success: true });
  } catch (e: any) {
    if (isUniqueViolation(e)) return res.status(409).json({ error: 'Username or email already exists' });
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.delete('/:id', authenticateToken, requireAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Not found' });

  try {
    const judge = await prisma.judge.findUnique({ where: { id }, select: { user_id: true } });
    if (!judge) return res.status(404).json({ error: 'Not found' });

    await prisma.$transaction(async (tx) => {
      await tx.judge.update({ where: { id }, data: { is_active: false } });
      await tx.user.update({ where: { id: judge.user_id }, data: { is_active: false } });
      await tx.session.deleteMany({ where: { user_id: judge.user_id } });
      await logAction(req.user.id, 'DELETE', 'judges', String(id), `Deactivated judge ${id}`, tx);
    });
    res.json({ success: true });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/:id/assignments', authenticateToken, requireAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  const { eventIds } = req.body || {};
  if (!Array.isArray(eventIds)) return res.status(400).json({ error: 'eventIds must be an array' });
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Judge not found' });

  const cleanIds = Array.from(new Set(eventIds.map((e: any) => Number(e))));
  if (cleanIds.some((eid) => !Number.isInteger(eid) || eid <= 0)) {
    return res.status(400).json({ error: 'All eventIds must be valid positive integers' });
  }

  try {
    const judge = await prisma.judge.findUnique({ where: { id }, select: { id: true } });
    if (!judge) return res.status(404).json({ error: 'Judge not found' });

    const outcome = await prisma.$transaction(async (tx) => {
      const existingRows = await tx.judgeAssignment.findMany({
        where: { judge_id: id },
        select: { event_id: true },
      });
      const existingSet = new Set(existingRows.map((r) => r.event_id));
      const targetSet = new Set(cleanIds);

      const toRemove = existingRows.map((r) => r.event_id).filter((eid) => !targetSet.has(eid));
      const toAdd = cleanIds.filter((eid) => !existingSet.has(eid));

      for (const addId of toAdd) {
        const count = await tx.judgeAssignment.count({ where: { event_id: addId } });
        if (count >= 5) {
          return { errorStatus: 400 as const, error: `Maximum 5 judges per event allowed (event ${addId})` };
        }
      }

      if (toRemove.length > 0) {
        await tx.judgeAssignment.deleteMany({
          where: { judge_id: id, event_id: { in: toRemove } },
        });
      }
      if (toAdd.length > 0) {
        await tx.judgeAssignment.createMany({
          data: toAdd.map((event_id) => ({ judge_id: id, event_id })),
        });
      }
      await logAction(req.user.id, 'UPDATE', 'judge_assignments', String(id), `Updated assignments for judge ${id}`, tx);
      return { ok: true as const };
    });

    if ('errorStatus' in outcome && outcome.errorStatus) {
      return res.status(outcome.errorStatus).json({ error: outcome.error });
    }
    res.json({ success: true });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

export default router;
