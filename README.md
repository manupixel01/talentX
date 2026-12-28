# TalentX

TalentX is a full-stack web application for managing school/college sports, arts, and track & field events with role-based access control.

## Tech Stack

- **Frontend**: React 18 + TypeScript + Vite + Tailwind CSS
- **Backend**: Node.js + Express + TypeScript
- **Database**: PostgreSQL (via Prisma ORM + `pg` connection pool)
- **Auth**: JWT + bcrypt

## Prerequisites

- Node.js v24+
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

Startup ensures the official departments and default settings exist. An empty production database requires `INITIAL_SUPERADMIN_USERNAME` and a unique `INITIAL_SUPERADMIN_PASSWORD` of at least 16 characters. The first sign-in requires a password change. Development demo seeding is opt-in with `TALENTX_DEMO_SEED=true` or `npm run db:seed` in the backend. Startup preserves pending approvals.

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
   Use a new, empty PostgreSQL database for migration. Do not use the destructive `--reset` option on a database containing user data.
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

# Restore into a new, empty target configured by DATABASE_URL (single transaction):
npm run db:restore -- ./data/backups/<backup-file>.dump --confirm-restore
# Add --clean only for an explicitly approved restore to a disposable target.
```

Or using standard `pg_dump` / `pg_restore` directly:
```bash
pg_dump "$DATABASE_URL" --no-owner --no-privileges -Fc -f sports_arts.dump
pg_restore --list sports_arts.dump
pg_restore --single-transaction --no-owner --no-privileges -d "$DATABASE_URL" sports_arts.dump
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
   - For the first empty database, configure `INITIAL_SUPERADMIN_USERNAME` and `INITIAL_SUPERADMIN_PASSWORD` securely. Optionally configure `OWNER_INITIAL_PASSWORD` for the owner bootstrap.
   - Set `VITE_API_URL` to the backend origin in the frontend deployment before building. Same-origin deployments can use `/api`.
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
   - Verify authenticated requests to `/api/events`, `/api/students`, `/api/points/departments`, and public certificate verification.
   - Schedule automated `pg_dump` backups and test `pg_restore --list` periodically.

---

## Running Tests

Use a disposable PostgreSQL instance with a role that can create test databases. The suites create uniquely named databases and do not drop existing databases. Run:

```bash
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/postgres?schema=public" npm test
```

Tests automatically create isolated per-suite PostgreSQL databases and never touch production data.

---

## Default Login Credentials (Development Seed Only)

Student creation, import, reset, and self-registration return a unique temporary password once. Save and deliver it securely. Students must change it on first sign-in. Seeded development students have random passwords and can be reset by an administrator.

| Role | Username | Password | Notes |
|---|---|---|---|
| Super Admin | `superadmin` | `Admin@123` (dev seed) | Full system access |
| Admin 1 | `admin1` | `Admin@123` (dev seed) | Manage students, events, judges |
| Admin 2 | `admin2` | `Admin@123` (dev seed) | Manage students, events, judges |
| Judge 1 | `judge1` | `Judge@123` (dev seed) | Score assigned events |
| Judge 2 | `judge2` | `Judge@123` (dev seed) | Score assigned events |
| Tutor | Set by admin | Unique generated `temporary_password` | Returned once on creation; change required on first login |
| Students | PRN / `student001`..`student015` | Reset through an administrator | Change required on first login |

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
