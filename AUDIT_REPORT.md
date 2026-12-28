# TalentX application audit and repair

## Current repair review

This review supersedes the historical password-flow and verification details below. Changes are on `audit/full-repair-20261228`. No production database or deployment was accessed.

| Finding | Cause and repair |
|---|---|
| Temporary credentials appeared in account workflows | Creation, registration, reset and import generated or returned passwords. These flows now accept supplied passwords, hash them and omit plaintext from responses. Existing account flags remain unchanged. |
| Owner sign-in appeared in ordinary navigation | The shared staff portal included the owner option. It is now omitted from staff and student navigation. The direct owner sign-in URL and server authorization remain available. |
| New databases used a fixed academic year | The default was hardcoded. Initialization and seeding now calculate the year using the existing June boundary and respect the environment override. Existing settings are preserved. |
| The root test command omitted frontend checks | The root test script now runs both backend and frontend suites. |

Application changes cover the account routes, password helpers, database initialization and seed, login and account management screens, and portal navigation. Updated regression tests cover the supplied-password flow and portal visibility. The root test script and README were updated. The full changed-file list is available through `git diff --stat` and `git status --short`.

Verification used isolated PostgreSQL 14 and synthetic records. The combined suite passed 87 of 87 tests with no skips. Backend and frontend TypeScript checks and the frontend production build passed. Prisma validation and a fresh deployment of all 10 existing migrations passed, with no schema difference. Browser checks covered staff navigation, admin login and logout, the student list, and the creation and reset dialogs. No new database migration was required.

Production configuration, real datasets and all role screens in a live deployment remain unverified. Before deployment, back up the database, test against a staging copy, deploy existing migrations with `prisma migrate deploy`, build both applications, and verify the configured API origin and role logins. Existing accounts marked for a password change retain that requirement.

## Historical audit

## Scope and outcome

The changes are on `audit/repair-application` for review. No production database, deployment, or existing user account was changed. Verification used newly created local PostgreSQL databases and synthetic test records.

## Findings and repairs

| Area | Root cause and repair |
| --- | --- |
| Role detection | Tutor profiles could override unrelated roles, while the database role constraint did not accept the explicit tutor role. Authentication now uses the stored role, with a compatibility rule for legacy admins with tutor profiles. Migration 0010 permits tutors and leaves existing records unchanged. |
| Portal routing | Owner login redirected to the general login and the admin portal accepted superadmins. The routes now use the owner login and separate admin and superadmin access. Backend authorization remains the authority. |
| Session validation | JWT verification did not restrict the signing algorithm and database failures could be treated as invalid sessions. Verification now restricts HS256 and propagates database failures. The frontend offers retry for temporary verification failures. |
| Incomplete accounts | Missing judge, tutor, or student profiles could produce unusable sessions. Login checks the required profile and returns an actionable error. Existing lockout, approval, password-change and session-revocation paths are covered by tests. |
| Student credentials | Registration, creation, reset and import used a shared initial password. Each new credential is now randomly generated and returned once. The UI displays or exports it for secure delivery. Existing passwords are unchanged. |
| Startup and approvals | Startup promoted pending event registrations and could perform schema changes at runtime. It now preserves pending approvals and relies on migrations for schema changes. Empty-database seeding is serialized, demo seeding is opt-in, and production bootstrap requires a strong initial superadmin password. |
| API configuration and display | A hardcoded production fallback could send requests to the wrong service. The client uses the configured API origin or same-origin /api, detects HTML responses, and avoids treating temporary session errors as a logout. API responses use no-store caching. |
| Error handling | Server errors could contain database details. Responses are sanitized and server logs include a request ID, method, route and status for failed API responses. Investigate the underlying service logs for additional context. |
| Restore safety | Restore previously defaulted to cleaning the target and Windows client lookup omitted the executable suffix. Restore now requires explicit confirmation and only cleans when explicitly requested. |
| Test isolation and portability | Test setup could replace an existing named database, and a frontend test assumed Unix file URLs. Tests now create uniquely named databases and use platform-aware URL conversion. CI is configured to install a matching PostgreSQL client for backup tests and run frontend tests too. |

## Data and database review

The Prisma schema, migration sequence, relationships, constraints, indexes, connection configuration, initialization and date handling were reviewed. Migration 0010 expands the users role check constraint in a transaction. It does not delete or rewrite records. Existing legacy tutor accounts continue to work through the compatibility rule. New tutor accounts store the tutor role.

The API smoke test covers students, tutors, judges, categories, events, registrations, teams, results, points, certificates, notifications, tournaments, calendar, dashboard analytics and report endpoints. Existing integration tests cover additional CRUD, authorization, relationship, approval, scoring and tournament behavior. Browser verification used a local fixture and confirmed login and rendered student, event and category records. It did not exercise every page or every production dataset in a browser.

## Security

