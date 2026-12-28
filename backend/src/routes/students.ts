import express from 'express';
import { randomUUID } from 'crypto';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { Prisma } from '@prisma/client';
import { prisma, pool, formatDateOnly, isUniqueViolation, isRosterLockedError } from '../db/database';
import { authenticateToken, requireStudentManager, requireStudent } from '../middleware/auth';
import { logAction } from '../middleware/audit';
import { DEPARTMENTS, formatChestNumber, getBranchClassification, generateChestNumber } from '../lib/studentLogic';
import { invalidateCachePrefix } from '../lib/cache';
import { hashPassword, validatePasswordStrength } from '../lib/security';
import {
  deleteStudentPhoto,
  isManagedStudentPhoto,
  loadStudentPhoto,
  storeStudentPhoto,
  STUDENT_PHOTO_MAX_BYTES,
  validateStudentPhoto,
  type StudentPhotoMime,
} from '../lib/studentPhoto';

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

function serializeStudentRow(row: any) {
  if (!row) return row;
  const { photo, ...safeRow } = row;
  return {
    ...safeRow,
    photo_url: isManagedStudentPhoto(photo)
      ? `/students/${row.id}/photo?v=${encodeURIComponent(String(row.updated_at instanceof Date ? row.updated_at.getTime() : row.updated_at || ''))}`
      : null,
    date_of_birth: formatDateOnly(row.date_of_birth),
    is_active: row.is_active === undefined ? undefined : row.is_active ? 1 : 0,
    must_change_password: row.must_change_password === undefined ? undefined : row.must_change_password ? 1 : 0,
    total_points: row.total_points !== undefined ? Number(row.total_points || 0) : undefined,
  };
}

const photoBodyParser = express.raw({ type: 'application/octet-stream', limit: STUDENT_PHOTO_MAX_BYTES });

function parsePhotoBody(req: any, res: any, next: any) {
  photoBodyParser(req, res, (error: any) => {
    if (!error) return next();
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Image must be 5 MB or smaller' });
    return res.status(400).json({ error: 'Could not read image upload' });
  });
}

function getPhotoMetadata(req: any): { fileName: string; mimeType: string } {
  let fileName = String(req.get('x-file-name') || '');
  try { fileName = decodeURIComponent(fileName); } catch { fileName = ''; }
  return { fileName, mimeType: String(req.get('x-file-type') || '').toLowerCase() };
}

function canReadStudentPhoto(user: any, student: { user_id: number; department_code: string | null }): boolean {
  if (user.role === 'student') return Number(student.user_id) === Number(user.id);
  if (user.role === 'tutor') return !!user.departmentCode && student.department_code === user.departmentCode;
  return ['admin', 'superadmin', 'owner'].includes(user.role);
}

async function sendStudentPhoto(photo: string | null, res: express.Response) {
  if (!isManagedStudentPhoto(photo)) return res.status(404).json({ error: 'Profile photo not found' });
  try {
    const result = await loadStudentPhoto(photo!);
    if (!result || result.statusCode !== 200) return res.status(404).json({ error: 'Profile photo not found' });
    res.setHeader('Content-Type', result.blob.contentType);
    res.setHeader('Content-Length', String(result.blob.size));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    await pipeline(Readable.fromWeb(result.stream as any), res);
    return undefined;
  } catch {
    if (res.headersSent || res.destroyed) {
      res.destroy();
      return undefined;
    }
    return res.status(503).json({ error: 'Profile photo storage is unavailable' });
  }
}

async function updateStudentPhoto(student: { id: number; photo: string | null }, req: any, res: express.Response) {
  const data = req.body;
  if (!Buffer.isBuffer(data)) return res.status(400).json({ error: 'Upload an image file' });
  const { fileName, mimeType } = getPhotoMetadata(req);
  const validationError = validateStudentPhoto(data, mimeType, fileName);
  if (validationError) return res.status(data.length > STUDENT_PHOTO_MAX_BYTES ? 413 : 400).json({ error: validationError });

  let nextPhoto: string;
  try {
    nextPhoto = await storeStudentPhoto(student.id, data, mimeType as StudentPhotoMime);
  } catch {
    return res.status(503).json({ error: 'Profile photo storage is not configured or unavailable' });
  }

  let changed: { count: number };
  try {
    changed = await prisma.student.updateMany({
      where: { id: student.id, photo: student.photo },
      data: { photo: nextPhoto },
    });
  } catch {
    await deleteStudentPhoto(nextPhoto).catch(() => undefined);
    return res.status(500).json({ error: 'Could not save profile photo' });
  }
  if (changed.count !== 1) {
    await deleteStudentPhoto(nextPhoto).catch(() => undefined);
    return res.status(409).json({ error: 'Profile photo changed. Refresh and try again.' });
  }
  if (isManagedStudentPhoto(student.photo)) await deleteStudentPhoto(student.photo!).catch(() => undefined);
  await logAction(req.user.id, 'UPDATE', 'student_photo', String(student.id), 'Updated student profile photo').catch(() => undefined);
  return res.json({ success: true, photo_url: `/students/${student.id}/photo?v=${Date.now()}` });
}

async function removeStudentPhoto(student: { id: number; photo: string | null }, req: any, res: express.Response) {
  if (!student.photo) return res.json({ success: true, photo_url: null });
  let changed: { count: number };
  try {
    changed = await prisma.student.updateMany({
      where: { id: student.id, photo: student.photo },
      data: { photo: null },
    });
  } catch {
    return res.status(500).json({ error: 'Could not remove profile photo' });
  }
  if (changed.count !== 1) return res.status(409).json({ error: 'Profile photo changed. Refresh and try again.' });
  if (isManagedStudentPhoto(student.photo)) await deleteStudentPhoto(student.photo!).catch(() => undefined);
  await logAction(req.user.id, 'UPDATE', 'student_photo', String(student.id), 'Removed student profile photo').catch(() => undefined);
  return res.json({ success: true, photo_url: null });
}

