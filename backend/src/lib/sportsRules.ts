export const DEPARTMENT_SPORT_CAPS: Record<string, number> = {
  football: 18,
  cricket: 16,
  volleyball: 12,
};

export const DIVISION_CATEGORIES = [
  'Badminton Boys Singles',
  'Badminton Girls Singles',
  'Badminton Boys Doubles',
  'Badminton Girls Doubles',
  'Track & Field Boys',
  'Track & Field Girls',
] as const;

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

export function getCategoryGender(categoryName: string | null | undefined): 'male' | 'female' | null {
  const name = (categoryName || '').toLowerCase();
  if (/\bboys\b/.test(name)) return 'male';
  if (/\bgirls\b/.test(name)) return 'female';
  return null;
}

export function getEventGender(categoryName: string | null | undefined, eventName: string | null | undefined): 'male' | 'female' | null {
  return getCategoryGender(categoryName) ?? getCategoryGender(eventName);
}

export function getBadmintonRequiredGroupSize(categoryName: string | null | undefined): number | null {
  const name = (categoryName || '').toLowerCase();
  if (!name.startsWith('badminton ')) return null;
  if (name.endsWith(' singles')) return 1;
  if (name.endsWith(' doubles')) return 2;
  return null;
}

export function validateSportEventDivision(
  categoryName: string | null | undefined,
  groupSize: number,
  eventName = '',
): string | null {
  const name = (categoryName || '').toLowerCase();
  const badmintonSize = getBadmintonRequiredGroupSize(name);
  if ((name.startsWith('badminton ') || /\bbadminton\b/i.test(eventName)) && badmintonSize === null) {
    return 'Select one of the four Badminton divisions: Boys/Girls Singles or Boys/Girls Doubles';
  }
  if (badmintonSize !== null && groupSize !== badmintonSize) {
    return `This Badminton category requires exactly ${badmintonSize} player${badmintonSize === 1 ? '' : 's'} per entry`;
  }
  if ((name === 'track & field' || /^(athletics|track & field)\b/.test(name)) && !getCategoryGender(name)) {
    return 'Select a Boys or Girls Track & Field category for every event';
  }
  return null;
}
