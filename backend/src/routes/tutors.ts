import express from 'express';
import { prisma, pool, isUniqueViolation } from '../db/database';
import { authenticateToken, requireAdmin, requireRole } from '../middleware/auth';
import { logAction } from '../middleware/audit';
import { createChestRange, ChestAllocationError } from '../lib/chestAllocation';
import { decideStudentAccount } from '../lib/studentApproval';
import { invalidateCachePrefix } from '../lib/cache';
import { DEPARTMENTS } from '../lib/studentLogic';
import { hashPassword, validatePasswordStrength } from '../lib/security';

const router = express.Router();

router.get('/departments', authenticateToken, requireAdmin, async (_req, res) => {
  try {
    const depts = await prisma.department.findMany({
      where: { is_active: true },
      orderBy: { id: 'asc' },
      select: { code: true, name: true },
    });
    res.json(depts.length > 0 ? depts : DEPARTMENTS);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/departments', authenticateToken, requireAdmin, async (req: any, res) => {
  const rawCode = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
  const rawName = typeof req.body?.name === 'string' ? req.body.name.trim().toUpperCase() : '';
  if (!/^[A-Z0-9]{2,12}$/.test(rawCode) || rawName.length < 2) {
    return res.status(400).json({ error: 'Valid department code (2-12 alphanumeric) and name are required' });
  }
  try {
    const dept = await prisma.$transaction(async (tx) => {
      const created = await tx.department.create({
        data: { code: rawCode, name: rawName, is_active: true },
        select: { id: true, code: true, name: true },
      });
      await createChestRange(tx, rawCode);
      return created;
    });
    await logAction(req.user.id, 'CREATE', 'departments', rawCode, `Created department ${rawCode} (${rawName})`);
    res.status(201).json(dept);
  } catch (e: any) {
    if (e instanceof ChestAllocationError) return res.status(409).json({ error: e.message });
    if (isUniqueViolation(e)) return res.status(409).json({ error: `Department code "${rawCode}" already exists` });
    res.status(500).json({ error: e.message });
  }
});

router.get('/', authenticateToken, requireAdmin, async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT t.id, t.user_id, t.name, t.email, t.phone, t.department_code,
              t.department_name, t.created_at, u.username,
              CASE WHEN u.is_active THEN 1 ELSE 0 END AS is_active
       FROM tutors t
       JOIN users u ON u.id = t.user_id
       ORDER BY t.department_name, t.name`
    );
    res.json(rows);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/', authenticateToken, requireAdmin, async (req: any, res) => {
  const { name, username, email, phone, department_code, password } = req.body || {};
  if (typeof name !== 'string' || !name.trim() || typeof username !== 'string' || !username.trim() || typeof department_code !== 'string') {
    return res.status(400).json({ error: 'Name, username and department are required' });
  }
  const cleanCode = department_code.trim().toUpperCase();
  const department =
    (await prisma.department.findUnique({ where: { code: cleanCode }, select: { code: true, name: true } })) ||
    DEPARTMENTS.find((d) => d.code === cleanCode);
  if (!department) return res.status(400).json({ error: 'Select a valid department' });

  const supplied = typeof password === 'string' && password.length > 0 ? password : null;
  if (supplied) {
    const strengthError = validatePasswordStrength(supplied);
    if (strengthError) return res.status(400).json({ error: strengthError });
  }
  if (!supplied) return res.status(400).json({ error: 'Password is required' });

  try {
    const hash = await hashPassword(supplied);
    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          username: username.trim(),
          email: email || null,
          password_hash: hash,
          role: 'tutor',
          must_change_password: false,
        },
      });
      const profile = await tx.tutor.create({
        data: {
          user_id: user.id,
          name: name.trim(),
          email: email || null,
          phone: phone || null,
          department_code: department.code,
          department_name: department.name,
        },
      });
      await logAction(req.user.id, 'CREATE', 'tutors', String(profile.id), `Created tutor ${username.trim()} for ${department.code}`, tx);
      return { id: profile.id, user_id: user.id };
    });

    res.status(201).json({
      success: true,
      ...created,
      username: username.trim(),
      department_code: department.code,
      department_name: department.name,
    });
  } catch (error: any) {
    res.status(isUniqueViolation(error) ? 409 : 500).json({
      error: isUniqueViolation(error) ? 'Username or email already exists' : 'Failed to create tutor',
    });
  }
});

const requireTutor = [authenticateToken, requireRole('tutor')];

router.get('/my/profile', ...requireTutor, async (req: any, res) => {
  try {
    const profile = await prisma.tutor.findUnique({
      where: { user_id: Number(req.user.id) },
      select: { name: true, email: true, phone: true, department_code: true, department_name: true },
    });
    if (!profile) return res.status(404).json({ error: 'Tutor profile not found' });
    res.json(profile);
  } catch {
    res.status(500).json({ error: 'Failed to load tutor profile' });
  }
});

router.put('/my/profile', ...requireTutor, async (req: any, res) => {
  const { name, email, phone } = req.body || {};
  if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'Name is required' });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address' });
  try {
    await prisma.tutor.update({
      where: { user_id: Number(req.user.id) },
      data: { name: name.trim(), email: email || null, phone: phone || null },
    });
    res.json({ success: true, name: name.trim(), email: email || null, phone: phone || null });
  } catch {
    res.status(500).json({ error: 'Could not update tutor profile' });
  }
});

router.get('/my/student-approval-requests', ...requireTutor, async (req: any, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT u.id AS user_id, u.username, u.created_at, s.id AS student_id, s.student_id AS student_code,
              s.prn, s.name, s.department_code, s.department_name, s.semester, s.phone, s.email
       FROM users u
       JOIN students s ON s.user_id = u.id
       WHERE u.role = 'student' AND u.approval_status = 'pending' AND s.department_code = $1
       ORDER BY u.created_at ASC`,
      [req.user.departmentCode]
    );
    res.json(rows);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.put('/my/student-approval-requests/:userId', ...requireTutor, async (req: any, res) => {
  const { status } = req.body || {};
  if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ error: 'Status must be approved or rejected' });
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length > 300 || (status === 'rejected' && reason.length < 5))
    return res.status(400).json({ error: 'A rejection reason of 5 to 300 characters is required' });
  const userId = Number(req.params.userId);
  if (!Number.isInteger(userId) || userId <= 0) return res.status(404).json({ error: 'Student request not found' });
  try {
    // The existing tutor workflow is restricted to the tutor's assigned department.
    if (!req.user.departmentCode) return res.status(403).json({ error: 'Department assignment required' });
    const result = await decideStudentAccount(userId, status, status === 'rejected' ? reason : null,
      Number(req.user.id), req.user.departmentCode);
    if (result.code !== 200) return res.status(result.code).json({ error: result.error });
    invalidateCachePrefix('dashboard:pending-counts');
    res.json({ success: true, message: status === 'approved' ? 'Student approved' : 'Student rejected' });
  } catch { res.status(500).json({ error: 'Could not update student approval' }); }
});