async function getStudentHistoricalSummary(
  studentId: number,
  client: { query: (sql: string, params: any[]) => Promise<{ rows: any[] }> } | Prisma.TransactionClient = pool
) {
  if ('query' in client) {
    const { rows } = await client.query(
      `SELECT
        (SELECT COUNT(*)::int FROM event_registrations WHERE student_id = $1) AS "eventRegistrations",
        (SELECT COUNT(*)::int FROM results WHERE student_id = $1) AS "results",
        (SELECT COUNT(*)::int FROM scores WHERE student_id = $1) AS "scores",
        (SELECT COUNT(*)::int FROM certificates WHERE student_id = $1) AS "certificates",
        (SELECT COUNT(*)::int FROM group_registrations WHERE leader_student_id = $1) AS "groupLeaderships",
        (SELECT COUNT(*)::int FROM group_members WHERE student_id = $1) AS "groupMemberships",
        (SELECT COUNT(*)::int FROM sports_teams WHERE captain_student_id = $1) AS "teamCaptaincies",
        (SELECT COUNT(*)::int FROM sports_team_members WHERE student_id = $1) AS "teamMemberships"`,
      [studentId]
    );
    const counts = rows[0] as Record<string, number>;
    const totalHistoricalRecords = Object.values(counts).reduce((sum, n) => sum + Number(n || 0), 0);
    return { ...counts, totalHistoricalRecords };
  }

  const [
    eventRegistrations,
    results,
    scores,
    certificates,
    groupLeaderships,
    groupMemberships,
    teamCaptaincies,
    teamMemberships,
  ] = await Promise.all([
    client.eventRegistration.count({ where: { student_id: studentId } }),
    client.result.count({ where: { student_id: studentId } }),
    client.score.count({ where: { student_id: studentId } }),
    client.certificate.count({ where: { student_id: studentId } }),
    client.groupRegistration.count({ where: { leader_student_id: studentId } }),
    client.groupMember.count({ where: { student_id: studentId } }),
    client.sportsTeam.count({ where: { captain_student_id: studentId } }),
    client.sportsTeamMember.count({ where: { student_id: studentId } }),
  ]);

  const counts = {
    eventRegistrations,
    results,
    scores,
    certificates,
    groupLeaderships,
    groupMemberships,
    teamCaptaincies,
    teamMemberships,
  };
  const totalHistoricalRecords = Object.values(counts).reduce((sum, n) => sum + n, 0);
  return { ...counts, totalHistoricalRecords };
}

