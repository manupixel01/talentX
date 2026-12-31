import { eventChestNumber } from '../lib/chestAllocation';
import express from 'express';
import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma, pool, isRosterLockedError } from '../db/database';
import { authenticateToken, requireAdmin, requireStudent } from '../middleware/auth';
import { participants } from '../lib/competition';
import { logAction } from '../middleware/audit';
import { createNotification, getStudentUserId } from '../lib/notifications';
import { isManagedStudentPhoto } from '../lib/studentPhoto';

const router = express.Router();

const CERTIFICATE_ASSET_KEYS = {
  signature: 'certificate_signature_data',
  template: 'certificate_template_data',
} as const;

function generateVerificationCode(year: number): string {
  const token = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `VER-${year}-${token}`;
}

function serializeCertificate(c: any) {
  const { student_photo_path, student_photo_version, ...safeCertificate } = c;
  return {
    ...safeCertificate,
    is_printed: c.is_printed ? 1 : 0,
    student_photo_url: isManagedStudentPhoto(student_photo_path)
      ? `/students/${c.student_id}/photo?v=${encodeURIComponent(String(student_photo_version || ''))}`
      : null,
  };
}

// Public certificate verification endpoints (no auth required, minimal safe fields only)
router.get('/verify', (_req, res) => {
  res.status(400).json({ error: 'Certificate ID or verification code is required' });
});

router.get('/verify/:code', async (req, res) => {
  const rawCode = String(req.params.code || '');
  if (rawCode.length > 64) {
    return res.status(400).json({ error: 'Certificate ID or verification code is too long' });
  }
  const code = rawCode.trim().toUpperCase();
  if (!code) {
    return res.status(400).json({ error: 'Certificate ID or verification code is required' });
  }
  if (!/^[A-Z0-9-]{6,40}$/.test(code)) {
    return res.status(400).json({ error: 'Invalid certificate ID or verification code format' });
  }

  try {
    const { rows } = await pool.query(
      `SELECT c.id, c.cert_id, c.verification_code, c.cert_type, c.issued_at, c.status, c.revoked_at, c.revoke_reason,
              s.name AS holder_name, e.name AS event_name, cat.name AS category_name
       FROM certificates c
       JOIN students s ON s.id = c.student_id
       JOIN events e ON e.id = c.event_id
       JOIN categories cat ON cat.id = e.category_id
       WHERE UPPER(c.verification_code) = $1 OR UPPER(c.cert_id) = $1`,
      [code]
    );
    const cert = rows[0];
    if (!cert) {
      return res.status(404).json({ error: 'No certificate matches that ID or verification code' });
    }

    const inst = await prisma.systemSetting.findUnique({ where: { key: 'institution_name' }, select: { value: true } });

    await prisma.certificateVerification.create({
      data: {
        certificate_id: cert.id,
        cert_id: cert.cert_id,
        verification_code: cert.verification_code || '',
        checked_by_user_id: null,
        action: 'public_lookup',
        status_snapshot: cert.status || 'valid',
        notes: 'Public certificate verification lookup',
      },
    });

    res.json({
      cert_id: cert.cert_id,
      verification_code: cert.verification_code,
      holder_name: cert.holder_name,
      event_name: cert.event_name,
      category_name: cert.category_name,
      award: cert.cert_type,
      issued_at: cert.issued_at,
      status: cert.status || 'valid',
      revoked_at: cert.revoked_at || null,
      revoke_reason: cert.status === 'revoked' ? cert.revoke_reason || 'Revoked by administrator' : null,
      institution_name: inst?.value || 'Institution',
    });
  } catch {
    res.status(500).json({ error: 'Unable to verify certificate right now. Please try again later.' });
  }
});

