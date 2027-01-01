import { Prisma } from '@prisma/client';
import { EventType } from './eventDivisions';
import { isTrackCategory } from './sportsRules';

// Super admin switches in system_settings. A type is on unless its setting is 'false'.
export const EVENT_TYPE_SETTINGS: Record<string, EventType> = {
  arts_events_enabled: 'Arts',
  sports_events_enabled: 'Sports',
  track_events_enabled: 'Track & Field',
};

export function eventTypeOfCategory(categoryName: string | null | undefined): EventType | null {
  const name = (categoryName || '').trim();
  if (isTrackCategory(name)) return 'Track & Field';
  if (/^arts\b/i.test(name)) return 'Arts';
  if (/^(sports|badminton)\b/i.test(name)) return 'Sports';
  return null;
}

/** Sports teams and tournaments name a sport, not a category. */
export function eventTypeOfSport(sport: string): EventType {
  return /\brelay\b/i.test(sport) || isTrackCategory(sport) ? 'Track & Field' : 'Sports';
}

type Db = Pick<Prisma.TransactionClient, 'systemSetting'>;

export async function disabledEventTypes(db: Db): Promise<Set<EventType>> {
  const rows = await db.systemSetting.findMany({
    where: { key: { in: Object.keys(EVENT_TYPE_SETTINGS) }, value: 'false' },
    select: { key: true },
  });
  return new Set(rows.map(row => EVENT_TYPE_SETTINGS[row.key]));
}

/** The message to show when this type is switched off, or null when it is on. */
export async function disabledTypeError(db: Db, type: EventType | null): Promise<string | null> {
  if (!type || !(await disabledEventTypes(db)).has(type)) return null;
  return `${type} events are currently disabled by the super admin`;
}