router.get('/next-chest', authenticateToken, requireStudentManager, async (req: any, res) => {
  try {
    const queryDept =
      (typeof req.query.department === 'string' && req.query.department.trim()) ||
      (typeof req.query.class_course === 'string' && req.query.class_course.trim()) ||
      '';
    const deptCode = req.user.role === 'tutor' ? req.user.departmentCode : queryDept.toUpperCase() || 'CHE';
    const semInt = Math.max(1, Math.min(6, parseInt(String(req.query.semester || '1'), 10) || 1));
    const seq = await prisma.chestNumberSequence.findUnique({
      where: { department_code_semester: { department_code: deptCode, semester: semInt } },
      select: { last_sequence: true },
    });
    const nextNum = (seq?.last_sequence || 0) + 1;
    const prefix = `${deptCode}S${semInt}`;
    const nextChest = `${prefix}${String(nextNum).padStart(4, '0')}`;
    res.json({ chest_number: nextChest });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/export/csv', authenticateToken, requireStudentManager, async (req: any, res) => {
  try {
    if (req.user.role === 'tutor' && !req.user.departmentCode) {
      return res.status(403).json({ error: 'Tutor department is not configured' });
    }
    const deptFilter = req.user.role === 'tutor' ? req.user.departmentCode : null;
    const { rows: students } = await pool.query(
      `SELECT s.*, u.username, CASE WHEN u.is_active THEN 1 ELSE 0 END AS is_active
       FROM students s
       JOIN users u ON s.user_id = u.id
       WHERE ($1::text IS NULL OR s.department_code = $1)`,
      [deptFilter]
    );

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename=students.csv');

    const headers = [
      'student_id', 'prn', 'admission_number', 'name', 'username',
      'department_code', 'division', 'semester', 'gender', 'phone',
      'email', 'chest_number', 'is_active',
    ];
    res.write(headers.join(',') + '\n');

    students.forEach((s) => {
      const row = headers.map((h) => {
        const raw = h === 'chest_number' ? formatChestNumber(s[h]) : s[h] ?? '';
        const str = String(raw);
        const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
        return `"${safe.replace(/"/g, '""')}"`;
      });
      res.write(row.join(',') + '\n');
    });
    res.end();
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/me', authenticateToken, requireStudent, async (req: any, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT s.*, u.username,
              CASE WHEN u.must_change_password THEN 1 ELSE 0 END AS must_change_password
       FROM students s
       JOIN users u ON s.user_id = u.id
       WHERE u.id = $1`,
      [req.user.id]
    );
    const student = serializeStudentRow(rows[0]);
    if (!student) return res.status(404).json({ error: 'Student not found' });

    const [regRes, resRes, certRes, catRes] = await Promise.all([
      pool.query(
        `SELECT e.name, e.date, er.status
         FROM event_registrations er
         JOIN events e ON er.event_id = e.id
         WHERE er.student_id = $1`,
        [student.id]
      ),
      pool.query(
        `SELECT e.name AS event_name, r.final_score AS score, r.position, r.points_awarded AS points
         FROM results r
         JOIN events e ON r.event_id = e.id
         WHERE r.student_id = $1 AND r.finalized = true`,
        [student.id]
      ),
      pool.query(
        `SELECT c.cert_id, c.verification_code, c.status, e.name AS event_name, c.cert_type, c.issued_at
         FROM certificates c
         JOIN events e ON c.event_id = e.id
         WHERE c.student_id = $1 AND c.status = 'valid'`,
        [student.id]
      ),
      pool.query(
        `SELECT c.name, COALESCE(SUM(r.points_awarded), 0)::int AS points
         FROM results r
         JOIN events e ON r.event_id = e.id
         JOIN categories c ON e.category_id = c.id
         WHERE r.student_id = $1 AND r.finalized = true
         GROUP BY c.id, c.name`,
        [student.id]
      ),
    ]);

    student.registered_events = regRes.rows.map((r) => ({ ...r, date: formatDateOnly(r.date) }));
    student.results = resRes.rows;
    student.certificates = certRes.rows;
    student.points_breakdown = catRes.rows;

    res.json(student);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.put('/me', authenticateToken, requireStudent, async (req: any, res) => {
  const { phone, email, date_of_birth, gender } = req.body || {};
  if (gender !== undefined && gender !== null && gender !== '' && !['male', 'female', 'other'].includes(String(gender))) {
    return res.status(400).json({ error: 'Gender must be male, female, or other' });
  }
  if (email !== undefined && email !== null && String(email).trim() !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
    return res.status(400).json({ error: 'Invalid email address format' });
  }
  try {
    const student = await prisma.student.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true } });
    if (!student) return res.status(404).json({ error: 'Student not found' });

    await prisma.student.update({
      where: { id: student.id },
      data: {
        phone: phone ? String(phone).trim() : null,
        email: email ? String(email).trim() : null,
        date_of_birth: parseOptionalDate(date_of_birth),
        gender: gender || null,
      },
    });
    res.json({ success: true, message: 'Profile updated' });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.put('/me/photo', authenticateToken, requireStudent, parsePhotoBody, async (req: any, res) => {
  try {
    const student = await prisma.student.findUnique({
      where: { user_id: Number(req.user.id) },
      select: { id: true, photo: true },
    });
    if (!student) return res.status(404).json({ error: 'Student not found' });
    return updateStudentPhoto(student, req, res);
  } catch {
    return res.status(500).json({ error: 'Could not update profile photo' });
  }
});

router.delete('/me/photo', authenticateToken, requireStudent, async (req: any, res) => {
  try {
    const student = await prisma.student.findUnique({
      where: { user_id: Number(req.user.id) },
      select: { id: true, photo: true },
    });
    if (!student) return res.status(404).json({ error: 'Student not found' });
    return removeStudentPhoto(student, req, res);
  } catch {
    return res.status(500).json({ error: 'Could not remove profile photo' });
  }
});

router.get('/:id/photo', authenticateToken, async (req: any, res) => {
  const studentId = Number(req.params.id);
  if (!Number.isInteger(studentId) || studentId <= 0) return res.status(404).json({ error: 'Student not found' });
  try {
    const student = await prisma.student.findUnique({
      where: { id: studentId },
      select: { id: true, user_id: true, department_code: true, photo: true },
    });
    if (!student) return res.status(404).json({ error: 'Student not found' });
    if (!canReadStudentPhoto(req.user, student)) return res.status(403).json({ error: 'You are not authorized to view this profile photo' });
    return sendStudentPhoto(student.photo, res);
  } catch {
    return res.status(500).json({ error: 'Could not load profile photo' });
  }
});

router.put('/:id/photo', authenticateToken, requireStudentManager, parsePhotoBody, async (req: any, res) => {
  const studentId = Number(req.params.id);
  if (!Number.isInteger(studentId) || studentId <= 0) return res.status(400).json({ error: 'Invalid student ID' });
  try {
    const student = await prisma.student.findUnique({
      where: { id: studentId },
      select: { id: true, user_id: true, department_code: true, photo: true },
    });
    if (!student) return res.status(404).json({ error: 'Student not found' });
    if (!canReadStudentPhoto(req.user, student)) return res.status(403).json({ error: 'You are not authorized to update this profile photo' });
    return updateStudentPhoto(student, req, res);
  } catch {
    return res.status(500).json({ error: 'Could not update profile photo' });
  }
});

router.delete('/:id/photo', authenticateToken, requireStudentManager, async (req: any, res) => {
  const studentId = Number(req.params.id);
  if (!Number.isInteger(studentId) || studentId <= 0) return res.status(400).json({ error: 'Invalid student ID' });
  try {
    const student = await prisma.student.findUnique({
      where: { id: studentId },
      select: { id: true, user_id: true, department_code: true, photo: true },
    });
    if (!student) return res.status(404).json({ error: 'Student not found' });
    if (!canReadStudentPhoto(req.user, student)) return res.status(403).json({ error: 'You are not authorized to update this profile photo' });
    return removeStudentPhoto(student, req, res);
  } catch {
    return res.status(500).json({ error: 'Could not remove profile photo' });
  }
});

router.get('/:id', authenticateToken, async (req: any, res) => {
  const studentId = Number(req.params.id);
  if (!Number.isInteger(studentId) || studentId <= 0) return res.status(404).json({ error: 'Student not found' });

  try {
    const { rows } = await pool.query(
      `SELECT s.*, u.username,
              CASE WHEN u.is_active THEN 1 ELSE 0 END AS is_active,
              (SELECT COALESCE(SUM(points_awarded), 0)::int FROM results WHERE student_id = s.id AND finalized = true) AS total_points
       FROM students s
       JOIN users u ON s.user_id = u.id
       WHERE s.id = $1`,
      [studentId]
    );
    const student = serializeStudentRow(rows[0]);
    if (!student) return res.status(404).json({ error: 'Student not found' });

    if (!['student', 'tutor', 'admin', 'superadmin', 'owner'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (req.user.role === 'tutor' && (!req.user.departmentCode || student.department_code !== req.user.departmentCode)) {
      return res.status(403).json({ error: 'You can only access students in your assigned department' });
    }
    if (req.user.role === 'student') {
      const myStudent = await prisma.student.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true } });
      if (!myStudent || myStudent.id !== student.id) {
        return res.status(403).json({ error: 'Forbidden' });
      }
    }

    const [regRes, resRes, certRes, rankRes] = await Promise.all([
      pool.query(
        `SELECT e.name, e.date, er.status
         FROM event_registrations er
         JOIN events e ON er.event_id = e.id
         WHERE er.student_id = $1`,
        [student.id]
      ),
      pool.query(
        `SELECT e.name AS event_name, r.final_score AS score, r.position, r.points_awarded AS points
         FROM results r
         JOIN events e ON r.event_id = e.id
         WHERE r.student_id = $1 AND r.finalized = true`,
        [student.id]
      ),
      pool.query(
        `SELECT c.cert_id, c.verification_code, c.status, e.name AS event_name, c.cert_type, c.issued_at
         FROM certificates c
         JOIN events e ON c.event_id = e.id
         WHERE c.student_id = $1 AND c.status = 'valid'`,
        [student.id]
      ),
      pool.query(
        `SELECT student_id FROM results WHERE finalized = true GROUP BY student_id ORDER BY SUM(points_awarded) DESC`
      ),
    ]);

    const rankIdx = rankRes.rows.findIndex((r: any) => Number(r.student_id) === student.id);
    student.rank = rankIdx >= 0 ? rankIdx + 1 : null;
    student.registered_events = regRes.rows.map((r) => ({ ...r, date: formatDateOnly(r.date) }));
    student.results = resRes.rows;
    student.certificates = certRes.rows;
    res.json(student);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/', authenticateToken, requireStudentManager, async (req: any, res) => {
  const search = req.query.search as string;
  const classCourse = req.query.class_course as string;
  const semester = req.query.semester as string;
  const gender = req.query.gender as string;
  const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
  const limit = Math.min(10000, Math.max(1, parseInt(req.query.limit as string, 10) || 20));
  const offset = (page - 1) * limit;

  try {
    const conditions: string[] = ['1=1'];
    const params: any[] = [];

    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(`(s.name ILIKE $${idx} OR s.student_id ILIKE $${idx} OR s.prn ILIKE $${idx} OR s.chest_number ILIKE $${idx})`);
    }
    if (classCourse) {
      params.push(classCourse);
      conditions.push(`s.class_course = $${params.length}`);
    }
    if (semester) {
      const semNum = parseInt(semester, 10);
      if (!isNaN(semNum)) {
        params.push(semNum);
        conditions.push(`s.semester = $${params.length}`);
      }
    }
    if (gender) {
      params.push(gender);
      conditions.push(`s.gender = $${params.length}`);
    }
    const department = req.query.department as string;
    if (department) {
      params.push(department);
      conditions.push(`s.department_code = $${params.length}`);
    }
    if (req.user.role === 'tutor') {
      if (!req.user.departmentCode) return res.status(403).json({ error: 'Tutor department is not configured' });
      params.push(req.user.departmentCode);
      conditions.push(`s.department_code = $${params.length}`);
    }
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : 'active';
    if (statusFilter === 'inactive') {
      conditions.push('u.is_active = false');
    } else if (statusFilter !== 'all') {
      conditions.push('u.is_active = true');
    }

    const where = `WHERE ${conditions.join(' AND ')}`;
    const baseQuery = `FROM students s JOIN users u ON s.user_id = u.id ${where}`;

    const [totalRes, listRes] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS c ${baseQuery}`, params),
      pool.query(
        `SELECT s.*, u.username,
                CASE WHEN u.is_active THEN 1 ELSE 0 END AS is_active,
                CASE WHEN u.must_change_password THEN 1 ELSE 0 END AS must_change_password,
                COALESCE((SELECT SUM(points_awarded)::int FROM results WHERE student_id = s.id AND finalized = true), 0) AS total_points
         ${baseQuery}
         ORDER BY total_points DESC, s.name ASC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      ),
    ]);

    res.json({
      data: listRes.rows.map(serializeStudentRow),
      total: Number(totalRes.rows[0]?.c || 0),
      page,
      limit,
    });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/', authenticateToken, requireStudentManager, async (req: any, res) => {
  let { name, prn, admission_number, class_course, division, semester, gender, date_of_birth, phone, email } = req.body || {};
  if (!name || !prn) return res.status(400).json({ error: 'Name and PRN are required' });

  const cleanName = String(name).trim().toUpperCase();
  const cleanPrn = String(prn).trim();
  if (!/^[A-Za-z0-9-]{3,32}$/.test(cleanPrn)) {
    return res.status(400).json({ error: 'PRN must be 3–32 alphanumeric characters or hyphens' });
  }
  if (gender !== undefined && gender !== null && gender !== '' && !['male', 'female', 'other'].includes(String(gender))) {
    return res.status(400).json({ error: 'Gender must be male, female, or other' });
  }
  if (email !== undefined && email !== null && String(email).trim() !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
    return res.status(400).json({ error: 'Invalid email address format' });
  }
  const semInt = semester !== undefined ? parseInt(semester, 10) : 1;
  if (semester !== undefined && (isNaN(semInt) || semInt < 1 || semInt > 6)) {
    return res.status(400).json({ error: 'Semester must be between 1 and 6' });
  }

  const deptCode = class_course?.toUpperCase() || 'CHE';
  const officialDept =
    (await prisma.department.findUnique({ where: { code: deptCode }, select: { code: true, name: true } })) ||
    DEPARTMENTS.find((d) => d.code === deptCode);
  if (!officialDept) return res.status(400).json({ error: 'Select a valid department' });
  if (req.user.role === 'tutor' && officialDept.code !== req.user.departmentCode) {
    return res.status(403).json({ error: 'You can only create students in your assigned department' });
  }

  try {
    const existingPrn = await prisma.student.findFirst({
      where: { prn: { equals: cleanPrn, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existingPrn) {
      return res.status(409).json({ error: `Duplicate PRN: "${cleanPrn}" is already assigned to another student` });
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const passwordError = validatePasswordStrength(password);
    if (passwordError) return res.status(400).json({ error: passwordError });
    const hash = await hashPassword(password);
    const year = new Date().getFullYear();

    const created = await prisma.$transaction(async (tx) => {
      const finalChest = await generateChestNumber(officialDept.code, semInt || 1, tx);
      const { branchCode, branchName } = getBranchClassification(officialDept.code, semInt || 1);

      const baseUser = cleanName.split(' ')[0].toLowerCase().replace(/[^a-z0-9]/g, '') || 'student';
      const tempUsername = `__stu_${randomUUID()}`;
      const uRes = await tx.user.create({
        select: { id: true },
        data: { username: tempUsername, password_hash: hash, role: 'student', must_change_password: false },
      });

      const seq = String(uRes.id).padStart(3, '0');
      let username = `${baseUser}${seq}`;
      let suffix = 1;
      while (await tx.user.findUnique({ where: { username }, select: { id: true } })) {
        username = `${baseUser}${seq}${suffix++}`;
      }
      await tx.user.update({ where: { id: uRes.id }, select: { id: true }, data: { username } });

      const studentId = `STU${year}${seq}`;
      const sRes = await tx.student.create({
        data: {
          user_id: uRes.id,
          student_id: studentId,
          prn: cleanPrn,
          admission_number: admission_number || null,
          name: cleanName,
          class_course: officialDept.code,
          department_code: officialDept.code,
          department_name: officialDept.name,
          branch_code: branchCode,
          branch_name: branchName,
          division: division || null,
          semester: semInt || 1,
          gender: gender || null,
          date_of_birth: parseOptionalDate(date_of_birth),
          phone: phone || null,
          email: email || null,
          chest_number: finalChest,
        },
      });

      await logAction(req.user.id, 'create_student', 'student', String(sRes.id), `Created student ${cleanName}`, tx);
      return { id: sRes.id, username, chest_number: finalChest };
    });

    invalidateCachePrefix('points:');
    res.status(201).json({ success: true, ...created });
  } catch (e: any) {
    if (isUniqueViolation(e)) {
      return res.status(409).json({ error: 'Duplicate PRN, admission number, or username already exists' });
    }
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.put('/:id', authenticateToken, requireStudentManager, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Not found' });

  let { name, prn, admission_number, class_course, division, semester, gender, date_of_birth, phone, email, username } = req.body || {};
  if (!name || !prn) return res.status(400).json({ error: 'Name and PRN are required' });

  const cleanName = String(name).trim().toUpperCase();
  const cleanPrn = String(prn).trim();
  if (!/^[A-Za-z0-9-]{3,32}$/.test(cleanPrn)) {
    return res.status(400).json({ error: 'PRN must be 3–32 alphanumeric characters or hyphens' });
  }
  if (gender !== undefined && gender !== null && gender !== '' && !['male', 'female', 'other'].includes(String(gender))) {
    return res.status(400).json({ error: 'Gender must be male, female, or other' });
  }
  if (email !== undefined && email !== null && String(email).trim() !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
    return res.status(400).json({ error: 'Invalid email address format' });
  }
  const hasSemester = semester !== undefined && semester !== null && semester !== '';
  const parsedSem = hasSemester ? parseInt(String(semester), 10) : undefined;
  if (hasSemester && (parsedSem === undefined || isNaN(parsedSem) || parsedSem < 1 || parsedSem > 6)) {
    return res.status(400).json({ error: 'Semester must be between 1 and 6' });
  }

  const hasDept = typeof class_course === 'string' && class_course.trim().length > 0;
  const requestedDeptCode = hasDept ? class_course.trim().toUpperCase() : undefined;
  const requestedDept = requestedDeptCode
    ? (await prisma.department.findUnique({ where: { code: requestedDeptCode }, select: { code: true, name: true } })) ||
      DEPARTMENTS.find((d) => d.code === requestedDeptCode)
    : undefined;
  if (hasDept && !requestedDept) {
    return res.status(400).json({ error: 'Select a valid department' });
  }

  try {
    const outcome = await prisma.$transaction(async (tx) => {
      const student = await tx.student.findUnique({
        where: { id },
        select: { user_id: true, department_code: true, department_name: true, semester: true, chest_number: true },
      });
      if (!student) return { status: 404 as const, error: 'Not found' };

      const targetDeptCode = requestedDept?.code || student.department_code || DEPARTMENTS[0].code;
      const targetDeptObj =
        requestedDept ||
        (student.department_code
          ? (await tx.department.findUnique({ where: { code: student.department_code }, select: { code: true, name: true } })) ||
            DEPARTMENTS.find((d) => d.code === student.department_code) || {
              code: student.department_code,
              name: student.department_name || student.department_code,
            }
          : DEPARTMENTS[0]);
      const finalSemester = parsedSem ?? student.semester ?? 1;
      const { branchCode, branchName } = getBranchClassification(targetDeptObj.code, finalSemester);

      if (
        req.user.role === 'tutor' &&
        (student.department_code !== req.user.departmentCode || targetDeptCode !== req.user.departmentCode)
      ) {
        return { status: 403 as const, error: 'You can only manage students in your assigned department' };
      }

      let finalChestNumber = student.chest_number;
      if (student.department_code !== targetDeptObj.code || student.semester !== finalSemester) {
        finalChestNumber = await generateChestNumber(targetDeptObj.code, finalSemester, tx);
      }

      await tx.student.update({
        where: { id },
        data: {
          name: cleanName,
          prn: cleanPrn,
          admission_number: admission_number || null,
          class_course: targetDeptObj.code,
          department_code: targetDeptObj.code,
          department_name: targetDeptObj.name,
          branch_code: branchCode,
          branch_name: branchName,
          division: division || null,
          semester: finalSemester,
          gender: gender || null,
          date_of_birth: parseOptionalDate(date_of_birth),
          phone: phone || null,
          email: email || null,
          chest_number: finalChestNumber,
        },
      });

      if (username !== undefined) {
        const cleanUsername = typeof username === 'string' ? username.trim() : '';
        if (cleanUsername.length < 2) {
          return { status: 400 as const, error: 'Username must be at least 2 characters' };
        }
        await tx.user.update({ where: { id: student.user_id }, data: { username: cleanUsername } });
      }
      await logAction(req.user.id, 'update_student', 'student', String(id), `Updated student ${cleanName}`, tx);
      return { status: 200 as const };
    });

    if (outcome.status !== 200) return res.status(outcome.status).json({ error: outcome.error });
    invalidateCachePrefix('points:');
    res.json({ success: true });
  } catch (e: any) {
    if (isUniqueViolation(e)) {
      return res.status(409).json({ error: 'Duplicate PRN, admission number, or username already exists' });
    }
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.delete('/:id', authenticateToken, requireStudentManager, async (req: any, res) => {
  const studentId = Number(req.params.id);
  if (!Number.isInteger(studentId) || studentId <= 0) {
    return res.status(400).json({ error: 'Invalid student ID' });
  }

  try {
    const student = await prisma.student.findUnique({
      where: { id: studentId },
      select: {
        id: true,
        user_id: true,
        name: true,
        prn: true,
        department_code: true,
        user: { select: { is_active: true } },
      },
    });

    if (!student) return res.status(404).json({ error: 'Student not found' });
    if (req.user.role === 'tutor' && (!req.user.departmentCode || student.department_code !== req.user.departmentCode)) {
      return res.status(403).json({ error: 'You can only manage students in your assigned department' });
    }
    if (!student.user.is_active) {
      return res.status(409).json({ error: 'Student is already deactivated', alreadyInactive: true });
    }

    const summary = await prisma.$transaction(async (tx) => {
      const history = await getStudentHistoricalSummary(student.id, tx);
      await tx.user.update({ where: { id: student.user_id }, data: { is_active: false } });
      await tx.session.deleteMany({ where: { user_id: student.user_id } });
      await logAction(
        req.user.id,
        'DELETE',
        'students',
        String(student.id),
        `Deactivated student ${student.name} (PRN: ${student.prn}); preserved ${history.totalHistoricalRecords} related record(s)`,
        tx
      );
      return history;
    });

    invalidateCachePrefix('points:');
    res.json({
      success: true,
      mode: 'deactivated',
      studentId: student.id,
      name: student.name,
      prn: student.prn,
      preservedRecords: summary,
      message: `${student.name} (PRN: ${student.prn}) deactivated. Historical records preserved.`,
    });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message || 'Failed to deactivate student' });
  }
});

router.post('/bulk-delete', authenticateToken, requireStudentManager, async (req: any, res) => {
  const { studentIds } = req.body || {};
  if (!Array.isArray(studentIds) || studentIds.length === 0) {
    return res.status(400).json({ error: 'studentIds array is required' });
  }

  const normalizedIds = Array.from(new Set(studentIds.map(Number)));
  if (normalizedIds.some((id) => !Number.isInteger(id) || id <= 0)) {
    return res.status(400).json({ error: 'All studentIds must be valid positive integers' });
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      let deactivatedCount = 0;
      let skippedInactive = 0;
      const deactivatedPrns: string[] = [];

      for (const id of normalizedIds) {
        const student = await tx.student.findUnique({
          where: { id },
          select: {
            id: true,
            user_id: true,
            name: true,
            prn: true,
            department_code: true,
            user: { select: { is_active: true } },
          },
        });

        if (!student) {
          throw Object.assign(new Error(`Student ID ${id} not found`), { statusCode: 404 });
        }
        if (req.user.role === 'tutor' && (!req.user.departmentCode || student.department_code !== req.user.departmentCode)) {
          throw Object.assign(new Error('You can only manage students in your assigned department'), { statusCode: 403 });
        }
        if (!student.user.is_active) {
          skippedInactive++;
          continue;
        }

        await tx.user.update({ where: { id: student.user_id }, data: { is_active: false } });
        await tx.session.deleteMany({ where: { user_id: student.user_id } });
        deactivatedCount++;
        deactivatedPrns.push(student.prn);
      }

      if (deactivatedCount === 0) {
        throw Object.assign(new Error('Selected student(s) are already deactivated'), { statusCode: 409 });
      }

      await logAction(
        req.user.id,
        'DELETE',
        'students',
        normalizedIds.join(','),
        `Bulk deactivated ${deactivatedCount} student(s) (${deactivatedPrns.join(', ')})`,
        tx
      );
      return { deactivatedCount, skippedInactive };
    });

    invalidateCachePrefix('points:');
    res.json({
      success: true,
      mode: 'deactivated',
      count: result.deactivatedCount,
      skippedAlreadyInactive: result.skippedInactive,
      message: `Deactivated ${result.deactivatedCount} student(s). Historical records preserved.`,
    });
  } catch (e: any) {
    const status = e.statusCode || (e.message?.includes('assigned department') ? 403 : isRosterLockedError(e) ? 409 : 500);
    res.status(status).json({ error: e.message || 'Failed to deactivate students' });
  }
});

router.post('/:id/reset-password', authenticateToken, requireStudentManager, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Not found' });
  try {
    const student = await prisma.student.findUnique({ where: { id }, select: { user_id: true, department_code: true } });
    if (!student) return res.status(404).json({ error: 'Not found' });
    if (req.user.role === 'tutor' && student.department_code !== req.user.departmentCode) {
      return res.status(403).json({ error: 'You can only manage students in your assigned department' });
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const passwordError = validatePasswordStrength(password);
    if (passwordError) return res.status(400).json({ error: passwordError });
    const hash = await hashPassword(password);
    await prisma.$transaction([
      prisma.user.update({
        where: { id: student.user_id },
        data: {
          password_hash: hash,
          must_change_password: false,
          failed_login_attempts: 0,
          locked_until: null,
        },
      }),
      prisma.session.deleteMany({ where: { user_id: student.user_id } }),
    ]);
    await logAction(req.user.id, 'UPDATE', 'users', student.user_id.toString(), 'Reset student password');
    res.json({ success: true });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

interface ValidatedImportRow {
  rowNumber: number;
  name: string;
  prn: string;
  department_code: string;
  department_name: string;
  semester: number;
  division: string | null;
  gender: string | null;
  admission_number: string | null;
  phone: string | null;
  email: string | null;
  date_of_birth: string | null;
  status: 'valid_new' | 'existing_prn' | 'invalid';
  reasons: string[];
  existing_student_id?: number;
  existing_name?: string;
  existing_department?: string;
}

async function validateImportRows(rawRows: any[], user: any): Promise<ValidatedImportRow[]> {
  const depts = await prisma.department.findMany({ where: { is_active: true }, select: { code: true, name: true } });
  const activeDepts = depts.length > 0 ? depts : DEPARTMENTS;

  const prnsToCheck = Array.from(
    new Set(
      rawRows
        .map((r) => (typeof r?.prn === 'string' || typeof r?.prn === 'number' ? String(r.prn).trim().toLowerCase() : ''))
        .filter(Boolean)
    )
  );

  const existingByPrn = new Map<string, { id: number; name: string; department_code: string | null }>();
  if (prnsToCheck.length > 0) {
    const { rows: existingRows } = await pool.query(
      `SELECT id, name, department_code, LOWER(prn) AS prn_lower
       FROM students
       WHERE LOWER(prn) = ANY($1::text[])`,
      [prnsToCheck]
    );
    for (const r of existingRows) {
      existingByPrn.set(r.prn_lower, { id: r.id, name: r.name, department_code: r.department_code });
    }
  }

  const seenPrns = new Set<string>();
  return rawRows.map((raw, idx) => {
    const rowNumber = idx + 1;
    const reasons: string[] = [];

    const name = typeof raw?.name === 'string' ? raw.name.trim().toUpperCase() : '';
    const prn = typeof raw?.prn === 'string' || typeof raw?.prn === 'number' ? String(raw.prn).trim() : '';
    const rawDept = String(raw?.department_code || raw?.department || raw?.class_course || '').trim().toUpperCase();
    const semRaw = raw?.semester !== undefined && raw?.semester !== '' ? Number(raw.semester) : 1;
    const genderRaw = raw?.gender ? String(raw.gender).trim().toLowerCase() : null;
    const emailRaw = raw?.email ? String(raw.email).trim() : null;

    if (!name || name.length < 2) reasons.push('Student name is required');
    if (!prn || !/^[A-Za-z0-9-]{3,32}$/.test(prn)) reasons.push('Valid PRN (3-32 alphanumeric/dash chars) is required');

    const officialDept = activeDepts.find((d) => d.code === rawDept || d.name.toUpperCase() === rawDept);
    if (!officialDept) {
      reasons.push(`Invalid or missing department (${rawDept || 'empty'})`);
    } else if (user.role === 'tutor' && officialDept.code !== user.departmentCode) {
      reasons.push(`Tutor restricted to ${user.departmentCode} (row has ${officialDept.code})`);
    }

    if (!Number.isInteger(semRaw) || semRaw < 1 || semRaw > 6) {
      reasons.push('Semester must be between 1 and 6');
    }
    if (genderRaw && !['male', 'female', 'other'].includes(genderRaw)) {
      reasons.push('Gender must be male, female, or other');
    }
    if (emailRaw && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw)) {
      reasons.push('Invalid email format');
    }

    const prnKey = prn.toUpperCase();
    if (prn && seenPrns.has(prnKey)) {
      reasons.push(`Duplicate PRN in import batch: ${prn}`);
    } else if (prn) {
      seenPrns.add(prnKey);
    }

    const existing = prn ? existingByPrn.get(prn.toLowerCase()) || null : null;
    if (!existing) {
      const passwordError = validatePasswordStrength(typeof raw?.password === 'string' ? raw.password : '');
      if (passwordError) reasons.push(passwordError);
    }
    if (existing && user.role === 'tutor' && existing.department_code !== user.departmentCode) {
      reasons.push(`Existing PRN belongs to ${existing.department_code}, outside your department`);
    }

    let status: 'valid_new' | 'existing_prn' | 'invalid' = 'valid_new';
    if (reasons.length > 0) status = 'invalid';
    else if (existing) status = 'existing_prn';

    return {
      rowNumber,
      name,
      prn,
      department_code: officialDept?.code || rawDept,
      department_name: officialDept?.name || '',
      semester: Number.isInteger(semRaw) ? semRaw : 1,
      division: raw?.division ? String(raw.division).trim() : null,
      gender: genderRaw,
      admission_number: raw?.admission_number ? String(raw.admission_number).trim() : null,
      phone: raw?.phone ? String(raw.phone).trim() : null,
      email: emailRaw,
      date_of_birth: raw?.date_of_birth ? String(raw.date_of_birth).trim() : null,
      status,
      reasons,
      existing_student_id: existing?.id,
      existing_name: existing?.name,
      existing_department: existing?.department_code ?? undefined,
    };
  });
}

router.post('/import/preview', authenticateToken, requireStudentManager, async (req: any, res) => {
  const { students } = req.body || {};
  if (!Array.isArray(students)) return res.status(400).json({ error: 'students array required' });
  if (students.length > 1000) return res.status(400).json({ error: 'Maximum 1000 rows per import batch' });

  try {
    const validated = await validateImportRows(students, req.user);
    res.json({
      total: validated.length,
      validCount: validated.filter((r) => r.status === 'valid_new').length,
      existingCount: validated.filter((r) => r.status === 'existing_prn').length,
      invalidCount: validated.filter((r) => r.status === 'invalid').length,
      rows: validated,
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/import', authenticateToken, requireStudentManager, async (req: any, res) => {
  const { students, updateExisting = false, confirmOverwrite = false } = req.body || {};
  if (!Array.isArray(students)) return res.status(400).json({ error: 'students array required' });
  if (students.length > 1000) return res.status(400).json({ error: 'Maximum 1000 rows per import batch' });
  if (updateExisting && confirmOverwrite !== true) {
    return res.status(400).json({ error: 'Explicit overwrite confirmation is required before updating existing students' });
  }

  try {
    const validated = await validateImportRows(students, req.user);
    const year = new Date().getFullYear();

    const newRows = validated.filter((r) => r.status === 'valid_new');
    const credentials = new Map<number, string>();
    for (let i = 0; i < newRows.length; i += 4) {
      await Promise.all(newRows.slice(i, i + 4).map(async (row) => {
        credentials.set(row.rowNumber, await hashPassword(students[row.rowNumber - 1].password));
      }));
    }

    const errors: { rowNumber: number; prn: string; name: string; reason: string }[] = [];
    const createdStudents: { name: string; prn: string; username: string; chest_number: string }[] = [];
    let created = 0;
    let updated = 0;
    let skipped = 0;

    await prisma.$transaction(
      async (tx) => {
        for (const row of validated) {
          if (row.status === 'invalid') {
            errors.push({ rowNumber: row.rowNumber, prn: row.prn, name: row.name, reason: row.reasons.join('; ') });
            continue;
          }

          if (row.status === 'existing_prn' && row.existing_student_id) {
            if (!updateExisting) {
              skipped++;
              errors.push({
                rowNumber: row.rowNumber,
                prn: row.prn,
                name: row.name,
                reason: 'Duplicate PRN already exists (skipped without overwrite confirmation)',
              });
              continue;
            }
            const { branchCode, branchName } = getBranchClassification(row.department_code, row.semester);
            const cur = await tx.student.findUnique({ where: { id: row.existing_student_id } });
            if (cur) {
              const deptChanged = cur.department_code !== row.department_code;
              const semChanged = cur.semester !== row.semester;
              const nextChest =
                deptChanged || semChanged ? await generateChestNumber(row.department_code, row.semester, tx) : cur.chest_number;
              await tx.student.update({
                where: { id: row.existing_student_id },
                data: {
                  name: row.name,
                  admission_number: row.admission_number ?? cur.admission_number,
                  department_code: row.department_code,
                  department_name: row.department_name,
                  division: row.division ?? cur.division,
                  semester: row.semester,
                  gender: row.gender ?? cur.gender,
                  phone: row.phone ?? cur.phone,
                  email: row.email ?? cur.email,
                  branch_code: branchCode,
                  branch_name: branchName,
                  chest_number: nextChest,
                },
              });
              updated++;
            }
            continue;
          }

          const { branchCode, branchName } = getBranchClassification(row.department_code, row.semester);
          const chestNumber = await generateChestNumber(row.department_code, row.semester, tx);
          const baseUser = row.name.split(' ')[0].toLowerCase().replace(/[^a-z0-9]/g, '') || 'student';
          const tempUser = await tx.user.create({
            select: { id: true },
            data: {
              username: `__imp_${randomUUID()}`,
              email: row.email,
              password_hash: credentials.get(row.rowNumber)!,
              role: 'student',
              must_change_password: false,
            },
          });

          const seq = String(tempUser.id).padStart(3, '0');
          const studentId = `STU${year}${seq}`;
          let username = `${baseUser}${seq}`;
          let suffix = 1;
          while (await tx.user.findUnique({ where: { username }, select: { id: true } })) {
            username = `${baseUser}${seq}${suffix++}`;
          }
          await tx.user.update({ where: { id: tempUser.id }, select: { id: true }, data: { username } });

          await tx.student.create({
            data: {
              user_id: tempUser.id,
              student_id: studentId,
              prn: row.prn,
              admission_number: row.admission_number,
              name: row.name,
              department_code: row.department_code,
              department_name: row.department_name,
              branch_code: branchCode,
              branch_name: branchName,
              class_course: row.department_code,
              division: row.division,
              semester: row.semester,
              gender: row.gender,
              date_of_birth: parseOptionalDate(row.date_of_birth),
              phone: row.phone,
              email: row.email,
              chest_number: chestNumber,
            },
          });
          createdStudents.push({
            name: row.name,
            prn: row.prn,
            username,
            chest_number: chestNumber,
          });
          created++;
        }

        await logAction(
          req.user.id,
          'IMPORT',
          'students',
          'batch',
          `Imported ${created} created, ${updated} updated, ${skipped} skipped, ${errors.length} errors`,
          tx
        );
      },
      { timeout: 60000 }
    );

    res.json({ created, updated, skipped, errors, createdStudents });
  } catch (e: any) {
    res.status(isUniqueViolation(e) ? 409 : 500).json({
      error: isUniqueViolation(e) ? 'A student with these details already exists' : 'Could not import students',
    });
  }
});

router.post('/bulk-update', authenticateToken, requireStudentManager, async (req: any, res) => {
  const { studentIds, semester, division, is_active } = req.body || {};
  if (!Array.isArray(studentIds) || studentIds.length === 0) {
    return res.status(400).json({ error: 'studentIds array is required' });
  }
  const normalizedIds = Array.from(new Set(studentIds.map(Number)));
  if (normalizedIds.some((id) => !Number.isInteger(id) || id <= 0)) {
    return res.status(400).json({ error: 'All studentIds must be valid positive integers' });
  }

  let semInt: number | undefined;
  if (semester !== undefined && semester !== '') {
    semInt = parseInt(String(semester), 10);
    if (isNaN(semInt) || semInt < 1 || semInt > 6) {
      return res.status(400).json({ error: 'Semester must be between 1 and 6' });
    }
  }

  try {
    if (req.user.role === 'tutor' && !req.user.departmentCode) {
      return res.status(403).json({ error: 'Tutor department is not configured' });
    }
    let updatedCount = 0;
    await prisma.$transaction(async (tx) => {
      for (const id of normalizedIds) {
        const student = await tx.student.findUnique({
          where: { id },
          select: { id: true, user_id: true, department_code: true, semester: true, chest_number: true },
        });
        if (!student) continue;
        if (req.user.role === 'tutor' && student.department_code !== req.user.departmentCode) {
          throw new Error('You can only update students in your assigned department');
        }

        if (semInt !== undefined && semInt !== student.semester) {
          const deptCode = student.department_code || 'CHE';
          const { branchCode, branchName } = getBranchClassification(deptCode, semInt);
          const nextChest = await generateChestNumber(deptCode, semInt, tx);
          await tx.student.update({
            where: { id: student.id },
            data: { semester: semInt, branch_code: branchCode, branch_name: branchName, chest_number: nextChest },
          });
        }
        if (division !== undefined) {
          await tx.student.update({
            where: { id: student.id },
            data: { division: division ? String(division).trim() : null },
          });
        }
        if (typeof is_active === 'boolean') {
          await tx.user.update({ where: { id: student.user_id }, data: { is_active } });
          if (!is_active) {
            await tx.session.deleteMany({ where: { user_id: student.user_id } });
          }
        }
        updatedCount++;
      }

      await logAction(req.user.id, 'BULK_UPDATE', 'students', String(updatedCount), `Bulk updated ${updatedCount} student(s)`, tx);
    });

    invalidateCachePrefix('points:');
    res.json({ success: true, count: updatedCount });
  } catch (e: any) {
    const status = e.message?.includes('assigned department') ? 403 : 500;
    res.status(status).json({ error: e.message });
  }
});

export default router;
