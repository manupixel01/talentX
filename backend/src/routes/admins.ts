import express from 'express';
import { Prisma } from '@prisma/client';
import { prisma, pool, isUniqueViolation, isRosterLockedError } from '../db/database';
import { authenticateToken, requireSuperAdmin } from '../middleware/auth';
import { logAction } from '../middleware/audit';
import { generateTemporaryPassword, hashPassword, validatePasswordStrength } from '../lib/security';

const router = express.Router();

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^[+\d][\d\s().-]{5,19}$/;
const USERNAME_REGEX = /^[A-Za-z0-9_.-]{2,64}$/;

function rejectRoleEscalation(body: any): string | null {
  if (body?.role !== undefined && String(body.role).trim() !== 'admin') {
    return 'Privilege escalation is not permitted through admin management';
  }
  return null;
}

function parseOptionalEmail(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, error: 'Email must be text' };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > 254 || !EMAIL_REGEX.test(trimmed)) {
    return { ok: false, error: 'Enter a valid email address' };
  }
  return { ok: true, value: trimmed };
}

function parseOptionalPhone(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, error: 'Phone must be text' };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (!PHONE_REGEX.test(trimmed)) {
    return { ok: false, error: 'Enter a valid phone number' };
  }
  return { ok: true, value: trimmed };
}

function parseRequiredName(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return { ok: false, error: 'Full name is required' };
  if (trimmed.length > 120) return { ok: false, error: 'Full name must be 120 characters or fewer' };
  return { ok: true, value: trimmed };
}

function parseRequiredUsername(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return { ok: false, error: 'Username is required' };
  if (!USERNAME_REGEX.test(trimmed)) {
    return {
      ok: false,
      error: 'Username must be 2–64 characters using letters, numbers, dots, underscores, or hyphens',
    };
  }
  return { ok: true, value: trimmed };
}

function resolvePasswordPayload(
  body: any
):
  | { ok: true; isTemporary: boolean; plainPassword: string }
  | { ok: false; error: string } {
  const rawMode = body?.passwordMode ?? body?.mode;
  if (rawMode !== undefined && rawMode !== 'custom' && rawMode !== 'temporary') {
    return { ok: false, error: 'Invalid password mode' };
  }

  const rawPassword = typeof body?.password === 'string' ? body.password : '';
  const hasConfirm = body?.confirmPassword !== undefined || body?.confirm_password !== undefined;
  const rawConfirm =
    body?.confirmPassword !== undefined
      ? body.confirmPassword
      : body?.confirm_password !== undefined
        ? body.confirm_password
        : undefined;

  const isCustom = rawMode === 'custom' || (rawMode === undefined && rawPassword.length > 0);
  if (!isCustom) {
    return { ok: true, isTemporary: true, plainPassword: generateTemporaryPassword() };
  }

  if (!rawPassword) {
    return { ok: false, error: 'Password is required' };
  }
  if (hasConfirm && rawConfirm !== rawPassword) {
    return { ok: false, error: 'Passwords do not match' };
  }
  const strengthError = validatePasswordStrength(rawPassword);
  if (strengthError) {
    return { ok: false, error: strengthError };
  }
  return { ok: true, isTemporary: false, plainPassword: rawPassword };
}

async function ensureUniqueEmail(
  tx: Prisma.TransactionClient,
  email: string | null,
  excludeUserId?: number
): Promise<boolean> {
  if (!email || typeof tx.user.findFirst !== 'function') return true;
  const existing = await tx.user.findFirst({
    where: {
      email: { equals: email, mode: 'insensitive' },
      ...(excludeUserId !== undefined ? { NOT: { id: excludeUserId } } : {}),
    },
    select: { id: true },
  });
  return !existing;
}