router.put('/:id', authenticateToken, requireAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Tutor not found' });

  const { name, email, phone, department_code, is_active } = req.body || {};
  const cleanCode = String(department_code || '').toUpperCase();
  const department = cleanCode
    ? (await prisma.department.findUnique({ where: { code: cleanCode }, select: { code: true, name: true } })) ||
      DEPARTMENTS.find((d) => d.code === cleanCode)
    : undefined;
  if (department_code && !department) return res.status(400).json({ error: 'Select a valid department' });

  try {
    const tutor = await prisma.tutor.findUnique({ where: { id }, select: { user_id: true } });
    if (!tutor) return res.status(404).json({ error: 'Tutor not found' });

    await prisma.$transaction(async (tx) => {
      await tx.tutor.update({
        where: { id },
        data: {
          ...(name?.trim() ? { name: name.trim() } : {}),
          ...(email !== undefined ? { email: email ? String(email).trim() : null } : {}),
          ...(phone !== undefined ? { phone: phone ? String(phone).trim() : null } : {}),
          ...(department ? { department_code: department.code, department_name: department.name } : {}),
        },
      });
      if (typeof is_active === 'boolean') {
        await tx.user.update({ where: { id: tutor.user_id }, data: { is_active } });
        if (!is_active) {
          await tx.session.deleteMany({ where: { user_id: tutor.user_id } });
        }
      }
      await logAction(req.user.id, 'UPDATE', 'tutors', String(id), 'Updated tutor profile', tx);
    });
    res.json({ success: true });
  } catch {
    res.status(500).json({ error: 'Failed to update tutor' });
  }
});

router.delete('/:id', authenticateToken, requireAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Tutor not found' });
  try {
    const tutor = await prisma.tutor.findUnique({ where: { id }, select: { user_id: true } });
    if (!tutor) return res.status(404).json({ error: 'Tutor not found' });

    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: tutor.user_id }, data: { is_active: false } });
      await tx.session.deleteMany({ where: { user_id: tutor.user_id } });
      await logAction(req.user.id, 'DEACTIVATE', 'tutors', String(id), 'Deactivated tutor', tx);
    });
    res.json({ success: true });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
