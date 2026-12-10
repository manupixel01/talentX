import express from 'express';
import { prisma, pool, isUniqueViolation, isRosterLockedError } from '../db/database';
import { authenticateToken, requireOwner } from '../middleware/auth';
import { logAction } from '../middleware/audit';
import { hashPassword } from '../lib/security';
import {
  ensureUniqueEmail,
  ensureUniqueUsername,
  parseOptionalEmail,
  parseOptionalPhone,
  parseRequiredName,
  parseRequiredUsername,
  resolvePasswordPayload,
} from '../lib/adminAccountHelpers';

const router = express.Router();

const MANAGED_ROLES = new Set(['admin', 'superadmin']);

function parseManagedRole(raw: unknown): 'admin' | 'superadmin' | null {
  const clean = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (clean === 'admin' || clean === 'superadmin') return clean;
  return null;
}

router.use(authenticateToken, requireOwner);

router.get('/overview', async (req: any, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM users u WHERE u.role = 'superadmin' AND u.is_active = true) AS "activeSuperadmins",
        (SELECT COUNT(*)::int FROM users u WHERE u.role = 'admin' AND u.is_active = true AND NOT EXISTS (SELECT 1 FROM tutors t WHERE t.user_id = u.id)) AS "activeAdmins",
        (SELECT COUNT(*)::int FROM tutors t JOIN users u ON u.id = t.user_id WHERE u.is_active = true) AS "activeTutors",
        (SELECT COUNT(*)::int FROM judges j WHERE j.is_active = true) AS "activeJudges",
        (SELECT COUNT(*)::int FROM students s JOIN users u ON u.id = s.user_id WHERE u.is_active = true) AS "activeStudents",
        (SELECT COUNT(*)::int FROM events) AS "totalEvents"
    `);
    res.json({
      owner: { id: req.user.id, username: req.user.username, name: req.user.name, role: req.user.role },
      counts: rows[0] || {},
    });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/privileged-users', async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT a.id, a.user_id, a.name, a.email, a.phone, a.created_at, a.updated_at,
              u.username, u.role,
              CASE WHEN u.is_active THEN 1 ELSE 0 END AS is_active,
              CASE WHEN u.must_change_password THEN 1 ELSE 0 END AS must_change_password
       FROM admins a
       JOIN users u ON a.user_id = u.id
       WHERE u.role IN ('superadmin', 'admin')
         AND NOT EXISTS (SELECT 1 FROM tutors t WHERE t.user_id = u.id)
       ORDER BY CASE WHEN u.role = 'superadmin' THEN 0 ELSE 1 END, a.created_at ASC, a.id ASC`
    );
    res.json(rows);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/privileged-users', async (req: any, res: any) => {
  const role = parseManagedRole(req.body?.role === undefined ? 'admin' : req.body.role);
  if (!role) {
    return res.status(400).json({ error: 'Role must be admin or superadmin' });
  }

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
      if (!(await ensureUniqueUsername(tx, usernameCheck.value))) {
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
          role,
          must_change_password: pwCheck.isTemporary,
        },
      });
      const created = await tx.admin.create({
        data: {
          user_id: user.id,
          name: nameCheck.value,
          email: emailCheck.value,
          phone: phoneCheck.value,
        },
      });
      await logAction(
        req.user.id,
        'OWNER_CREATE_USER',
        'users',
        String(user.id),
        `Owner created ${role} account ${usernameCheck.value} (${pwCheck.isTemporary ? 'temporary' : 'custom'} password)`,
        tx
      );
      return { ok: true as const, id: created.id, userId: user.id };
    });

    if ('errorStatus' in outcome && outcome.errorStatus) {
      return res.status(outcome.errorStatus).json({ error: outcome.error });
    }

    res.status(201).json({
      success: true,
      id: outcome.id,
      user_id: outcome.userId,
      role,
      must_change_password: pwCheck.isTemporary,
      ...(pwCheck.isTemporary ? { temporary_password: pwCheck.plainPassword } : {}),
    });
  } catch (e: any) {
    if (isUniqueViolation(e)) return res.status(409).json({ error: 'Username or email already exists' });
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.put('/privileged-users/:id', async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Not found' });

  const { name, email, phone, username, role } = req.body || {};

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
    if (!admin || !MANAGED_ROLES.has(admin.user.role)) {
      return res.status(404).json({ error: 'Account not found' });
    }
    if (admin.user_id === req.user.id) {
      return res.status(403).json({ error: 'Use My Account settings to manage your own account' });
    }

    let nextRole = admin.user.role as 'admin' | 'superadmin';
    if (role !== undefined) {
      const parsedRole = parseManagedRole(role);
      if (!parsedRole) return res.status(400).json({ error: 'Role must be admin or superadmin' });
      nextRole = parsedRole;
    }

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

    const roleChanged = nextRole !== admin.user.role;
    const outcome = await prisma.$transaction(async (tx) => {
      if (username !== undefined && nextUsername.toLowerCase() !== admin.user.username.toLowerCase()) {
        if (!(await ensureUniqueUsername(tx, nextUsername, admin.user_id))) {
          return { errorStatus: 409 as const, error: 'Username or email already exists' };
        }
      }
      if (email !== undefined && !(await ensureUniqueEmail(tx, nextEmail, admin.user_id))) {
        return { errorStatus: 409 as const, error: 'Username or email already exists' };
      }

      await tx.admin.update({
        where: { id },
        data: { name: nextName, email: nextEmail, phone: nextPhone },
      });
      if (username !== undefined || email !== undefined || roleChanged) {
        await tx.user.update({
          where: { id: admin.user_id },
          data: {
            ...(username !== undefined ? { username: nextUsername } : {}),
            ...(email !== undefined ? { email: nextEmail } : {}),
            ...(roleChanged ? { role: nextRole } : {}),
          },
        });
      }
      if (roleChanged) {
        await tx.session.deleteMany({ where: { user_id: admin.user_id } });
      }
      await logAction(
        req.user.id,
        'OWNER_UPDATE_USER',
        'users',
        String(admin.user_id),
        `Owner updated ${nextUsername}${roleChanged ? ` (role ${admin.user.role} -> ${nextRole})` : ''}`,
        tx
      );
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

router.patch('/privileged-users/:id/status', async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Not found' });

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
        user: { select: { role: true, username: true } },
      },
    });
    if (!admin || !MANAGED_ROLES.has(admin.user.role)) return res.status(404).json({ error: 'Account not found' });
    if (admin.user_id === req.user.id) return res.status(400).json({ error: 'You cannot change your own status' });

    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: admin.user_id }, data: { is_active: nextActive } });
      if (!nextActive) {
        await tx.session.deleteMany({ where: { user_id: admin.user_id } });
      }
      await logAction(
        req.user.id,
        nextActive ? 'OWNER_ACTIVATE_USER' : 'OWNER_DEACTIVATE_USER',
        'users',
        String(admin.user_id),
        `Owner ${nextActive ? 'activated' : 'deactivated'} ${admin.user.role} ${admin.user.username}`,
        tx
      );
    });
    res.json({ success: true, is_active: nextActive ? 1 : 0 });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/privileged-users/:id/reset-password', async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Not found' });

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
    if (!admin || !MANAGED_ROLES.has(admin.user.role)) return res.status(404).json({ error: 'Account not found' });
    if (admin.user_id === req.user.id) return res.status(403).json({ error: 'Use My Account settings to change your password' });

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
        'OWNER_RESET_PASSWORD',
        'users',
        String(admin.user_id),
        `Owner reset password for ${admin.user.role} ${admin.user.username} (${pwCheck.isTemporary ? 'temporary' : 'custom'})`,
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

export default router;
