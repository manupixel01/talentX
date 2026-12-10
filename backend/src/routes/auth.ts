import { Router, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import { prisma, pool, isUniqueViolation, isRosterLockedError } from '../db/database';
import { authenticateToken, isAdminEquivalentRole, isSuperAdminOrOwner, requireAdmin } from '../middleware/auth';
import { logAction } from '../middleware/audit';
import { DEPARTMENTS, getBranchClassification, generateChestNumber } from '../lib/studentLogic';
import { JWT_SECRET } from '../config';
import {
  ACCOUNT_LOCKOUT_DURATION_MS,
  MAX_FAILED_LOGIN_ATTEMPTS,
  generateTemporaryPassword,
  hashPassword,
  validatePasswordStrength,
} from '../lib/security';

const router = Router();

function parseOptionalDate(val: any): Date | null {
  if (!val || typeof val !== 'string' || !val.trim()) return null;
  const s = val.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt;
}

router.get('/me', authenticateToken, async (req: any, res: Response) => {
  res.json({
    id: req.user.id,
    username: req.user.username,
    role: req.user.role,
    name: req.user.name,
    mustChangePassword: req.user.mustChangePassword ? 1 : 0,
    ...(req.user.departmentCode ? { departmentCode: req.user.departmentCode, departmentName: req.user.departmentName } : {}),
  });
});

router.post('/login', async (req: any, res: Response) => {
  const { username, password } = req.body || {};
  const cleanUsername = typeof username === 'string' ? username.trim() : '';
  if (!cleanUsername || typeof password !== 'string' || !password) {
    return res.status(400).json({ error: 'Missing username or password' });
  }

  try {
    let user = await prisma.user.findUnique({ where: { username: cleanUsername } });

    if (!user) {
      const student = await prisma.student.findFirst({
        where: { prn: { equals: cleanUsername, mode: 'insensitive' } },
        select: { user_id: true },
      });
      if (student) {
        user = await prisma.user.findUnique({ where: { id: student.user_id } });
      }
    }

    if (!user) return res.status(401).json({ error: 'Invalid credentials' });

    if (user.locked_until && user.locked_until.getTime() > Date.now()) {
      const remainingMinutes = Math.max(1, Math.ceil((user.locked_until.getTime() - Date.now()) / 60000));
      return res.status(423).json({
        error: `Account temporarily locked due to repeated failed login attempts. Try again in ${remainingMinutes} minute(s).`,
      });
    }

    if (user.role === 'student' && password === '123' && (await bcrypt.compare('123', user.password_hash))) {
      const replacementHash = await hashPassword(randomUUID());
      await prisma.$transaction([
        prisma.user.update({
          where: { id: user.id },
          data: { password_hash: replacementHash, must_change_password: true },
        }),
        prisma.session.deleteMany({ where: { user_id: user.id } }),
      ]);
      return res.status(403).json({
        error: 'Shared default student passwords have been disabled for security. Contact your administrator or tutor for a unique temporary password.',
      });
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      const resetExpiredCounter = user.locked_until && user.locked_until.getTime() <= Date.now();
      const nextAttempts = (resetExpiredCounter ? 0 : user.failed_login_attempts) + 1;
      const shouldLock = nextAttempts >= MAX_FAILED_LOGIN_ATTEMPTS;
      const lockedUntil = shouldLock ? new Date(Date.now() + ACCOUNT_LOCKOUT_DURATION_MS) : null;

      await prisma.user.update({
        where: { id: user.id },
        data: { failed_login_attempts: nextAttempts, locked_until: lockedUntil },
      });

      if (shouldLock) {
        await logAction(user.id, 'login_locked', 'user', user.id.toString(), `Account locked for 15 minutes after ${nextAttempts} failed attempts`);
        return res.status(423).json({
          error: 'Account temporarily locked after 5 failed login attempts. Try again in 15 minutes.',
        });
      }

      return res.status(401).json({ error: 'Invalid credentials' });
    }

    if (user.role === 'student' && user.approval_status === 'pending') {
      return res.status(403).json({
        error: 'Your registration is waiting for admin approval. You can log in after your account is approved.',
      });
    }
    if (user.role === 'student' && user.approval_status === 'rejected') {
      return res.status(403).json({
        error: 'Your student registration was not approved. Please contact the administrator.',
      });
    }
    if (!user.is_active) {
      return res.status(403).json({ error: 'Your account is disabled. Please contact the administrator.' });
    }

    const tutorProfile = await prisma.tutor.findUnique({
      where: { user_id: user.id },
      select: { name: true, department_code: true, department_name: true },
    });

    const effectiveRole = tutorProfile ? 'tutor' : user.role;
    let name = tutorProfile?.name || user.username;

    if (effectiveRole === 'owner' || effectiveRole === 'superadmin' || effectiveRole === 'admin') {
      const p = await prisma.admin.findUnique({ where: { user_id: user.id }, select: { name: true } });
      if (p) name = p.name;
    } else if (effectiveRole === 'judge') {
      const p = await prisma.judge.findUnique({ where: { user_id: user.id }, select: { name: true, is_active: true } });
      if (p && !p.is_active) {
        return res.status(403).json({ error: 'Your account is disabled. Please contact the administrator.' });
      }
      if (p) name = p.name;
    } else if (effectiveRole === 'student') {
      const p = await prisma.student.findUnique({ where: { user_id: user.id }, select: { name: true } });
      if (p) name = p.name;
    }

    const payload = {
      id: user.id,
      username: user.username,
      role: effectiveRole,
      name,
      mustChangePassword: user.must_change_password ? 1 : 0,
      ...(tutorProfile ? { departmentCode: tutorProfile.department_code, departmentName: tutorProfile.department_name } : {}),
    };

    const sessionId = randomUUID();
    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: '7d', jwtid: sessionId });
    const nowMs = BigInt(Date.now());
    const expiresAtMs = BigInt(Date.now() + 7 * 86400000);

    await prisma.$transaction([
      ...(user.failed_login_attempts > 0 || user.locked_until !== null
        ? [prisma.user.update({ where: { id: user.id }, data: { failed_login_attempts: 0, locked_until: null } })]
        : []),
      prisma.session.deleteMany({ where: { expires_at: { lte: nowMs } } }),
      prisma.session.create({ data: { id: sessionId, user_id: user.id, expires_at: expiresAtMs } }),
    ]);

    await logAction(user.id, 'login', 'user', user.id.toString(), 'User logged in');
    res.json({ token, user: payload });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Login failed' });
  }
});

