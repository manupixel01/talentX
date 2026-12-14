# Technology Stack

**Analysis Date:** 2026-12-14

## Languages

**Primary:**
- TypeScript `^5.4.2` (`backend/package.json`) / `^5.2.2` (`frontend/package.json`) - Backend Express API, Prisma data access, domain logic, scripts, and React SPA frontend (`backend/src/**`, `frontend/src/**`)

**Secondary:**
- SQL (PostgreSQL DDL/DML) - Prisma schema migrations and raw `pg.Pool` queries (`backend/prisma/migrations/**`, `backend/src/db/database.ts`)
- JavaScript (CommonJS `.cjs`, ES Module `.mjs`, `.js`) - Node test runner suites (`backend/tests/*.cjs`, `frontend/tests/*.mjs`), Tailwind/PostCSS configs (`frontend/tailwind.config.js`, `frontend/postcss.config.js`), utility scripts (`backend/src/scripts/migrate.js`, `backend/update_arts.js`)
- Python 3 - Legacy frontend scaffolding script (`frontend/generate_frontend.py`)
- Bash - Local dev launcher and Cloudflare tunnel helper (`start.sh`, `tunnel.sh`)

## Runtime

**Environment:**
- Node.js `>=24` (`package.json` `engines.node`; verified `v24.24.0` in workspace; CI runs `node-version: 24` in `.github/workflows/checks.yml`)
- Browser (modern ES2020+ DOM) - React 18 SPA served via Vite/Vercel

**Package Manager:**
- npm (`11.21.3` observed; CI and `README.md` target npm v9+)
- Lockfiles: present at root (`package-lock.json`), `backend/package-lock.json`, and `frontend/package-lock.json`

## Frameworks

**Core:**
- Express `^4.18.3` - REST API server and middleware pipeline (`backend/src/index.ts`)
- React `^18.2.0` + React DOM `^18.2.0` - Single-page application UI (`frontend/src/main.tsx`, `frontend/src/App.tsx`)
- React Router DOM `^7.18.4` - Client-side role-based routing (`frontend/src/App.tsx`)

**Testing:**
- Node built-in test runner (`node --test`) + `node:assert/strict` - Backend integration/unit suites (`backend/tests/*.cjs`) and frontend PDF export tests (`frontend/tests/pdf_export.test.mjs`)

**Build/Dev:**
- Vite `^7.3.7` + `@vitejs/plugin-react ^5.2.0` - Frontend bundler, dev server (`/api` proxy to `http://127.0.0.1:3001`), custom `spa-seo-and-404` plugin (`frontend/vite.config.ts`)
- Tailwind CSS `^3.4.1` + PostCSS `^8.4.38` + Autoprefixer `^10.4.19` - Utility-first styling (`frontend/tailwind.config.js`, `frontend/src/index.css`)
- `tsc` (TypeScript compiler) - Backend compilation to `backend/dist/` (`target: ES2020`, `module: commonjs`, `strict: true` in `backend/tsconfig.json`); frontend typechecking (`noEmit: true` in `frontend/tsconfig.json`)
- `ts-node ^10.9.2` & `ts-node-dev ^2.0.0` - Backend dev reload (`--respawn --transpile-only`) and CLI script execution (`backend/package.json`)
- `concurrently ^8.2.2` - Root monorepo dev runner (`npm run dev` in `package.json`)

## Key Dependencies

**Critical:**
- `@prisma/client ^6.19.3` & `prisma ^6.19.3` - PostgreSQL ORM, schema management, and migrations (`backend/prisma/schema.prisma`, `backend/src/db/database.ts`)
- `pg ^8.16.3` - Direct PostgreSQL connection pool alongside Prisma (`backend/src/db/database.ts`)
- `jsonwebtoken ^9.0.2` - JWT signing and verification (`backend/src/middleware/auth.ts`, `backend/src/routes/auth.ts`)
- `bcryptjs ^2.4.3` - Password hashing and verification (`backend/src/lib/security.ts`)
- `@tanstack/react-query ^5.28.0` - Server-state fetching, caching, and mutations (`frontend/src/lib/queryClient.ts`)
- `axios ^1.6.8` - HTTP client with auth token injection and 401/403 redirect interceptors (`frontend/src/lib/api.ts`)
- `zustand ^4.5.2` - Client auth session state (`frontend/src/store/authStore.ts`)

