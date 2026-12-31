import { eventChestNumber } from '../lib/chestAllocation';
import express from 'express';
import { Prisma } from '@prisma/client';
import { prisma, pool, isRosterLockedError } from '../db/database';
import { authenticateToken, requireAdmin, requireJudge, requireStudent } from '../middleware/auth';
import { logAction } from '../middleware/audit';
import { notifyUsers, getStudentUserId } from '../lib/notifications';
import { invalidateCachePrefix } from '../lib/cache';
import { assignedJudge, normalizeCompetitionTieRule, rankScores } from '../lib/competition';

const router = express.Router();

function formatResultRow(r: any) {
  return {
    ...r,
    final_score: Number(r.final_score ?? 0),
    points_awarded: Number(r.points_awarded ?? 0),
    finalized: r.finalized ? 1 : 0,
  };
}

router.get('/', authenticateToken, requireAdmin, async (req, res) => {
  const search = req.query.search as string;
  const eventId = req.query.event_id as string;
  const department = req.query.department as string;
  const semester = req.query.semester as string;
  const categoryId = req.query.category_id as string;
  const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
  const limit = Math.min(10000, Math.max(1, parseInt(req.query.limit as string, 10) || 50));
  const offset = (page - 1) * limit;

  try {
    const conditions: string[] = ['r.finalized = true'];
    const params: any[] = [];

    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(`(s.name ILIKE $${idx} OR s.prn ILIKE $${idx} OR e.name ILIKE $${idx} OR ${eventChestNumber()} ILIKE $${idx})`);
    }
    if (eventId) {
      const evNum = Number(eventId);
      if (!Number.isInteger(evNum) || evNum <= 0) return res.status(400).json({ error: 'Invalid event_id' });
      params.push(evNum);
      conditions.push(`r.event_id = $${params.length}`);
    }
    if (department) {
      params.push(department);
      conditions.push(`s.department_code = $${params.length}`);
    }
    if (semester) {
      const semNum = Number(semester);
      if (!Number.isInteger(semNum) || semNum <= 0) return res.status(400).json({ error: 'Invalid semester' });
      params.push(semNum);
      conditions.push(`s.semester = $${params.length}`);
    }
    if (categoryId) {
      const catNum = Number(categoryId);
      if (!Number.isInteger(catNum) || catNum <= 0) return res.status(400).json({ error: 'Invalid category_id' });
      params.push(catNum);
      conditions.push(`e.category_id = $${params.length}`);
    }

    const baseQuery = `
      FROM results r
      JOIN students s ON r.student_id = s.id
      JOIN events e ON r.event_id = e.id
      JOIN categories c ON e.category_id = c.id
      WHERE ${conditions.join(' AND ')}
    `;

    const [totalRes, rowsRes] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS c ${baseQuery}`, params),
      pool.query(
        `SELECT r.*, s.name AS student_name, s.prn, ${eventChestNumber()} AS chest_number, s.department_code AS department, s.semester,
                e.name AS event_name, c.name AS category_name
         ${baseQuery}
         ORDER BY e.date DESC, r.position ASC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      ),
    ]);

    res.json({
      data: rowsRes.rows.map(formatResultRow),
      total: Number(totalRes.rows[0]?.c || 0),
      page,
      limit,
    });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/event/:eventId', authenticateToken, async (req: any, res) => {
  const eventId = Number(req.params.eventId);
  if (!Number.isInteger(eventId) || eventId <= 0) return res.status(400).json({ error: 'Invalid event ID' });
  try {
    const event = await prisma.event.findUnique({ where: { id: eventId }, select: { results_finalized: true, is_active: true } });
    if (!event || event.is_active === false) return res.status(404).json({ error: 'Event not found' });

    if (req.user.role === 'judge' && !(await assignedJudge(req.user.id, eventId))) {
      return res.status(403).json({ error: 'Not assigned to this event' });
    }

    if (event.results_finalized) {
      const { rows } = await pool.query(
        `SELECT r.*, s.name AS student_name, ${eventChestNumber()} AS chest_number
         FROM results r
         JOIN students s ON r.student_id = s.id
         JOIN events e ON e.id = r.event_id
         WHERE r.event_id = $1
         ORDER BY r.position ASC`,
        [eventId]
      );
      res.json(rows.map(formatResultRow));
    } else {
      if (!['admin', 'superadmin', 'owner', 'judge'].includes(req.user.role)) {
        return res.status(403).json({ error: 'Results not finalized yet' });
      }

      const { rows: raw } = await pool.query(
        `SELECT s.student_id, st.name AS student_name, ${eventChestNumber('st')} AS chest_number, AVG(s.score)::float8 AS avg_score
         FROM scores s
         JOIN students st ON s.student_id = st.id
         JOIN events e ON e.id = s.event_id
         JOIN users u ON u.id = st.user_id AND u.is_active = true
         JOIN event_registrations er ON er.event_id = s.event_id AND er.student_id = s.student_id
           AND er.status IN ('registered','confirmed')
           AND (er.group_reg_id IS NULL OR EXISTS (SELECT 1 FROM group_registrations g WHERE g.id = er.group_reg_id AND g.status = 'complete'))
         JOIN judges j ON j.id = s.judge_id AND j.is_active = true
         JOIN judge_assignments ja ON ja.judge_id = s.judge_id AND ja.event_id = s.event_id
         WHERE s.event_id = $1 AND s.submitted = true
         GROUP BY s.student_id, st.name, ${eventChestNumber('st')}
         ORDER BY avg_score DESC`,
        [eventId]
      );
      res.json(raw);
    }
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/event/:eventId/finalize', authenticateToken, requireAdmin, async (req: any, res) => {
  const eventId = Number(req.params.eventId);
  if (!Number.isInteger(eventId) || eventId <= 0) {
    return res.status(400).json({ error: 'Invalid event ID' });
  }
  try {
    const outcome = await prisma.$transaction(async (tx) => {
      const eventRows = await tx.$queryRaw<
        Array<{
          id: number;
          name: string;
          results_finalized: boolean;
          is_active: boolean;
          status: string;
          first_place_points: number;
          second_place_points: number;
          third_place_points: number;
          participation_points: number;
        }>
      >(
        Prisma.sql`
          SELECT id, name, results_finalized, is_active, status,
                 first_place_points, second_place_points, third_place_points, participation_points
          FROM events
          WHERE id = ${eventId}
          FOR UPDATE
        `
      );
      const event = eventRows[0];
      if (!event || !event.is_active) {
        return { errorStatus: 404 as const, error: 'Event not found' };
      }
      if (event.results_finalized) {
        return { errorStatus: 409 as const, error: 'Results already finalized' };
      }
      if (event.status === 'cancelled') {
        return { errorStatus: 409 as const, error: 'Event cancelled' };
      }

      const activeJudges = await tx.judgeAssignment.findMany({
        where: { event_id: event.id, judge: { is_active: true } },
        select: { judge_id: true },
      });
      const eligiblePeople = await tx.$queryRaw<Array<{ student_id: number }>>(
        Prisma.sql`
          SELECT st.id AS student_id
          FROM event_registrations er
          JOIN students st ON st.id = er.student_id
          JOIN users u ON u.id = st.user_id
          WHERE er.event_id = ${event.id}
            AND er.status IN ('registered','confirmed')
            AND u.is_active = true
            AND (
              er.group_reg_id IS NULL
              OR EXISTS (SELECT 1 FROM group_registrations g WHERE g.id = er.group_reg_id AND g.status = 'complete')
            )
        `
      );

      if (eligiblePeople.length === 0 || activeJudges.length === 0) {
        return {
          errorStatus: 400 as const,
          error: 'Every assigned judge must submit valid scores for every eligible participant',
        };
      }

      const activeJudgeIds = activeJudges.map((j) => j.judge_id);
      const submittedScores = await tx.score.findMany({
        where: { event_id: event.id, judge_id: { in: activeJudgeIds } },
        select: { judge_id: true, student_id: true, score: true, submitted: true },
      });

      const scoreMap = new Map<string, { score: number | null; submitted: boolean }>();
      for (const s of submittedScores) {
        scoreMap.set(`${s.judge_id}:${s.student_id}`, { score: s.score, submitted: s.submitted });
      }

      const allComplete = activeJudges.every((j) =>
        eligiblePeople.every((p) => {
          const s = scoreMap.get(`${j.judge_id}:${Number(p.student_id)}`);
          return (
            s !== undefined &&
            typeof s.score === 'number' &&
            Number.isFinite(s.score) &&
            s.score >= 0 &&
            s.score <= 100 &&
            s.submitted === true
          );
        })
      );
      if (!allComplete) {
        return {
          errorStatus: 400 as const,
          error: 'Every assigned judge must submit valid scores for every eligible participant',
        };
      }

      const avgScores = await tx.$queryRaw<Array<{ student_id: number; avg_score: number }>>(
        Prisma.sql`
          SELECT s.student_id, AVG(s.score)::float8 AS avg_score
          FROM scores s
          JOIN judges j ON j.id = s.judge_id AND j.is_active = true
          JOIN judge_assignments ja ON ja.judge_id = s.judge_id AND ja.event_id = s.event_id
          WHERE s.event_id = ${event.id} AND s.submitted = true
          GROUP BY s.student_id
          ORDER BY avg_score DESC
        `
      );
      if (avgScores.length === 0) {
        return { errorStatus: 400 as const, error: 'No scores submitted' };
      }

      const eligibleSet = new Set(eligiblePeople.map((p) => Number(p.student_id)));
      const tieSetting = await tx.systemSetting.findUnique({ where: { key: 'competition_tie_rule' }, select: { value: true } });
      const ranked = rankScores(avgScores.filter((s) => eligibleSet.has(Number(s.student_id))), normalizeCompetitionTieRule(tieSetting?.value));

      await tx.event.update({
        where: { id: event.id },
        data: { results_finalized: true, status: 'completed' },
      });

      await tx.result.deleteMany({ where: { event_id: event.id } });
      for (const s of ranked) {
        const position = s.position;
        let points = 0;
        if (position === 1) points = event.first_place_points;
        else if (position === 2) points = event.second_place_points;
        else if (position === 3) points = event.third_place_points;
        points += event.participation_points;

        await tx.result.upsert({
          where: { event_id_student_id: { event_id: event.id, student_id: Number(s.student_id) } },
          update: {
            final_score: s.avg_score,
            position,
            points_awarded: points,
            finalized: true,
            finalized_at: new Date(),
          },
          create: {
            event_id: event.id,
            student_id: Number(s.student_id),
            final_score: s.avg_score,
            position,
            points_awarded: points,
            finalized: true,
            finalized_at: new Date(),
          },
        });
      }

      await logAction(req.user.id, 'UPDATE', 'events', String(event.id), `Finalized results for event ${event.id}`, tx);
      return { errorStatus: null, event, eligiblePeople };
    });

    if (outcome.errorStatus) {
      return res.status(outcome.errorStatus).json({ error: outcome.error });
    }
    const { event, eligiblePeople } = outcome;

    invalidateCachePrefix('points:');

    const userIds = await Promise.all(eligiblePeople.map((p) => getStudentUserId(Number(p.student_id))));
    const notifiedUserIds = userIds.filter((id): id is number => id !== null);
    await notifyUsers(notifiedUserIds, {
      type: 'results_announced',
      title: 'Event Results Announced',
      message: `Official results for ${event.name} have been finalized.`,
      link: '/student/results',
      entityType: 'event',
      entityId: event.id,
    });

    const finalResults = await prisma.result.findMany({
      where: { event_id: event.id },
      orderBy: { position: 'asc' },
    });
    res.json(finalResults.map(formatResultRow));
  } catch (e: any) {
    const code = e?.statusCode || (isRosterLockedError(e) ? 409 : 500);
    res.status(code).json({ error: e.message });
  }
});

