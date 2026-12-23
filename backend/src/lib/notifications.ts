import { prisma } from '../db/database';

export interface NotificationInput {
  userId: number;
  type: string;
  title: string;
  message: string;
  link?: string;
  entityType?: string;
  entityId?: string | number;
}

function sanitizeNotificationLink(link?: string): string | null {
  if (typeof link !== 'string') return null;
  const trimmed = link.trim();
  if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  return trimmed.slice(0, 300);
}

export async function createNotification(input: NotificationInput): Promise<void> {
  try {
    const entityType = input.entityType || null;
    const entityId = input.entityId !== undefined && input.entityId !== null ? String(input.entityId) : null;
    const existing = await prisma.notification.findFirst({
      where: {
        user_id: input.userId,
        type: input.type,
        title: input.title,
        message: input.message,
        entity_type: entityType,
        entity_id: entityId,
        is_read: false,
      },
      select: { id: true },
    });
    if (existing) return;

    await prisma.notification.create({
      data: {
        user_id: input.userId,
        type: input.type,
        title: input.title,
        message: input.message,
        link: sanitizeNotificationLink(input.link),
        entity_type: entityType,
        entity_id: entityId,
      },
    });
  } catch (err) {
    console.error('Notification write failed', err instanceof Error ? err.name : 'Error');
  }
}

export async function notifyUsers(userIds: number[], payload: Omit<NotificationInput, 'userId'>): Promise<void> {
  const uniqueIds = Array.from(new Set(userIds.filter((id) => Number.isInteger(id) && id > 0)));
  if (uniqueIds.length === 0) return;

  try {
    const entityType = payload.entityType || null;
    const entityId = payload.entityId !== undefined && payload.entityId !== null ? String(payload.entityId) : null;
    const existingUnread = await prisma.notification.findMany({
      where: {
        user_id: { in: uniqueIds },
        type: payload.type,
        title: payload.title,
        message: payload.message,
        entity_type: entityType,
        entity_id: entityId,
        is_read: false,
      },
      select: { user_id: true },
    });
    const skipIds = new Set(existingUnread.map((r) => r.user_id));
    const targetIds = uniqueIds.filter((uid) => !skipIds.has(uid));
    if (targetIds.length === 0) return;

    const safeLink = sanitizeNotificationLink(payload.link);
    await prisma.notification.createMany({
      data: targetIds.map((uid) => ({
        user_id: uid,
        type: payload.type,
        title: payload.title,
        message: payload.message,
        link: safeLink,
        entity_type: entityType,
        entity_id: entityId,
      })),
    });
  } catch (err) {
    console.error('Bulk notification write failed', err instanceof Error ? err.name : 'Error');
  }
}

export async function getStudentUserId(studentId: number): Promise<number | null> {
  const row = await prisma.student.findUnique({
    where: { id: studentId },
    select: { user_id: true },
  });
  return row ? row.user_id : null;
}

export async function getTeamMemberUserIds(teamId: number): Promise<number[]> {
  const rows = await prisma.sportsTeamMember.findMany({
    where: {
      team_id: teamId,
      status: 'accepted',
      student: { user: { is_active: true } },
    },
    select: { student: { select: { user_id: true } } },
  });
  return rows.map((r) => r.student.user_id);
}
