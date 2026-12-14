# Codebase Concerns

**Analysis Date:** 2026-12-14

## Tech Debt

**Monolithic Route & Page Files:**
- Issue: Domain logic, validation, SQL/Prisma queries, and UI state are concentrated in oversized single files rather than service/component layers
- Files: `backend/src/routes/relay.ts` (1,331 lines), `backend/src/routes/students.ts` (1,092 lines), `backend/src/routes/analytics.ts` (999 lines), `backend/src/routes/tournaments.ts` (911 lines), `backend/src/routes/teams.ts` (899 lines), `frontend/src/components/admin/AdminAnalyticsSection.tsx` (999 lines), `frontend/src/pages/admin/AdminsPage.tsx` (891 lines), `frontend/src/pages/TournamentsPage.tsx` (802 lines), `frontend/src/pages/admin/StudentsPage.tsx` (797 lines)
- Impact: Harder to unit-test business rules in isolation, higher merge-conflict risk, slower onboarding
- Fix approach: Extract route-level validation and multi-step transactions into dedicated `backend/src/lib/` services and split large UI pages into tab/modal subcomponents

**Dual Database Access & Pervasive `any` Typing:**
- Issue: Routes mix Prisma ORM calls (`prisma`) with raw `pg.Pool` SQL (`pool.query`) and use 392 `: any` / `as any` annotations across `backend/src/middleware/auth.ts` and `backend/src/routes/`
- Files: `backend/src/db/database.ts`, `backend/src/routes/results.ts`, `backend/src/routes/relay.ts`, `backend/src/routes/auth.ts`, `backend/src/middleware/auth.ts`
- Impact: Weakens TypeScript `strict: true` guarantees on request/query payloads and makes transaction boundaries easy to split accidentally
- Fix approach: Standardize `AuthRequest` / typed DTO interfaces on route handlers and keep all reads/writes for a mutation inside a single `prisma.$transaction()`

**Legacy SQLite & Scaffold Artifacts:**
- Issue: Pre-PostgreSQL SQLite scripts (one containing the old `COMPUTER HARDWARE ENGEENING` typo), a hardcoded local path Python generator, and `better-sqlite3` remain in production dependencies
- Files: `backend/update_arts.js`, `backend/src/scripts/migrate.js`, `frontend/generate_frontend.py`, `backend/package.json`
- Impact: Native C++ `better-sqlite3` build slows installs and risks native ABI issues on Node upgrades; dead scripts confuse contributors
- Fix approach: Remove `frontend/generate_frontend.py`, `backend/update_arts.js`, and `backend/src/scripts/migrate.js` once SQLite migration is complete, and move `better-sqlite3` to optional/dev tooling if only needed for one-time migration

**Missing Lint & Formatting Automation:**
- Issue: No ESLint, Prettier, or Biome configuration exists in root, `backend/`, or `frontend/`, and `frontend/tsconfig.json` disables `noUnusedLocals` and `noUnusedParameters`
- Files: `package.json`, `frontend/tsconfig.json`, `.github/workflows/checks.yml`
- Impact: Style drift, dead locals/imports, and unflagged React hook dependency issues
- Fix approach: Add ESLint + Prettier checks to `package.json` and `.github/workflows/checks.yml`, and enable `noUnusedLocals` in `frontend/tsconfig.json`

## Known Bugs

**Database Backup Endpoint Incompatible with Vercel Serverless:**
- Symptoms: `POST /api/settings/backup` invokes `pg_dump` / `pg_restore` binaries and writes `.dump` files to `backend/data/backups/` (`BACKUP_DIR`)
- Files: `backend/src/routes/settings.ts`, `backend/src/db/database.ts`
- Trigger: Triggering a database backup from Settings when deployed on Vercel (`backend/vercel.json`)
- Workaround: Use managed PostgreSQL provider snapshots or run `npm run db:backup` from a host with `pg_dump` installed

## Security Considerations

**JWT & User Profile Persisted in `localStorage`:**
- Risk: Auth tokens (`token`) and serialized `user` objects stored in `localStorage` are readable by any XSS payload
- Files: `frontend/src/store/authStore.ts`, `frontend/src/lib/api.ts`
- Current mitigation: Strict backend CSP (`default-src 'none'`), React JSX escaping, CSV formula-injection prefixing in `frontend/src/lib/utils.ts`, and stateful `sessions` revocation on logout
- Recommendations: Migrate session tokens to `HttpOnly; SameSite=Lax; Secure` cookies if hosting frontend and API under the same site

**Hardcoded Production API URL Fallback:**
- Risk: Production frontend builds without `VITE_API_URL` silently point to `https://talent-x-backend.vercel.app`
- Files: `frontend/src/lib/api.ts`
- Current mitigation: `console.warn` emitted on startup when `VITE_API_URL` is unset in production
- Recommendations: Fail the CI/production build when `VITE_API_URL` is missing, or serve API under same-origin `/api` rewrites

**Rate Limiting & Cache Are Process-Local:**
- Risk: `express-rate-limit` default memory store and `backend/src/lib/cache.ts` do not share state across serverless instances or horizontal replicas
- Files: `backend/src/index.ts`, `backend/src/lib/cache.ts`
- Current mitigation: `trust proxy` enabled (`app.set('trust proxy', 1)`), 15-minute sliding rate windows, and DB-level `failed_login_attempts` / `locked_until` lockout on `users`
- Recommendations: Back rate limits and shared cache with Redis/Upstash if deploying multi-instance serverless at scale

## Performance Bottlenecks

