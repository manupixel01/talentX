import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { prisma, pool, closeDB, OFFICIAL_DEPARTMENTS } from '../db/database';
import { createChestRange } from '../lib/chestAllocation';

export interface TableCountReport {
  table: string;
  sqliteCount: number;
  postgresCount: number;
  migratedCount: number;
  skippedDuplicatesOrInvalid: number;
}

export interface MigrationReport {
  sqlitePath: string;
  startedAt: string;
  completedAt: string;
  tables: TableCountReport[];
  warnings: string[];
  verified: boolean;
}

function toBool(v: any, defaultVal = false): boolean {
  if (v === null || v === undefined) return defaultVal;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  const s = String(v).trim().toLowerCase();
  if (s === '1' || s === 'true' || s === 'yes') return true;
  if (s === '0' || s === 'false' || s === 'no') return false;
  return defaultVal;
}

function toTimestamp(v: any, fallbackNow = false): Date | null {
  if (v === null || v === undefined || v === '') {
    return fallbackNow ? new Date() : null;
  }
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? (fallbackNow ? new Date() : null) : v;
  if (typeof v === 'number') {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? (fallbackNow ? new Date() : null) : d;
  }
  const str = String(v).trim();
  // Handle SQLite CURRENT_TIMESTAMP "YYYY-MM-DD HH:MM:SS"
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(str)
    ? str.replace(' ', 'T') + 'Z'
    : str;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) {
    return fallbackNow ? new Date() : null;
  }
  return d;
}

function toDateOnly(v: any): Date | null {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim();
  const match = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) {
    const d = toTimestamp(v, false);
    if (!d) return null;
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  }
  const y = Number(match[1]);
  const m = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(y, m - 1, day));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== day) {
    return null;
  }
  return dt;
}

function clampSemester(v: any): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) return 1;
  if (n > 6) return 6;
  return n;
}

function normalizeGender(v: any): string | null {
  if (!v) return null;
  const s = String(v).trim().toLowerCase();
  if (s === 'male' || s === 'female' || s === 'other') return s;
  return null;
}

function getSqliteTables(sqlite: Database.Database): Set<string> {
  const rows = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as { name: string }[];
  return new Set(rows.map((r) => r.name));
}

// Old databases use codes that were renamed in migration 0014.
const RENAMED_DEPARTMENTS: Record<string, string> = { ELE: 'EE', EEE: 'EL' };

function renameDepartments(row: any): any {
  for (const key of ['department_code', 'class_course']) {
    if (RENAMED_DEPARTMENTS[row[key]]) row[key] = RENAMED_DEPARTMENTS[row[key]];
  }
  for (const key of ['allowed_departments', 'department_scope']) {
    if (typeof row[key] === 'string') row[key] = row[key].replace(/"(ELE|EEE)"/g, (_: string, code: string) => `"${RENAMED_DEPARTMENTS[code]}"`);
  }
  return row;
}

function readAll(sqlite: Database.Database, tables: Set<string>, table: string): any[] {
  if (!tables.has(table)) return [];
  return sqlite.prepare(`SELECT * FROM "${table}"`).all().map(renameDepartments);
}