router.get('/assets', authenticateToken, async (_req, res) => {
  try {
    const rows = await prisma.systemSetting.findMany({
      where: { key: { in: [CERTIFICATE_ASSET_KEYS.signature, CERTIFICATE_ASSET_KEYS.template] } },
      select: { key: true, value: true },
    });
    const assets: Record<string, string | null> = { signature: null, template: null };
    for (const row of rows) {
      if (row.key === CERTIFICATE_ASSET_KEYS.signature) assets.signature = row.value;
      if (row.key === CERTIFICATE_ASSET_KEYS.template) assets.template = row.value;
    }
    res.json(assets);
  } catch {
    res.status(500).json({ error: 'Could not load certificate assets' });
  }
});

router.put('/assets/:assetType', authenticateToken, requireAdmin, async (req: any, res) => {
  const key = CERTIFICATE_ASSET_KEYS[req.params.assetType as keyof typeof CERTIFICATE_ASSET_KEYS];
  const imageData = req.body?.imageData;
  if (!key) return res.status(400).json({ error: 'Unknown certificate asset type' });
  if (typeof imageData !== 'string' || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(imageData)) {
    return res.status(400).json({ error: 'Upload a PNG, JPG or WebP image' });
  }
  if (imageData.length > 900_000) return res.status(413).json({ error: 'Image is too large. Please use an image under 650 KB.' });

  try {
    await prisma.systemSetting.upsert({
      where: { key },
      update: { value: imageData, updated_by: req.user.id },
      create: { key, value: imageData, updated_by: req.user.id },
    });
    await logAction(req.user.id, 'UPDATE', 'certificate_asset', req.params.assetType, `Updated certificate ${req.params.assetType}`);
    res.json({ success: true });
  } catch {
    res.status(500).json({ error: 'Could not save certificate asset' });
  }
});

