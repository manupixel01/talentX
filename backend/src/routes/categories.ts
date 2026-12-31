import express from 'express';
import { prisma, isRosterLockedError, isUniqueViolation } from '../db/database';
import { authenticateToken, requireAdmin } from '../middleware/auth';
import { logAction } from '../middleware/audit';
import { getCached, setCached, invalidateCachePrefix } from '../lib/cache';
import { isStandardCategory } from '../lib/eventDivisions';

const router = express.Router();

router.get('/', authenticateToken, async (_req, res) => {
  try {
    const cacheKey = 'categories:active';
    const cached = getCached<any[]>(cacheKey);
    if (cached) {
      res.set('Cache-Control', 'private, max-age=30');
      return res.json(cached);
    }
    const rows = await prisma.category.findMany({
      where: { is_active: true },
      orderBy: { id: 'asc' },
    });
    const categories = rows.map((c) => ({ ...c, is_active: c.is_active ? 1 : 0 }));
    setCached(cacheKey, categories, 60_000);
    res.set('Cache-Control', 'private, max-age=30');
    res.json(categories);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/', authenticateToken, requireAdmin, async (req: any, res) => {
  const { name, description, color, icon } = req.body || {};
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (!cleanName) return res.status(400).json({ error: 'Name is required' });
  try {
    const created = await prisma.category.create({
      data: {
        name: cleanName,
        description: typeof description === 'string' ? description.trim() || null : null,
        color: typeof color === 'string' && color.trim() ? color.trim() : '#8B5CF6',
        icon: typeof icon === 'string' && icon.trim() ? icon.trim() : 'star',
      },
    });
    invalidateCachePrefix('categories:', 'points:');
    await logAction(req.user.id, 'CREATE', 'categories', String(created.id), `Created category ${cleanName}`);
    res.status(201).json({ id: created.id });
  } catch (e: any) {
    if (isUniqueViolation(e)) return res.status(409).json({ error: 'Category already exists' });
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.put('/:id', authenticateToken, requireAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Not found' });
  const { name, description, color, icon } = req.body || {};
  if (name !== undefined && (typeof name !== 'string' || !name.trim())) {
    return res.status(400).json({ error: 'Name is required' });
  }

  try {
    const existing = await prisma.category.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ error: 'Not found' });
    if (isStandardCategory(existing.name) && name !== undefined && name.trim() !== existing.name) {
      return res.status(400).json({ error: 'Standard category names cannot be changed' });
    }

    await prisma.category.update({
      where: { id },
      data: {
        name: name !== undefined ? String(name).trim() : existing.name,
        description: description !== undefined ? (typeof description === 'string' ? description.trim() || null : null) : existing.description,
        color: color !== undefined ? (typeof color === 'string' && color.trim() ? color.trim() : existing.color) : existing.color,
        icon: icon !== undefined ? (typeof icon === 'string' && icon.trim() ? icon.trim() : existing.icon) : existing.icon,
      },
    });
    invalidateCachePrefix('categories:', 'points:');
    await logAction(req.user.id, 'UPDATE', 'categories', String(id), `Updated category ${id}`);
    res.json({ success: true });
  } catch (e: any) {
    if (isUniqueViolation(e)) return res.status(409).json({ error: 'Category name already exists' });
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.delete('/:id', authenticateToken, requireAdmin, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Not found' });
  try {
    const existing = await prisma.category.findUnique({ where: { id }, select: { id: true, name: true } });
    if (!existing) return res.status(404).json({ error: 'Not found' });
    if (isStandardCategory(existing.name)) return res.status(400).json({ error: 'Standard categories cannot be deactivated' });

    await prisma.category.update({ where: { id }, data: { is_active: false } });
    invalidateCachePrefix('categories:', 'points:');
    await logAction(req.user.id, 'DELETE', 'categories', String(id), `Deactivated category ${id}`);
    res.json({ success: true });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

export default router;