export async function migrateSqliteToPostgres(
  sqlitePath: string,
  options?: { clearExistingPostgresData?: boolean }
): Promise<MigrationReport> {
  const resolved = path.resolve(sqlitePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`SQLite database not found at ${resolved}`);
  }

  const startedAt = new Date().toISOString();
  const warnings: string[] = [];
  // Open strictly read-only so original SQLite data can never be modified or deleted.
  const sqlite = new Database(resolved, { readonly: true, fileMustExist: true });

  try {
    const tables = getSqliteTables(sqlite);

    const rawUsers = readAll(sqlite, tables, 'users');
    const rawSessions = readAll(sqlite, tables, 'sessions');
    const rawCategories = readAll(sqlite, tables, 'categories');
    const rawAdmins = readAll(sqlite, tables, 'admins');
    const rawTutors = readAll(sqlite, tables, 'tutors');
    const rawStudents = readAll(sqlite, tables, 'students');
    const rawChestSeq = readAll(sqlite, tables, 'chest_number_sequences');
    const rawJudges = readAll(sqlite, tables, 'judges');
    const rawEvents = readAll(sqlite, tables, 'events');
    const rawJudgeAssignments = readAll(sqlite, tables, 'judge_assignments');
    const rawGroupRegs = readAll(sqlite, tables, 'group_registrations');
    const rawEventRegs = readAll(sqlite, tables, 'event_registrations');
    const rawGroupMembers = readAll(sqlite, tables, 'group_members');
    const rawScores = readAll(sqlite, tables, 'scores');
    const rawResults = readAll(sqlite, tables, 'results');
    const rawCerts = readAll(sqlite, tables, 'certificates');
    const rawCertVerifs = readAll(sqlite, tables, 'certificate_verifications');
    const rawTeams = readAll(sqlite, tables, 'sports_teams');
    const rawTeamMembers = readAll(sqlite, tables, 'sports_team_members');
    const rawTournaments = readAll(sqlite, tables, 'tournaments');
    const rawTourneyTeams = readAll(sqlite, tables, 'tournament_teams');
    const rawTourneyMatches = readAll(sqlite, tables, 'tournament_matches');
    const rawNotifications = readAll(sqlite, tables, 'notifications');
    const rawCalendarEvents = readAll(sqlite, tables, 'calendar_events');
    const rawAuditLogs = readAll(sqlite, tables, 'audit_logs');
    const rawSettings = readAll(sqlite, tables, 'system_settings');

    const migratedCounts: Record<string, number> = {};
    const skippedCounts: Record<string, number> = {};
    const track = (table: string, migrated: number, skipped: number) => {
      migratedCounts[table] = migrated;
      skippedCounts[table] = skipped;
    };

    await prisma.$transaction(
      async (tx) => {
        if (options?.clearExistingPostgresData) {
          // Delete in reverse FK order
          await tx.certificateVerification.deleteMany();
          await tx.certificate.deleteMany();
          await tx.attendance.deleteMany();
          await tx.score.deleteMany();
          await tx.result.deleteMany();
          await tx.groupMember.deleteMany();
          await tx.eventRegistration.deleteMany();
          await tx.groupRegistration.deleteMany();
          await tx.judgeAssignment.deleteMany();
          await tx.calendarEvent.deleteMany();
          await tx.tournamentMatch.deleteMany();
          await tx.tournamentTeam.deleteMany();
          await tx.tournament.deleteMany();
          await tx.sportsTeamMember.deleteMany();
          await tx.sportsTeam.deleteMany();
          await tx.event.deleteMany();
          await tx.category.deleteMany();
          await tx.notification.deleteMany();
          await tx.auditLog.deleteMany();
          await tx.systemSetting.deleteMany();
          await tx.session.deleteMany();
          await tx.student.deleteMany();
          await tx.chestNumberSequence.deleteMany();
          await tx.tutor.deleteMany();
          await tx.admin.deleteMany();
          await tx.judge.deleteMany();
          await tx.user.deleteMany();
          // Official departments stay, so they keep their chest number ranges.
          const official = OFFICIAL_DEPARTMENTS.map((d) => d.code);
          await tx.chestNumberRange.deleteMany({ where: { department_code: { notIn: official } } });
          await tx.department.deleteMany({ where: { code: { notIn: official } } });
        }

        // 1. Departments (official + any legacy department codes present in SQLite)
        const deptSet = new Map<string, string>(OFFICIAL_DEPARTMENTS.map((d) => [d.code, d.name]));
        for (const r of [...rawTutors, ...rawStudents, ...rawTeams, ...rawChestSeq]) {
          if (r.department_code && !deptSet.has(String(r.department_code))) {
            deptSet.set(String(r.department_code), String(r.department_name || r.department_code));
          }
        }
        for (const [code, name] of deptSet.entries()) {
          await tx.department.upsert({
            where: { code },
            update: {},
            create: { code, name, is_active: true },
          });
          if (!(await tx.chestNumberRange.findUnique({ where: { department_code: code } }))) {
            await createChestRange(tx, code);
          }
        }
        track('departments', deptSet.size, 0);

        // 2. Users (deduplicate username/email)
        const validUserIds = new Set<number>();
        const seenUsernames = new Set<string>();
        const seenEmails = new Set<string>();
        let uMig = 0;
        let uSkip = 0;
        for (const u of rawUsers) {
          const uname = String(u.username || '').trim();
          const email = u.email ? String(u.email).trim() : null;
          if (!uname || seenUsernames.has(uname.toLowerCase())) {
            uSkip++;
            warnings.push(`Skipped duplicate/invalid user id=${u.id} username="${u.username}"`);
            continue;
          }
          let safeEmail = email;
          if (safeEmail && seenEmails.has(safeEmail.toLowerCase())) {
            warnings.push(`Cleared duplicate email "${safeEmail}" on user id=${u.id}`);
            safeEmail = null;
          }
          seenUsernames.add(uname.toLowerCase());
          if (safeEmail) seenEmails.add(safeEmail.toLowerCase());
          const role = ['superadmin', 'admin', 'judge', 'student'].includes(u.role) ? u.role : 'student';
          const approvalStatus = ['pending', 'approved', 'rejected'].includes(u.approval_status) ? u.approval_status : 'approved';
          await tx.user.create({
            data: {
              id: Number(u.id),
              username: uname,
              email: safeEmail,
              password_hash: String(u.password_hash),
              role,
              is_active: toBool(u.is_active, true),
              must_change_password: toBool(u.must_change_password, false),
              approval_status: approvalStatus,
              created_at: toTimestamp(u.created_at, true)!,
              updated_at: toTimestamp(u.updated_at, true)!,
            },
          });
          validUserIds.add(Number(u.id));
          uMig++;
        }
        track('users', uMig, uSkip);

        // 3. Sessions
        let sMig = 0;
        let sSkip = 0;
        const seenSessions = new Set<string>();
        for (const s of rawSessions) {
          if (!validUserIds.has(Number(s.user_id)) || seenSessions.has(String(s.id))) {
            sSkip++;
            continue;
          }
          seenSessions.add(String(s.id));
          await tx.session.create({
            data: {
              id: String(s.id),
              user_id: Number(s.user_id),
              expires_at: BigInt(s.expires_at),
            },
          });
          sMig++;
        }
        track('sessions', sMig, sSkip);

        // 4. Categories
        const validCategoryIds = new Set<number>();
        const seenCats = new Set<string>();
        let catMig = 0;
        let catSkip = 0;
        for (const c of rawCategories) {
          const name = String(c.name || '').trim();
          if (!name || seenCats.has(name.toLowerCase())) {
            catSkip++;
            continue;
          }
          seenCats.add(name.toLowerCase());
          await tx.category.create({
            data: {
              id: Number(c.id),
              name,
              description: c.description ?? null,
              color: c.color || '#8B5CF6',
              icon: c.icon || 'star',
              is_active: toBool(c.is_active, true),
              created_at: toTimestamp(c.created_at, true)!,
            },
          });
          validCategoryIds.add(Number(c.id));
          catMig++;
        }
        track('categories', catMig, catSkip);

        // 5. Admins
        let admMig = 0;
        let admSkip = 0;
        const seenAdminUsers = new Set<number>();
        for (const a of rawAdmins) {
          const uid = Number(a.user_id);
          if (!validUserIds.has(uid) || seenAdminUsers.has(uid)) {
            admSkip++;
            continue;
          }
          seenAdminUsers.add(uid);
          await tx.admin.create({
            data: {
              id: Number(a.id),
              user_id: uid,
              name: String(a.name),
              email: a.email ?? null,
              phone: a.phone ?? null,
              created_at: toTimestamp(a.created_at, true)!,
            },
          });
          admMig++;
        }
        track('admins', admMig, admSkip);

        // 6. Tutors
        let tutMig = 0;
        let tutSkip = 0;
        const seenTutorUsers = new Set<number>();
        for (const t of rawTutors) {
          const uid = Number(t.user_id);
          if (!validUserIds.has(uid) || seenTutorUsers.has(uid)) {
            tutSkip++;
            continue;
          }
          seenTutorUsers.add(uid);
          await tx.tutor.create({
            data: {
              id: Number(t.id),
              user_id: uid,
              name: String(t.name),
              email: t.email ?? null,
              phone: t.phone ?? null,
              department_code: String(t.department_code),
              department_name: String(t.department_name),
              created_at: toTimestamp(t.created_at, true)!,
            },
          });
          tutMig++;
        }
        track('tutors', tutMig, tutSkip);

        // 7. Students
        const validStudentIds = new Set<number>();
        const seenStuUsers = new Set<number>();
        const seenStuCodes = new Set<string>();
        const seenPrns = new Set<string>();
        const seenAdms = new Set<string>();
        const seenChests = new Set<string>();
        let stMig = 0;
        let stSkip = 0;
        for (const st of rawStudents) {
          const uid = Number(st.user_id);
          const stuCode = String(st.student_id || '').trim();
          const prn = String(st.prn || '').trim();
          if (!validUserIds.has(uid) || seenStuUsers.has(uid) || !stuCode || seenStuCodes.has(stuCode) || !prn || seenPrns.has(prn.toUpperCase())) {
            stSkip++;
            warnings.push(`Skipped duplicate/invalid student id=${st.id} prn="${st.prn}"`);
            continue;
          }
          seenStuUsers.add(uid);
          seenStuCodes.add(stuCode);
          seenPrns.add(prn.toUpperCase());

          let admNo = st.admission_number ? String(st.admission_number).trim() : null;
          if (admNo && seenAdms.has(admNo)) {
            warnings.push(`Cleared duplicate admission_number "${admNo}" on student id=${st.id}`);
            admNo = null;
          }
          if (admNo) seenAdms.add(admNo);

          let chest = st.chest_number ? String(st.chest_number).trim() : null;
          if (chest && seenChests.has(chest)) {
            warnings.push(`Cleared duplicate chest_number "${chest}" on student id=${st.id}`);
            chest = null;
          }
          if (chest) seenChests.add(chest);

          await tx.student.create({
            data: {
              id: Number(st.id),
              user_id: uid,
              student_id: stuCode,
              prn,
              admission_number: admNo,
              name: String(st.name),
              photo: st.photo ?? null,
              department_code: st.department_code ?? null,
              department_name: st.department_name ?? null,
              branch_code: st.branch_code ?? null,
              branch_name: st.branch_name ?? null,
              class_course: st.class_course ?? null,
              division: st.division ?? null,
              semester: clampSemester(st.semester),
              gender: normalizeGender(st.gender),
              date_of_birth: toDateOnly(st.date_of_birth),
              phone: st.phone ?? null,
              email: st.email ?? null,
              chest_number: chest,
              created_at: toTimestamp(st.created_at, true)!,
            },
          });
          validStudentIds.add(Number(st.id));
          stMig++;
        }
        track('students', stMig, stSkip);

        // 8. ChestNumberSequences
        let seqMig = 0;
        let seqSkip = 0;
        const seenSeq = new Set<string>();
        for (const sq of rawChestSeq) {
          const sem = clampSemester(sq.semester);
          const key = `${sq.department_code}:${sem}`;
          if (!sq.department_code || seenSeq.has(key)) {
            seqSkip++;
            continue;
          }
          seenSeq.add(key);
          await tx.chestNumberSequence.create({
            data: {
              department_code: String(sq.department_code),
              semester: sem,
              last_sequence: Math.max(0, Number(sq.last_sequence || 0)),
            },
          });
          seqMig++;
        }
        track('chest_number_sequences', seqMig, seqSkip);

        // 9. Judges
        const validJudgeIds = new Set<number>();
        const seenJudgeUsers = new Set<number>();
        let jMig = 0;
        let jSkip = 0;
        for (const j of rawJudges) {
          const uid = Number(j.user_id);
          if (!validUserIds.has(uid) || seenJudgeUsers.has(uid)) {
            jSkip++;
            continue;
          }
          seenJudgeUsers.add(uid);
          await tx.judge.create({
            data: {
              id: Number(j.id),
              user_id: uid,
              name: String(j.name),
              email: j.email ?? null,
              phone: j.phone ?? null,
              is_active: toBool(j.is_active, true),
              created_at: toTimestamp(j.created_at, true)!,
            },
          });
          validJudgeIds.add(Number(j.id));
          jMig++;
        }
        track('judges', jMig, jSkip);

        // 10. Events (insert with results_finalized=false initially so roster triggers allow historical event_registrations & judge_assignments)
        const validEventIds = new Set<number>();
        const finalizedEventIds: number[] = [];
        let evMig = 0;
        let evSkip = 0;
        for (const ev of rawEvents) {
          if (!validCategoryIds.has(Number(ev.category_id))) {
            evSkip++;
            continue;
          }
          const status = ['upcoming', 'ongoing', 'completed', 'cancelled'].includes(ev.status) ? ev.status : 'upcoming';
          const isFinalized = toBool(ev.results_finalized, false);
          if (isFinalized) finalizedEventIds.push(Number(ev.id));

          await tx.event.create({
            data: {
              id: Number(ev.id),
              name: String(ev.name),
              category_id: Number(ev.category_id),
              date: toDateOnly(ev.date),
              time: ev.time ?? null,
              venue: ev.venue ?? null,
              max_participants: Math.max(1, Number(ev.max_participants ?? 50)),
              group_size: Math.max(1, Number(ev.group_size ?? 1)),
              status,
              allowed_semesters: ev.allowed_semesters ?? null,
              allowed_departments: ev.allowed_departments ?? null,
              academic_year: ev.academic_year ?? null,
              registration_deadline: toDateOnly(ev.registration_deadline),
              results_finalized: false,
              first_place_points: Math.max(0, Number(ev.first_place_points ?? 5)),
              second_place_points: Math.max(0, Number(ev.second_place_points ?? 3)),
              third_place_points: Math.max(0, Number(ev.third_place_points ?? 1)),
              participation_points: Math.max(0, Number(ev.participation_points ?? 0)),
              created_by: ev.created_by && validUserIds.has(Number(ev.created_by)) ? Number(ev.created_by) : null,
              is_active: toBool(ev.is_active, true),
              created_at: toTimestamp(ev.created_at, true)!,
            },
          });
          validEventIds.add(Number(ev.id));
          evMig++;
        }
        track('events', evMig, evSkip);

        // 11. Judge Assignments
        let jaMig = 0;
        let jaSkip = 0;
        const seenJA = new Set<string>();
        for (const ja of rawJudgeAssignments) {
          const jid = Number(ja.judge_id);
          const eid = Number(ja.event_id);
          const key = `${jid}:${eid}`;
          if (!validJudgeIds.has(jid) || !validEventIds.has(eid) || seenJA.has(key)) {
            jaSkip++;
            continue;
          }
          seenJA.add(key);
          await tx.judgeAssignment.create({
            data: {
              id: Number(ja.id),
              judge_id: jid,
              event_id: eid,
              assigned_at: toTimestamp(ja.assigned_at, true)!,
            },
          });
          jaMig++;
        }
        track('judge_assignments', jaMig, jaSkip);

        // 12. Group Registrations
        const validGroupIds = new Set<number>();
        const seenGroups = new Set<string>();
        let grMig = 0;
        let grSkip = 0;
        for (const gr of rawGroupRegs) {
          const eid = Number(gr.event_id);
          const lid = Number(gr.leader_student_id);
          const key = `${eid}:${lid}`;
          if (!validEventIds.has(eid) || !validStudentIds.has(lid) || seenGroups.has(key)) {
            grSkip++;
            continue;
          }
          seenGroups.add(key);
          const status = ['pending', 'complete', 'cancelled'].includes(gr.status) ? gr.status : 'pending';
          await tx.groupRegistration.create({
            data: {
              id: Number(gr.id),
              event_id: eid,
              leader_student_id: lid,
              team_name: gr.team_name ?? null,
              status,
              created_at: toTimestamp(gr.created_at, true)!,
            },
          });
          validGroupIds.add(Number(gr.id));
          grMig++;
        }
        track('group_registrations', grMig, grSkip);

        // 13. Event Registrations
        let erMig = 0;
        let erSkip = 0;
        const seenER = new Set<string>();
        for (const er of rawEventRegs) {
          const sid = Number(er.student_id);
          const eid = Number(er.event_id);
          const key = `${sid}:${eid}`;
          if (!validStudentIds.has(sid) || !validEventIds.has(eid) || seenER.has(key)) {
            erSkip++;
            continue;
          }
          seenER.add(key);
          const status = ['registered', 'confirmed', 'withdrawn', 'withdrawal_pending', 'pending_group'].includes(er.status)
            ? er.status
            : 'registered';
          const approvalStatus = ['pending', 'approved', 'rejected'].includes(er.approval_status)
            ? er.approval_status
            : 'approved';
          await tx.eventRegistration.create({
            data: {
              id: Number(er.id),
              student_id: sid,
              event_id: eid,
              group_reg_id: er.group_reg_id && validGroupIds.has(Number(er.group_reg_id)) ? Number(er.group_reg_id) : null,
              registered_at: toTimestamp(er.registered_at, true)!,
              status,
              approval_status: approvalStatus,
            },
          });
          erMig++;
        }
        track('event_registrations', erMig, erSkip);

        // 14. Group Members
        let gmMig = 0;
        let gmSkip = 0;
        const seenGM = new Set<string>();
        for (const gm of rawGroupMembers) {
          const gid = Number(gm.group_id);
          const sid = Number(gm.student_id);
          const key = `${gid}:${sid}`;
          if (!validGroupIds.has(gid) || !validStudentIds.has(sid) || seenGM.has(key)) {
            gmSkip++;
            continue;
          }
          seenGM.add(key);
          const status = ['pending', 'accepted', 'declined'].includes(gm.status) ? gm.status : 'pending';
          await tx.groupMember.create({
            data: {
              id: Number(gm.id),
              group_id: gid,
              student_id: sid,
              status,
              invited_at: toTimestamp(gm.invited_at, true)!,
              responded_at: toTimestamp(gm.responded_at, false),
            },
          });
          gmMig++;
        }
        track('group_members', gmMig, gmSkip);

        // 15. Scores (inserted after event_registrations & judge_assignments due to roster lock triggers)
        let scMig = 0;
        let scSkip = 0;
        const seenScores = new Set<string>();
        for (const sc of rawScores) {
          const eid = Number(sc.event_id);
          const sid = Number(sc.student_id);
          const jid = Number(sc.judge_id);
          const key = `${eid}:${sid}:${jid}`;
          if (!validEventIds.has(eid) || !validStudentIds.has(sid) || !validJudgeIds.has(jid) || seenScores.has(key)) {
            scSkip++;
            continue;
          }
          seenScores.add(key);
          const scoreVal = sc.score !== null && sc.score !== undefined ? Number(sc.score) : null;
          await tx.score.create({
            data: {
              id: Number(sc.id),
              event_id: eid,
              student_id: sid,
              judge_id: jid,
              score: scoreVal !== null && Number.isFinite(scoreVal) && scoreVal >= 0 && scoreVal <= 100 ? scoreVal : null,
              remarks: sc.remarks ?? null,
              submitted: toBool(sc.submitted, false),
              submitted_at: toTimestamp(sc.submitted_at, false),
              created_at: toTimestamp(sc.created_at, true)!,
            },
          });
          scMig++;
        }
        track('scores', scMig, scSkip);

        // Restore results_finalized = true on finalized events now that rosters & scores are migrated
        if (finalizedEventIds.length > 0) {
          await tx.event.updateMany({
            where: { id: { in: finalizedEventIds } },
            data: { results_finalized: true },
          });
        }

        // 16. Results
        let resMig = 0;
        let resSkip = 0;
        const seenResults = new Set<string>();
        for (const r of rawResults) {
          const eid = Number(r.event_id);
          const sid = Number(r.student_id);
          const key = `${eid}:${sid}`;
          if (!validEventIds.has(eid) || !validStudentIds.has(sid) || seenResults.has(key)) {
            resSkip++;
            continue;
          }
          seenResults.add(key);
          await tx.result.create({
            data: {
              id: Number(r.id),
              event_id: eid,
              student_id: sid,
              final_score: Number(r.final_score ?? 0),
              position: r.position !== null && r.position !== undefined ? Number(r.position) : null,
              points_awarded: Number(r.points_awarded ?? 0),
              finalized: toBool(r.finalized, false),
              finalized_at: toTimestamp(r.finalized_at, false),
              created_at: toTimestamp(r.created_at, true)!,
            },
          });
          resMig++;
        }
        track('results', resMig, resSkip);

        // 17. Certificates
        const validCertIds = new Set<number>();
        const seenCertStrings = new Set<string>();
        const seenVerCodes = new Set<string>();
        let certMig = 0;
        let certSkip = 0;
        for (const c of rawCerts) {
          const sid = Number(c.student_id);
          const eid = Number(c.event_id);
          const issuedBy = Number(c.issued_by);
          const certStr = String(c.cert_id || '').trim();
          if (!validStudentIds.has(sid) || !validEventIds.has(eid) || !validUserIds.has(issuedBy) || !certStr || seenCertStrings.has(certStr)) {
            certSkip++;
            continue;
          }
          seenCertStrings.add(certStr);
          let verCode = c.verification_code ? String(c.verification_code).trim() : `VER-${certStr.replace(/^CERT-/, '')}`;
          if (seenVerCodes.has(verCode)) {
            verCode = `${verCode}-${c.id}`;
          }
          seenVerCodes.add(verCode);
          const certType = ['participation', 'first', 'second', 'third', 'special'].includes(c.cert_type)
            ? c.cert_type
            : 'participation';
          const status = ['valid', 'revoked'].includes(c.status) ? c.status : 'valid';
          await tx.certificate.create({
            data: {
              id: Number(c.id),
              cert_id: certStr,
              verification_code: verCode,
              status,
              student_id: sid,
              event_id: eid,
              cert_type: certType,
              issued_by: issuedBy,
              issued_at: toTimestamp(c.issued_at, true)!,
              is_printed: toBool(c.is_printed, false),
              revoked_at: toTimestamp(c.revoked_at, false),
              revoked_by: c.revoked_by && validUserIds.has(Number(c.revoked_by)) ? Number(c.revoked_by) : null,
              revoke_reason: c.revoke_reason ?? null,
            },
          });
          validCertIds.add(Number(c.id));
          certMig++;
        }
        track('certificates', certMig, certSkip);

        // 18. Certificate Verifications
        let cvMig = 0;
        let cvSkip = 0;
        for (const cv of rawCertVerifs) {
          const cid = Number(cv.certificate_id);
          if (!validCertIds.has(cid)) {
            cvSkip++;
            continue;
          }
          const action = ['issued', 'verified', 'public_lookup', 'revoked', 'restored'].includes(cv.action) ? cv.action : 'verified';
          const snapshot = ['valid', 'revoked'].includes(cv.status_snapshot) ? cv.status_snapshot : 'valid';
          await tx.certificateVerification.create({
            data: {
              id: Number(cv.id),
              certificate_id: cid,
              cert_id: String(cv.cert_id),
              verification_code: String(cv.verification_code),
              checked_by_user_id: cv.checked_by_user_id && validUserIds.has(Number(cv.checked_by_user_id)) ? Number(cv.checked_by_user_id) : null,
              action,
              status_snapshot: snapshot,
              notes: cv.notes ?? null,
              created_at: toTimestamp(cv.created_at, true)!,
            },
          });
          cvMig++;
        }
        track('certificate_verifications', cvMig, cvSkip);

        // 19. Sports Teams
        const validTeamIds = new Set<number>();
        const seenTeamKeys = new Set<string>();
        let tmMig = 0;
        let tmSkip = 0;
        for (const t of rawTeams) {
          const cid = Number(t.captain_student_id);
          const key = `${t.department_code}:${t.sport}:${t.name}`;
          if (!validStudentIds.has(cid) || seenTeamKeys.has(key)) {
            tmSkip++;
            continue;
          }
          seenTeamKeys.add(key);
          const status = ['active', 'inactive'].includes(t.status) ? t.status : 'active';
          await tx.sportsTeam.create({
            data: {
              id: Number(t.id),
              name: String(t.name),
              sport: String(t.sport),
              department_code: String(t.department_code),
              department_name: String(t.department_name),
              captain_student_id: cid,
              max_members: Math.min(50, Math.max(2, Number(t.max_members ?? 15))),
              allow_member_leave: toBool(t.allow_member_leave, true),
              status,
              created_by: t.created_by && validUserIds.has(Number(t.created_by)) ? Number(t.created_by) : null,
              created_at: toTimestamp(t.created_at, true)!,
              updated_at: toTimestamp(t.updated_at, true)!,
            },
          });
          validTeamIds.add(Number(t.id));
          tmMig++;
        }
        track('sports_teams', tmMig, tmSkip);

        // 20. Sports Team Members
        let tmemMig = 0;
        let tmemSkip = 0;
        const seenTMem = new Set<string>();
        for (const m of rawTeamMembers) {
          const tid = Number(m.team_id);
          const sid = Number(m.student_id);
          const key = `${tid}:${sid}`;
          if (!validTeamIds.has(tid) || !validStudentIds.has(sid) || seenTMem.has(key)) {
            tmemSkip++;
            continue;
          }
          seenTMem.add(key);
          const role = ['captain', 'member'].includes(m.role) ? m.role : 'member';
          const status = ['pending', 'accepted', 'rejected', 'removed', 'left'].includes(m.status) ? m.status : 'pending';
          await tx.sportsTeamMember.create({
            data: {
              id: Number(m.id),
              team_id: tid,
              student_id: sid,
              role,
              status,
              invited_by: m.invited_by && validUserIds.has(Number(m.invited_by)) ? Number(m.invited_by) : null,
              invited_at: toTimestamp(m.invited_at, true)!,
              responded_at: toTimestamp(m.responded_at, false),
            },
          });
          tmemMig++;
        }
        track('sports_team_members', tmemMig, tmemSkip);

        // 21. Tournaments
        const validTourneyIds = new Set<number>();
        let trMig = 0;
        let trSkip = 0;
        for (const tr of rawTournaments) {
          const format = ['knockout', 'league'].includes(tr.format) ? tr.format : 'knockout';
          const status = ['draft', 'registration_open', 'ongoing', 'completed', 'cancelled'].includes(tr.status)
            ? tr.status
            : 'registration_open';
          await tx.tournament.create({
            data: {
              id: Number(tr.id),
              name: String(tr.name),
              sport: String(tr.sport),
              format,
              department_scope: tr.department_scope ?? null,
              start_date: toDateOnly(tr.start_date),
              end_date: toDateOnly(tr.end_date),
              venue: tr.venue ?? null,
              status,
              max_teams: Math.max(2, Number(tr.max_teams ?? 16)),
              win_points: Number(tr.win_points ?? 3),
              draw_points: Number(tr.draw_points ?? 1),
              loss_points: Number(tr.loss_points ?? 0),
              academic_year: tr.academic_year ?? null,
              winner_team_id: tr.winner_team_id && validTeamIds.has(Number(tr.winner_team_id)) ? Number(tr.winner_team_id) : null,
              runner_up_team_id: tr.runner_up_team_id && validTeamIds.has(Number(tr.runner_up_team_id)) ? Number(tr.runner_up_team_id) : null,
              created_by: tr.created_by && validUserIds.has(Number(tr.created_by)) ? Number(tr.created_by) : null,
              created_at: toTimestamp(tr.created_at, true)!,
              updated_at: toTimestamp(tr.updated_at, true)!,
            },
          });
          validTourneyIds.add(Number(tr.id));
          trMig++;
        }
        track('tournaments', trMig, trSkip);

        // 22. Tournament Teams
        let ttMig = 0;
        let ttSkip = 0;
        const seenTT = new Set<string>();
        for (const tt of rawTourneyTeams) {
          const trid = Number(tt.tournament_id);
          const tid = Number(tt.team_id);
          const key = `${trid}:${tid}`;
          if (!validTourneyIds.has(trid) || !validTeamIds.has(tid) || seenTT.has(key)) {
            ttSkip++;
            continue;
          }
          seenTT.add(key);
          const status = ['registered', 'withdrawn'].includes(tt.status) ? tt.status : 'registered';
          await tx.tournamentTeam.create({
            data: {
              id: Number(tt.id),
              tournament_id: trid,
              team_id: tid,
              seed: tt.seed !== null && tt.seed !== undefined ? Number(tt.seed) : null,
              status,
              matches_played: Number(tt.matches_played ?? 0),
              wins: Number(tt.wins ?? 0),
              draws: Number(tt.draws ?? 0),
              losses: Number(tt.losses ?? 0),
              goals_for: Number(tt.goals_for ?? 0),
              goals_against: Number(tt.goals_against ?? 0),
              points: Number(tt.points ?? 0),
              registered_at: toTimestamp(tt.registered_at, true)!,
            },
          });
          ttMig++;
        }
        track('tournament_teams', ttMig, ttSkip);

        // 23. Tournament Matches (2-pass for self-referential next_match_id)
        const validMatchIds = new Set<number>();
        let mMig = 0;
        let mSkip = 0;
        for (const m of rawTourneyMatches) {
          const trid = Number(m.tournament_id);
          if (!validTourneyIds.has(trid)) {
            mSkip++;
            continue;
          }
          const status = ['scheduled', 'live', 'completed', 'bye', 'cancelled'].includes(m.status) ? m.status : 'scheduled';
          const nextSlot = m.next_slot === 'A' || m.next_slot === 'B' ? m.next_slot : null;
          await tx.tournamentMatch.create({
            data: {
              id: Number(m.id),
              tournament_id: trid,
              round_number: Number(m.round_number ?? 1),
              round_name: m.round_name ?? null,
              match_number: Number(m.match_number ?? 1),
              team_a_id: m.team_a_id && validTeamIds.has(Number(m.team_a_id)) ? Number(m.team_a_id) : null,
              team_b_id: m.team_b_id && validTeamIds.has(Number(m.team_b_id)) ? Number(m.team_b_id) : null,
              score_a: m.score_a !== null && m.score_a !== undefined ? Number(m.score_a) : null,
              score_b: m.score_b !== null && m.score_b !== undefined ? Number(m.score_b) : null,
              winner_team_id: m.winner_team_id && validTeamIds.has(Number(m.winner_team_id)) ? Number(m.winner_team_id) : null,
              is_draw: toBool(m.is_draw, false),
              match_date: toDateOnly(m.match_date),
              match_time: m.match_time ?? null,
              venue: m.venue ?? null,
              official_id: m.official_id && validJudgeIds.has(Number(m.official_id)) ? Number(m.official_id) : null,
              official_name: m.official_name ?? null,
              status,
              next_match_id: null,
              next_slot: nextSlot,
              created_at: toTimestamp(m.created_at, true)!,
              updated_at: toTimestamp(m.updated_at, true)!,
            },
          });
          validMatchIds.add(Number(m.id));
          mMig++;
        }
        for (const m of rawTourneyMatches) {
          if (m.next_match_id && validMatchIds.has(Number(m.id)) && validMatchIds.has(Number(m.next_match_id))) {
            await tx.tournamentMatch.update({
              where: { id: Number(m.id) },
              data: { next_match_id: Number(m.next_match_id) },
            });
          }
        }
        track('tournament_matches', mMig, mSkip);

        // 24. Notifications
        let nMig = 0;
        let nSkip = 0;
        for (const n of rawNotifications) {
          if (!validUserIds.has(Number(n.user_id))) {
            nSkip++;
            continue;
          }
          await tx.notification.create({
            data: {
              id: Number(n.id),
              user_id: Number(n.user_id),
              type: String(n.type),
              title: String(n.title),
              message: String(n.message),
              link: n.link ?? null,
              entity_type: n.entity_type ?? null,
              entity_id: n.entity_id ?? null,
              is_read: toBool(n.is_read, false),
              created_at: toTimestamp(n.created_at, true)!,
            },
          });
          nMig++;
        }
        track('notifications', nMig, nSkip);

        // 25. Calendar Events
        let ceMig = 0;
        let ceSkip = 0;
        for (const ce of rawCalendarEvents) {
          const evDate = toDateOnly(ce.event_date);
          if (!evDate) {
            ceSkip++;
            continue;
          }
          const evType = ['arts', 'sports', 'track', 'tournament', 'deadline', 'general'].includes(ce.event_type)
            ? ce.event_type
            : 'general';
          await tx.calendarEvent.create({
            data: {
              id: Number(ce.id),
              title: String(ce.title),
              event_type: evType,
              department_code: ce.department_code ?? null,
              event_date: evDate,
              end_date: toDateOnly(ce.end_date),
              start_time: ce.start_time ?? null,
              end_time: ce.end_time ?? null,
              venue: ce.venue ?? null,
              description: ce.description ?? null,
              academic_year: ce.academic_year ?? null,
              linked_event_id: ce.linked_event_id && validEventIds.has(Number(ce.linked_event_id)) ? Number(ce.linked_event_id) : null,
              linked_tournament_id: ce.linked_tournament_id && validTourneyIds.has(Number(ce.linked_tournament_id)) ? Number(ce.linked_tournament_id) : null,
              is_active: toBool(ce.is_active, true),
              created_by: ce.created_by && validUserIds.has(Number(ce.created_by)) ? Number(ce.created_by) : null,
              created_at: toTimestamp(ce.created_at, true)!,
              updated_at: toTimestamp(ce.updated_at, true)!,
            },
          });
          ceMig++;
        }
        track('calendar_events', ceMig, ceSkip);

        // 26. Audit Logs
        let alMig = 0;
        for (const al of rawAuditLogs) {
          await tx.auditLog.create({
            data: {
              id: Number(al.id),
              user_id: al.user_id && validUserIds.has(Number(al.user_id)) ? Number(al.user_id) : null,
              action: String(al.action),
              entity_type: al.entity_type ?? null,
              entity_id: al.entity_id ?? null,
              details: al.details ?? null,
              created_at: toTimestamp(al.created_at, true)!,
            },
          });
          alMig++;
        }
        track('audit_logs', alMig, 0);

        // 27. System Settings
        let setMig = 0;
        let setSkip = 0;
        const seenSettings = new Set<string>();
        for (const s of rawSettings) {
          const key = String(s.key || '').trim();
          if (!key || seenSettings.has(key)) {
            setSkip++;
            continue;
          }
          seenSettings.add(key);
          await tx.systemSetting.create({
            data: {
              id: Number(s.id),
              key,
              value: s.value ?? null,
              updated_by: s.updated_by && validUserIds.has(Number(s.updated_by)) ? Number(s.updated_by) : null,
              updated_at: toTimestamp(s.updated_at, true)!,
            },
          });
          setMig++;
        }
        track('system_settings', setMig, setSkip);
      },
      { timeout: 120000 }
    );

    // Reset PostgreSQL SERIAL sequences after explicit ID inserts
    const serialTables = [
      'departments',
      'users',
      'categories',
      'admins',
      'tutors',
      'students',
      'judges',
      'events',
      'judge_assignments',
      'group_registrations',
      'event_registrations',
      'group_members',
      'scores',
      'results',
      'certificates',
      'certificate_verifications',
      'sports_teams',
      'sports_team_members',
      'tournaments',
      'tournament_teams',
      'tournament_matches',
      'notifications',
      'calendar_events',
      'audit_logs',
      'system_settings',
    ];
    for (const tbl of serialTables) {
      await pool.query(
        `SELECT setval(pg_get_serial_sequence($1, 'id'), COALESCE((SELECT MAX(id) FROM "${tbl}"), 1), EXISTS (SELECT 1 FROM "${tbl}"))`,
        [tbl]
      );
    }

    // Verify record counts in PostgreSQL vs SQLite
    const sqliteRawCounts: Record<string, number> = {
      departments: deptSetCount(migratedCounts),
      users: rawUsers.length,
      sessions: rawSessions.length,
      categories: rawCategories.length,
      admins: rawAdmins.length,
      tutors: rawTutors.length,
      students: rawStudents.length,
      chest_number_sequences: rawChestSeq.length,
      judges: rawJudges.length,
      events: rawEvents.length,
      judge_assignments: rawJudgeAssignments.length,
      group_registrations: rawGroupRegs.length,
      event_registrations: rawEventRegs.length,
      group_members: rawGroupMembers.length,
      scores: rawScores.length,
      results: rawResults.length,
      certificates: rawCerts.length,
      certificate_verifications: rawCertVerifs.length,
      sports_teams: rawTeams.length,
      sports_team_members: rawTeamMembers.length,
      tournaments: rawTournaments.length,
      tournament_teams: rawTourneyTeams.length,
      tournament_matches: rawTourneyMatches.length,
      notifications: rawNotifications.length,
      calendar_events: rawCalendarEvents.length,
      audit_logs: rawAuditLogs.length,
      system_settings: rawSettings.length,
    };

    const tableReports: TableCountReport[] = [];
    let verified = true;
    for (const tbl of Object.keys(sqliteRawCounts)) {
      const pgRes = await pool.query(`SELECT COUNT(*)::int AS cnt FROM "${tbl}"`);
      const pgCount = Number(pgRes.rows[0]?.cnt ?? 0);
      const migrated = migratedCounts[tbl] ?? 0;
      const skipped = skippedCounts[tbl] ?? 0;
      if (pgCount < migrated) {
        verified = false;
      }
      tableReports.push({
        table: tbl,
        sqliteCount: sqliteRawCounts[tbl],
        postgresCount: pgCount,
        migratedCount: migrated,
        skippedDuplicatesOrInvalid: skipped,
      });
    }

    return {
      sqlitePath: resolved,
      startedAt,
      completedAt: new Date().toISOString(),
      tables: tableReports,
      warnings,
      verified,
    };
  } finally {
    sqlite.close();
  }
}

function deptSetCount(migratedCounts: Record<string, number>): number {
  return migratedCounts.departments ?? OFFICIAL_DEPARTMENTS.length;
}

if (require.main === module) {
  const sqlitePath =
    process.argv[2] ||
    process.env.SQLITE_DATABASE_PATH ||
    path.join(__dirname, '../../data/sports_arts.db');
  const clearExisting = process.argv.includes('--reset');

  migrateSqliteToPostgres(sqlitePath, { clearExistingPostgresData: clearExisting })
    .then((report) => {
      console.log('=== SQLite -> PostgreSQL Migration Report ===');
      console.log(`Source SQLite (untouched): ${report.sqlitePath}`);
      console.table(report.tables);
      if (report.warnings.length > 0) {
        console.log('Warnings:', report.warnings);
      }
      console.log(`Verification passed: ${report.verified}`);
      if (!report.verified) process.exitCode = 1;
    })
    .catch((err) => {
      console.error('SQLite-to-PostgreSQL migration failed:', err);
      process.exitCode = 1;
    })
    .finally(() => closeDB());
}
