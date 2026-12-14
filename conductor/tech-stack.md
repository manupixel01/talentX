# Technology Stack & Architecture Specification — TalentX

## 1. Runtime & Framework Stack
- **Monorepo Root:** Node.js `>=24`, `concurrently ^8.2.2`.
- **Frontend (`frontend/`):**
  - React `^18.2.0`, React DOM `^18.2.0`, TypeScript `^5.2.2` (`strict: true`, `noEmit: true`), Vite `^7.3.7` (`@vitejs/plugin-react ^5.2.0`).
  - Styling: Tailwind CSS `^3.4.1`, PostCSS `^8.4.38`, Autoprefixer `^10.4.19`.
  - Routing & State: `react-router-dom ^7.18.4`, `@tanstack/react-query ^5.28.0`, `zustand ^4.5.2`, `axios ^1.6.8`.
  - Visualization & Exports: `recharts ^2.12.2`, `lucide-react ^0.358.0`, `exceljs ^4.4.0`, `jspdf ^4.2.1`, `html2canvas ^1.4.1`, `file-saver ^2.0.5`, `react-hot-toast ^2.4.1`.
- **Backend (`backend/`):**
  - Node.js + Express `^4.18.3` + TypeScript `^5.4.2` (`target: ES2020`, `module: commonjs`, `strict: true`).
  - Data Layer: PostgreSQL via Prisma (`@prisma/client ^6.19.3`, `prisma ^6.19.3`) and `pg ^8.16.3` (`pg.Pool`).
  - Security & Middleware: `jsonwebtoken ^9.0.2`, `bcryptjs ^2.4.3`, `cors ^2.8.5`, `express-rate-limit ^8.7.1`, `dotenv ^17.3.1`.
  - Migration Utility Dependency: `better-sqlite3 ^12.11.1` (for read-only SQLite-to-PostgreSQL migration script).

## 2. Deployment & CI Architecture
- **Frontend Deployment (`frontend/vercel.json`):** Static Vite SPA build (`npm run build` -> `dist/`), with SPA path rewrites to `/index.html`, custom headers for `/robots.txt` and `/sitemap.xml`, and Vite `closeBundle` generating `dist/404.html`.
- **Backend Deployment (`backend/vercel.json`):** Serverless Node/Express build (`npm install --include=dev`, `npm run build` -> `prisma generate && tsc`, `dist/index.js`). Cold starts lazily run `initDB()` via `dbReady` middleware on `/api/*`.
- **Local Dev Proxy (`frontend/vite.config.ts`):** Proxies `/api` requests from `:5173` to `http://127.0.0.1:3001`.
- **CI Pipeline (`.github/workflows/checks.yml`):** Runs on `push` and `pull_request` using Node 24 and a PostgreSQL 17 service container to execute `npm test` and `npm run build`.

## 3. Database Schema & Relationships (`backend/prisma/schema.prisma`)
28 PostgreSQL tables managed by Prisma migrations (`0001_init` through `0004_owner_role`):
- **Identity & Sessions:** `users` (`1:N` `sessions`, `notifications`, `audit_logs`; `1:1` `admins`, `tutors`, `students`, `judges`).
- **Departments & Rosters:** `departments` (`1:N` `tutors`, `students`, `sports_teams`, and composite-keyed `chest_number_sequences` `(department_code, semester)` with `ON DELETE RESTRICT`).
- **Events & Registrations:** `categories` (`1:N` `events`), `events` (`1:N` `judge_assignments`, `event_registrations`, `group_registrations`, `scores`, `results`, `certificates`, `attendance`, `calendar_events`). `group_registrations` (`1:N` `group_members`, `event_registrations`).
- **Scoring & Certificates:** `scores` (unique `(event_id, student_id, judge_id)`), `results` (unique `(event_id, student_id)`), `certificates` (`1:N` `certificate_verifications`).
- **Sports Teams & Tournaments:** `sports_teams` (`captain_student_id` -> `students`; `1:N` `sports_team_members`, `tournament_teams`), `tournaments` (`1:N` `tournament_teams`, `tournament_matches` with self-referential `next_match_id` and `official_id` -> `judges`).
- **System & Scheduling:** `system_settings`, `calendar_events` (optional links to `events` and `tournaments`).
- **Database-Enforced Integrity:** `CHECK` constraints (roles, statuses, semesters `1–6`, scores `0–100`, team size `2–50`) and PostgreSQL trigger `prevent_locked_roster_change()` blocking `event_registrations` and `judge_assignments` mutations once scoring starts or results are finalized.

