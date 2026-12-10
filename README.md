# TalentX

TalentX is a full-stack web application for managing school/college sports, arts, and track & field events with role-based access control.

## Tech Stack

- **Frontend**: React 18 + TypeScript + Vite + Tailwind CSS
- **Backend**: Node.js + Express + TypeScript
- **Database**: PostgreSQL (via Prisma ORM + `pg` connection pool)
- **Auth**: JWT + bcrypt

## Prerequisites

- Node.js v20+ (v24 recommended in `package.json` engines)
- npm v9+
- PostgreSQL 15+ (local installation, Docker, or managed cloud PostgreSQL such as Render, Neon, Supabase, or AWS RDS)
- PostgreSQL client utilities (`pg_dump`, `pg_restore`, `psql`) for backup and restore commands

## Quick Start

### 1. Install dependencies
```bash
npm install
npm run install:all
```

### 2. Configure PostgreSQL environment variables
Copy `backend/.env.example` to `backend/.env` and set your `DATABASE_URL` and `JWT_SECRET`:
```bash
cp backend/.env.example backend/.env
```

Example `backend/.env` for local development:
```env
NODE_ENV=development
HOST=127.0.0.1
PORT=3001
APP_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/sports_arts?schema=public&connection_limit=20&pool_timeout=15"
JWT_SECRET=replace-with-a-random-64-char-secret
PGPOOL_MAX=20
PG_SSL=false
```

> Never commit `.env` files or expose `DATABASE_URL` / `PGPASSWORD` to frontend Vite (`VITE_*`) variables.

### 3. Apply PostgreSQL schema migrations
```bash
cd backend
npx prisma generate
npx prisma migrate deploy
```

On first backend startup (`npm run dev` or `npm start`), `initDB()` automatically ensures official departments, default settings, and initial seed accounts exist if the `users` table is empty, and promotes any legacy pending event registrations so students can participate immediately without registration approval.

### 4. Start development servers
```bash
npm run dev
```

This starts the backend API at `http://localhost:3001` and the frontend at `http://localhost:5173`.

### Or start separately
```bash
# Terminal 1 — Backend
cd backend && npm run dev

# Terminal 2 — Frontend
cd frontend && npm run dev
```

---

## Migrating Existing SQLite Data to PostgreSQL

If you have an existing SQLite database (e.g., `backend/data/sports_arts.db`), migrate in phases without deleting or modifying the SQLite file:

1. **Back up your SQLite database first** (stop the old SQLite server before copying):
   ```bash
   cp backend/data/sports_arts.db backend/data/sports_arts.db.pre-pg.bak
   ```
2. **Apply the PostgreSQL schema**:
   ```bash
   cd backend
   npx prisma generate
   npx prisma migrate deploy
   ```
3. **Run the SQLite-to-PostgreSQL migration script** (opens SQLite strictly read-only, preserves IDs and foreign-key relationships, converts types, handles duplicate records safely, resets PostgreSQL `SERIAL` sequences, and verifies before/after record counts):
   ```bash
   cd backend
   npm run db:migrate:sqlite -- ./data/sports_arts.db
   ```
   Pass `--reset` only when migrating into a database that already contains seed rows you want replaced by the SQLite dataset:
   ```bash
   cd backend
   npm run db:migrate:sqlite -- ./data/sports_arts.db --reset
   ```
4. **Keep the original SQLite file** (`backend/data/sports_arts.db`) preserved until you have verified all reports, logins, and counts on PostgreSQL.

---

## Backup and Recovery (PostgreSQL)

### Automated / CLI Backup
Super Admins can trigger a backup via `POST /api/settings/backup`, or operators can run:
```bash
cd backend
npm run db:backup
# Or specify a custom path:
npm run db:backup -- /var/backups/sports_arts/manual_backup.dump
```
This runs `pg_dump` in custom archive format (`-Fc`) with `PGPASSWORD` passed via environment (never CLI arguments) and immediately verifies archive integrity via `pg_restore --list`.

### Verify & Restore a Backup
```bash
cd backend
# Verify archive integrity without modifying the database:
npm run db:restore -- ./data/backups/<backup-file>.dump --verify-only

# Restore into the configured DATABASE_URL (single-transaction clean restore):
npm run db:restore -- ./data/backups/<backup-file>.dump
```