router.post('/event/:eventId/correct', authenticateToken, requireJudge, async (req: any, res) => {
  const eventId = Number(req.params.eventId);
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  const rows = req.body?.scores;
  if (!Number.isInteger(eventId) || eventId <= 0) return res.status(400).json({ error: 'Invalid event ID' });
  if (reason.length < 10 || reason.length > 500) return res.status(400).json({ error: 'Provide a correction reason between 10 and 500 characters' });
  if (!Array.isArray(rows) || rows.length === 0 || new Set(rows.map((r: any) => Number(r.student_id))).size !== rows.length) {
    return res.status(400).json({ error: 'Supply unique participant score corrections' });
  }

  try {
    const outcome = await prisma.$transaction(async (tx) => {
      const eventRows = await tx.$queryRaw<Array<{
        id: number; name: string; results_finalized: boolean; is_active: boolean; status: string;
        first_place_points: number; second_place_points: number; third_place_points: number; participation_points: number;
      }>>(Prisma.sql`
        SELECT id, name, results_finalized, is_active, status,
               first_place_points, second_place_points, third_place_points, participation_points
        FROM events WHERE id = ${eventId} FOR UPDATE
      `);
      const event = eventRows[0];
      if (!event || !event.is_active) return { status: 404 as const, error: 'Event not found' };
      if (!event.results_finalized || event.status === 'cancelled') {
        return { status: 409 as const, error: 'Only published results can be corrected' };
      }

      const judgeRows = await tx.$queryRaw<Array<{ id: number }>>(Prisma.sql`
        SELECT j.id FROM judges j
        JOIN judge_assignments a ON a.judge_id = j.id
        WHERE j.user_id = ${Number(req.user.id)} AND a.event_id = ${eventId} AND j.is_active = true
      `);
      const judge = judgeRows[0];
      if (!judge) return { status: 403 as const, error: 'Not assigned to this event' };

      const eligibleRows = await tx.$queryRaw<Array<{ student_id: number }>>(Prisma.sql`
        SELECT st.id AS student_id
        FROM event_registrations er
        JOIN students st ON st.id = er.student_id
        JOIN users u ON u.id = st.user_id AND u.is_active = true
        WHERE er.event_id = ${eventId} AND er.status IN ('registered','confirmed')
          AND (er.group_reg_id IS NULL OR EXISTS (
            SELECT 1 FROM group_registrations g WHERE g.id = er.group_reg_id AND g.status = 'complete'
          ))
      `);
      const eligible = new Set(eligibleRows.map((row) => Number(row.student_id)));
      for (const row of rows) {
        const studentId = Number(row?.student_id);
        if (!Number.isInteger(studentId) || !eligible.has(studentId) || typeof row.score !== 'number' || !Number.isFinite(row.score) || row.score < 0 || row.score > 100) {
          return { status: 400 as const, error: 'Corrections must target eligible participants with scores from 0 to 100' };
        }
        if (row.remarks !== undefined && (typeof row.remarks !== 'string' || row.remarks.length > 2000)) {
          return { status: 400 as const, error: 'Remarks must be 2000 characters or fewer' };
        }
      }

      const currentScores = await tx.score.findMany({
        where: { event_id: eventId, judge_id: judge.id, submitted: true, student_id: { in: rows.map((row: any) => Number(row.student_id)) } },
        select: { student_id: true, score: true, remarks: true },
      });
      const currentByStudent = new Map(currentScores.map((row) => [row.student_id, row]));
      if (rows.some((row: any) => !currentByStudent.has(Number(row.student_id)))) {
        return { status: 409 as const, error: 'A submitted score could not be found for each correction' };
      }
      const changedRows = rows.filter((row: any) => {
        const old = currentByStudent.get(Number(row.student_id))!;
        return old.score !== row.score || (row.remarks !== undefined && old.remarks !== row.remarks);
      });
      if (!changedRows.length) return { status: 400 as const, error: 'No score changes were supplied' };

      const activeJudges = await tx.judgeAssignment.findMany({ where: { event_id: eventId, judge: { is_active: true } }, select: { judge_id: true } });
      const submittedRows = await tx.score.findMany({
        where: { event_id: eventId, judge_id: { in: activeJudges.map((entry) => entry.judge_id) }, submitted: true },
        select: { student_id: true, score: true },
      });
      const beforeMap = new Map<number, number[]>();
      for (const score of submittedRows) {
        if (typeof score.score !== 'number' || !Number.isFinite(score.score)) continue;
        const bucket = beforeMap.get(score.student_id) || [];
        bucket.push(score.score);
        beforeMap.set(score.student_id, bucket);
      }
      if (eligibleRows.some((person) => (beforeMap.get(Number(person.student_id)) || []).length !== activeJudges.length)) {
        return { status: 409 as const, error: 'Current judge submissions are incomplete; results were not changed' };
      }

      for (const row of changedRows) {
        await tx.score.update({
          where: { event_id_student_id_judge_id: { event_id: eventId, student_id: Number(row.student_id), judge_id: judge.id } },
          data: { score: row.score, ...(row.remarks !== undefined ? { remarks: row.remarks } : {}) },
        });
      }

      const scoreRows = await tx.score.findMany({
        where: { event_id: eventId, judge_id: { in: activeJudges.map((entry) => entry.judge_id) }, submitted: true },
        select: { student_id: true, score: true },
      });
      const scoreMap = new Map<number, number[]>();
      for (const score of scoreRows) {
        if (typeof score.score !== 'number' || !Number.isFinite(score.score)) continue;
        const bucket = scoreMap.get(score.student_id) || [];
        bucket.push(score.score);
        scoreMap.set(score.student_id, bucket);
      }
      const averages = eligibleRows.map((person) => {
        const values = scoreMap.get(Number(person.student_id))!;
        return { student_id: Number(person.student_id), avg_score: values.reduce((sum, value) => sum + value, 0) / values.length };
      });
      const tieSetting = await tx.systemSetting.findUnique({ where: { key: 'competition_tie_rule' }, select: { value: true } });
      const ranked = rankScores(averages, normalizeCompetitionTieRule(tieSetting?.value));
      const changedSummary = changedRows.map((row: any) => {
        const old = currentByStudent.get(Number(row.student_id))!;
        return `${row.student_id}:${old.score}->${row.score}`;
      }).join(', ');

      for (const result of ranked) {
        const points = (result.position === 1 ? event.first_place_points : result.position === 2 ? event.second_place_points : result.position === 3 ? event.third_place_points : 0) + event.participation_points;
        await tx.result.upsert({
          where: { event_id_student_id: { event_id: eventId, student_id: result.student_id } },
          update: { final_score: result.avg_score, position: result.position, points_awarded: points, finalized: true, finalized_at: new Date() },
          create: { event_id: eventId, student_id: result.student_id, final_score: result.avg_score, position: result.position, points_awarded: points, finalized: true, finalized_at: new Date() },
        });
      }
      await logAction(req.user.id, 'CORRECT', 'results', String(eventId), `Reason: ${reason}; corrected judge scores ${changedSummary}`, tx, {
        actorRole: req.user.role,
        eventId,
        reason,
        changeData: changedRows.map((row: any) => ({ student_id: Number(row.student_id), old_score: currentByStudent.get(Number(row.student_id))?.score, new_score: row.score })),
      });
      return { status: 200 as const, event, eligibleRows };
    });

    if (outcome.status !== 200) return res.status(outcome.status).json({ error: outcome.error });
    invalidateCachePrefix('points:');
    const userIds = await Promise.all(outcome.eligibleRows.map((person) => getStudentUserId(Number(person.student_id))));
    await notifyUsers(userIds.filter((id): id is number => id !== null), {
      type: 'results_corrected', title: 'Event Results Corrected',
      message: `Corrected official results for ${outcome.event.name}.`, link: '/student/results',
      entityType: 'event', entityId: eventId,
    });
    const results = await prisma.result.findMany({ where: { event_id: eventId, finalized: true }, orderBy: [{ position: 'asc' }, { student_id: 'asc' }] });
    res.json(results.map(formatResultRow));
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/me', authenticateToken, requireStudent, async (req: any, res) => {
  try {
    const student = await prisma.student.findUnique({ where: { user_id: Number(req.user.id) }, select: { id: true } });
    if (!student) return res.status(404).json({ error: 'Student not found' });

    const { rows } = await pool.query(
      `SELECT r.*, e.name AS event_name, c.name AS category_name
       FROM results r
       JOIN events e ON r.event_id = e.id
       JOIN categories c ON e.category_id = c.id
       WHERE r.student_id = $1 AND r.finalized = true`,
      [student.id]
    );
    res.json(rows.map(formatResultRow));
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/student/:studentId', authenticateToken, async (req: any, res) => {
  const targetStudentId = Number(req.params.studentId);
  if (!Number.isInteger(targetStudentId) || targetStudentId <= 0) return res.status(400).json({ error: 'Invalid student ID' });
  try {
    if (!['student', 'tutor', 'admin', 'superadmin', 'owner'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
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
      `SELECT r.*, e.name AS event_name, c.name AS category_name
       FROM results r
       JOIN events e ON r.event_id = e.id
       JOIN categories c ON e.category_id = c.id
       WHERE r.student_id = $1 AND r.finalized = true`,
      [targetStudentId]
    );
    res.json(rows.map(formatResultRow));
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

export default router;