## 4. API Route Groups & Role Gates (`backend/src/index.ts`, `backend/src/middleware/auth.ts`)
- **Public:** `/`, `/health`, `/api/health`, `/robots.txt`, `/sitemap.xml`, `POST /api/auth/login`, `POST /api/auth/register`, `GET /api/certificates/verify/:code`.
- **Session & Role Middleware:** `authenticateToken` validates JWT + active `sessions` row + `is_active` + `approval_status` (for students) + `must_change_password` gate; derives `tutor` role when a `tutors` record exists for the user.
- **Role Helpers:** `requireSuperAdmin`, `requireAdmin`, `requireStudentManager` (`admin`, `superadmin`, `tutor`), `requireJudge` (enforces completed judge contact profile), `requireStudent`.
- **Mounted API Prefixes:** `/api/auth`, `/api/students`, `/api/admins`, `/api/tutors`, `/api/judges`, `/api/categories`, `/api/events`, `/api/registrations`, `/api/scores`, `/api/results`, `/api/points`, `/api/certificates`, `/api/dashboard`, `/api/reports`, `/api/audit`, `/api/settings`, `/api/group-registrations`, `/api/teams`, `/api/tournaments`, `/api/notifications`, `/api/calendar`, `/api/relay`. *(Note: `/api/owner` is present in `backend/src/index.ts` and omitted from product-level scope per project specification.)*

## 5. Build, Run & Test Commands
- **Install:** `npm install && npm run install:all`
- **Dev:** `npm run dev` (or `cd backend && npm run dev` + `cd frontend && npm run dev`)
- **Build:** `npm run build` (`backend`: `prisma generate && tsc`; `frontend`: `tsc && vite build`)
- **Backend Tests:** `npm test` (runs backend build + `node --test backend/tests/*.cjs` across 21 test suites; requires PostgreSQL `DATABASE_URL` / `TEST_DATABASE_URL`)
- **Frontend Tests:** `npm run test:pdf` (`node --test frontend/tests/*.mjs`)
- **Database Ops (`backend/`):** `npm run prisma:migrate`, `npm run db:seed`, `npm run db:backup`, `npm run db:restore`

## 6. Known Technical Debt & Improvement Opportunities
1. **Dual Database Client & Cold-Start DDL:** Routes mix Prisma ORM and raw `pg.Pool` queries, and `initDB()` executes schema/constraint/seed checks during serverless cold starts.
2. **Dual-Table Tutor Role Derivation:** `'tutor'` is not in `chk_users_role`; `authenticateToken` overrides `req.user.role` dynamically from `tutors`, requiring defensive exclusion clauses in admin queries.
3. **Process-Local Cache (`backend/src/lib/cache.ts`):** Uses an in-memory `Map` (`MAX_ENTRIES = 500`, 30s TTL) which is not shared across Vercel serverless function instances.
4. **Large Monolithic Modules:** `backend/src/routes/relay.ts` (1,331 lines), `backend/src/routes/students.ts` (1,000+ lines), `StudentsPage.tsx`, and `AdminAnalyticsSection.tsx` can be decomposed into smaller service/component modules.
5. **Frontend Auth Storage & Hardcoded Prod Fallback:** JWT and user objects are persisted in `localStorage`, and `frontend/src/lib/api.ts` falls back to `https://talent-x-backend.vercel.app` when `VITE_API_URL` is unset in production builds.
6. **Linting & Frontend UI Test Coverage Gaps:** No ESLint/Prettier config is configured; frontend automated testing is currently limited to `frontend/tests/pdf_export.test.mjs`.
7. **Legacy Migration/Scaffold Files:** `frontend/generate_frontend.py` (hardcoded legacy path) and `better-sqlite3` runtime dependency remain in the codebase.

## 7. Unverified Implementation Details (Requires Source Read Before Modification)
- Exact logic in `backend/src/lib/participationLimits.ts`, `backend/src/lib/studentLogic.ts`, `backend/src/lib/competition.ts`, `backend/src/routes/results.ts`, `backend/src/routes/points.ts`, `backend/src/routes/tournaments.ts`, `backend/src/routes/group-registrations.ts`, and `backend/src/routes/students.ts` was not audited line-by-line during setup.
