# External Integrations

**Analysis Date:** 2026-12-14

## APIs & External Services

**Self-Hosted / Monorepo Backend API:**
- TalentX REST API - Frontend communicates exclusively with the Express backend (`frontend/src/lib/api.ts`)
  - SDK/Client: `axios ^1.6.8` (`frontend/src/lib/api.ts`) + `@tanstack/react-query ^5.28.0` (`frontend/src/lib/queryClient.ts`)
  - Auth: `Authorization: Bearer <token>` header sourced from `localStorage.getItem('token')`

**Third-Party SaaS APIs:**
- Not detected (no Stripe, SendGrid, Twilio, Firebase, or cloud storage SDKs in `backend/package.json` or `frontend/package.json`)

**Local Dev Tunneling (Optional):**
- Cloudflare Tunnel (`cloudflared` via `npx -y cloudflared tunnel --url http://127.0.0.1:5173` in `tunnel.sh`, paired with `allowedHosts: ['.trycloudflare.com']` in `frontend/vite.config.ts`)

## Data Storage

**Databases:**
- PostgreSQL 15+ (CI tested on PostgreSQL 17)
  - Connection: `DATABASE_URL` (and optional `DIRECT_URL` noted in `backend/.env.example`)
  - Client: `@prisma/client ^6.19.3` (Prisma ORM) and `pg ^8.16.3` (`pg.Pool`) initialized as singletons on `globalThis` in `backend/src/db/database.ts`
- Legacy SQLite Source (Migration-Only):
  - Client: `better-sqlite3 ^12.11.1` used strictly read-only by `backend/src/scripts/migrate_sqlite_to_postgres.ts` (`SQLITE_DATABASE_PATH` / CLI arg)

**File Storage:**
- Local filesystem only:
  - PostgreSQL `.dump` backups written to `BACKUP_DIR` or `backend/data/backups/` (`backend/src/db/database.ts`, `backend/src/scripts/backup.ts`, `backend/src/scripts/restore.ts`)
  - Dev fallback JWT secret file at `backend/data/.jwt-secret` (`backend/src/config.ts`)
  - Client-side PDF/XLSX generation in memory and downloaded via `file-saver` / `jspdf` (no S3/Blob upload)

**Caching:**
- In-process memory `Map` (`backend/src/lib/cache.ts`, `MAX_ENTRIES = 500`, default 30s TTL) + `@tanstack/react-query` browser cache (`frontend/src/lib/queryClient.ts`)
- No Redis or external cache service configured

## Authentication & Identity

**Auth Provider:**
- Custom JWT + PostgreSQL session store (`backend/src/middleware/auth.ts`, `backend/src/routes/auth.ts`)
  - Implementation: `bcryptjs` password hashing (`backend/src/lib/security.ts`), `jsonwebtoken` HS256/default JWT signing (`JWT_SECRET` in `backend/src/config.ts`), stateful `sessions` table validation (`id`, `user_id`, `expires_at`), login lockout (`failed_login_attempts`, `locked_until` on `users`), and first-login `must_change_password` enforcement
  - Role model: `owner`, `superadmin`, `admin`, `judge`, `student` in `users.role`, plus `tutor` derived dynamically when a `tutors` record exists for the authenticated user (`backend/src/middleware/auth.ts`)

## Monitoring & Observability

**Error Tracking:**
- None (express error handler logs to `console.error` in non-production in `backend/src/index.ts`)

**Logs:**
- Standard output/error (`console.log`, `console.info`, `console.warn`, `console.error`) plus relational audit logging in PostgreSQL `audit_logs` table (`backend/src/middleware/audit.ts`, `backend/src/routes/audit.ts`)
- Public/admin certificate verification trail logged to `certificate_verifications` (`backend/src/routes/certificates.ts`)

## CI/CD & Deployment

**Hosting:**
- Vercel (separate `backend/vercel.json` serverless Express API and `frontend/vercel.json` static Vite SPA)

**CI Pipeline:**
- GitHub Actions (`.github/workflows/checks.yml`)
  - Runs on `push` and `pull_request` on `ubuntu-latest` with Node 24 and `postgres:17` service container
  - Executes `npm test` (backend build + `node --test backend/tests/*.cjs`) and `npm run build`

## Environment Configuration

**Required env vars:**
- Backend: `DATABASE_URL`, `JWT_SECRET` (min 32 chars; required in production), `APP_ORIGINS` (required in production)
- Frontend: `VITE_API_URL` (optional at build time; defaults to `https://talent-x-backend.vercel.app` in production or `/api` in dev)

**Secrets location:**
- Local development: `backend/.env` (gitignored) or auto-generated `backend/data/.jwt-secret`
- Production/CI: Vercel project environment variables and GitHub Actions workflow env (`DATABASE_URL`, `TEST_DATABASE_URL` in `.github/workflows/checks.yml`)

## Webhooks & Callbacks

**Incoming:**
- None

**Outgoing:**
- None

---

*Integration audit: 2026-12-14*
