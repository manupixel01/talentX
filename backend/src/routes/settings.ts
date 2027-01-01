import express from 'express';
import path from 'path';
import { prisma, createDatabaseBackup, isRosterLockedError } from '../db/database';
import { authenticateToken, requireAdmin, requireSuperAdmin } from '../middleware/auth';
import { logAction } from '../middleware/audit';
import { invalidateCachePrefix } from '../lib/cache';
import { lockChestRanges } from '../lib/chestAllocation';
import { EVENT_TYPE_SETTINGS } from '../lib/eventTypeSwitches';
import {
  DEFAULT_TEAM_MAX_MEMBERS,
  DEFAULT_TEAM_SPORTS,
  normalizeSportTeamLimits,
} from '../lib/sportsRules';

const router = express.Router();

const EDITABLE_SETTING_KEYS = new Set([
  'institution_name',
  'academic_year',
  'default_team_max_members',
  'allow_team_leave',
  'allow_student_self_register',
  'supported_sports',
  'competition_tie_rule',
  'schedule_buffer_minutes',
  ...Object.keys(EVENT_TYPE_SETTINGS),
]);

router.get('/chest-ranges', authenticateToken, requireAdmin, async (_req, res) => {
  try {
    res.json(await prisma.chestNumberRange.findMany({ orderBy: { department_code: 'asc' } }));
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

router.put('/chest-ranges', authenticateToken, requireAdmin, async (req: any, res) => {
  const input = req.body?.ranges;
  if (!Array.isArray(input) || !input.length) return res.status(400).json({ error: 'Supply department ranges' });
  try {
    const ranges = await prisma.$transaction(async tx => {
      await lockChestRanges(tx);
      const current = await tx.$queryRaw<Array<{ department_code: string; start_number: number; end_number: number }>>`
        SELECT department_code, start_number, end_number FROM chest_number_ranges ORDER BY department_code FOR UPDATE`;
      const next = new Map(current.map(row => [row.department_code, { ...row }]));
      const seen = new Set<string>();
      for (const row of input) {
        const code = row?.department_code;
        if (!next.has(code) || seen.has(code)) {
          throw Object.assign(new Error('Invalid or duplicate department'), { statusCode: 400 });
        }
        const start = Number(row.start_number), end = Number(row.end_number);
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end > 999999 || end < start) {
          throw Object.assign(new Error(`Invalid range for ${code}`), { statusCode: 400 });
        }
        seen.add(code);
        next.set(code, { department_code: code, start_number: start, end_number: end });
      }
      const ordered = [...next.values()].sort((a, b) => a.start_number - b.start_number);
      if (ordered.some((row, i) => i > 0 && ordered[i - 1].end_number >= row.start_number)) {
        throw Object.assign(new Error('Department chest ranges must not overlap'), { statusCode: 400 });
      }
      await tx.$executeRaw`SET CONSTRAINTS chest_ranges_no_overlap DEFERRED`;
      for (const code of seen) await tx.chestNumberRange.update({ where: { department_code: code }, data: next.get(code)! });
      await logAction(req.user.id, 'UPDATE', 'chest_number_ranges', 'ranges', 'Updated department chest number ranges', tx);
      return ordered;
    });
    res.json({ ranges });
  } catch (e: any) { res.status(e.statusCode || 500).json({ error: e.message }); }
});

router.put('/team-limits', authenticateToken, requireAdmin, async (req: any, res) => {
  const submitted = req.body?.maxMembersBySport;
  if (!submitted || typeof submitted !== 'object' || Array.isArray(submitted)) {
    return res.status(400).json({ error: 'maxMembersBySport must be an object of sport names and integer limits' });
  }

  try {
    const maxMembersBySport = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM system_settings WHERE key = 'team_max_members_by_sport' FOR UPDATE`;
      const rows = await tx.systemSetting.findMany({
        where: { key: { in: ['team_max_members_by_sport', 'default_team_max_members', 'supported_sports'] } },
        select: { key: true, value: true },
      });
      const current = new Map(rows.map((row) => [row.key, row.value || '']));
      const defaultMax = Math.max(2, Math.min(50, Number(current.get('default_team_max_members')) || DEFAULT_TEAM_MAX_MEMBERS));
      let sports = DEFAULT_TEAM_SPORTS;
      try {
        const parsed = JSON.parse(current.get('supported_sports') || '[]');
        if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((sport) => typeof sport === 'string')) sports = parsed;
      } catch { /* keep defaults */ }

      const nextLimits = normalizeSportTeamLimits(sports, defaultMax, current.get('team_max_members_by_sport'));
      const supported = new Set(sports.map((sport) => sport.trim().toLowerCase()));
      for (const [rawSport, rawLimit] of Object.entries(submitted)) {
        const sport = rawSport.trim().toLowerCase();
        const limit = Number(rawLimit);
        if (!supported.has(sport)) {
          throw Object.assign(new Error(`Unsupported team sport: ${rawSport}`), { statusCode: 400 });
        }
        if (!Number.isInteger(limit) || limit < 2 || limit > 50) {
          throw Object.assign(new Error(`${rawSport} team limit must be an integer between 2 and 50`), { statusCode: 400 });
        }
        nextLimits[sport] = limit;
      }

      await tx.systemSetting.upsert({
        where: { key: 'team_max_members_by_sport' },
        update: { value: JSON.stringify(nextLimits), updated_by: req.user.id },
        create: { key: 'team_max_members_by_sport', value: JSON.stringify(nextLimits), updated_by: req.user.id },
      });
      await logAction(req.user.id, 'UPDATE', 'system_settings', 'team_max_members_by_sport', 'Updated per-sport maximum team sizes', tx);
      return nextLimits;
    });

    invalidateCachePrefix('teams:');
    res.json({ success: true, maxMembersBySport });
  } catch (e: any) {
    res.status(e.statusCode || (isRosterLockedError(e) ? 409 : 500)).json({ error: e.message });
  }
});

router.get('/', authenticateToken, requireAdmin, async (_req, res) => {
  try {
    const settings = await prisma.systemSetting.findMany({
      where: { key: { not: 'legacy_student_default_pw_invalidated' } },
      select: { key: true, value: true },
    });
    const result = settings.reduce((acc, curr) => {
      acc[curr.key] = curr.value;
      return acc;
    }, {} as Record<string, string | null>);
    res.json(result);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.put('/', authenticateToken, requireSuperAdmin, async (req: any, res) => {
  try {
    const settings = req.body && typeof req.body === 'object' ? req.body : {};
    const updates: Array<[string, string]> = [];

    for (const [key, value] of Object.entries(settings)) {
      if (value === undefined || value === null) continue;
      if (!EDITABLE_SETTING_KEYS.has(key)) {
        return res.status(400).json({ error: `Setting key "${key}" cannot be modified via this endpoint` });
      }
      const strVal = String(value).trim();
      if (key === 'default_team_max_members') {
        const parsed = Number(strVal);
        if (!Number.isInteger(parsed) || parsed < 2 || parsed > 50) {
          return res.status(400).json({ error: 'default_team_max_members must be an integer between 2 and 50' });
        }
      } else if (key === 'allow_team_leave' || key === 'allow_student_self_register' || key in EVENT_TYPE_SETTINGS) {
        if (strVal !== 'true' && strVal !== 'false') {
          return res.status(400).json({ error: `${key} must be "true" or "false"` });
        }
      } else if (key === 'competition_tie_rule' && !['competition', 'dense', 'ordinal'].includes(strVal)) {
        return res.status(400).json({ error: 'competition_tie_rule must be competition, dense, or ordinal' });
      } else if (key === 'schedule_buffer_minutes') {
        const parsed = Number(strVal);
        if (!Number.isInteger(parsed) || parsed < 0 || parsed > 240) {
          return res.status(400).json({ error: 'schedule_buffer_minutes must be an integer between 0 and 240' });
        }
      }
      updates.push([key, strVal]);
    }

    await prisma.$transaction(async (tx) => {
      for (const [key, value] of updates) {
        await tx.systemSetting.upsert({
          where: { key },
          update: { value, updated_by: req.user.id },
          create: { key, value, updated_by: req.user.id },
        });
      }
      await logAction(req.user.id, 'UPDATE', 'system_settings', 'ALL', 'Updated settings', tx);
    });
    invalidateCachePrefix('teams:', 'points:');
    res.json({ success: true });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/backup', authenticateToken, requireSuperAdmin, async (req: any, res) => {
  try {
    const backupPath = await createDatabaseBackup();
    const filename = path.basename(backupPath);
    await logAction(req.user.id, 'BACKUP', 'database', filename, `Created PostgreSQL backup ${filename}`);
    res.status(201).json({ success: true, filename });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Database backup failed' });
  }
});

export default router;
