
const TRACK_CATEGORY_TERMS = ['track', 'athletic'];

// All event aggregates join categories as c.
export const TRACK_CATEGORY_SQL = '(' + TRACK_CATEGORY_TERMS
  .map((term) => `c.name ILIKE '%${term}%'`)
  .join(' OR ') + ')';

export function isTrackCategory(categoryName: string): boolean {
  const name = categoryName.toLowerCase();
  return TRACK_CATEGORY_TERMS.some((term) => name.includes(term));
}

export function getDepartmentSportCap(sport: string, fallback: number): number {
  return DEPARTMENT_SPORT_CAPS[sport.trim().toLowerCase()] ?? fallback;
}

export function getSportTeamLimit(
  sport: string,
  limits: Record<string, number>,
  fallback = DEFAULT_TEAM_MAX_MEMBERS,
): number {
  return limits[sport.trim().toLowerCase()] ?? fallback;
}

export function normalizeSportTeamLimits(
  sports: string[],
  fallback: number,
  rawLimits?: unknown,
): Record<string, number> {
  let source: Record<string, unknown> = {};
  try {
    const parsed = typeof rawLimits === 'string' ? JSON.parse(rawLimits) : rawLimits;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      source = Object.fromEntries(
        Object.entries(parsed).map(([key, value]) => [key.trim().toLowerCase(), value]),
      );
    }
  } catch {
    // Use defaults.
  }

  return sports.reduce<Record<string, number>>((limits, sport) => {
    const key = sport.trim().toLowerCase();
    const configured = Number(source[key]);
    const value = Number.isInteger(configured) && configured >= 2 && configured <= 50
      ? configured
      : DEFAULT_TEAM_MAX_MEMBERS_BY_SPORT[key] ?? fallback;
    limits[key] = value;
    return limits;
  }, {});
}
