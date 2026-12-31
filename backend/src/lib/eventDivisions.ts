export const EVENT_TYPES = ['Arts', 'Sports', 'Track & Field'] as const;
export const EVENT_DIVISIONS = ['Boys', 'Girls'] as const;
export type EventType = typeof EVENT_TYPES[number];
export type EventDivision = typeof EVENT_DIVISIONS[number];

export function isEventType(value: unknown): value is EventType {
  return EVENT_TYPES.some(type => type === value);
}

export function divisionCategoryName(type: EventType, division: EventDivision): string {
  return `${type} – ${division}`;
}

export function isStandardCategory(name: string): boolean {
  return EVENT_TYPES.some(type => EVENT_DIVISIONS.some(division => divisionCategoryName(type, division) === name));
}

export function baseEventName(name: string): string {
  return name.trim().replace(/\s*[-–—]\s*(boys|girls)\s*$/i, '').trim().replace(/\s+/g, ' ');
}

export function divisionEventName(name: string, division: EventDivision): string {
  return `${baseEventName(name)} – ${division}`;
}