router.get('/', authenticateToken, requireSuperAdmin, async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT a.id, a.user_id, a.name, a.email, a.phone, a.created_at, a.updated_at,
              u.username,
              CASE WHEN u.is_active THEN 1 ELSE 0 END AS is_active,
              CASE WHEN u.must_change_password THEN 1 ELSE 0 END AS must_change_password
       FROM admins a
       JOIN users u ON a.user_id = u.id
       WHERE u.role = 'admin' AND NOT EXISTS (SELECT 1 FROM tutors t WHERE t.user_id = u.id)
       ORDER BY a.created_at ASC, a.id ASC`
    );
    res.json(rows);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/', authenticateToken, requireSuperAdmin, async (req: any, res: any) => {
  const roleError = rejectRoleEscalation(req.body);
  if (roleError) return res.status(403).json({ error: roleError });

  const nameCheck = parseRequiredName(req.body?.name);
  if (!nameCheck.ok) return res.status(400).json({ error: nameCheck.error });

  const usernameCheck = parseRequiredUsername(req.body?.username);
  if (!usernameCheck.ok) return res.status(400).json({ error: usernameCheck.error });

  const emailCheck = parseOptionalEmail(req.body?.email);
  if (!emailCheck.ok) return res.status(400).json({ error: emailCheck.error });

  const phoneCheck = parseOptionalPhone(req.body?.phone);
  if (!phoneCheck.ok) return res.status(400).json({ error: phoneCheck.error });

  const pwCheck = resolvePasswordPayload(req.body);
  if (!pwCheck.ok) return res.status(400).json({ error: pwCheck.error });

  try {
    const hash = await hashPassword(pwCheck.plainPassword);

    const outcome = await prisma.$transaction(async (tx) => {
      const existingUsername =
        typeof tx.user.findFirst === 'function'
          ? await tx.user.findFirst({
              where: { username: { equals: usernameCheck.value, mode: 'insensitive' } },
              select: { id: true },
            })
          : await tx.user.findUnique({
              where: { username: usernameCheck.value },
              select: { id: true },
            });
      if (existingUsername) {
        return { errorStatus: 409 as const, error: 'Username or email already exists' };
      }

      if (!(await ensureUniqueEmail(tx, emailCheck.value))) {
        return { errorStatus: 409 as const, error: 'Username or email already exists' };
      }

      const user = await tx.user.create({
        data: {
          username: usernameCheck.value,
          email: emailCheck.value,
          password_hash: hash,
          role: 'admin',
          must_change_password: pwCheck.isTemporary,
        },
      });
      const createdAdmin = await tx.admin.create({
        data: {
          user_id: user.id,
          name: nameCheck.value,
          email: emailCheck.value,
          phone: phoneCheck.value,
        },
      });
      await logAction(
        req.user.id,
        'CREATE',
        'admins',
        String(createdAdmin.id),
        `Created admin ${usernameCheck.value} (${pwCheck.isTemporary ? 'temporary' : 'custom'} password)`,
        tx
      );
      return { ok: true as const, id: createdAdmin.id, userId: user.id };
    });

    if ('errorStatus' in outcome && outcome.errorStatus) {
      return res.status(outcome.errorStatus).json({ error: outcome.error });
    }

    res.status(201).json({
      success: true,
      id: outcome.id,
      user_id: outcome.userId,
      must_change_password: pwCheck.isTemporary,
      ...(pwCheck.isTemporary ? { temporary_password: pwCheck.plainPassword } : {}),
    });
  } catch (e: any) {
    if (isUniqueViolation(e)) return res.status(409).json({ error: 'Username or email already exists' });
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/:id', authenticateToken, requireSuperAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Not found' });
  try {
    const { rows } = await pool.query(
      `SELECT a.id, a.user_id, a.name, a.email, a.phone, a.created_at, a.updated_at,
              u.username,
              CASE WHEN u.is_active THEN 1 ELSE 0 END AS is_active,
              CASE WHEN u.must_change_password THEN 1 ELSE 0 END AS must_change_password
       FROM admins a
       JOIN users u ON a.user_id = u.id
       WHERE a.id = $1 AND u.role = 'admin' AND NOT EXISTS (SELECT 1 FROM tutors t WHERE t.user_id = u.id)`,
      [id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.put('/:id', authenticateToken, requireSuperAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Not found' });

  const roleError = rejectRoleEscalation(req.body);
  if (roleError) return res.status(403).json({ error: roleError });

  const { name, email, phone, username } = req.body || {};

  try {
    const admin = await prisma.admin.findUnique({
      where: { id },
      select: {
        user_id: true,
        name: true,
        email: true,
        phone: true,
        user: { select: { role: true, username: true } },
      },
    });
    if (!admin || admin.user.role !== 'admin') return res.status(404).json({ error: 'Not found' });

    let nextName = admin.name;
    if (name !== undefined) {
      const nameCheck = parseRequiredName(name);
      if (!nameCheck.ok) return res.status(400).json({ error: nameCheck.error });
      nextName = nameCheck.value;
    }

    let nextUsername = admin.user.username;
    if (username !== undefined) {
      const usernameCheck = parseRequiredUsername(username);
      if (!usernameCheck.ok) return res.status(400).json({ error: usernameCheck.error });
      nextUsername = usernameCheck.value;
    }

    let nextEmail = admin.email;
    if (email !== undefined) {
      const emailCheck = parseOptionalEmail(email);
      if (!emailCheck.ok) return res.status(400).json({ error: emailCheck.error });
      nextEmail = emailCheck.value;
    }

    let nextPhone = admin.phone;
    if (phone !== undefined) {
      const phoneCheck = parseOptionalPhone(phone);
      if (!phoneCheck.ok) return res.status(400).json({ error: phoneCheck.error });
      nextPhone = phoneCheck.value;
    }

    const outcome = await prisma.$transaction(async (tx) => {
      if (username !== undefined && nextUsername.toLowerCase() !== admin.user.username.toLowerCase()) {
        const dupUser = await tx.user.findFirst({
          where: { username: { equals: nextUsername, mode: 'insensitive' }, NOT: { id: admin.user_id } },
          select: { id: true },
        });
        if (dupUser) return { errorStatus: 409 as const, error: 'Username or email already exists' };
      }

      if (email !== undefined && !(await ensureUniqueEmail(tx, nextEmail, admin.user_id))) {
        return { errorStatus: 409 as const, error: 'Username or email already exists' };
      }

      await tx.admin.update({
        where: { id },
        data: { name: nextName, email: nextEmail, phone: nextPhone },
      });
      if (username !== undefined || email !== undefined) {
        await tx.user.update({
          where: { id: admin.user_id },
          data: {
            ...(username !== undefined ? { username: nextUsername } : {}),
            ...(email !== undefined ? { email: nextEmail } : {}),
          },
        });
      }
      await logAction(req.user.id, 'UPDATE', 'admins', String(id), `Updated admin ${nextUsername}`, tx);
      return { ok: true as const };
    });

    if ('errorStatus' in outcome && outcome.errorStatus) {
      return res.status(outcome.errorStatus).json({ error: outcome.error });
    }
    res.json({ success: true });
  } catch (e: any) {
    if (isUniqueViolation(e)) return res.status(409).json({ error: 'Username or email already exists' });
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.patch('/:id/status', authenticateToken, requireSuperAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Not found' });

  const roleError = rejectRoleEscalation(req.body);
  if (roleError) return res.status(403).json({ error: roleError });

  const rawActive = req.body?.is_active;
  let nextActive: boolean;
  if (typeof rawActive === 'boolean') nextActive = rawActive;
  else if (rawActive === 1 || rawActive === 0) nextActive = Boolean(rawActive);
  else return res.status(400).json({ error: 'is_active must be a boolean' });

  try {
    const admin = await prisma.admin.findUnique({
      where: { id },
      select: {
        user_id: true,
        user: { select: { role: true, is_active: true, username: true } },
      },
    });
    if (!admin || admin.user.role !== 'admin') return res.status(404).json({ error: 'Not found' });
    if (!nextActive && admin.user_id === req.user.id) {
      return res.status(400).json({ error: 'You cannot deactivate your own account' });
    }

    await prisma.$transaction(async (tx) => {
      if (nextActive) {
        await tx.user.update({ where: { id: admin.user_id }, data: { is_active: true } });
        await logAction(req.user.id, 'ACTIVATE', 'admins', String(id), `Activated admin ${admin.user.username}`, tx);
      } else {
        await tx.user.update({ where: { id: admin.user_id }, data: { is_active: false } });
        await tx.session.deleteMany({ where: { user_id: admin.user_id } });
        await logAction(req.user.id, 'DEACTIVATE', 'admins', String(id), `Deactivated admin ${admin.user.username}`, tx);
      }
    });

    res.json({ success: true, is_active: nextActive ? 1 : 0 });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/:id/reset-password', authenticateToken, requireSuperAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Not found' });

  const roleError = rejectRoleEscalation(req.body);
  if (roleError) return res.status(403).json({ error: roleError });

  const pwCheck = resolvePasswordPayload(req.body);
  if (!pwCheck.ok) return res.status(400).json({ error: pwCheck.error });

  try {
    const admin = await prisma.admin.findUnique({
      where: { id },
      select: {
        user_id: true,
        user: { select: { role: true, username: true } },
      },
    });
    if (!admin || admin.user.role !== 'admin') return res.status(404).json({ error: 'Not found' });

    const hash = await hashPassword(pwCheck.plainPassword);
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: admin.user_id },
        data: {
          password_hash: hash,
          must_change_password: pwCheck.isTemporary,
          failed_login_attempts: 0,
          locked_until: null,
        },
      });
      await tx.session.deleteMany({ where: { user_id: admin.user_id } });
      await logAction(
        req.user.id,
        'RESET_PASSWORD',
        'admins',
        String(id),
        `Reset password for admin ${admin.user.username} (${pwCheck.isTemporary ? 'temporary' : 'custom'})`,
        tx
      );
    });

    res.json({
      success: true,
      must_change_password: pwCheck.isTemporary,
      message: pwCheck.isTemporary
        ? 'Temporary password generated and existing sessions invalidated'
        : 'Password updated and existing sessions invalidated',
      ...(pwCheck.isTemporary ? { temporary_password: pwCheck.plainPassword } : {}),
    });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.delete('/:id', authenticateToken, requireSuperAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Not found' });

  try {
    const admin = await prisma.admin.findUnique({
      where: { id },
      select: { user_id: true, user: { select: { role: true, username: true } } },
    });
    if (!admin || admin.user.role !== 'admin') return res.status(404).json({ error: 'Not found' });
    if (admin.user_id === req.user.id) return res.status(400).json({ error: 'You cannot deactivate your own account' });

    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: admin.user_id }, data: { is_active: false } });
      await tx.session.deleteMany({ where: { user_id: admin.user_id } });
      await logAction(req.user.id, 'DELETE', 'admins', String(id), `Deactivated admin ${admin.user.username}`, tx);
    });
    res.json({ success: true });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

export default router;
