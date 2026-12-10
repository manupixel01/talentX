import express from 'express';
import { prisma, pool } from '../db/database';
import { authenticateToken, requireAdmin } from '../middleware/auth';
import { notifyUsers } from '../lib/notifications';
import { logAction } from '../middleware/audit';

const router = express.Router();

router.get('/', authenticateToken, async (req: any, res) => {
  const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string, 10) || 25));
  const offset = (page - 1) * limit;
  const unreadOnly = req.query.unread === 'true';
  const type = typeof req.query.type === 'string' ? req.query.type.trim() : '';

  try {
    const conditions: string[] = ['user_id = $1'];
    const params: any[] = [req.user.id];
    if (unreadOnly) conditions.push('is_read = false');
    if (type) {
      params.push(type);
      conditions.push(`type = $${params.length}`);
    }

    const where = `WHERE ${conditions.join(' AND ')}`;
    const [totalRes, unreadRes, dataRes] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS c FROM notifications ${where}`, params),
      pool.query('SELECT COUNT(*)::int AS c FROM notifications WHERE user_id = $1 AND is_read = false', [req.user.id]),
      pool.query(
        `SELECT *, CASE WHEN is_read THEN 1 ELSE 0 END AS is_read
         FROM notifications
         ${where}
         ORDER BY created_at DESC, id DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      ),
    ]);

    res.json({
      data: dataRes.rows,
      total: Number(totalRes.rows[0]?.c || 0),
      unreadCount: Number(unreadRes.rows[0]?.c || 0),
      page,
      limit,
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.put('/read-all', authenticateToken, async (req: any, res) => {
  try {
    await prisma.notification.updateMany({
      where: { user_id: Number(req.user.id), is_read: false },
      data: { is_read: true },
    });
    res.json({ success: true });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.put('/:id/read', authenticateToken, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid notification ID' });
  try {
    const info = await prisma.notification.updateMany({
      where: { id, user_id: Number(req.user.id) },
      data: { is_read: true },
    });
    if (info.count === 0) return res.status(404).json({ error: 'Notification not found' });
    res.json({ success: true });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/announce', authenticateToken, requireAdmin, async (req: any, res) => {
  const { title, message, target_role, department_code, link } = req.body || {};
  if (typeof title !== 'string' || !title.trim() || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'Title and message are required' });
  }
  if (title.trim().length > 150 || message.trim().length > 1000) {
    return res.status(400).json({ error: 'Announcement text exceeds length limits' });
  }

  try {
    let userIds: number[] = [];
    const roleFilter = typeof target_role === 'string' ? target_role.trim() : 'all';
    const deptFilter = typeof department_code === 'string' ? department_code.trim().toUpperCase() : '';

    if (deptFilter && roleFilter === 'all') {
      const { rows } = await pool.query(
        `SELECT u.id
         FROM users u
         JOIN students s ON s.user_id = u.id
         WHERE u.is_active = true AND s.department_code = $1
         UNION
         SELECT u.id
         FROM users u
         JOIN tutors t ON t.user_id = u.id
         WHERE u.is_active = true AND t.department_code = $1`,
        [deptFilter]
      );
      userIds = rows.map((u) => u.id);
    } else if (deptFilter && roleFilter === 'student') {
      const { rows } = await pool.query(
        `SELECT u.id
         FROM users u
         JOIN students s ON s.user_id = u.id
         WHERE u.is_active = true AND s.department_code = $1`,
        [deptFilter]
      );
      userIds = rows.map((u) => u.id);
    } else if (roleFilter === 'tutor') {
      const params: any[] = [];
      const deptClause = deptFilter ? (params.push(deptFilter), `AND t.department_code = $${params.length}`) : '';
      const { rows } = await pool.query(
        `SELECT u.id
         FROM users u
         JOIN tutors t ON t.user_id = u.id
         WHERE u.is_active = true ${deptClause}`,
        params
      );
      userIds = rows.map((u) => u.id);
    } else if (['student', 'judge', 'admin', 'superadmin'].includes(roleFilter)) {
      const { rows } = await pool.query(
        `SELECT u.id
         FROM users u
         WHERE u.is_active = true AND u.role = $1
           AND NOT EXISTS (SELECT 1 FROM tutors t WHERE t.user_id = u.id)`,
        [roleFilter]
      );
      userIds = rows.map((r) => r.id);
    } else {
      const rows = await prisma.user.findMany({ where: { is_active: true, role: { not: 'owner' } }, select: { id: true } });
      userIds = rows.map((r) => r.id);
    }

    await notifyUsers(userIds, {
      type: 'announcement',
      title: title.trim(),
      message: message.trim(),
      link: typeof link === 'string' && link.trim() ? link.trim() : undefined,
      entityType: 'announcement',
      entityId: req.user.id,
    });

    await logAction(req.user.id, 'ANNOUNCE', 'notifications', String(userIds.length), `Sent announcement: ${title.trim()}`);
    res.status(201).json({ success: true, recipients: userIds.length });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
