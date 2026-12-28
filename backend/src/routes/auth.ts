import { Router, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { prisma, pool, isUniqueViolation, isRosterLockedError } from '../db/database';
import { authenticateToken, isAdminEquivalentRole, isSuperAdminOrOwner, requireAdmin } from '../middleware/auth';
import { logAction } from '../middleware/audit';
import { decideStudentAccount, hasStudentApprovalHistory } from '../lib/studentApproval';
import { invalidateCachePrefix } from '../lib/cache';
import { DEPARTMENTS, getBranchClassification, generateChestNumber } from '../lib/studentLogic';
import { JWT_SECRET } from '../config';
import {
  ACCOUNT_LOCKOUT_DURATION_MS,
  MAX_FAILED_LOGIN_ATTEMPTS,
  hashPassword,
  validatePasswordStrength,
} from '../lib/security';

const router = Router();

async function lockLoginUser(tx: Prisma.TransactionClient, id: number) {
  const rows = await tx.$queryRaw<Array<{
    id: number; password_hash: string; failed_login_attempts: number; locked_until: Date | null;
    is_active: boolean; approval_status: string;
  }>>`SELECT id, password_hash, failed_login_attempts, locked_until, is_active, approval_status
     FROM users WHERE id = ${id} FOR UPDATE`;
  return rows[0];
}

function parseOptionalDate(val: any): Date | null {
  if (!val || typeof val !== 'string' || !val.trim()) return null;
  const s = val.trim();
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

// Keep sign-in independent of student approval history during rolling upgrades.
const loginSelect = {
  id: true,
  username: true,
  password_hash: true,
  role: true,
  approval_status: true,
  is_active: true,
  must_change_password: true,
  failed_login_attempts: true,
  locked_until: true,
} satisfies Prisma.UserSelect;

router.post('/login', async (req: any, res: Response) => {
  const { username, password } = req.body || {};
  const cleanUsername = typeof username === 'string' ? username.trim() : '';
  if (!cleanUsername || typeof password !== 'string' || !password) {
    return res.status(400).json({ error: 'Missing username or password' });
  }

  try {
    let user = await prisma.user.findUnique({ where: { username: cleanUsername }, select: loginSelect });

    if (!user) {
      user = await prisma.user.findFirst({
        where: { username: { equals: cleanUsername, mode: 'insensitive' } },
        select: loginSelect,
      });
    }

    if (!user) {
      const student = await prisma.student.findFirst({
        where: { prn: { equals: cleanUsername, mode: 'insensitive' } },
        select: { user_id: true },
      });
      if (student) {
        user = await prisma.user.findUnique({ where: { id: student.user_id }, select: loginSelect });
      }
    }

    if (!user) return res.status(401).json({ error: 'Invalid credentials' });

    if (user.locked_until && user.locked_until.getTime() > Date.now()) {
      const remainingMinutes = Math.max(1, Math.ceil((user.locked_until.getTime() - Date.now()) / 60000));
      return res.status(423).json({
        error: `Account temporarily locked due to repeated failed login attempts. Try again in ${remainingMinutes} minute(s).`,
      });
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      const attempt = await prisma.$transaction(async (tx) => {
        const current = await lockLoginUser(tx, user.id);
        if (!current || current.password_hash !== user.password_hash) return { changed: true };
        if (current.locked_until && current.locked_until.getTime() > Date.now()) return { locked: true };
        const nextAttempts = (current.locked_until ? 0 : current.failed_login_attempts) + 1;
        const locked = nextAttempts >= MAX_FAILED_LOGIN_ATTEMPTS;
        await tx.user.update({
          where: { id: user.id },
          select: { id: true },
          data: {
            failed_login_attempts: nextAttempts,
            locked_until: locked ? new Date(Date.now() + ACCOUNT_LOCKOUT_DURATION_MS) : null,
          },
        });
        return { locked, nextAttempts };
      });
      if (attempt.locked) {
        if (attempt.nextAttempts) await logAction(user.id, 'login_locked', 'user', user.id.toString(), `Account locked for 15 minutes after ${attempt.nextAttempts} failed attempts`);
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
      const decision = await prisma.user
        .findUnique({
          where: { id: user.id },
          select: { student_rejection_reason: true },
        })
        .catch((error) => {
          // Before migration 0009 the rejection reason is unavailable.
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2022') return null;
          throw error;
        });
      return res.status(403).json({
        error: decision?.student_rejection_reason
          ? `Your student registration was not approved. Reason: ${decision.student_rejection_reason}`
          : 'Your student registration was not approved. Please contact the administrator.',
      });
    }
    if (!user.is_active) {
      return res.status(403).json({ error: 'Your account is disabled. Please contact the administrator.' });
    }

    const tutorProfile = await prisma.tutor.findUnique({
      where: { user_id: user.id },
      select: { name: true, department_code: true, department_name: true },
    });

    const effectiveRole = user.role === 'admin' && tutorProfile ? 'tutor' : user.role;
    if (effectiveRole === 'tutor' && !tutorProfile) {
      return res.status(403).json({ error: 'Your tutor profile is incomplete. Contact the administrator.' });
    }
    let name = tutorProfile?.name || user.username;

    if (effectiveRole === 'owner' || effectiveRole === 'superadmin' || effectiveRole === 'admin') {
      const p = await prisma.admin.findUnique({ where: { user_id: user.id }, select: { name: true } });
      if (p) name = p.name;
    } else if (effectiveRole === 'judge') {
      const p = await prisma.judge.findUnique({ where: { user_id: user.id }, select: { name: true, is_active: true } });
      if (!p || !p.is_active) {
        return res.status(403).json({ error: 'Your account is disabled. Please contact the administrator.' });
      }
      if (p) name = p.name;
    } else if (effectiveRole === 'student') {
      const p = await prisma.student.findUnique({ where: { user_id: user.id }, select: { name: true } });
      if (!p) return res.status(403).json({ error: 'Your student profile is incomplete. Contact the administrator.' });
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

    const session = await prisma.$transaction(async (tx) => {
      const current = await lockLoginUser(tx, user.id);
      if (!current || current.password_hash !== user.password_hash || !current.is_active ||
          (user.role === 'student' && current.approval_status !== 'approved')) return 'changed';
      if (current.locked_until && current.locked_until.getTime() > Date.now()) return 'locked';
      if (current.failed_login_attempts > 0 || current.locked_until) {
        await tx.user.update({
          where: { id: user.id },
          select: { id: true },
          data: { failed_login_attempts: 0, locked_until: null },
        });
      }
      await tx.session.deleteMany({ where: { expires_at: { lte: nowMs } } });
      await tx.session.create({ data: { id: sessionId, user_id: user.id, expires_at: expiresAtMs } });
      return 'created';
    });
    if (session === 'locked') return res.status(423).json({ error: 'Account temporarily locked. Try again later.' });
    if (session !== 'created') return res.status(401).json({ error: 'Invalid credentials' });

    await logAction(user.id, 'login', 'user', user.id.toString(), 'User logged in');
    res.json({ token, user: payload });
  } catch {
    res.status(500).json({ error: 'Login failed' });
  }
});

router.post('/register', async (req: any, res: Response) => {
  const body = req.body || {};
  const requiredFields = ['name', 'prn', 'class_course', 'semester', 'gender', 'date_of_birth', 'phone', 'email'];
  const fieldErrors: Record<string, string> = {};
  for (const field of requiredFields) {
    const value = body[field];
    if ((typeof value !== 'string' && typeof value !== 'number') || !String(value).trim()) {
      fieldErrors[field] = `${field.replace(/_/g, ' ')} is required`;
    }
  }
  if (Object.keys(fieldErrors).length) {
    const firstError = Object.values(fieldErrors)[0];
    return res.status(400).json({ error: firstError, fieldErrors });
  }

  const name = String(body.name).trim();
  const cleanName = name.toUpperCase();
  const cleanPrn = String(body.prn).trim();
  const deptCode = String(body.class_course).trim().toUpperCase();
  const cleanGender = String(body.gender).trim().toLowerCase();
  const cleanPhone = String(body.phone).trim();
  const cleanEmail = String(body.email).trim().toLowerCase();
  const cleanAdmissionNumber = typeof body.admission_number === 'string' ? body.admission_number.trim() : '';
  const cleanDivision = typeof body.division === 'string' ? body.division.trim() : '';
  const rawDateOfBirth = String(body.date_of_birth).trim();
  const parsedDateOfBirth = parseOptionalDate(rawDateOfBirth);
  const rawSemester = String(body.semester).trim();
  const semInt = /^\d+$/.test(rawSemester) ? Number(rawSemester) : NaN;

  if (name.length < 2 || name.length > 100 || !/^[\p{L}][\p{L}\p{M} .'-]*$/u.test(name)) {
    fieldErrors.name = 'Enter a valid full name (2–100 letters, spaces, apostrophes, periods, or hyphens)';
  }
  if (!/^[A-Za-z0-9-]{3,32}$/.test(cleanPrn)) {
    fieldErrors.prn = 'PRN must be 3–32 alphanumeric characters or hyphens';
  }
  if (!/^[A-Za-z0-9]{2,12}$/.test(deptCode)) {
    fieldErrors.class_course = 'Select a valid department / course';
  }
  if (!Number.isInteger(semInt) || semInt < 1 || semInt > 6) {
    fieldErrors.semester = 'Semester must be between 1 and 6';
  }
  if (!['male', 'female', 'other'].includes(cleanGender)) {
    fieldErrors.gender = 'Select a valid gender';
  }
  if (!parsedDateOfBirth || rawDateOfBirth > new Date().toISOString().slice(0, 10)) {
    fieldErrors.date_of_birth = 'Enter a valid date of birth that is not in the future';
  }
  const phoneDigits = cleanPhone.replace(/\D/g, '');
  if (!/^\+?[0-9().\s-]{7,20}$/.test(cleanPhone) || phoneDigits.length < 7 || phoneDigits.length > 15) {
    fieldErrors.phone = 'Enter a valid phone number with 7–15 digits';
  }
  if (cleanEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
    fieldErrors.email = 'Enter a valid email address';
  }
  if (Object.keys(fieldErrors).length) {
    return res.status(400).json({ error: Object.values(fieldErrors)[0], fieldErrors });
  }

  try {
    const setting = await prisma.systemSetting.findUnique({ where: { key: 'allow_student_self_register' } });
    if (setting?.value === 'false') return res.status(403).json({ error: 'Self registration is disabled' });

    const existingPrn = await prisma.student.findFirst({
      where: { prn: { equals: cleanPrn, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existingPrn) {
      const message = `A student with PRN "${cleanPrn}" is already registered`;
      return res.status(409).json({ error: message, fieldErrors: { prn: message } });
    }

    const officialDept =
      (await prisma.department.findUnique({ where: { code: deptCode }, select: { code: true, name: true } })) ||
      DEPARTMENTS.find((d) => d.code === deptCode);
    if (!officialDept) {
      return res.status(400).json({ error: 'Select a valid department / course', fieldErrors: { class_course: 'Select a valid department / course' } });
    }
    const { branchCode, branchName } = getBranchClassification(officialDept.code, semInt);
    const initialPassword = typeof body.password === 'string' ? body.password : '';
    const passwordError = validatePasswordStrength(initialPassword);
    if (passwordError) return res.status(400).json({ error: passwordError, fieldErrors: { password: passwordError } });
    if (body.confirmPassword !== initialPassword) {
      return res.status(400).json({ error: 'Passwords do not match', fieldErrors: { confirmPassword: 'Passwords do not match' } });
    }
    const hash = await hashPassword(initialPassword);
    const year = new Date().getFullYear();

    const username = await prisma.$transaction(async (tx) => {
      // Serialize self-registrations using the same email so concurrent requests cannot duplicate it.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${cleanEmail}))::text AS email_lock`;
      const existingEmail = await tx.student.findFirst({
        where: { email: { equals: cleanEmail, mode: 'insensitive' } },
        select: { id: true },
      });
      if (existingEmail) {
        const duplicateEmailError: any = new Error('A student with this email address is already registered');
        duplicateEmailError.code = 'DUPLICATE_STUDENT_EMAIL';
        throw duplicateEmailError;
      }

      const chest_number = await generateChestNumber(officialDept.code, semInt, tx);
      const baseUsername = cleanName.split(' ')[0].toLowerCase().replace(/[^a-z0-9]/g, '') || 'student';
      const tempUsername = `__pending_${randomUUID()}`;

      const hasHistory = await hasStudentApprovalHistory(tx);
      const createdUser = await tx.user.create({
        select: { id: true },
        data: {
          username: tempUsername,
          password_hash: hash,
          role: 'student',
          must_change_password: false,
          is_active: false,
          approval_status: 'pending',
          ...(hasHistory ? { student_approval_requested_at: new Date() } : {}),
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
        select: { id: true },
        data: { username: finalUsername },
      });

      const studentId = `STU${year}${seq}`;
      await tx.student.create({
        data: {
          user_id: createdUser.id,
          student_id: studentId,
          prn: cleanPrn,
          admission_number: cleanAdmissionNumber || null,
          name: cleanName,
          department_code: officialDept.code,
          department_name: officialDept.name,
          branch_code: branchCode,
          branch_name: branchName,
          class_course: deptCode,
          division: cleanDivision || null,
          semester: semInt,
          gender: cleanGender,
          date_of_birth: parsedDateOfBirth,
          phone: cleanPhone,
          email: cleanEmail,
          chest_number,
        },
      });

      return finalUsername;
    });

    invalidateCachePrefix('dashboard:pending-counts');
    res.status(201).json({
      success: true,
      message: 'Registration successful. Please wait for admin approval and log in using the password you chose.',
      username,
    });
  } catch (e: any) {
    if (e?.code === 'DUPLICATE_STUDENT_EMAIL') {
      return res.status(409).json({ error: e.message, fieldErrors: { email: e.message } });
    }
    if (isUniqueViolation(e)) {
      const target = Array.isArray(e?.meta?.target) ? e.meta.target.join(' ') : String(e?.meta?.target || '');
      const field = /email/i.test(target) ? 'email' : /admission_number/i.test(target) ? 'admission_number' : 'prn';
      const message = field === 'email'
        ? 'A student with this email address is already registered'
        : field === 'prn'
          ? `A student with PRN "${cleanPrn}" is already registered`
          : 'A student with this admission number is already registered';
      return res.status(409).json({ error: message, fieldErrors: { [field]: message } });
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

// The original queue remains an array for existing clients.
router.get('/student-approval-requests/history', authenticateToken, requireAdmin, async (req, res) => {
  const status = String(req.query.status || 'pending');
  if (!['pending', 'approved', 'rejected'].includes(status)) return res.status(400).json({ error: 'Invalid status' });
  const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '20'), 10) || 20));
  const search = `%${String(req.query.search || '').trim().slice(0, 100)}%`;
  const department = String(req.query.department || '').trim().toUpperCase();
  const sort = req.query.sort === 'oldest' ? 'ASC' : 'DESC';
  try {
    const hasHistory = await hasStudentApprovalHistory(prisma);
    // Migration 0009 backfills decisions from the same audit trail.
    const legacyDecision = hasHistory ? '' : `LEFT JOIN LATERAL (
      SELECT a.id, a.user_id, a.created_at, a.correction_reason FROM audit_logs a
      WHERE a.entity_type = 'user' AND a.entity_id = u.id::text
        AND a.action IN ('APPROVE_STUDENT_ACCOUNT', 'REJECT_STUDENT_ACCOUNT')
      ORDER BY a.created_at DESC, a.id DESC LIMIT 1
    ) decision ON true`;
    const requestRecorded = hasHistory ? 'u.student_approval_requested_at IS NOT NULL' : 'decision.id IS NOT NULL';
    const decisionFields = hasHistory
      ? `u.student_approval_decided_by AS decided_by, u.student_approval_decided_at AS decided_at,
         u.student_rejection_reason AS rejection_reason`
      : `decision.user_id AS decided_by, decision.created_at AS decided_at,
         CASE WHEN u.approval_status = 'rejected' THEN decision.correction_reason END AS rejection_reason`;
    const from = `FROM users u JOIN students s ON s.user_id = u.id ${legacyDecision}
      WHERE u.role = 'student' AND u.approval_status = $1
        AND (${requestRecorded} OR u.approval_status IN ('pending', 'rejected'))
        AND (s.name ILIKE $2 OR s.prn ILIKE $2)
        AND ($3 = '' OR s.department_code = $3)`;
    const [count, rows] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS count ${from}`, [status, search, department]),
      pool.query(`SELECT u.id AS user_id, u.username, u.created_at, u.approval_status,
        ${decisionFields}, s.id AS student_id, s.student_id AS student_code,
        s.prn, s.name, s.department_code, s.department_name, s.semester, s.phone, s.email,
        s.gender, s.class_course, s.division, s.admission_number, s.chest_number
        ${from} ORDER BY u.created_at ${sort}, u.id ${sort} LIMIT $4 OFFSET $5`,
        [status, search, department, limit, (page - 1) * limit]),
    ]);
    res.json({ data: rows.rows, total: count.rows[0].count, page, limit });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

router.post('/student-approval-requests/bulk', authenticateToken, requireAdmin, async (req: any, res) => {
  const ids = req.body?.userIds;
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || ids.some(id => !Number.isInteger(id) || id <= 0))
    return res.status(400).json({ error: 'Supply between 1 and 100 valid user IDs' });
  const results = [];
  for (const userId of new Set<number>(ids)) {
    try {
      const result = await decideStudentAccount(userId, 'approved', null, Number(req.user.id));
      results.push({ userId, success: result.code === 200, ...('error' in result ? { error: result.error } : {}) });
    } catch { results.push({ userId, success: false, error: 'Could not process request' }); }
  }
  invalidateCachePrefix('dashboard:pending-counts');
  res.json({ results, successCount: results.filter(r => r.success).length, failureCount: results.filter(r => !r.success).length });
});

router.put('/student-approval-requests/:userId', authenticateToken, requireAdmin, async (req: any, res: Response) => {
  const { status } = req.body || {};
  if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ error: 'Status must be approved or rejected' });
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length > 300 || (status === 'rejected' && reason.length < 5))
    return res.status(400).json({ error: 'A rejection reason of 5 to 300 characters is required' });
  const userId = Number(req.params.userId);
  if (!Number.isInteger(userId) || userId <= 0) return res.status(404).json({ error: 'Student request not found' });
  try {
    const result = await decideStudentAccount(userId, status, status === 'rejected' ? reason : null, Number(req.user.id));
    if (result.code !== 200) return res.status(result.code).json({ error: result.error });
    invalidateCachePrefix('dashboard:pending-counts');
    res.json({ success: true, message: status === 'approved' ? 'Student account approved' : 'Student registration rejected' });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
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
    const user = await prisma.user.findUnique({
      where: { id: Number(req.user.id) },
      select: { password_hash: true },
    });
    if (!user || !(await bcrypt.compare(currentPassword, user.password_hash))) {
      return res.status(401).json({ error: 'Invalid current password' });
    }

    const hash = await hashPassword(newPassword);
    await prisma.$transaction([
      prisma.user.update({
        where: { id: Number(req.user.id) },
        select: { id: true },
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
    if (!supplied) return res.status(400).json({ error: 'New password is required' });
    const resetPassword = supplied;
    const hash = await hashPassword(resetPassword);

    await prisma.$transaction([
      prisma.user.update({
        where: { id: userId },
        data: {
          password_hash: hash,
          must_change_password: false,
          failed_login_attempts: 0,
          locked_until: null,
        },
      }),
      prisma.session.deleteMany({ where: { user_id: userId } }),
    ]);

    await logAction(req.user.id, 'admin_reset_password', 'user', String(userId), 'Admin reset user password');
    res.json({
      success: true,
      message: 'Password updated and existing sessions invalidated',
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
