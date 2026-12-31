export type SeasonStatus = 'draft' | 'active' | 'archived';

export interface SeasonSummary {
  id: string;
  academicYear: string;
  status: SeasonStatus;
}

export function normalizeSeasonYear(value: string): string {
  const match = /^(\d{4})\s*-\s*(\d{4})$/.exec(value.trim());
  if (!match || Number(match[2]) !== Number(match[1]) + 1) {
    throw new Error('Academic year must contain consecutive years');
  }
  return `${match[1]}-${match[2]}`;
}

export function prepareSeasonCreation(seasons: readonly SeasonSummary[], year: string): string {
  const normalized = normalizeSeasonYear(year);
  if (seasons.some(season => normalizeSeasonYear(season.academicYear) === normalized)) {
    throw new Error('Season already exists');
  }
  return normalized;
}

export interface SeasonSwitchPlan {
  archiveId: string | null;
  activateId: string;
}

// The caller must recheck the current season inside the transaction that applies this plan.
export function planSeasonSwitch(
  seasons: readonly SeasonSummary[],
  targetId: string,
  expectedActiveId: string | null,
  confirmed: boolean,
): SeasonSwitchPlan {
  const active = seasons.filter(season => season.status === 'active');
  if (active.length > 1) throw new Error('Multiple active seasons');
  if ((active[0]?.id ?? null) !== expectedActiveId) throw new Error('Active season has changed');
  const target = seasons.find(season => season.id === targetId);
  if (!target) throw new Error('Season not found');
  if (target.status === 'active') throw new Error('Season is already active');
  if (!confirmed) throw new Error('Season switch requires confirmation');
  return { archiveId: active[0]?.id ?? null, activateId: target.id };
}