Or using standard `pg_dump` / `pg_restore` directly:
```bash
pg_dump "$DATABASE_URL" --no-owner --no-privileges -Fc -f sports_arts.dump
pg_restore --list sports_arts.dump
pg_restore --clean --if-exists --single-transaction --no-owner --no-privileges -d "$DATABASE_URL" sports_arts.dump
```

---

## Production Deployment Instructions

1. **Provision Managed PostgreSQL** (e.g., Render PostgreSQL, Neon, Supabase, or AWS RDS) with automated daily snapshots and SSL enabled.
2. **Configure Backend Production Environment Variables** (never in frontend):
   - `NODE_ENV=production`
   - `HOST=0.0.0.0`
   - `PORT=3001`
   - `APP_ORIGINS=https://your-frontend-domain.com`
   - `DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/DBNAME?schema=public&sslmode=require&connection_limit=20&pool_timeout=15"`
   - `JWT_SECRET=<strong-random-secret-at-least-32-chars>`
   - `PGPOOL_MAX=20`
   - `PG_SSL=true`
   - `PG_SSL_REJECT_UNAUTHORIZED=true`
3. **Run Migrations and Build**:
   ```bash
   cd backend
   npm ci
   npx prisma generate
   npx prisma migrate deploy
   npm run build
   ```
4. **Start Production Server**:
   ```bash
   cd backend
   npm start
   ```
5. **Post-Deploy Verification**:
   - Change all default administrator, judge, and tutor passwords immediately.
   - Verify `/api/events`, `/api/students`, `/api/points/departments`, and `/api/certificates/verify/:code`.
   - Schedule automated `pg_dump` backups and test `pg_restore --list` periodically.

---

## Running Tests

Ensure `DATABASE_URL` (or `TEST_DATABASE_URL`) points to a reachable PostgreSQL instance where the configured role can create/drop test databases (`sports_arts_test_*`), then run:

```bash
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/postgres?schema=public" npm test
```

Tests automatically create isolated per-suite PostgreSQL databases and never touch production data.

---

## Default Login Credentials (Development Seed Only)

> **Important:** Student accounts do **not** share a default password. Each newly created, imported, or seeded student receives a unique generated temporary password (`temporary_password`) and is required to set a strong password (12+ characters with uppercase, lowercase, and numeric characters) on first sign-in.

| Role | Username | Password | Notes |
|---|---|---|---|
| Super Admin | `superadmin` | `Admin@123` (dev seed) | Full system access |
| Admin 1 | `admin1` | `Admin@123` (dev seed) | Manage students, events, judges |
| Admin 2 | `admin2` | `Admin@123` (dev seed) | Manage students, events, judges |
| Judge 1 | `judge1` | `Judge@123` (dev seed) | Score assigned events |
| Judge 2 | `judge2` | `Judge@123` (dev seed) | Score assigned events |
| Tutor | Set by admin | Unique generated `temporary_password` | Returned once on creation; change required on first login |
| Students | PRN / `student001`..`student015` | Unique generated `temporary_password` | Returned once on creation/import/reset; change required on first login |

> **Security notice:** Change all seeded administrator and judge credentials immediately before deploying to production, and configure `JWT_SECRET` in `backend/.env`.

---

## Project Structure

```
project/
├── backend/
│   ├── prisma/
│   │   ├── schema.prisma                   # PostgreSQL relational schema
│   │   └── migrations/0001_init/           # SQL DDL, CHECK constraints, and roster lock triggers
│   ├── src/
│   │   ├── db/
│   │   │   ├── database.ts                 # PrismaClient + pg.Pool + initDB + pg_dump/pg_restore backups
│   │   │   └── seed.ts                     # Idempotent PostgreSQL seed script
│   │   ├── scripts/
│   │   │   ├── migrate_sqlite_to_postgres.ts # Safe read-only SQLite -> PostgreSQL migrator
│   │   │   ├── backup.ts                   # PostgreSQL backup CLI
│   │   │   ├── restore.ts                  # PostgreSQL restore & verification CLI
│   │   │   └── migrate_students.ts         # Department/chest number normalization script
│   │   ├── middleware/                     # JWT auth + audit logging
│   │   ├── lib/                            # Competition, notifications, cache, student logic
│   │   ├── routes/                         # Express API routes
│   │   └── index.ts                        # Express server entry
│   ├── tests/                              # PostgreSQL integration, security, perf & migration tests
│   └── .env.example
├── frontend/                               # React SPA (zero DB credentials exposed)
├── .env.example
└── package.json
```