**Infrastructure:**
- `cors ^2.8.5` - Origin allowlist CORS enforcement (`backend/src/index.ts`)
- `express-rate-limit ^8.7.1` - Global `/api` and endpoint-specific rate limiting (`backend/src/index.ts`)
- `dotenv ^17.3.1` - Environment variable loading (`backend/src/index.ts`, `backend/src/db/database.ts`)
- `better-sqlite3 ^12.11.1` - Read-only SQLite access for `db:migrate:sqlite` (`backend/src/scripts/migrate_sqlite_to_postgres.ts`)
- `recharts ^2.12.2` - Analytics charts (`frontend/src/components/admin/AdminAnalyticsSection.tsx`)
- `lucide-react ^0.358.0` - SVG icon set (`frontend/src/**`)
- `jspdf ^4.2.1`, `html2canvas ^1.4.1`, `exceljs ^4.4.0`, `file-saver ^2.0.5` - Client-side PDF roster/certificate and Excel report exports (`frontend/src/lib/exportUtils.ts`, `frontend/src/lib/eventExport.ts`, `frontend/src/components/CertificatePreview.tsx`)
- `react-hot-toast ^2.4.1` - Toast notifications (`frontend/src/App.tsx`)

## Configuration

**Environment:**
- Configured via `backend/.env` (backend) and Vite build-time `VITE_*` env vars (frontend), documented in `.env.example`, `backend/.env.example`, and `frontend/.env.example`
- Key backend configs required: `DATABASE_URL`, `JWT_SECRET` (min 32 chars; auto-generated locally to `backend/data/.jwt-secret` in dev if unset via `backend/src/config.ts`), `APP_ORIGINS` (required in production)
- Optional backend configs: `HOST`, `PORT` (default `3001`), `PGPOOL_MAX`, `PGPOOL_IDLE_TIMEOUT_MS`, `PGPOOL_CONNECTION_TIMEOUT_MS`, `PG_SSL`, `PG_SSL_REJECT_UNAUTHORIZED`, `BACKUP_DIR`, `PG_BIN_DIR`, `INITIAL_SUPERADMIN_*`, `OWNER_INITIAL_PASSWORD`, `INSTITUTION_NAME`, `ACADEMIC_YEAR`
- Key frontend config: `VITE_API_URL` (falls back to `https://talent-x-backend.vercel.app` in production builds or `/api` in dev proxy per `frontend/src/lib/api.ts`)

**Build:**
- Root orchestration: `package.json` (`npm run build` builds backend then frontend)
- Backend build: `backend/tsconfig.json`, `backend/vercel.json` (`prisma generate && tsc` -> `backend/dist/`)
- Frontend build: `frontend/tsconfig.json`, `frontend/vite.config.ts`, `frontend/tailwind.config.js`, `frontend/postcss.config.js`, `frontend/vercel.json` (`tsc && vite build` -> `frontend/dist/`, manual Rollup chunks `vendor-react`, `vendor-query`, `vendor-charts`, `vendor-icons`)

## Platform Requirements

**Development:**
- Node.js `>=24`, npm `>=9`
- PostgreSQL 15+ (CI uses `postgres:17`)
- PostgreSQL CLI tools (`pg_dump`, `pg_restore`, `psql`) for `npm run db:backup` / `npm run db:restore` and `/api/settings/backup`

**Production:**
- Vercel serverless deployment for backend (`backend/vercel.json`) and static CDN hosting with SPA rewrites for frontend (`frontend/vercel.json`)
- Managed PostgreSQL database (e.g., Neon, Supabase, Render, AWS RDS) with SSL (`PG_SSL=true`)

---

*Stack analysis: 2026-12-14*
