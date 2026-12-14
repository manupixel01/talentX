# Product Definition — TalentX

## Overview
TalentX is a full-stack web application for managing school and college sports, arts, and track & field events under role-based access control. It coordinates department-scoped student onboarding, individual/group/relay event registrations, judge assignment and scoring, result finalization, team tournaments, points leaderboards, and verifiable digital certificates backed by PostgreSQL.

## Target Users & Roles
- **Super Admin (`superadmin`):** Highest documented administrative tier in this specification. Manages Admin accounts (`/api/admins/*`), system settings (`/api/settings`), and database backups (`POST /api/settings/backup`), and inherits all Admin permissions (`requireAdmin`, `requireSuperAdmin`).
- **Admin (`admin`):** Manages students (`requireStudentManager`), tutors, judges, categories, events, registrations, scoring oversight (`judge-status`), result finalization, certificates (issuance, verification, revocation, restoration, print marking), analytics/reports, audit logs, calendar events, notifications, and tournaments.
- **Department Tutor (`tutor`):** Authenticated via a `users` row paired with a `tutors` record (`authenticateToken` derives `role = 'tutor'` and attaches `departmentCode` / `departmentName`). Scoped strictly to their assigned department for student management (`requireStudentManager`), pending student self-registration approvals (`/api/tutors/my/student-approval-requests`), department reports, and department relay team registrations (`/api/relay`).
- **Judge (`judge`):** Enforced by `requireJudge`; must have `is_active = true` and a completed contact profile (`name`, `email`, `phone`) before accessing judging workflows beyond `/my/profile`. Enters and submits scores (`0–100`) for assigned events and views assigned schedules/results.
- **Student (`student`):** Enforced by `requireStudent` and `approval_status === 'approved'`. Manages profile/password, registers for eligible individual events, responds to group/sports-team invitations, views results/points/calendar/notifications, and accesses issued certificates.
- **Public Verifier (Unauthenticated):** Verifies certificate authenticity via `/verify-certificate` and `/verify-certificate/:code` (`GET /api/certificates/verify/:code`, rate-limited).

## Core Features & Verified Rules

### 1. Authentication, Sessions & Account Approvals
- JWT authentication is validated on every request against active, unexpired rows in the `sessions` table (`authenticateToken`), alongside `is_active`, `approval_status`, `failed_login_attempts`, `locked_until`, and `must_change_password` (blocking non-password-change API calls with `MUST_CHANGE_PASSWORD` until rotated).
- **Student Self-Registration (`POST /api/auth/register`):** Controlled by `system_settings` key `allow_student_self_register`. Validates PRN (`3–32` alphanumeric/hyphen) and semester (`1–6`), prevents duplicate PRNs, maps an official department (`CHE`, `CE`, `ME`, `ELE`, `EEE`, `IE`), generates a semester-scoped chest number (`chest_number_sequences`), sets initial password `'123'` with `must_change_password = true`, and creates the account as `is_active = false`, `approval_status = 'pending'`.
- **Approval Workflow:** Pending student self-registrations are approved or rejected either globally by Admins (`/api/auth/student-approval-requests`) or department-scoped by Tutors (`/api/tutors/my/student-approval-requests`), which updates `approval_status` and `is_active` and records an audit log entry.

### 2. Department Restrictions & Student Roster Management
- Official departments are enforced via the `departments` table (`CHE`, `CE`, `ME`, `ELE`, `EEE`, `IE`) with `ON DELETE RESTRICT` foreign keys on `tutors`, `students`, `sports_teams`, and `chest_number_sequences`.
- Tutors are restricted to their own `department_code` when approving student registrations (`tutors.ts`) and managing relay teams (`relay.ts` rejects mismatched `department_code` / `department_id` overrides with HTTP `403`).

### 3. Event Registration Rules & Relay Restrictions
- **Individual Events (`POST /api/registrations/event/:eventId`):** Executed transactionally with `SELECT ... FOR UPDATE` on `events` and student row locks (`lockStudents`). Enforces:
  - `is_active = true` and `status = 'upcoming'`.
  - `registration_deadline` has not passed.
  - Blocks direct student registration on relay events (`403`, tutor-managed only) and group events with `group_size > 1` (`400`, requires group registration).
  - Enforces gender restrictions inferred from event names containing `boys` or `girls`, `allowed_semesters`, `allowed_departments`, `max_participants`, duplicate prevention, and `checkParticipationLimits`.
  - Sets registration `status = 'registered'` and `approval_status = 'approved'`.

### 4. Judging, Scoring & Database Integrity
- **Scoring (`scores.ts`):** Judges can save and submit scores (`0–100`) only for active, unfinalized, non-cancelled events they are assigned to via `judge_assignments`. Final submission (`POST /api/scores/event/:eventId/submit`) requires valid `0–100` scores for all eligible active participants (excluding incomplete groups) before setting `submitted = true`.
- **Database Integrity (`0001_init/migration.sql`):**
  - PostgreSQL `CHECK` constraints enforce valid statuses, semesters (`1–6`), genders (`male`, `female`, `other`), score bounds (`0–100`), positive event participant/group caps, non-negative points, team limits (`2–50`), and tournament formats (`knockout`, `league`).
  - PostgreSQL trigger function `prevent_locked_roster_change()` on `event_registrations` and `judge_assignments` raises an exception (`Competition roster is locked after scoring begins`) to block inserts, updates, or deletes once any `scores` row exists for the event or `events.results_finalized = true`.

### 5. Additional Verified Modules
- Sports Teams & Tournaments (`/api/teams`, `/api/tournaments`), Certificates & Verification History (`/api/certificates`), Attendance (`attendance`), Calendar (`calendar_events`), Notifications (`notifications`), Reports & Analytics (`/api/reports`, `/api/analytics`), Audit Logs (`audit_logs`), and PostgreSQL `pg_dump`/`pg_restore` backups.

## Unverified / Pending Deep-Audit Details (Flagged — Do Not Assume)
The following exact internal rules were **not** inspected line-by-line during setup and must be verified directly from source before modifying related behavior:
1. Exact numeric/category caps inside `backend/src/lib/participationLimits.ts` and `backend/src/lib/studentLogic.ts`.
2. Exact tie-breaking, multi-judge score aggregation, and point-award calculations inside `backend/src/routes/results.ts` and `backend/src/routes/points.ts`.
3. Exact fixture generation, bracket progression, and match-result authorization rules inside `backend/src/routes/tournaments.ts`, `backend/src/routes/group-registrations.ts`, and `backend/src/routes/relay.ts` (beyond tutor-department verification).
4. Exact Admin vs. Tutor department-scoping boundaries across every endpoint in `backend/src/routes/students.ts` and `backend/src/routes/reports.ts`.

## Non-Negotiable Governance & Preservation Rules
- **Preserve Existing Behavior:** Do not alter existing application behavior, API contracts, PostgreSQL constraints, or roster-lock triggers unless explicitly approved in a dedicated track.
- **Approval Gates:** Require explicit user approval before modifying application source code or database schemas, or executing git commits, pushes, merges, or deployments.
- **Secret Hygiene:** Never expose `DATABASE_URL`, `PGPASSWORD`, or `JWT_SECRET` to frontend Vite (`VITE_*`) variables or logs.
