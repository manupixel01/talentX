<!-- refreshed: 2026-12-14 -->
# Architecture

**Analysis Date:** 2026-12-14

## System Overview

```text
┌─────────────────────────────────────────────────────────────┐
│                   React 18 SPA (Vite)                        │
├──────────────────┬──────────────────┬───────────────────────┤
│   Role Layouts   │   Page Modules   │   State & HTTP Client │
│  `frontend/src/  │  `frontend/src/  │  `frontend/src/store/`│
│   layouts/*.tsx` │   pages/**/*.tsx`│  `frontend/src/lib/`  │
└────────┬─────────┴────────┬─────────┴──────────┬────────────┘
         │                  │                    │
         ▼                  ▼                    ▼
┌─────────────────────────────────────────────────────────────┐
│             Express REST API + Security Middleware           │
│         `backend/src/index.ts`, `backend/src/middleware/`    │
└────────┬──────────────────┬────────────────────┬────────────┘
         │                  │                    │
         ▼                  ▼                    ▼
┌──────────────────┐ ┌──────────────┐ ┌───────────────────────┐
│  Route Handlers  │ │ Domain Logic │ │ In-Memory TTL Cache   │
│ `backend/src/    │ │ `backend/src/│ │ `backend/src/lib/     │
│  routes/*.ts`    │ │  lib/*.ts`   │ │  cache.ts`            │
└────────┬─────────┴────────┬───────┴───────────────────────┘
         │                  │
         ▼                  ▼
┌─────────────────────────────────────────────────────────────┐
│        PostgreSQL via PrismaClient + pg.Pool                 │
│  `backend/src/db/database.ts`, `backend/prisma/schema.prisma`│
└─────────────────────────────────────────────────────────────┘
```

## Component Responsibilities

| Component | Responsibility | File |
|-----------|----------------|------|
| Express App & Security Pipeline | CORS allowlist, security headers, rate limiters, `dbReady` lazy init, `/api/*` route mounting | `backend/src/index.ts` |
| Auth & Role Guards | JWT verification, stateful `sessions` check, `tutor` role derivation, role/profile gates | `backend/src/middleware/auth.ts` |
| Database Lifecycle & Backups | `PrismaClient` & `pg.Pool` singletons, cold-start `initDB()`, owner bootstrap, `pg_dump`/`pg_restore` | `backend/src/db/database.ts` |
| Domain Rule Modules | Participation limits, sport caps/divisions, chest number generation, competition scoring | `backend/src/lib/*.ts` |
| Route Modules | REST CRUD, transactions, audit logging, cache invalidation across 23 domain routers | `backend/src/routes/*.ts` |
| Audit Logger | Sanitizes sensitive key/value tokens and writes `audit_logs` rows | `backend/src/middleware/audit.ts` |
| Frontend Router & Error Boundary | Lazy role-gated routes (`PrivateRoute`), forced password redirect, React error boundary | `frontend/src/App.tsx` |
| API & Auth Store | Axios Bearer token injection, 401/403 redirect interceptors, Zustand `localStorage` session | `frontend/src/lib/api.ts`, `frontend/src/store/authStore.ts` |
| Role Layouts | Persistent sidebar/bottom-nav shells and nested sub-routes for Owner/Admin, Tutor, Judge, Student | `frontend/src/layouts/*.tsx` |

## Pattern Overview

**Overall:** Two-tier monorepo SPA + REST API backed by PostgreSQL (Prisma ORM + raw `pg.Pool` SQL).

**Key Characteristics:**
- Route-centric backend: most validation, SQL/Prisma queries, and business workflows live directly inside `backend/src/routes/*.ts` handlers, delegating shared rules to `backend/src/lib/*.ts`.
- Dual database access: transactional and relational operations use `prisma` while complex aggregations, dynamic filter queries, and constraint checks use `pool.query()`.
- Serverless-aware initialization: `backend/src/index.ts` exports `app` and a lazy `dbReady` thenable so Vercel cold starts defer `initDB()` until the first `/api/*` request rather than failing on module import.
- Role-segmented SPA: `frontend/src/App.tsx` routes traffic into lazy-loaded layout shells (`AdminLayout`, `TutorLayout`, `JudgeLayout`, `StudentLayout`) backed by `@tanstack/react-query`.

## Layers

**Presentation & Client State Layer (`frontend/src/`):**
- Purpose: Role-based UI views, client-side PDF/Excel exports, React Query caching, and auth persistence
- Location: `frontend/src/layouts/`, `frontend/src/pages/`, `frontend/src/components/`, `frontend/src/store/`
- Contains: TSX components, custom hooks (`frontend/src/hooks/`), export generators (`frontend/src/lib/exportUtils.ts`, `frontend/src/lib/eventExport.ts`)
- Depends on: `frontend/src/lib/api.ts`, `frontend/src/lib/queryClient.ts`, `frontend/src/types/index.ts`
- Used by: End users in browser

**HTTP Transport & Security Middleware Layer (`backend/src/index.ts`, `backend/src/middleware/`):**
- Purpose: Enforce CORS, CSP/security headers, request size caps, endpoint rate limits, JWT + DB session auth, and audit recording
- Location: `backend/src/index.ts`, `backend/src/middleware/auth.ts`, `backend/src/middleware/audit.ts`
- Contains: Express middleware, `authenticateToken`, `requireRole`, `requireJudge`, `logAction`
- Depends on: `backend/src/config.ts`, `backend/src/db/database.ts`
- Used by: All mounted `backend/src/routes/*.ts`

**Route & Domain Logic Layer (`backend/src/routes/`, `backend/src/lib/`):**
- Purpose: Implement REST endpoints and competition/eligibility invariants
- Location: `backend/src/routes/*.ts`, `backend/src/lib/*.ts`
- Contains: Express routers (`auth`, `students`, `events`, `registrations`, `relay`, `scores`, `results`, `points`, `certificates`, `tournaments`, `teams`, etc.) and rule helpers (`participationLimits.ts`, `sportsRules.ts`, `competition.ts`, `studentLogic.ts`, `security.ts`)
- Depends on: `backend/src/db/database.ts`, `backend/src/middleware/auth.ts`, `backend/src/middleware/audit.ts`, `backend/src/lib/cache.ts`
- Used by: `backend/src/index.ts`

**Persistence Layer (`backend/src/db/`, `backend/prisma/`):**
- Purpose: PostgreSQL schema, migrations, triggers, connection pooling, and seed/backup operations
- Location: `backend/prisma/schema.prisma`, `backend/prisma/migrations/`, `backend/src/db/database.ts`, `backend/src/db/seed.ts`
- Contains: 28 Prisma models, SQL `CHECK` constraints, `prevent_locked_roster_change()` trigger, `initDB()` bootstrap
- Depends on: PostgreSQL (`DATABASE_URL`)
- Used by: Backend routes, domain libs, and CLI scripts (`backend/src/scripts/*.ts`)

## Data Flow

### Primary Request Path (Authenticated API Call)

1. React page triggers `@tanstack/react-query` call via Axios (`frontend/src/lib/api.ts:24`), attaching `Authorization: Bearer <token>` from `localStorage` (`frontend/src/lib/api.ts:26-30`).
2. Express applies CORS, security headers, JSON parsing, rate limits, and `await initDB()` on `/api/*` (`backend/src/index.ts:46-164`).
3. Route middleware runs `authenticateToken` (`backend/src/middleware/auth.ts:20-78`), verifying the JWT against `JWT_SECRET`, checking an unexpired row in `sessions`, verifying `user.is_active`, deriving `role = 'tutor'` if a `tutors` row exists, and blocking non-password endpoints if `must_change_password` is true.
4. Role guard (`requireAdmin`, `requireJudge`, `requireStudent`, `requireStudentManager`) authorizes the request (`backend/src/middleware/auth.ts:80-127`).
5. Route handler executes domain checks and Prisma/`pg.Pool` queries, invalidates affected in-memory cache prefixes (`backend/src/lib/cache.ts:31`), writes `audit_logs` via `logAction()` (`backend/src/middleware/audit.ts:10`), and returns JSON.
6. On `401` or `403 MUST_CHANGE_PASSWORD`, `frontend/src/lib/api.ts:32-58` clears session storage or redirects to `/login`, `/tutor/login`, or `/change-password`.

### Event Scoring, Finalization & Points Flow

1. Admin assigns judges (`judge_assignments`) and students/tutors register participants (`event_registrations`, `group_registrations`, `backend/src/routes/relay.ts`).
2. PostgreSQL trigger `prevent_locked_roster_change()` (`backend/prisma/migrations/0001_init/`) blocks registration or judge assignment mutations once scores exist or results are finalized (`isRosterLockedError` in `backend/src/db/database.ts:92`).
3. Assigned judges with complete profiles (`requireJudge` in `backend/src/middleware/auth.ts:101-124`) submit `scores` (`0-100`).
4. `backend/src/routes/results.ts` ranks averaged/completed scores via `rankScores()` (`backend/src/lib/competition.ts:36`), persists `results`, marks `events.results_finalized = true`, invalidates cache prefixes, and triggers notifications (`backend/src/lib/notifications.ts`).
5. `backend/src/routes/points.ts` and `backend/src/routes/certificates.ts` aggregate department/student points and issue/verify certificates.

**State Management:**
- Server state: PostgreSQL (28 tables) with an optional 30s per-process TTL response cache (`backend/src/lib/cache.ts`).
- Client auth state: Zustand store synced to `localStorage` (`token`, `user`) with client-side JWT `exp` decoding (`frontend/src/store/authStore.ts:7-55`).
- Client server cache: TanStack Query `QueryClient` with `staleTime: 60_000`, `gcTime: 300_000`, `retry: 1`, `refetchOnWindowFocus: false` (`frontend/src/lib/queryClient.ts:3-13`), cleared on `login()` / `logout()` (`frontend/src/store/authStore.ts:56-67`).

## Key Abstractions

**Participation Limit & Bucket Enforcement:**
- Purpose: Enforce per-student caps (`4` individual arts, `2` group arts, `3` individual athletics) and relay team rules inside transactions with row-level `FOR UPDATE` locking.
- Examples: `backend/src/lib/participationLimits.ts`, `backend/src/routes/registrations.ts`, `backend/src/routes/group-registrations.ts`, `backend/src/routes/relay.ts`
- Pattern: `lockStudents(tx, studentIds)` followed by `checkParticipationLimits(tx, ...)` inside `prisma.$transaction()`.

**Sports Division & Team Cap Rules:**
- Purpose: Enforce canonical sport roster caps (Football 18, Cricket 16, Volleyball 12) and gender/pair validation for Badminton and Track & Field/Athletics categories.
- Examples: `backend/src/lib/sportsRules.ts`, `backend/prisma/migrations/0005_sport_divisions_team_limits/migration.sql`
- Pattern: Deterministic category/event name classification helpers shared across `events.ts`, `teams.ts`, `registrations.ts`, and `relay.ts`.

**Lazy Named Code Splitting:**
- Purpose: Enable `React.lazy()` on named page exports without boilerplate wrapper files.
- Examples: `frontend/src/lib/lazyNamed.ts`, `frontend/src/App.tsx`, `frontend/src/layouts/*.tsx`
- Pattern: `lazyNamed(() => import('../pages/...'), 'ExportName')`.

## Entry Points

**Backend HTTP Server / Serverless Handler:**
- Location: `backend/src/index.ts`
- Triggers: `npm start` / `ts-node-dev` (`require.main === module`) or Vercel serverless import (`export default app`)
- Responsibilities: Configures Express middleware, mounts 23 `/api/*` routers, exposes `/health` and `/api/health`, initializes DB on demand, and handles graceful `SIGINT`/`SIGTERM` shutdown.

**Backend CLI Scripts:**
- Location: `backend/src/db/seed.ts`, `backend/src/scripts/backup.ts`, `backend/src/scripts/restore.ts`, `backend/src/scripts/migrate_sqlite_to_postgres.ts`, `backend/src/scripts/migrate_students.ts`
- Triggers: `npm run db:seed`, `npm run db:backup`, `npm run db:restore`, `npm run db:migrate:sqlite`
- Responsibilities: Database seeding, `pg_dump`/`pg_restore` archive lifecycle, and SQLite-to-PostgreSQL migration.

**Frontend SPA Entry:**
- Location: `frontend/src/main.tsx` -> `frontend/src/App.tsx`
- Triggers: `frontend/index.html` script load
- Responsibilities: Mounts `QueryClientProvider`, `BrowserRouter`, `Toaster`, `AppErrorBoundary`, and role-based route trees.

## Architectural Constraints

- **Stateless Serverless vs. In-Memory Cache:** `backend/src/lib/cache.ts` stores entries in a process-local `Map`; on Vercel serverless (`backend/vercel.json`), cache invalidation does not propagate across warm instances.
- **Tutor Role Representation:** `'tutor'` is excluded from the `users.role` database `CHECK` constraint (`chk_users_role` allows `'owner'`, `'superadmin'`, `'admin'`, `'judge'`, `'student'`). `authenticateToken` (`backend/src/middleware/auth.ts:59`) dynamically assigns `role: 'tutor'` when a matching `tutors` row exists.
- **Database-Locked Rosters:** PostgreSQL trigger `prevent_locked_roster_change()` rejects edits to `event_registrations` and `judge_assignments` once `scores` or finalized `results` exist; routes must catch `isRosterLockedError(err)` (`backend/src/db/database.ts:92`).
- **Process-Level DB Singletons:** `prisma` and `pool` are cached on `globalThis` (`backend/src/db/database.ts:63-79`), and `initDB()` memoizes `globalForDb.__initPromise` (resettable via `resetInitState()` in tests).

## Anti-Patterns

### Mixing Prisma and Raw `pg.Pool` Without Shared Transaction Context

**What happens:** Some routes query via `pool.query(...)` while mutations use `prisma.$transaction(...)` (e.g., `backend/src/routes/results.ts`, `backend/src/routes/auth.ts`).
**Why it's wrong:** `pool.query(...)` executes outside a Prisma transaction (`tx`), which can bypass transactional isolation or read uncommitted/stale state if mixed inside a multi-step mutation.
**Do this instead:** Keep all reads and writes for an atomic workflow inside the same `prisma.$transaction(async (tx) => ...)` block (as done in `backend/src/lib/participationLimits.ts:98-171`).

### Assuming `users.role` Alone Identifies Tutors

**What happens:** Querying `users` by `role = 'admin'` or `role != 'student'` without checking `tutors` can misclassify tutor user rows whose underlying `users.role` column is not `'tutor'`.
**Why it's wrong:** `chk_users_role` does not include `'tutor'`; tutor identity is established via the `tutors` table (`backend/src/middleware/auth.ts:35-59`).
**Do this instead:** Explicitly filter or join `tutor: null` / `tutors` when querying non-tutor accounts (see `backend/src/routes/admins.ts` and `backend/src/middleware/auth.ts:59`).

## Error Handling

**Strategy:** Route-local `try/catch` blocks returning JSON `{ error: string }` HTTP statuses (`400`/`401`/`403`/`404`/`409`/`423`/`500`), backed by a global Express error handler in `backend/src/index.ts:225-231` and a React `AppErrorBoundary` in `frontend/src/App.tsx:20-55`.

**Patterns:**
- Backend DB error classification via `isUniqueViolation`, `isRosterLockedError`, and `isDatabaseConnectionError` (`backend/src/db/database.ts:85-107`)
- Frontend HTTP error handling via Axios response interceptor (`frontend/src/lib/api.ts:32-59`) and per-query retry banners + `react-hot-toast` error notifications

## Cross-Cutting Concerns

**Logging:** Console logging (`console.info`, `console.warn`, `console.error`) plus database `audit_logs` via `logAction()` (`backend/src/middleware/audit.ts:10-32`), which redacts inline credentials/tokens and truncates details to 500 characters.
**Validation:** Manual/helper validation in routes and `backend/src/lib/adminAccountHelpers.ts` (regexes for email, phone, username, date parsing) and `backend/src/lib/security.ts` (`validatePasswordStrength`); no schema validation library like Zod.
**Authentication:** Bearer JWT verified against both `JWT_SECRET` and active `sessions` rows (`backend/src/middleware/auth.ts:25-53`), combined with `failed_login_attempts` / `locked_until` brute-force protection (`backend/src/routes/auth.ts:69-96`).

---

*Architecture analysis: 2026-12-14*
