import { pool, prisma } from '../db/database';

export async function participants(eventId: any): Promise<any[]> {
  const eid = Number(eventId);
  if (!Number.isInteger(eid) || eid <= 0) return [];
  const { rows } = await pool.query(
    `SELECT st.id AS student_id, st.name AS student_name, st.chest_number
     FROM event_registrations er
     JOIN students st ON st.id = er.student_id
     JOIN users u ON u.id = st.user_id
     WHERE er.event_id = $1
       AND er.status IN ('registered','confirmed')
       AND u.is_active = true
       AND (
         er.group_reg_id IS NULL
         OR EXISTS (SELECT 1 FROM group_registrations g WHERE g.id = er.group_reg_id AND g.status = 'complete')
       )`,
    [eid]
  );
  return rows;
}

export async function assignedJudge(userId: number, eventId: any): Promise<any> {
  const eid = Number(eventId);
  if (!Number.isInteger(eid) || eid <= 0) return undefined;
  const { rows } = await pool.query(
    `SELECT j.id
     FROM judges j
     JOIN judge_assignments a ON a.judge_id = j.id
     WHERE j.user_id = $1 AND a.event_id = $2 AND j.is_active = true`,
    [userId, eid]
  );
  return rows[0];
}

export type CompetitionTieRule = 'competition' | 'dense' | 'ordinal';

export function normalizeCompetitionTieRule(value: unknown): CompetitionTieRule {
  return value === 'dense' || value === 'ordinal' ? value : 'competition';
}

export function rankScores(rows: any[], tieRule: CompetitionTieRule = 'competition'): any[] {
  const sorted = [...rows].sort((a, b) => b.avg_score - a.avg_score || a.student_id - b.student_id);
  let position = 0;
  let densePosition = 0;
  return sorted.map((row, i) => {
    const tied = i > 0 && row.avg_score === sorted[i - 1].avg_score;
    if (!tied) {
      position = i + 1;
      densePosition += 1;
    }
    const assignedPosition = tieRule === 'ordinal' ? i + 1 : tieRule === 'dense' ? densePosition : position;
    return { ...row, position: assignedPosition };
  });
}

export function rankByPoints<T extends Record<string, any>>(
  rows: T[],
  tieRule: CompetitionTieRule = 'competition',
  pointsKey = 'total_points'
): Array<T & { rank: number }> {
  let competitionRank = 0;
  let denseRank = 0;
  let previous: number | null = null;
  return rows.map((row, index) => {
    const points = Number(row[pointsKey] || 0);
    if (index === 0 || points !== previous) {
      competitionRank = index + 1;
      denseRank += 1;
    }
    previous = points;
    const rank = tieRule === 'ordinal' ? index + 1 : tieRule === 'dense' ? denseRank : competitionRank;
    return { ...row, rank };
  });
}

export async function completeScores(eventId: any, judgeId?: number): Promise<boolean> {
  const eid = Number(eventId);
  if (!Number.isInteger(eid) || eid <= 0) return false;
  const people = await participants(eid);
  const judges: { id: number }[] = judgeId
    ? [{ id: judgeId }]
    : await prisma.judgeAssignment
        .findMany({
          where: { event_id: eid, judge: { is_active: true } },
          select: { judge_id: true },
        })
        .then((list) => list.map((j) => ({ id: j.judge_id })));

  if (people.length === 0 || judges.length === 0) return false;

  const scores = await prisma.score.findMany({
    where: {
      event_id: eid,
      ...(judgeId !== undefined ? { judge_id: judgeId } : {}),
    },
    select: { judge_id: true, student_id: true, score: true, submitted: true },
  });

  const scoreMap = new Map<string, { score: number | null; submitted: boolean }>();
  for (const s of scores) {
    scoreMap.set(`${s.judge_id}:${s.student_id}`, { score: s.score, submitted: s.submitted });
  }

  return judges.every((j) =>
    people.every((p) => {
      const s = scoreMap.get(`${j.id}:${p.student_id}`);
      return (
        s !== undefined &&
        typeof s.score === 'number' &&
        Number.isFinite(s.score) &&
        s.score >= 0 &&
        s.score <= 100 &&
        (judgeId !== undefined || s.submitted === true)
      );
    })
  );
}
