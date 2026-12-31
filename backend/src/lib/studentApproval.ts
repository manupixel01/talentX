import { Prisma } from '@prisma/client';
import { prisma } from '../db/database';
import { logAction } from '../middleware/audit';
import { allocateChestNumber, ChestAllocationError } from './chestAllocation';

// Migration 0009 adds these columns together. Avoid caching the result across a migration.
export async function hasStudentApprovalHistory(db: Pick<Prisma.TransactionClient, '$queryRaw'>) {
  const [row] = await db.$queryRaw<Array<{ available: boolean }>>`
    SELECT EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'users'::regclass AND attname = 'student_rejection_reason' AND NOT attisdropped
    ) AS available`;
  return row.available;
}

export async function decideStudentAccount(
  userId: number,
  status: 'approved' | 'rejected',
  reason: string | null,
  actorId: number,
  departmentCode?: string,
) {
  return prisma.$transaction(async (tx) => {
    const hasHistory = await hasStudentApprovalHistory(tx);
    const rows = await tx.$queryRaw<
      Array<{
        id: number;
        role: string;
        approval_status: string;
        created_at: Date;
        student_approval_requested_at: Date | null;
      }>
    >`
      SELECT id, role, approval_status, created_at,
        ${hasHistory ? Prisma.sql`student_approval_requested_at` : Prisma.sql`NULL AS student_approval_requested_at`}
      FROM users WHERE id = ${userId} FOR UPDATE`;
    const user = rows[0];
    if (!user || user.role !== 'student') return { code: 404, error: 'Student request not found' };
    if (departmentCode) {
      const student = await tx.student.findUnique({
        where: { user_id: userId },
        select: { department_code: true },
      });
      if (!student || student.department_code !== departmentCode)
        return { code: 404, error: 'Student request not found in your department' };
    }
    if (user.approval_status !== 'pending') return { code: 409, error: 'Request already handled' };
    if (status === 'approved') {
      const student = await tx.student.findUnique({ where: { user_id: userId }, select: { id: true } });
      if (!student) return { code: 404, error: 'Student record not found' };
      await allocateChestNumber(tx, student.id);
    }
    await tx.user.update({
      where: { id: userId },
      select: { id: true },
      data: {
        approval_status: status,
        is_active: status === 'approved',
        ...(hasHistory
          ? {
              student_approval_requested_at: user.student_approval_requested_at || user.created_at,
              student_approval_decided_by: actorId,
              student_approval_decided_at: new Date(),
              student_rejection_reason: status === 'rejected' ? reason : null,
            }
          : {}),
      },
    });
    await logAction(
      actorId,
      status === 'approved' ? 'approve_student_account' : 'reject_student_account',
      'user',
      String(userId),
      `Student account ${status}`,
      tx,
      {
        reason: reason || undefined,
        changeData: { student_user_id: userId, old_status: 'pending', new_status: status },
      },
    );
    await tx.notification.create({
      data: {
        user_id: userId,
        type: status === 'approved' ? 'student_approved' : 'student_rejected',
        title: status === 'approved' ? 'Account Approved' : 'Account Rejected',
        message:
          status === 'approved'
            ? 'Your student account was approved. You can now sign in.'
            : `Your student account request was rejected. Reason: ${reason}`,
        link: '/student',
        entity_type: 'user',
        entity_id: String(userId),
      },
    });
    return { code: 200 };
  }).catch((error: unknown) => {
    if (error instanceof ChestAllocationError) return { code: 409, error: error.message };
    throw error;
  });
}
