import express from 'express';
import { allocateChestNumber, ChestAllocationError } from '../lib/chestAllocation';
import { Prisma } from '@prisma/client';
import { prisma, pool, formatDateOnly, isUniqueViolation, isRosterLockedError } from '../db/database';
import { authenticateToken, requireAdmin, requireStudent } from '../middleware/auth';
import { logAction } from '../middleware/audit';
import { checkParticipationLimits, isRelayEvent, lockStudents } from '../lib/participationLimits';
import { getEventGender } from '../lib/sportsRules';
import { disabledTypeError, eventTypeOfCategory } from '../lib/eventTypeSwitches';

const router = express.Router();

async function getMyStudent(userId: number) {
  return prisma.student.findUnique({
    where: { user_id: userId },
    select: { id: true, gender: true, department_code: true, semester: true },
  });
}

router.post('/event/:eventId', authenticateToken, requireStudent, async (req: any, res) => {
  const eventId = Number(req.params.eventId);
  if (!Number.isInteger(eventId) || eventId <= 0) return res.status(400).json({ error: 'Invalid event ID' });
  const { prns, team_name } = req.body || {};
  if (!Array.isArray(prns)) return res.status(400).json({ error: 'prns must be an array' });

  try {
    const leader = await getMyStudent(req.user.id);
    if (!leader) return res.status(404).json({ error: 'Student profile not found' });

    const event = await prisma.event.findFirst({
      where: { id: eventId, is_active: true },
      include: { category: { select: { name: true } } },
    });
    if (!event) return res.status(404).json({ error: 'Event not found' });
    const typeError = await disabledTypeError(prisma, eventTypeOfCategory(event.category?.name));
    if (typeError) return res.status(403).json({ error: typeError });
    if (isRelayEvent(event.category?.name, event.name, event.group_size)) {
      return res.status(403).json({
        error: 'Students cannot create or join relay teams. Only department tutors can manage relay teams.',
      });
    }
    if (event.group_size <= 1) return res.status(400).json({ error: 'This is not a group event' });
    if (event.status !== 'upcoming') return res.status(400).json({ error: 'Event is not upcoming' });
    const deadlineStr = formatDateOnly(event.registration_deadline);
    if (deadlineStr && deadlineStr < new Date().toISOString().slice(0, 10)) {
      return res.status(400).json({ error: 'Registration deadline for this event has passed' });
    }

    if (event.allowed_semesters) {
      try {
        const allowed = JSON.parse(event.allowed_semesters);
        if (Array.isArray(allowed) && allowed.length > 0 && !allowed.includes(leader.semester)) {
          return res.status(400).json({
            error: `Event is restricted to specific semesters. You (leader) are in Semester ${leader.semester || 1}.`,
          });
        }
      } catch { /* ignore */ }
    }

    if (event.allowed_departments) {
      try {
        const allowedDepts = JSON.parse(event.allowed_departments);
        if (Array.isArray(allowedDepts) && allowedDepts.length > 0 && !allowedDepts.includes(leader.department_code)) {
          return res.status(400).json({
            error: `Event is restricted to specific departments. Your department (${leader.department_code || 'None'}) is not eligible.`,
          });
        }
      } catch { /* ignore */ }
    }

    const expectedMemberCount = event.group_size - 1;
    if (prns.length !== expectedMemberCount) {
      return res.status(400).json({
        error: `You must invite exactly ${expectedMemberCount} member(s) (group size is ${event.group_size})`,
      });
    }

    if (team_name) {
      const existingTeam = await prisma.groupRegistration.findFirst({
        where: {
          event_id: eventId,
          status: { not: 'cancelled' },
          team_name: { equals: String(team_name).trim(), mode: 'insensitive' },
        },
        select: { id: true },
      });
      if (existingTeam) return res.status(400).json({ error: 'This team name is already taken for this event' });
    }

    const requiredGender = getEventGender(event.category?.name, event.name);
    if (requiredGender === 'male' && leader.gender !== 'male') {
      return res.status(400).json({ error: 'This event is restricted to boys' });
    }
    if (requiredGender === 'female' && leader.gender !== 'female') {
      return res.status(400).json({ error: 'This event is restricted to girls' });
    }

    const existingReg = await prisma.eventRegistration.findUnique({
      where: { student_id_event_id: { student_id: leader.id, event_id: eventId } },
      select: { id: true, status: true },
    });
    if (existingReg && !['withdrawn', 'cancelled'].includes(existingReg.status)) {
      return res.status(400).json({ error: 'You are already registered or have a pending group for this event' });
    }

    const memberStudents: { id: number; name: string; prn: string; gender: string | null; department_code: string | null; semester: number }[] = [];
    for (const prn of prns) {
      const s = await prisma.student.findUnique({
        where: { prn: String(prn).trim() },
        select: {
          id: true,
          name: true,
          prn: true,
          gender: true,
          department_code: true,
          semester: true,
          user: { select: { is_active: true, approval_status: true } },
        },
      });
      if (!s || !s.user.is_active || s.user.approval_status !== 'approved') {
        return res.status(400).json({ error: `No active approved student found with PRN: ${prn}` });
      }
      if (s.id === leader.id) return res.status(400).json({ error: 'You cannot invite yourself' });
      if (requiredGender === 'male' && s.gender !== 'male') {
        return res.status(400).json({ error: `This event is restricted to boys (${s.name} is not eligible)` });
      }
      if (requiredGender === 'female' && s.gender !== 'female') {
        return res.status(400).json({ error: `This event is restricted to girls (${s.name} is not eligible)` });
      }

      if (event.allowed_semesters) {
        try {
          const allowed = JSON.parse(event.allowed_semesters);
          if (Array.isArray(allowed) && allowed.length > 0 && !allowed.includes(s.semester)) {
            return res.status(400).json({
              error: `Event is restricted to specific semesters. ${s.name} is in Semester ${s.semester || 1}.`,
            });
          }
        } catch { /* ignore */ }
      }

      if (event.allowed_departments) {
        try {
          const allowedDepts = JSON.parse(event.allowed_departments);
          if (Array.isArray(allowedDepts) && allowedDepts.length > 0 && !allowedDepts.includes(s.department_code)) {
            return res.status(400).json({
              error: `Event is restricted to specific departments. ${s.name}'s department (${s.department_code || 'None'}) is not eligible.`,
            });
          }
        } catch { /* ignore */ }
      }

      memberStudents.push(s);
    }

    const memberIds = memberStudents.map((m) => m.id);
    if (new Set(memberIds).size !== memberIds.length) {
      return res.status(400).json({ error: 'Duplicate PRNs in invitation list' });
    }

    for (const m of memberStudents) {
      const r = await prisma.eventRegistration.findUnique({
        where: { student_id_event_id: { student_id: m.id, event_id: eventId } },
        select: { id: true, status: true },
      });
      if (r && !['withdrawn', 'cancelled'].includes(r.status)) {
        return res.status(400).json({ error: `${m.name} is already registered or has a pending invite for this event` });
      }
    }

    const txOutcome = await prisma.$transaction(
      async (tx) => {
        const lockedEvents = await tx.$queryRaw<
          Array<{
            id: number;
            name: string;
            group_size: number;
            max_participants: number;
            status: string;
            registration_deadline: Date | string | null;
            category_name: string;
            academic_year: string | null;
          }>
        >(
          Prisma.sql`
            SELECT e.id, e.name, e.group_size, e.max_participants, e.status, e.registration_deadline,
                   c.name AS category_name, e.academic_year
            FROM events e
            JOIN categories c ON c.id = e.category_id
            WHERE e.id = ${eventId} AND e.is_active = true
            FOR UPDATE OF e
          `
        );
        const lockedEvent = lockedEvents[0];
        if (!lockedEvent) return { errorStatus: 404 as const, error: 'Event not found' };
        if (isRelayEvent(lockedEvent.category_name, lockedEvent.name, lockedEvent.group_size)) {
          return {
            errorStatus: 403 as const,
            error: 'Students cannot create or join relay teams. Only department tutors can manage relay teams.',
          };
        }
        if (lockedEvent.group_size <= 1) return { errorStatus: 400 as const, error: 'This is not a group event' };
        if (lockedEvent.status !== 'upcoming') return { errorStatus: 400 as const, error: 'Event is not upcoming' };
        const lockedDeadlineStr = formatDateOnly(lockedEvent.registration_deadline);
        if (lockedDeadlineStr && lockedDeadlineStr < new Date().toISOString().slice(0, 10)) {
          return { errorStatus: 400 as const, error: 'Registration deadline for this event has passed' };
        }
        if (prns.length !== lockedEvent.group_size - 1) {
          return {
            errorStatus: 400 as const,
            error: `You must invite exactly ${lockedEvent.group_size - 1} member(s) (group size is ${lockedEvent.group_size})`,
          };
        }

        const participantIds = [leader.id, ...memberStudents.map((m) => m.id)];
        await lockStudents(tx, participantIds);

        if (team_name) {
          const existingTeam = await tx.groupRegistration.findFirst({
            where: {
              event_id: eventId,
              status: { not: 'cancelled' },
              team_name: { equals: String(team_name).trim(), mode: 'insensitive' },
            },
            select: { id: true },
          });
          if (existingTeam) {
            return { errorStatus: 400 as const, error: 'This team name is already taken for this event' };
          }
        }

        const leaderReg = await tx.eventRegistration.findUnique({
          where: { student_id_event_id: { student_id: leader.id, event_id: eventId } },
          select: { status: true },
        });
        if (leaderReg && !['withdrawn', 'cancelled'].includes(leaderReg.status)) {
          return { errorStatus: 400 as const, error: 'You are already registered or have a pending group for this event' };
        }

        for (const m of memberStudents) {
          const memberReg = await tx.eventRegistration.findUnique({
            where: { student_id_event_id: { student_id: m.id, event_id: eventId } },
            select: { status: true },
          });
          if (memberReg && !['withdrawn', 'cancelled'].includes(memberReg.status)) {
            return { errorStatus: 400 as const, error: `${m.name} is already registered or has a pending invite for this event` };
          }
        }

        const currentCount = await tx.eventRegistration.count({
          where: {
            event_id: eventId,
            status: { notIn: ['withdrawn', 'cancelled'] },
          },
        });
        if (currentCount + lockedEvent.group_size > lockedEvent.max_participants) {
          return { errorStatus: 400 as const, error: 'Not enough spots available for your group' };
        }

        const limitCheck = await checkParticipationLimits(tx, {
          students: [{ id: leader.id }, ...memberStudents.map((m) => ({ id: m.id, name: m.name }))],
          categoryName: lockedEvent.category_name,
          groupSize: lockedEvent.group_size,
          eventName: lockedEvent.name,
          excludeEventId: eventId,
          lock: false,
        });
        if (!limitCheck.ok) {
          return { errorStatus: 400 as const, error: limitCheck.error };
        }

        for (const id of [...participantIds].sort((a, b) => a - b)) {
          await allocateChestNumber(tx, id, lockedEvent.academic_year || undefined);
        }

        const cancelledGroup = await tx.groupRegistration.findFirst({
          where: { event_id: eventId, leader_student_id: leader.id, status: 'cancelled' },
          select: { id: true },
        });
        if (cancelledGroup) {
          await tx.eventRegistration.updateMany({
            where: { group_reg_id: cancelledGroup.id },
            data: { group_reg_id: null },
          });
          await tx.groupMember.deleteMany({ where: { group_id: cancelledGroup.id } });
          await tx.groupRegistration.delete({ where: { id: cancelledGroup.id } });
        }

        const group = await tx.groupRegistration.create({
          data: {
            event_id: eventId,
            leader_student_id: leader.id,
            team_name: team_name ? String(team_name).trim() : null,
            status: 'pending',
          },
        });

        await tx.groupMember.create({
          data: { group_id: group.id, student_id: leader.id, status: 'accepted' },
        });
        await tx.eventRegistration.upsert({
          where: { student_id_event_id: { student_id: leader.id, event_id: eventId } },
          update: { group_reg_id: group.id, status: 'pending_group', approval_status: 'approved', registered_at: new Date() },
          create: { student_id: leader.id, event_id: eventId, group_reg_id: group.id, status: 'pending_group', approval_status: 'approved' },
        });

        for (const m of memberStudents) {
          await tx.groupMember.create({ data: { group_id: group.id, student_id: m.id, status: 'pending' } });
          await tx.eventRegistration.upsert({
            where: { student_id_event_id: { student_id: m.id, event_id: eventId } },
            update: { group_reg_id: group.id, status: 'pending_group', approval_status: 'approved', registered_at: new Date() },
            create: { student_id: m.id, event_id: eventId, group_reg_id: group.id, status: 'pending_group', approval_status: 'approved' },
          });
        }
        return { ok: true as const };
      },
      { timeout: 10000 }
    );

    if ('errorStatus' in txOutcome && txOutcome.errorStatus) {
      return res.status(txOutcome.errorStatus).json({ error: txOutcome.error });
    }

    await logAction(req.user.id, 'CREATE', 'group_registrations', String(eventId), `Created group for event ${eventId}`);
    res.status(201).json({ success: true });
  } catch (e: any) {
    if (e instanceof ChestAllocationError) return res.status(409).json({ error: e.message });
    if (isUniqueViolation(e)) return res.status(400).json({ error: 'You already have a group registration for this event' });
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/my-invitations', authenticateToken, requireStudent, async (req: any, res) => {
  try {
    const student = await getMyStudent(req.user.id);
    if (!student) return res.status(404).json({ error: 'Student not found' });

    const { rows: invitations } = await pool.query(
      `SELECT gm.id AS member_id, gr.id AS group_id, gr.event_id, gr.team_name,
              e.name AS event_name, e.date AS event_date, e.group_size,
              c.name AS category_name, sl.name AS leader_name, sl.chest_number AS leader_chest,
              gm.status, gm.invited_at
       FROM group_members gm
       JOIN group_registrations gr ON gm.group_id = gr.id
       JOIN events e ON gr.event_id = e.id
       JOIN categories c ON e.category_id = c.id
       JOIN students sl ON gr.leader_student_id = sl.id
       WHERE gm.student_id = $1 AND gm.status = 'pending' AND gr.status = 'pending' AND e.is_active = true`,
      [student.id]
    );

    const result = await Promise.all(
      invitations.map(async (inv) => {
        const { rows: members } = await pool.query(
          `SELECT s.name, s.chest_number, gm.status
           FROM group_members gm
           JOIN students s ON gm.student_id = s.id
           WHERE gm.group_id = $1`,
          [inv.group_id]
        );
        return { ...inv, event_date: formatDateOnly(inv.event_date), members };
      })
    );

    res.json(result);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.post('/:groupId/respond', authenticateToken, requireStudent, async (req: any, res) => {
  const { action } = req.body || {};
  if (action !== 'accept' && action !== 'decline') {
    return res.status(400).json({ error: 'action must be "accept" or "decline"' });
  }
  const groupId = Number(req.params.groupId);
  if (!Number.isInteger(groupId) || groupId <= 0) {
    return res.status(400).json({ error: 'Invalid group ID' });
  }

  try {
    const student = await getMyStudent(req.user.id);
    if (!student) return res.status(404).json({ error: 'Student not found' });

    const groupLookup = await prisma.groupRegistration.findUnique({ where: { id: groupId } });
    if (!groupLookup) return res.status(404).json({ error: 'Group not found' });

    const respondOutcome = await prisma.$transaction(
      async (tx) => {
        const lockedEvents = await tx.$queryRaw<
          Array<{
            id: number;
            name: string;
            is_active: boolean;
            status: string;
            registration_deadline: Date | string | null;
            group_size: number;
            category_name: string;
          }>
        >(
          Prisma.sql`
            SELECT e.id, e.name, e.is_active, e.status, e.registration_deadline, e.group_size,
                   c.name AS category_name
            FROM events e
            JOIN categories c ON c.id = e.category_id
            WHERE e.id = ${groupLookup.event_id}
            FOR UPDATE OF e
          `
        );
        const event = lockedEvents[0];

        if (event && isRelayEvent(event.category_name, event.name, event.group_size)) {
          return {
            errorStatus: 403 as const,
            error: 'Students cannot modify relay team registrations. Only department tutors can manage relay teams.',
          };
        }

        const lockedGroups = await tx.$queryRaw<Array<{ id: number; event_id: number; status: string }>>(
          Prisma.sql`SELECT id, event_id, status FROM group_registrations WHERE id = ${groupId} FOR UPDATE`
        );
        const group = lockedGroups[0];
        if (!group) return { errorStatus: 404 as const, error: 'Group not found' };
        if (group.status !== 'pending') {
          return { errorStatus: 400 as const, error: 'This group registration is no longer pending' };
        }

        const myMembership = await tx.groupMember.findUnique({
          where: { group_id_student_id: { group_id: groupId, student_id: student.id } },
        });
        if (!myMembership) return { errorStatus: 403 as const, error: 'You are not a member of this group' };
        if (myMembership.status !== 'pending') {
          return { errorStatus: 400 as const, error: 'You have already responded to this invitation' };
        }

        if (action === 'decline') {
          await tx.groupRegistration.update({ where: { id: group.id }, data: { status: 'cancelled' } });
          const members = await tx.groupMember.findMany({ where: { group_id: group.id }, select: { student_id: true } });
          await tx.eventRegistration.deleteMany({
            where: {
              event_id: group.event_id,
              student_id: { in: members.map((m) => m.student_id) },
              status: 'pending_group',
            },
          });
          await tx.groupMember.update({
            where: { group_id_student_id: { group_id: group.id, student_id: student.id } },
            data: { status: 'declined', responded_at: new Date() },
          });
          return { ok: true as const, eventId: group.event_id };
        }

        if (!event || !event.is_active) {
          return { errorStatus: 404 as const, error: 'Event not found' };
        }
        const typeError = await disabledTypeError(tx, eventTypeOfCategory(event.category_name));
        if (typeError) return { errorStatus: 403 as const, error: typeError };
        if (event.status !== 'upcoming') {
          return { errorStatus: 400 as const, error: 'Event registration is closed' };
        }
        if (event.registration_deadline) {
          const deadlineStr = formatDateOnly(event.registration_deadline);
          const todayStr = new Date().toISOString().slice(0, 10);
          if (deadlineStr && todayStr > deadlineStr) {
            return { errorStatus: 400 as const, error: 'Registration deadline has passed' };
          }
        }

        const allMembers = await tx.groupMember.findMany({
          where: { group_id: group.id },
          include: { student: { select: { id: true, name: true } } },
        });
        await lockStudents(
          tx,
          allMembers.map((m) => m.student_id)
        );

        const selfLimitCheck = await checkParticipationLimits(tx, {
          students: [{ id: student.id }],
          categoryName: event.category_name,
          groupSize: event.group_size,
          eventName: event.name,
          excludeEventId: group.event_id,
          lock: false,
        });
        if (!selfLimitCheck.ok) {
          return { errorStatus: 400 as const, error: selfLimitCheck.error };
        }

        await tx.groupMember.update({
          where: { group_id_student_id: { group_id: group.id, student_id: student.id } },
          data: { status: 'accepted', responded_at: new Date() },
        });

        const pendingCount = await tx.groupMember.count({ where: { group_id: group.id, status: 'pending' } });
        if (pendingCount === 0) {
          const allLimitCheck = await checkParticipationLimits(tx, {
            students: allMembers.map((m) => ({
              id: m.student_id,
              name: m.student_id === student.id ? undefined : m.student.name,
            })),
            categoryName: event.category_name,
            groupSize: event.group_size,
            eventName: event.name,
            excludeEventId: group.event_id,
            lock: false,
          });
          if (!allLimitCheck.ok) {
            throw Object.assign(new Error(allLimitCheck.error), { statusCode: 400 });
          }

          await tx.groupRegistration.update({ where: { id: group.id }, data: { status: 'complete' } });
          await tx.eventRegistration.updateMany({
            where: {
              event_id: group.event_id,
              student_id: { in: allMembers.map((m) => m.student_id) },
              status: 'pending_group',
            },
            data: { status: 'registered' },
          });
        }

        return { ok: true as const, eventId: group.event_id };
      },
      { timeout: 10000 }
    );

    if ('errorStatus' in respondOutcome && respondOutcome.errorStatus) {
      return res.status(respondOutcome.errorStatus).json({ error: respondOutcome.error });
    }

    await logAction(req.user.id, 'UPDATE', 'group_members', String(groupId), `${action}d group invitation for event ${respondOutcome.eventId}`);
    res.json({ success: true, action });
  } catch (e: any) {
    if (e?.statusCode) return res.status(e.statusCode).json({ error: e.message });
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.delete('/:groupId', authenticateToken, requireStudent, async (req: any, res) => {
  const groupId = Number(req.params.groupId);
  if (!Number.isInteger(groupId) || groupId <= 0) return res.status(400).json({ error: 'Invalid group ID' });
  try {
    const student = await getMyStudent(req.user.id);
    if (!student) return res.status(404).json({ error: 'Student not found' });

    const group = await prisma.groupRegistration.findUnique({
      where: { id: groupId },
      include: { event: { select: { name: true, group_size: true, category: { select: { name: true } } } } },
    });
    if (!group) return res.status(404).json({ error: 'Group not found' });
    if (isRelayEvent(group.event?.category?.name, group.event?.name, group.event?.group_size)) {
      return res.status(403).json({ error: 'Relay team registrations can only be modified by your department tutor' });
    }
    if (group.leader_student_id !== student.id) {
      return res.status(403).json({ error: 'Only the group leader can cancel the registration' });
    }
    if (group.status === 'cancelled') return res.status(400).json({ error: 'Group is already cancelled' });

    await prisma.$transaction(async (tx) => {
      await tx.groupRegistration.update({ where: { id: group.id }, data: { status: 'cancelled' } });
      await tx.eventRegistration.deleteMany({
        where: {
          event_id: group.event_id,
          group_reg_id: group.id,
          status: { in: ['pending_group', 'registered', 'confirmed', 'withdrawal_pending'] },
        },
      });
    });

    await logAction(req.user.id, 'DELETE', 'group_registrations', String(groupId), `Leader cancelled group for event ${group.event_id}`);
    res.json({ success: true });
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/event/:eventId', authenticateToken, requireAdmin, async (req: any, res) => {
  const eventId = Number(req.params.eventId);
  if (!Number.isInteger(eventId) || eventId <= 0) return res.status(400).json({ error: 'Invalid event ID' });
  try {
    const { rows: groups } = await pool.query(
      `SELECT gr.*, s.name AS leader_name, s.chest_number AS leader_chest
       FROM group_registrations gr
       JOIN students s ON gr.leader_student_id = s.id
       WHERE gr.event_id = $1
       ORDER BY gr.created_at DESC`,
      [eventId]
    );

    const result = await Promise.all(
      groups.map(async (g) => {
        const { rows: members } = await pool.query(
          `SELECT s.name, s.chest_number, s.prn, gm.status
           FROM group_members gm
           JOIN students s ON gm.student_id = s.id
           WHERE gm.group_id = $1`,
          [g.id]
        );
        return { ...g, members };
      })
    );

    res.json(result);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/my-groups', authenticateToken, requireStudent, async (req: any, res) => {
  try {
    const student = await getMyStudent(req.user.id);
    if (!student) return res.status(404).json({ error: 'Student not found' });

    const { rows: groups } = await pool.query(
      `SELECT gr.*, e.name AS event_name, e.date AS event_date, e.group_size, c.name AS category_name
       FROM group_registrations gr
       JOIN events e ON gr.event_id = e.id
       JOIN categories c ON e.category_id = c.id
       WHERE gr.leader_student_id = $1 AND gr.status != 'cancelled'`,
      [student.id]
    );

    const result = await Promise.all(
      groups.map(async (g) => {
        const { rows: members } = await pool.query(
          `SELECT s.name, s.chest_number, gm.status, gm.student_id
           FROM group_members gm
           JOIN students s ON gm.student_id = s.id
           WHERE gm.group_id = $1`,
          [g.id]
        );
        return { ...g, event_date: formatDateOnly(g.event_date), members };
      })
    );

    res.json(result);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

router.get('/lookup-prn/:prn', authenticateToken, requireStudent, async (req: any, res) => {
  try {
    const prn = String(req.params.prn || '').trim();
    if (!/^[A-Za-z0-9-]{3,32}$/.test(prn)) return res.status(400).json({ error: 'Invalid PRN format' });
    const { rows } = await pool.query(
      `SELECT s.id, s.name, s.chest_number, s.department_code AS class_course, s.semester
       FROM students s
       JOIN users u ON u.id = s.user_id
       WHERE UPPER(s.prn) = UPPER($1) AND u.is_active = true AND u.approval_status = 'approved'`,
      [prn]
    );
    const student = rows[0];
    if (!student) return res.status(404).json({ error: 'No active student found with this PRN' });
    res.json(student);
  } catch (e: any) {
    res.status(isRosterLockedError(e) ? 409 : 500).json({ error: e.message });
  }
});

export default router;
