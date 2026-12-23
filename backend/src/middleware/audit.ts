import { Prisma } from '@prisma/client';
import { prisma } from '../db/database';

export interface AuditContext {
  actorRole?: string;
  eventId?: number;
  reason?: string;
  changeData?: unknown;
}

function sanitizeDetails(raw: string): string {
  return String(raw || '')
    .replace(/(password|token|jwt|secret|authorization)\s*[:=]\s*\S+/gi, '$1=[REDACTED]')
    .slice(0, 500);
}

function sanitizeChangeData(value: unknown, depth = 0): unknown {
  if (depth > 5 || value == null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') return value.slice(0, 1000);
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => sanitizeChangeData(item, depth + 1));
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !/(password|token|jwt|secret|authorization|credential)/i.test(key))
      .slice(0, 100)
      .map(([key, item]) => [key, sanitizeChangeData(item, depth + 1)]));
  }
  return String(value).slice(0, 1000);
}

export async function logAction(
  userId: number | null,
  action: string,
  entityType: string,
  entityId: string,
  details: string,
  tx?: Prisma.TransactionClient,
  context: AuditContext = {}
): Promise<void> {
  try {
    const client = tx ?? prisma;
    const actor = context.actorRole || !userId
      ? null
      : await client.user.findUnique({ where: { id: userId }, select: { role: true } });
    await client.auditLog.create({
      data: {
        user_id: userId,
        actor_role: context.actorRole || actor?.role || null,
        event_id: context.eventId || null,
        action: String(action).toUpperCase().slice(0, 64),
        entity_type: entityType,
        entity_id: entityId,
        details: sanitizeDetails(details),
        change_data: context.changeData === undefined ? undefined : sanitizeChangeData(context.changeData) as Prisma.InputJsonValue,
        correction_reason: context.reason ? sanitizeDetails(context.reason) : null,
      },
    });
  } catch (e) {
    if (tx) throw e;
    console.error('Audit log error', e instanceof Error ? e.name : 'Error');
  }
}