router.get('/', authenticateToken, requireAdmin, async (req: any, res) => {
  const studentId = req.query.student_id as string;
  const eventId = req.query.event_id as string;
  const certType = req.query.cert_type as string;
  const status = req.query.status as string;

  try {
    const conditions: string[] = ['1=1'];
    const params: any[] = [];

    if (studentId) {
      const sidNum = Number(studentId);
      if (!Number.isInteger(sidNum) || sidNum <= 0) return res.status(400).json({ error: 'Invalid student_id' });
      params.push(sidNum);
      conditions.push(`c.student_id = $${params.length}`);
    }
    if (eventId) {
      const eidNum = Number(eventId);
      if (!Number.isInteger(eidNum) || eidNum <= 0) return res.status(400).json({ error: 'Invalid event_id' });
      params.push(eidNum);
      conditions.push(`c.event_id = $${params.length}`);
    }
    if (certType) {
      params.push(certType);
      conditions.push(`c.cert_type = $${params.length}`);
    }
    if (status) {
      params.push(status);
      conditions.push(`c.status = $${params.length}`);
    }

    const { rows } = await pool.query(
      `SELECT c.*, s.name AS student_name, s.prn, ${eventChestNumber()} AS chest_number, s.photo AS student_photo_path, s.updated_at AS student_photo_version, e.name AS event_name, cat.name AS category_name
       FROM certificates c
       JOIN students s ON c.student_id = s.id
       JOIN events e ON c.event_id = e.id
       JOIN categories cat ON e.category_id = cat.id
       WHERE ${conditions.join(' AND ')}
       ORDER BY c.issued_at DESC, c.id DESC`,
      params
    );
    res.json(rows.map(serializeCertificate));
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/', authenticateToken, requireAdmin, async (req: any, res) => {
  const { studentId, eventId, certType } = req.body || {};
  if (!studentId || !eventId || !certType) return res.status(400).json({ error: 'Missing fields' });
  const sid = Number(studentId);
  const eid = Number(eventId);

  try {
    if (!Number.isInteger(sid) || sid <= 0 || !Number.isInteger(eid) || eid <= 0) {
      return res.status(400).json({ error: 'Invalid studentId or eventId' });
    }
    if (!['participation', 'first', 'second', 'third', 'special'].includes(certType)) {
      return res.status(400).json({ error: 'Invalid certificate type' });
    }
    const event = await prisma.event.findUnique({ where: { id: eid }, select: { name: true, results_finalized: true } });
    if (!event?.results_finalized) return res.status(409).json({ error: 'Finalize the event before issuing certificates' });

    const eligible = await participants(eid);
    if (!eligible.some((p) => p.student_id === sid)) return res.status(400).json({ error: 'Student is not an eligible participant' });
    if (certType === 'special' && !['superadmin', 'owner'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Special certificates require a superadmin' });
    }

    const position = ({ first: 1, second: 2, third: 3 } as Record<string, number>)[certType];
    if (position) {
      const matched = await prisma.result.findFirst({
        where: { event_id: eid, student_id: sid, finalized: true, position },
        select: { id: true },
      });
      if (!matched) return res.status(400).json({ error: 'Certificate does not match the final result' });
    }

    const year = new Date().getFullYear();
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let randomStr = '';
    for (let i = 0; i < 6; i++) randomStr += chars.charAt(crypto.randomInt(0, chars.length));
    const cert_id = `CERT-${year}-${randomStr}`;
    const verification_code = generateVerificationCode(year);

    const outcome = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM students WHERE id = ${sid} FOR UPDATE`);
      const dup = await tx.certificate.findFirst({
        where: { event_id: eid, student_id: sid, cert_type: certType },
        select: { id: true },
      });
      if (dup) return { conflict: true as const };

      const cert = await tx.certificate.create({
        data: {
          cert_id,
          verification_code,
          status: 'valid',
          student_id: sid,
          event_id: eid,
          cert_type: certType,
          issued_by: req.user.id,
        },
      });
      await tx.certificateVerification.create({
        data: {
          certificate_id: cert.id,
          cert_id,
          verification_code,
          checked_by_user_id: req.user.id,
          action: 'issued',
          status_snapshot: 'valid',
          notes: `Issued ${certType} certificate`,
        },
      });
      return { conflict: false as const, id: cert.id };
    });

    if (outcome.conflict) return res.status(409).json({ error: 'Certificate already issued' });
    const insertedId = outcome.id;

    const studentUserId = await getStudentUserId(sid);
    if (studentUserId) {
      await createNotification({
        userId: studentUserId,
        type: 'certificate_available',
        title: 'Certificate Available',
        message: `Your ${certType} certificate for ${event.name || 'an event'} (${cert_id}) is ready to view and download.`,
        link: '/student/certificates',
        entityType: 'certificate',
        entityId: cert_id,
      });
    }

    await logAction(req.user.id, 'CREATE', 'certificates', String(insertedId), `Issued ${certType} certificate ${cert_id} (${verification_code}) to student ${sid} for event ${eid}`);
    res.status(201).json({ id: insertedId, cert_id, verification_code });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/:id/verify', authenticateToken, requireAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid certificate ID' });
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 300) : 'Verified by administrator';
  try {
    const cert = await prisma.certificate.findUnique({ where: { id } });
    if (!cert) return res.status(404).json({ error: 'Certificate not found' });

    await prisma.certificateVerification.create({
      data: {
        certificate_id: cert.id,
        cert_id: cert.cert_id,
        verification_code: cert.verification_code || '',
        checked_by_user_id: req.user.id,
        action: 'verified',
        status_snapshot: cert.status || 'valid',
        notes,
      },
    });

    await logAction(req.user.id, 'VERIFY', 'certificates', String(cert.id), `Verified certificate ${cert.cert_id} (status: ${cert.status || 'valid'})`);
    res.json({ success: true, status: cert.status || 'valid' });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/:id/revoke', authenticateToken, requireAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid certificate ID' });
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length < 3) {
    return res.status(400).json({ error: 'A revocation reason (at least 3 characters) is required' });
  }

  try {
    const cert = await prisma.certificate.findUnique({ where: { id } });
    if (!cert) return res.status(404).json({ error: 'Certificate not found' });
    if (cert.status === 'revoked') return res.status(409).json({ error: 'Certificate is already revoked' });

    await prisma.$transaction(async (tx) => {
      await tx.certificate.update({
        where: { id: cert.id },
        data: { status: 'revoked', revoked_at: new Date(), revoked_by: req.user.id, revoke_reason: reason },
      });
      await tx.certificateVerification.create({
        data: {
          certificate_id: cert.id,
          cert_id: cert.cert_id,
          verification_code: cert.verification_code || '',
          checked_by_user_id: req.user.id,
          action: 'revoked',
          status_snapshot: 'revoked',
          notes: reason,
        },
      });
    });

    const studentUserId = await getStudentUserId(cert.student_id);
    if (studentUserId) {
      await createNotification({
        userId: studentUserId,
        type: 'certificate_revoked',
        title: 'Certificate Revoked',
        message: `Certificate ${cert.cert_id} was revoked. Reason: ${reason}`,
        link: '/student/certificates',
        entityType: 'certificate',
        entityId: cert.cert_id,
      });
    }

    await logAction(req.user.id, 'REVOKE', 'certificates', String(cert.id), `Revoked certificate ${cert.cert_id}: ${reason}`);
    res.json({ success: true, status: 'revoked', revoke_reason: reason });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/:id/restore', authenticateToken, requireAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid certificate ID' });
  const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'Restored by administrator';
  try {
    const cert = await prisma.certificate.findUnique({ where: { id } });
    if (!cert) return res.status(404).json({ error: 'Certificate not found' });
    if (cert.status !== 'revoked') return res.status(409).json({ error: 'Certificate is not revoked' });

    await prisma.$transaction(async (tx) => {
      await tx.certificate.update({
        where: { id: cert.id },
        data: { status: 'valid', revoked_at: null, revoked_by: null, revoke_reason: null },
      });
      await tx.certificateVerification.create({
        data: {
          certificate_id: cert.id,
          cert_id: cert.cert_id,
          verification_code: cert.verification_code || '',
          checked_by_user_id: req.user.id,
          action: 'restored',
          status_snapshot: 'valid',
          notes: reason,
        },
      });
    });

    await logAction(req.user.id, 'RESTORE', 'certificates', String(cert.id), `Restored certificate ${cert.cert_id}: ${reason}`);
    res.json({ success: true, status: 'valid' });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/:id/history', authenticateToken, requireAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid certificate ID' });
  try {
    const cert = await prisma.certificate.findUnique({
      where: { id },
      select: { id: true, cert_id: true, verification_code: true, status: true },
    });
    if (!cert) return res.status(404).json({ error: 'Certificate not found' });

    const { rows: history } = await pool.query(
      `SELECT cv.*, u.username AS checked_by_username
       FROM certificate_verifications cv
       LEFT JOIN users u ON u.id = cv.checked_by_user_id
       WHERE cv.certificate_id = $1
       ORDER BY cv.created_at DESC, cv.id DESC`,
      [cert.id]
    );
    res.json({ certificate: cert, history });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/me', authenticateToken, requireStudent, async (req: any, res) => {
  try {
    const student = await prisma.student.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true } });
    if (!student) return res.status(404).json({ error: 'Student not found' });

    const { rows } = await pool.query(
      `SELECT c.*, s.name AS student_name, s.prn, ${eventChestNumber()} AS chest_number, s.photo AS student_photo_path, s.updated_at AS student_photo_version, e.name AS event_name, cat.name AS category_name
       FROM certificates c
       JOIN students s ON c.student_id = s.id
       JOIN events e ON c.event_id = e.id
       JOIN categories cat ON e.category_id = cat.id
       WHERE c.student_id = $1
       ORDER BY c.issued_at DESC`,
      [student.id]
    );
    res.json(rows.map(serializeCertificate));
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/student/:studentId', authenticateToken, async (req: any, res) => {
  const targetStudentId = Number(req.params.studentId);
  if (!Number.isInteger(targetStudentId) || targetStudentId <= 0) {
    return res.status(400).json({ error: 'Invalid student ID' });
  }
  try {
    if (!['student', 'tutor', 'admin', 'superadmin', 'owner'].includes(req.user.role)) return res.status(403).json({ error: 'Forbidden' });
    if (req.user.role === 'student') {
      const student = await prisma.student.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true } });
      if (!student || student.id !== targetStudentId) return res.status(403).json({ error: 'Forbidden' });
    }
    if (req.user.role === 'tutor') {
      const target = await prisma.student.findUnique({ where: { id: targetStudentId }, select: { department_code: true } });
      if (!target || !req.user.departmentCode || target.department_code !== req.user.departmentCode) {
        return res.status(403).json({ error: 'You can only access students in your assigned department' });
      }
    }

    const { rows } = await pool.query(
      `SELECT c.*, s.name AS student_name, s.prn, ${eventChestNumber()} AS chest_number, s.photo AS student_photo_path, s.updated_at AS student_photo_version, e.name AS event_name, cat.name AS category_name
       FROM certificates c
       JOIN students s ON c.student_id = s.id
       JOIN events e ON c.event_id = e.id
       JOIN categories cat ON e.category_id = cat.id
       WHERE c.student_id = $1`,
      [targetStudentId]
    );
    res.json(rows.map(serializeCertificate));
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/:certId', authenticateToken, async (req: any, res) => {
  try {
    if (!['student', 'tutor', 'admin', 'superadmin', 'owner'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const { rows } = await pool.query(
      `SELECT c.cert_id, c.verification_code, c.status, c.revoked_at, c.revoke_reason, c.student_id,
              s.name AS student_name, s.prn, ${eventChestNumber()} AS chest_number, s.photo AS student_photo_path, s.updated_at AS student_photo_version, s.department_code,
              e.name AS event_name, cat.name AS category_name, c.cert_type, c.issued_at
       FROM certificates c
       JOIN students s ON c.student_id = s.id
       JOIN events e ON c.event_id = e.id
       JOIN categories cat ON e.category_id = cat.id
       WHERE c.cert_id = $1`,
      [req.params.certId]
    );
    const row = rows[0];
    if (!row) return res.status(404).json({ error: 'Not found' });

    if (req.user.role === 'student') {
      const student = await prisma.student.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true } });
      if (!student || student.id !== row.student_id) return res.status(403).json({ error: 'Forbidden' });
    } else if (req.user.role === 'tutor') {
      if (!req.user.departmentCode || row.department_code !== req.user.departmentCode) {
        return res.status(403).json({ error: 'You can only view certificates for students in your assigned department' });
      }
    }

    const { student_id: _sid, department_code: _dept, student_photo_path, student_photo_version, ...cert } = row;
    cert.student_photo_url = isManagedStudentPhoto(student_photo_path)
      ? `/students/${row.student_id}/photo?v=${encodeURIComponent(String(student_photo_version || ''))}`
      : null;
    const settings = await prisma.systemSetting.findUnique({ where: { key: 'institution_name' }, select: { value: true } });
    cert.institution_name = settings ? settings.value : 'Institution';
    res.json(cert);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.put('/:id/mark-printed', authenticateToken, requireAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid certificate ID' });
  try {
    const existing = await prisma.certificate.findUnique({ where: { id }, select: { id: true } });
    if (!existing) return res.status(404).json({ error: 'Certificate not found' });
    await prisma.certificate.update({ where: { id }, data: { is_printed: true } });
    await logAction(req.user.id, 'UPDATE', 'certificates', String(id), 'Marked certificate as printed');
    res.json({ success: true });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

export default router;