router.post('/register', async (req: any, res: Response) => {
  let { name, prn, admission_number, class_course, division, semester, gender, date_of_birth, phone, email } = req.body || {};

  if (!name || !prn) return res.status(400).json({ error: 'Name and PRN are required' });
  if (typeof name !== 'string' || typeof prn !== 'string') return res.status(400).json({ error: 'Name and PRN must be text' });

  try {
    const setting = await prisma.systemSetting.findUnique({ where: { key: 'allow_student_self_register' } });
    if (setting?.value === 'false') return res.status(403).json({ error: 'Self registration is disabled' });

    const cleanName = name.trim().toUpperCase();
    const cleanPrn = prn.trim();
    if (!/^[A-Za-z0-9-]{3,32}$/.test(cleanPrn)) {
      return res.status(400).json({ error: 'PRN must be 3–32 alphanumeric characters or hyphens' });
    }
    const semInt = parseInt(semester, 10);
    if (isNaN(semInt) || semInt < 1 || semInt > 6) {
      return res.status(400).json({ error: 'Semester must be between 1 and 6' });
    }

    const existingPrn = await prisma.student.findFirst({
      where: { prn: { equals: cleanPrn, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existingPrn) {
      return res.status(409).json({ error: `A student with PRN "${cleanPrn}" is already registered` });
    }

    const deptCode = typeof class_course === 'string' && class_course.trim() ? class_course.trim().toUpperCase() : '';
    const officialDept = deptCode
      ? (await prisma.department.findUnique({ where: { code: deptCode }, select: { code: true, name: true } })) ||
        DEPARTMENTS.find((d) => d.code === deptCode)
      : DEPARTMENTS[0];
    if (!officialDept) {
      return res.status(400).json({ error: 'Select a valid department' });
    }
    const { branchCode, branchName } = getBranchClassification(officialDept.code, semInt);
    const temporaryPassword = generateTemporaryPassword();
    const hash = await hashPassword(temporaryPassword);
    const year = new Date().getFullYear();

    const username = await prisma.$transaction(async (tx) => {
      const chest_number = await generateChestNumber(officialDept.code, semInt, tx);
      const baseUsername = cleanName.split(' ')[0].toLowerCase().replace(/[^a-z0-9]/g, '') || 'student';
      const tempUsername = `__pending_${randomUUID()}`;

      const createdUser = await tx.user.create({
        data: {
          username: tempUsername,
          password_hash: hash,
          role: 'student',
          must_change_password: true,
          is_active: false,
          approval_status: 'pending',
        },
      });

      const seq = String(createdUser.id).padStart(3, '0');
      let finalUsername = `${baseUsername}${seq}`;
      let suffix = 1;
      while (await tx.user.findUnique({ where: { username: finalUsername }, select: { id: true } })) {
        finalUsername = `${baseUsername}${seq}${suffix++}`;
      }

      await tx.user.update({
        where: { id: createdUser.id },
        data: { username: finalUsername },
      });

      const studentId = `STU${year}${seq}`;
      await tx.student.create({
        data: {
          user_id: createdUser.id,
          student_id: studentId,
          prn: cleanPrn,
          admission_number: admission_number || null,
          name: cleanName,
          department_code: officialDept.code,
          department_name: officialDept.name,
          branch_code: branchCode,
          branch_name: branchName,
          class_course: class_course || null,
          division: division || null,
          semester: semInt,
          gender: gender || null,
          date_of_birth: parseOptionalDate(date_of_birth),
          phone: phone || null,
          email: email || null,
          chest_number,
        },
      });

      return finalUsername;
    });

    res.status(201).json({
      success: true,
      message: 'Registration submitted. Save your temporary password and wait for admin approval before logging in.',
      username,
      temporary_password: temporaryPassword,
    });
  } catch (e: any) {
    if (isUniqueViolation(e)) {
      return res.status(409).json({ error: 'Duplicate PRN, admission number, or username already exists' });
    }
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

// Admin review queue for student self-registration requests.
router.get('/student-approval-requests', authenticateToken, requireAdmin, async (_req: any, res: Response) => {
  try {
    const { rows } = await pool.query(
      `SELECT u.id AS user_id, u.username, u.created_at, s.id AS student_id, s.student_id AS student_code,
              s.prn, s.name, s.department_code, s.department_name, s.semester, s.phone, s.email
       FROM users u
       JOIN students s ON s.user_id = u.id
       WHERE u.role = 'student' AND u.approval_status = 'pending'
       ORDER BY u.created_at ASC`
    );
    res.json(rows);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.put('/student-approval-requests/:userId', authenticateToken, requireAdmin, async (req: any, res: Response) => {
  const { status } = req.body || {};
  if (!['approved', 'rejected'].includes(status)) {
    return res.status(400).json({ error: 'Status must be approved or rejected' });
  }
  const targetUserId = Number(req.params.userId);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return res.status(404).json({ error: 'Pending student request not found' });
  }
  try {
    const target = await prisma.user.findFirst({
      where: { id: targetUserId, role: 'student', approval_status: 'pending' },
      select: { id: true },
    });
    if (!target) return res.status(404).json({ error: 'Pending student request not found' });

    await prisma.user.update({
      where: { id: target.id },
      data: {
        approval_status: status,
        is_active: status === 'approved',
      },
    });
    await logAction(
      req.user.id,
      status === 'approved' ? 'approve_student_account' : 'reject_student_account',
      'user',
      String(target.id),
      `Student account ${status}`
    );
    res.json({
      success: true,
      message: status === 'approved' ? 'Student account approved' : 'Student registration rejected',
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/logout', authenticateToken, async (req: any, res: Response) => {
  try {
    await prisma.session.deleteMany({ where: { id: String(req.user.jti) } });
    await logAction(req.user.id, 'logout', 'user', req.user.id.toString(), 'User logged out');
    res.json({ success: true, message: 'Logged out successfully' });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

const USERNAME_REGEX = /^[A-Za-z0-9_.-]{2,64}$/;

function rejectForbiddenSelfAccountFields(body: any, currentUserId: number): string | null {
  if (!body || typeof body !== 'object') return null;
  if (
    body.role !== undefined ||
    body.permissions !== undefined ||
    body.is_active !== undefined ||
    body.isActive !== undefined ||
    body.approval_status !== undefined ||
    body.must_change_password !== undefined ||
    body.mustChangePassword !== undefined
  ) {
    return 'Cannot modify role, permissions, or account status';
  }
  const suppliedId = body.userId ?? body.user_id ?? body.id;
  if (suppliedId !== undefined && Number(suppliedId) !== currentUserId) {
    return 'Cannot modify another user account';
  }
  return null;
}

router.post('/change-password', authenticateToken, async (req: any, res: Response) => {
  const { currentPassword, newPassword } = req.body || {};
  const hasConfirm = req.body?.confirmPassword !== undefined || req.body?.confirm_password !== undefined;
  const rawConfirm =
    req.body?.confirmPassword !== undefined
      ? req.body.confirmPassword
      : req.body?.confirm_password !== undefined
        ? req.body.confirm_password
        : undefined;
  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
    return res.status(400).json({ error: 'Current and new passwords are required' });
  }
  if (hasConfirm && rawConfirm !== newPassword) {
    return res.status(400).json({ error: 'Passwords do not match' });
  }
  const strengthError = validatePasswordStrength(newPassword);
  if (strengthError) {
    return res.status(400).json({ error: strengthError });
  }
  if (newPassword === currentPassword) {
    return res.status(400).json({ error: 'Choose a password different from your current password' });
  }

  try {
    const user = await prisma.user.findUnique({ where: { id: Number(req.user.id) } });
    if (!user || !(await bcrypt.compare(currentPassword, user.password_hash))) {
      return res.status(401).json({ error: 'Invalid current password' });
    }

    const hash = await hashPassword(newPassword);
    await prisma.$transaction([
      prisma.user.update({
        where: { id: Number(req.user.id) },
        data: {
          password_hash: hash,
          must_change_password: false,
          failed_login_attempts: 0,
          locked_until: null,
        },
      }),
      prisma.session.deleteMany({
        where: { user_id: Number(req.user.id), NOT: { id: String(req.user.jti) } },
      }),
    ]);

    await logAction(req.user.id, 'change_password', 'user', req.user.id.toString(), 'User changed password');
    res.json({ success: true, message: 'Password updated' });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/account', authenticateToken, requireAdmin, async (req: any, res: Response) => {
  try {
    const userId = Number(req.user.id);
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        username: true,
        role: true,
        is_active: true,
        must_change_password: true,
        created_at: true,
        admin: { select: { name: true, email: true, phone: true } },
      },
    });
    if (!user || !isAdminEquivalentRole(user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    res.json({
      id: user.id,
      username: user.username,
      role: user.role,
      name: user.admin?.name || user.username,
      email: user.admin?.email || null,
      phone: user.admin?.phone || null,
      mustChangePassword: user.must_change_password ? 1 : 0,
      created_at: user.created_at,
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to load account settings' });
  }
});

router.put('/account', authenticateToken, requireAdmin, async (req: any, res: Response) => {
  const userId = Number(req.user.id);
  const forbidden = rejectForbiddenSelfAccountFields(req.body, userId);
  if (forbidden) return res.status(403).json({ error: forbidden });

  const cleanUsername = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  if (!cleanUsername) {
    return res.status(400).json({ error: 'Username is required' });
  }
  if (!USERNAME_REGEX.test(cleanUsername)) {
    return res.status(400).json({
      error: 'Username must be 2–64 characters using letters, numbers, dots, underscores, or hyphens',
    });
  }

  try {
    const current = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        username: true,
        role: true,
        must_change_password: true,
        admin: { select: { name: true } },
      },
    });
    if (!current || !isAdminEquivalentRole(current.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const existingDup = await prisma.user.findFirst({
      where: {
        username: { equals: cleanUsername, mode: 'insensitive' },
        NOT: { id: userId },
      },
      select: { id: true },
    });
    if (existingDup) {
      return res.status(409).json({ error: 'Username is already taken' });
    }

    const changed = cleanUsername !== current.username;
    const sessionId = String(req.user.jti);
    const expiresAtMs = BigInt(Date.now() + 7 * 86400000);

    await prisma.$transaction(async (tx) => {
      if (changed) {
        await tx.user.update({
          where: { id: userId },
          data: { username: cleanUsername },
        });
        await tx.session.updateMany({
          where: { id: sessionId, user_id: userId },
          data: { expires_at: expiresAtMs },
        });
        await logAction(
          userId,
          'UPDATE_USERNAME',
          'user',
          String(userId),
          `Updated own username from ${current.username} to ${cleanUsername}`,
          tx
        );
      }
    });

    const payload = {
      id: current.id,
      username: cleanUsername,
      role: current.role,
      name: current.admin?.name || cleanUsername,
      mustChangePassword: current.must_change_password ? 1 : 0,
    };
    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: '7d', jwtid: sessionId });

    res.json({
      success: true,
      message: changed ? 'Username updated' : 'Username unchanged',
      token,
      user: payload,
    });
  } catch (e: any) {
    if (isUniqueViolation(e)) {
      return res.status(409).json({ error: 'Username is already taken' });
    }
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message || 'Failed to update username' });
  }
});

router.post('/account/password', authenticateToken, requireAdmin, async (req: any, res: Response) => {
  const userId = Number(req.user.id);
  const forbidden = rejectForbiddenSelfAccountFields(req.body, userId);
  if (forbidden) return res.status(403).json({ error: forbidden });

  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
  const rawConfirm =
    req.body?.confirmPassword !== undefined ? req.body.confirmPassword : req.body?.confirm_password;
  const confirmPassword = typeof rawConfirm === 'string' ? rawConfirm : '';

  if (!currentPassword || !newPassword || !confirmPassword) {
    return res.status(400).json({ error: 'Current password, new password, and confirmation are required' });
  }
  if (confirmPassword !== newPassword) {
    return res.status(400).json({ error: 'Passwords do not match' });
  }
  const strengthError = validatePasswordStrength(newPassword);
  if (strengthError) {
    return res.status(400).json({ error: strengthError });
  }
  if (newPassword === currentPassword) {
    return res.status(400).json({ error: 'Choose a password different from your current password' });
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, password_hash: true },
    });
    if (!user || !isAdminEquivalentRole(user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (!(await bcrypt.compare(currentPassword, user.password_hash))) {
      return res.status(401).json({ error: 'Invalid current password' });
    }

    const hash = await hashPassword(newPassword);
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          password_hash: hash,
          must_change_password: false,
          failed_login_attempts: 0,
          locked_until: null,
        },
      });
      await tx.session.deleteMany({
        where: { user_id: userId, NOT: { id: String(req.user.jti) } },
      });
      await logAction(userId, 'change_password', 'user', String(userId), 'Account owner changed password', tx);
    });

    res.json({ success: true, message: 'Password updated and other active sessions invalidated' });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message || 'Failed to update password' });
  }
});

router.post('/admin-reset-password/:userId', authenticateToken, requireAdmin, async (req: any, res: Response) => {
  const userId = Number(req.params.userId);
  if (!Number.isInteger(userId) || userId <= 0) return res.status(404).json({ error: 'User not found' });

  try {
    const [target, targetTutor] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true } }),
      prisma.tutor.findUnique({ where: { user_id: userId }, select: { id: true } }),
    ]);
    if (!target) return res.status(404).json({ error: 'User not found' });
    if (
      target.role === 'owner' ||
      (target.role === 'superadmin' && req.user.role !== 'owner') ||
      (!targetTutor && target.role === 'admin' && !isSuperAdminOrOwner(req.user.role))
    ) {
      return res.status(403).json({ error: 'Cannot reset this privileged account' });
    }

    const supplied = typeof req.body?.newPassword === 'string' && req.body.newPassword.length > 0 ? req.body.newPassword : null;
    if (target.role === 'judge' && !supplied) {
      return res.status(400).json({ error: 'New password is required for judge accounts' });
    }
    if (supplied) {
      const strengthError = validatePasswordStrength(supplied);
      if (strengthError) return res.status(400).json({ error: strengthError });
    }
    const resetPassword = supplied || generateTemporaryPassword();
    const hash = await hashPassword(resetPassword);

    await prisma.$transaction([
      prisma.user.update({
        where: { id: userId },
        data: {
          password_hash: hash,
          must_change_password: target.role !== 'judge' && !supplied,
          failed_login_attempts: 0,
          locked_until: null,
        },
      }),
      prisma.session.deleteMany({ where: { user_id: userId } }),
    ]);

    await logAction(req.user.id, 'admin_reset_password', 'user', String(userId), 'Admin reset user password');
    res.json({
      success: true,
      ...(supplied ? {} : { temporary_password: resetPassword }),
      message: supplied
        ? 'Password updated and existing sessions invalidated'
        : 'Temporary password set and existing sessions invalidated',
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
