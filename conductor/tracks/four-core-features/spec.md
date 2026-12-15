# TalentX Four Core Features

## Goal

Complete the live leaderboard, event scheduling conflict detection, secure activity history, and in-app notification centre using the existing PostgreSQL, Prisma, Express, JWT, React, and Vercel architecture.

## Current Architecture

- Final results are stored in `Result` and filtered by `finalized`; point and department leaderboard routes already aggregate these records.
- Events have date/time/venue but no duration. Calendar entries have start/end times and current venue-overlap checks. Event writes do not call those checks, and participant conflicts are not checked.
- `AuditLog`, `logAction`, a read-only admin API, and a responsive audit page exist. Audit details are free text and lack role snapshots, structured before/after data, full requested filters, and export.
- `Notification`, per-user pagination/read APIs, a notification bell/centre, and helper functions exist. Delivery coverage is partial, deduplication uses a read-then-write query, and stored deep links are not followed by the UI.

## Functional Requirements

1. Use verified/finalized results as the leaderboard source across arts, sports, track & field, relays, and badminton divisions; support department and individual standings, event/category/year filters, exports, and a configurable tie policy.
2. Validate participant and venue schedule conflicts server-side using event duration and a configurable buffer. Explain conflicts to organizers and allow an authorized, reason-recorded override. Show schedules in the existing calendar.
3. Record actor and role, action, affected records, timestamp, relevant changes, and correction reasons for the specified student, event, registration, team, team-setting, attendance, scoring, result, and certificate actions. Keep the normal API read-only for audit records and support secure filters, pagination, and exports.
4. Deliver role-scoped in-app notices for registration decisions, team invites/acceptance, schedule changes, upcoming events, attendance, results, certificates, and announcements. Make delivery idempotent, link to the relevant record, and preserve private per-user access.

## Data Safety

- Retain all existing student, event, result, audit, and notification records.
- Use additive nullable columns/settings and indexes only; no destructive or reset migration.
- Backfill new audit fields only where the historical actor role can be resolved, and leave unknown historical roles null.
- Keep schedule conflict checks compatible with legacy events that lack duration by using a documented default duration.

## Security and Performance

- Enforce all permissions and conflict/points rules in backend APIs.
- Use transactions and database uniqueness/idempotency controls for operations subject to races.
- Never store secrets or unnecessary private student details in audit records.
- Preserve Vercel serverless compatibility and avoid new dependencies unless needed.
- Bound pagination and use indexes for notification and audit filters.

## Verification

Add focused backend and frontend tests for tie policies, unpublished results, corrections, schedule conflicts and overrides, audit coverage/permissions/filters, notification idempotency/privacy/link targets, and responsive states. Run `npm test`, `npm run test:pdf`, and `npm run build`; report any environment limitation precisely.
