import express from 'express';
import { pool, isRosterLockedError } from '../db/database';
import { authenticateToken, requireAdmin } from '../middleware/auth';

const router = express.Router();

// Read-only audit trail for admins and superadmins; intentionally exposes no edit/delete endpoints.
router.get('/', authenticateToken, requireAdmin, async (req: any, res) => {
  const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string, 10) || 25));
  const action = typeof req.query.action === 'string' ? req.query.action.trim() : '';
  const entityType = typeof req.query.entity_type === 'string' ? req.query.entity_type.trim() : '';
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const dateFrom = typeof req.query.date_from === 'string' ? req.query.date_from.trim() : '';
  const dateTo = typeof req.query.date_to === 'string' ? req.query.date_to.trim() : '';
  const actorRole = typeof req.query.role === 'string' ? req.query.role.trim().toLowerCase() : '';
  const actorIdRaw = typeof req.query.user_id === 'string' ? req.query.user_id.trim() : '';
  const eventIdRaw = typeof req.query.event_id === 'string' ? req.query.event_id.trim() : '';
  const offset = (page - 1) * limit;

  try {
    const conditions: string[] = ['1=1'];
    const params: any[] = [];

    if (actorRole) {
      if (!/^[a-z]{2,20}$/.test(actorRole)) return res.status(400).json({ error: 'Invalid role filter' });
      params.push(actorRole);
      conditions.push(`LOWER(a.actor_role) = $${params.length}`);
    }
    if (actorIdRaw) {
      const actorId = Number(actorIdRaw);
      if (!Number.isInteger(actorId) || actorId <= 0) return res.status(400).json({ error: 'Invalid user_id filter' });
      params.push(actorId);
      conditions.push(`a.user_id = $${params.length}`);
    }
    if (eventIdRaw) {
      const eventId = Number(eventIdRaw);
      if (!Number.isInteger(eventId) || eventId <= 0) return res.status(400).json({ error: 'Invalid event_id filter' });
      params.push(eventId);
      conditions.push(`a.event_id = $${params.length}`);
    }

    if (action) {
      params.push(action);
      conditions.push(`UPPER(a.action) = UPPER($${params.length})`);
    }
    if (entityType) {
      params.push(entityType);
      conditions.push(`a.entity_type = $${params.length}`);
    }
    if (dateFrom) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
        return res.status(400).json({ error: 'Invalid date_from format (expected YYYY-MM-DD)' });
      }
      params.push(dateFrom);
      conditions.push(`a.created_at::date >= $${params.length}::date`);
    }
    if (dateTo) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
        return res.status(400).json({ error: 'Invalid date_to format (expected YYYY-MM-DD)' });
      }
      params.push(dateTo);
      conditions.push(`a.created_at::date <= $${params.length}::date`);
    }
    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      const usernameClause = req.user.role === 'owner' ? `u.username ILIKE $${idx}` : `(u.username ILIKE $${idx} AND u.role <> 'owner')`;
      conditions.push(`(a.details ILIKE $${idx} OR a.action ILIKE $${idx} OR a.entity_type ILIKE $${idx} OR a.entity_id ILIKE $${idx} OR ${usernameClause})`);
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;
    const base = `FROM audit_logs a LEFT JOIN users u ON a.user_id = u.id ${whereClause}`;
    const usernameSelect = req.user.role === 'owner'
      ? 'u.username'
      : `CASE WHEN u.role = 'owner' THEN '[OWNER]' ELSE u.username END AS username`;

    const [countRes, logsRes, actionsRes, entityTypesRes, rolesRes] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS count ${base}`, params),
      pool.query(
        `SELECT a.id, a.user_id, a.actor_role, a.event_id, a.action, a.entity_type, a.entity_id, a.details, a.change_data, a.correction_reason, a.created_at, ${usernameSelect}
         ${base}
         ORDER BY a.created_at DESC, a.id DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      ),
      pool.query('SELECT DISTINCT UPPER(action) AS action FROM audit_logs ORDER BY action ASC'),
      pool.query('SELECT DISTINCT entity_type FROM audit_logs WHERE entity_type IS NOT NULL ORDER BY entity_type ASC'),
      pool.query(`SELECT DISTINCT actor_role FROM audit_logs WHERE actor_role IS NOT NULL ${req.user.role === 'owner' ? '' : "AND actor_role <> 'owner'"} ORDER BY actor_role ASC`),
    ]);

    res.json({
      logs: logsRes.rows,
      total: Number(countRes.rows[0]?.count || 0),
      page,
      limit,
      actions: actionsRes.rows.map((r) => r.action),
      entityTypes: entityTypesRes.rows.map((r) => r.entity_type),
      actorRoles: rolesRes.rows.map((r) => r.actor_role),
    });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

export default router;