JWT secrets are required in production and must be at least 32 characters. Production CORS origins are required. Existing session checks, account lockout, rate limits and role guards remain in effect. Passwords are hashed with bcrypt. Temporary passwords are disclosed only in the creation/reset response for authorized delivery, or to the registering student. Rotate any legacy shared or demo passwords through the normal reset workflow.

## Verification

- Backend and frontend dependency installation and TypeScript production builds passed. Prisma client generation and schema validation passed.
- Fresh Prisma deployment applied all 10 migrations on isolated PostgreSQL. Prisma migration diff reported no difference. A separate migration deployment was also tested on PostgreSQL 19 before the final non-mutating revision of 0010.
- The combined backend and frontend automated run passed 85 of 85 tests with no skips on isolated PostgreSQL 14.25. This included the backup/restore integration test with a compatible PostgreSQL 14 client. The revised legacy tutor regression also passed separately after the migration was made non-mutating.
- The role regression tested all six roles, first-password changes, portal restrictions, logout, pending approvals, and 24 authenticated admin API endpoints.
- A local browser run verified login and visible student, event and category records. CI workflow changes were reviewed locally and have not been run on GitHub Actions.

## Remaining verification

Production credentials, actual production records, hosting configuration and live deployment were unavailable for verification. Check each role against a staging copy of the real dataset, including all pages, pagination, empty states and error states. Existing weak passwords may still work until reset. Review database connection limits for the deployed instance count. PostgreSQL backup tools must be compatible with the server version. The test suite retains its isolated databases for inspection, so use a disposable instance and reclaim it after review.

## Deployment

1. Review the branch and take a verified production backup. Restore it to an isolated staging database and test the migration and application against that copy first.
2. Configure backend `NODE_ENV=production`, `DATABASE_URL`, `JWT_SECRET`, `APP_ORIGINS`, and appropriate PostgreSQL TLS and pool settings. Configure the private blob store for student photos where used. Keep secrets on the backend. For a new empty database, set unique initial superadmin credentials securely. Owner bootstrap is optional.
3. In the backend run `npm ci`, `npx prisma generate`, `npx prisma migrate deploy`, and `npm run build`. Run migrations once as a controlled deployment step before starting the updated service. Use `npm start` on a persistent Node host or the configured Vercel Express deployment.
4. Set frontend `VITE_API_URL` to the backend origin before `npm ci` and `npm run build`. For a same-origin deployment ensure /api is routed to the backend. The frontend Vercel configuration provides SPA rewrites.
5. Verify /health, CORS, role logins, password change, representative records and certificate verification. Monitor request IDs and errors. If rollback is needed, stop writes, assess whether any tutor-role accounts were created, and use the verified backup or a reviewed migration rollback. The old role constraint cannot accept new tutor-role rows. Do not run a clean restore against live data without explicit approval.

## Modified files

The list below includes application code, tests, configuration and this report.
- `.env.example`
- `.github/workflows/checks.yml`
- `AUDIT_REPORT.md`
- `backend/.env.example`
- `backend/prisma/migrations/0010_tutor_role/migration.sql`
- `backend/src/db/database.ts`
- `backend/src/db/seed.ts`
- `backend/src/index.ts`
- `backend/src/middleware/auth.ts`
- `backend/src/middleware/errorResponses.ts`
- `backend/src/routes/auth.ts`
- `backend/src/routes/students.ts`
- `backend/src/routes/tutors.ts`
- `backend/src/scripts/restore.ts`
- `backend/tests/admin_analytics.cjs`
- `backend/tests/athletics_relay_rules.cjs`
- `backend/tests/audit_fixes.cjs`
- `backend/tests/audit_regression_fixes.cjs`
- `backend/tests/auth_repair_regressions.cjs`
- `backend/tests/enhancements.cjs`
- `backend/tests/event_pdf_roster_api.cjs`
- `backend/tests/helpers/pg_setup.cjs`
- `backend/tests/integration.cjs`
- `backend/tests/judge_password_management.cjs`
- `backend/tests/owner_role.cjs`
- `backend/tests/participation_limits.cjs`
- `backend/tests/postgres_migration.cjs`
- `backend/tests/production_audit_regressions.cjs`
- `backend/tests/production_seed.cjs`
- `backend/tests/registration_approval.cjs`
- `backend/tests/stabilization_regressions.cjs`
- `backend/tests/student_deletion.cjs`
- `backend/tests/student_initial_password.cjs`
- `backend/tests/student_photos.cjs`
- `backend/tests/student_registration_compatibility.cjs`
- `backend/tests/unit_logic.cjs`
- `backend/tests/upgrade.cjs`
- `frontend/src/App.tsx`
- `frontend/src/components/TemporaryCredentialDialog.tsx`
- `frontend/src/lib/api.ts`
- `frontend/src/lib/portalAuth.ts`
- `frontend/src/lib/portalRoles.ts`
- `frontend/src/pages/admin/StudentDetail.tsx`
- `frontend/src/pages/admin/StudentsPage.tsx`
- `frontend/src/pages/Login.tsx`
- `frontend/tests/quality_improvements.test.mjs`
- `README.md`