**Cold-Start `initDB()` Queries on Every New Serverless Instance:**
- Problem: Every serverless cold start runs `SELECT 1`, `information_schema.columns` inspection, department fetches, `user.count()`, legacy registration `UPDATE`, `system_settings` lookup, and `ensureOwnerAccount()` before serving the first `/api/*` request
- Files: `backend/src/index.ts`, `backend/src/db/database.ts`
- Cause: `initDB()` combines runtime readiness checks with schema drift/seed reconciliation
- Improvement path: Move one-time seed/migration checks strictly to deployment hooks (`prisma migrate deploy` + `db:seed`) so cold starts only verify connectivity

**Unshared In-Memory Response Cache (`cache.ts`):**
- Problem: Cache hits and `invalidateCachePrefix()` only affect the local Node process (`MAX_ENTRIES = 500`, 30s TTL), causing brief cross-instance staleness on Vercel after mutations (e.g., points/categories updates)
- Files: `backend/src/lib/cache.ts`, `backend/src/routes/points.ts`, `backend/src/routes/categories.ts`
- Cause: Process-local `Map` storage without distributed pub/sub or Redis
- Improvement path: Replace with Redis/KV or rely on PostgreSQL indexed queries + HTTP cache headers

## Fragile Areas

**Dual-Table Tutor Role Derivation:**
- Files: `backend/src/middleware/auth.ts`, `backend/src/routes/admins.ts`, `backend/src/routes/tutors.ts`, `backend/prisma/migrations/0004_owner_role/migration.sql`
- Why fragile: `'tutor'` is omitted from `chk_users_role` on `users`; `authenticateToken` overrides `req.user.role = 'tutor'` when a `tutors` row exists, so any query filtering `users.role` without checking `tutors` can leak or misclassify tutor accounts
- Safe modification: Always include `tutor: null` (or `NOT EXISTS (SELECT 1 FROM tutors ...)`) when querying admin/staff user accounts
- Test coverage: Partially covered by `backend/tests/admin_management.cjs` and `backend/tests/security_routing_verification.cjs`

**Database-Enforced Roster Lock Trigger:**
- Files: `backend/prisma/migrations/0001_init/migration.sql`, `backend/src/db/database.ts`, `backend/src/routes/registrations.ts`, `backend/src/routes/relay.ts`
- Why fragile: Mutations to `event_registrations` and `judge_assignments` raise PostgreSQL trigger exceptions (`roster is locked`) once scoring begins; unhandled routes return `500` instead of `409` if `isRosterLockedError(e)` is omitted
- Safe modification: Wrap all registration and judge-assignment mutation handlers with `isRosterLockedError(e) ? 409 : 500`
- Test coverage: Verified in `backend/tests/integration.cjs` and `backend/tests/athletics_relay_rules.cjs`

## Scaling Limits

**Connection Pool & Serverless Concurrency:**
- Current capacity: `PGPOOL_MAX` defaults to `5` on Vercel (`20` locally) per instance (`backend/src/db/database.ts`) plus Prisma's separate `connection_limit`
- Limit: Concurrent serverless warm instances each open both a Prisma pool and a `pg.Pool`, which can exhaust managed PostgreSQL `max_connections` under traffic spikes
- Scaling path: Consolidate onto a single database client (`PrismaClient` only) and route traffic through PgBouncer / Prisma Accelerate (`DIRECT_URL` vs pooled `DATABASE_URL`)

## Dependencies at Risk

**`better-sqlite3` (`^12.11.1`):**
- Risk: Native C++ addon required at install time even though production runtime is 100% PostgreSQL
- Impact: Increases install time and fails in environments lacking build tools if prebuilt binaries are missing for a Node version
- Migration plan: Move SQLite migration into a standalone script/workspace package after legacy SQLite migrations are finished

**`jspdf` (`^4.2.1`) + `html2canvas` (`^1.4.1`) + `exceljs` (`^4.4.0`):**
- Risk: Heavy client-side export bundles and `exceljs` `uuid` override (`frontend/package.json`)
- Impact: Large browser bundle size and memory usage when exporting big rosters
- Migration plan: Keep export modules dynamically imported on demand (`import('jspdf')` / `import('exceljs')`) so standard views never load export libraries

## Missing Critical Features

**Automated Production Operational Backups on Serverless:**
- Problem: Built-in `pg_dump` backup endpoint relies on local binaries and filesystem paths unavailable in Vercel serverless environments
- Blocks: One-click UI backups in serverless production deployments

## Test Coverage Gaps

**Frontend UI, Routing, and Component Integration Tests:**
- What's not tested: React layouts (`AdminLayout`, `TutorLayout`, `JudgeLayout`, `StudentLayout`), login/password-change flows, form validation, and interactive tournament/relay UIs (only `frontend/tests/pdf_export.test.mjs` and a few static checks in `backend/tests/unit_logic.cjs` exist for frontend)
- Files: `frontend/src/App.tsx`, `frontend/src/pages/**/*.tsx`, `frontend/src/components/**/*.tsx`
- Risk: UI regressions, broken route guards, or Axios interceptor bugs go undetected in CI (`.github/workflows/checks.yml` does not run `npm run test:pdf`)
- Priority: High

**CI Does Not Run `npm run test:pdf`:**
- What's not tested: `frontend/tests/pdf_export.test.mjs` is excluded from `npm test` and `.github/workflows/checks.yml`
- Files: `package.json`, `.github/workflows/checks.yml`, `frontend/tests/pdf_export.test.mjs`
- Risk: PDF roster export regressions can pass CI unnoticed
- Priority: Medium

---

*Concerns audit: 2026-12-14*
