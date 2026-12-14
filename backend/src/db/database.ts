import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { PrismaClient } from '@prisma/client';
import { Pool, PoolConfig, types } from 'pg';
import { hashPassword, validatePasswordStrength } from '../lib/security';
import { DEFAULT_TEAM_MAX_MEMBERS, DEFAULT_TEAM_MAX_MEMBERS_BY_SPORT, DEFAULT_TEAM_SPORTS } from '../lib/sportsRules';

// Return PostgreSQL DATE (OID 1082) as 'YYYY-MM-DD' strings without local timezone shift.
types.setTypeParser(1082, (val: string) => val);

const execFileAsync = promisify(execFile);

function getDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url || !url.trim()) {
    throw new Error(
      'DATABASE_URL environment variable is required. Configure it in backend/.env (see backend/.env.example).'
    );
  }
  return url.trim();
}

function normalizePoolConnectionString(rawUrl: string): string {
  if (!/sslmode=/i.test(rawUrl) || /uselibpqcompat=/i.test(rawUrl)) {
    return rawUrl;
  }
  const sep = rawUrl.includes('?') ? '&' : '?';
  return `${rawUrl}${sep}uselibpqcompat=true`;
}

function buildPoolConfig(): PoolConfig {
  const rawUrl = getDatabaseUrl();
  const connectionString = normalizePoolConnectionString(rawUrl);
  const defaultPoolMax = process.env.VERCEL ? '5' : '20';
  const max = Math.max(1, parseInt(process.env.PGPOOL_MAX || defaultPoolMax, 10) || Number(defaultPoolMax));
  const idleTimeoutMillis = Math.max(1000, parseInt(process.env.PGPOOL_IDLE_TIMEOUT_MS || '30000', 10) || 30000);
  const connectionTimeoutMillis = Math.max(1000, parseInt(process.env.PGPOOL_CONNECTION_TIMEOUT_MS || '10000', 10) || 10000);

  const sslEnabled =
    process.env.PG_SSL === 'true' ||
    process.env.PG_SSL === 'require' ||
    /sslmode=require/i.test(connectionString);

  const config: PoolConfig = {
    connectionString,
    max,
    idleTimeoutMillis,
    connectionTimeoutMillis,
  };

  if (sslEnabled) {
    config.ssl = {
      rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED !== 'false',
    };
  }
  return config;
}

const globalForDb = globalThis as unknown as {
  __prisma?: PrismaClient;
  __pgPool?: Pool;
  __initPromise?: Promise<void> | null;
};

export const prisma: PrismaClient =
  globalForDb.__prisma ??
  new PrismaClient({
    datasources: { db: { url: getDatabaseUrl() } },
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

export const pool: Pool = globalForDb.__pgPool ?? new Pool(buildPoolConfig());

globalForDb.__prisma = prisma;
globalForDb.__pgPool = pool;

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL pool error:', err.message);
});

export function isUniqueViolation(err: any): boolean {
  if (!err) return false;
  if (err.code === 'P2002' || err.code === '23505') return true;
  if (typeof err.message === 'string' && /unique constraint|duplicate key/i.test(err.message)) return true;
  return false;
}

export function isRosterLockedError(err: any): boolean {
  return typeof err?.message === 'string' && err.message.includes('roster is locked');
}

export function isDatabaseConnectionError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  if (['P1001', 'P1002', 'P1008', 'P1017'].includes(code)) return true;
  if (/^(08|57P)/.test(code)) return true;
  if (['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH'].includes(code)) {
    return true;
  }
  if (err.name === 'PrismaClientInitializationError') return true;
  const msg = String(err.message || '');
  return /Can't reach database server|Connection terminated|ECONNREFUSED|ETIMEDOUT|timeout expired/i.test(msg);
}

export function formatDateOnly(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val.toISOString().slice(0, 10);
  }
  const str = String(val).trim();
  return str ? str.slice(0, 10) : null;
}

export function toIntFlag(val: boolean | number | null | undefined): number {
  return val ? 1 : 0;
}

export const OFFICIAL_DEPARTMENTS = [
  { code: 'CHE', name: 'COMPUTER HARDWARE ENGINEERING' },
  { code: 'CE', name: 'CIVIL ENGINEERING' },
  { code: 'ME', name: 'MECHANICAL ENGINEERING' },
  { code: 'ELE', name: 'ELECTRICAL ENGINEERING' },
  { code: 'EEE', name: 'ELECTRONICS ENGINEERING' },
  { code: 'IE', name: 'INSTRUMENTATION ENGINEERING' },
] as const;

export const OWNER_USERNAME = 'amanpixel01';

export type EnsureOwnerResult =
  | { status: 'skipped' }
  | { status: 'exists' }
  | { status: 'created' }
  | { status: 'invalid_password'; reason: string }
  | { status: 'conflict'; conflictRole: string; resolution: string }
  | { status: 'error'; reason: string };

export async function ensureOwnerAccount(): Promise<EnsureOwnerResult> {
  const rawPassword = process.env.OWNER_INITIAL_PASSWORD ?? '';
  const initialPassword = rawPassword.replace(/[\r\n]+$/, '');
  if (!initialPassword.trim()) {
    console.info('[OWNER BOOTSTRAP] OWNER_INITIAL_PASSWORD is not configured; skipping owner account provisioning.');
    return { status: 'skipped' };
  }

  const strengthError = validatePasswordStrength(initialPassword);
  if (strengthError) {
    console.warn(
      `[OWNER BOOTSTRAP WARNING] OWNER_INITIAL_PASSWORD rejected (${strengthError}). Owner provisioning skipped without blocking application startup.`
    );
    return { status: 'invalid_password', reason: strengthError };
  }

  try {
    const existingOwner = await prisma.user.findFirst({
      where: { role: 'owner' },
      select: { id: true, username: true },
    });
    if (existingOwner) {
      console.info(
        `[OWNER BOOTSTRAP] Owner account "${existingOwner.username}" already exists; leaving credentials unchanged.`
      );
      return { status: 'exists' };
    }

    const conflictingUser = await prisma.user.findFirst({
      where: { username: { equals: OWNER_USERNAME, mode: 'insensitive' } },
      select: { id: true, username: true, role: true },
    });
    if (conflictingUser) {
      const resolution = `Rename or deactivate the conflicting non-owner account (username "${conflictingUser.username}", role "${conflictingUser.role}") before provisioning the owner account.`;
      console.error(
        `[OWNER BOOTSTRAP CONFLICT] Username "${OWNER_USERNAME}" already exists with role "${conflictingUser.role}". Refusing to silently promote or overwrite existing account. ${resolution}`
      );
      return { status: 'conflict', conflictRole: conflictingUser.role, resolution };
    }

    // Ensure chk_users_role permits 'owner' cleanly even before manual migrate deploy
    const { rows: constraintRows } = await pool.query(
      `SELECT pg_get_constraintdef(c.oid) AS def
       FROM pg_constraint c
       JOIN pg_class t ON t.oid = c.conrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
       WHERE n.nspname = current_schema()
         AND t.relname = 'users'
         AND c.conname = 'chk_users_role'`
    );
    const currentDef = String(constraintRows[0]?.def || '');
    if (currentDef && !currentDef.includes("'owner'")) {
      await pool.query(`
        ALTER TABLE "users"
          DROP CONSTRAINT IF EXISTS "chk_users_role",
          ADD CONSTRAINT "chk_users_role" CHECK ("role" IN ('owner', 'superadmin', 'admin', 'judge', 'student'))
      `);
    }

    const passwordHash = await hashPassword(initialPassword);
    await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          username: OWNER_USERNAME,
          password_hash: passwordHash,
          role: 'owner',
          is_active: true,
          must_change_password: true,
          approval_status: 'approved',
        },
      });
      await tx.admin.create({
        data: {
          user_id: user.id,
          name: 'System Owner',
        },
      });
    });
    console.info(
      `[OWNER BOOTSTRAP] Provisioned initial owner account "${OWNER_USERNAME}" (must change password on first login).`
    );
    return { status: 'created' };
  } catch (err: any) {
    if (isDatabaseConnectionError(err)) throw err;
    if (isUniqueViolation(err)) {
      const ownerNow = await prisma.user.findFirst({
        where: { role: 'owner' },
        select: { id: true },
      });
      if (ownerNow) return { status: 'exists' };
    }
    const reason = err?.message || 'Unexpected error during owner bootstrap';
    console.warn(`[OWNER BOOTSTRAP WARNING] Owner provisioning failed non-fatally: ${reason}`);
    return { status: 'error', reason };
  }
}

export function initDB(): Promise<void> {
  if (globalForDb.__initPromise) return globalForDb.__initPromise;
  globalForDb.__initPromise = (async () => {
    await prisma.$queryRaw`SELECT 1`;

    // Check column existence first to avoid AccessExclusiveLock DDL on every serverless cold start
    const { rows: lockCols } = await pool.query(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = current_schema()
         AND table_name = 'users'
         AND column_name IN ('failed_login_attempts', 'locked_until')`
    );
    if (lockCols.length < 2) {
      await pool.query(`
        ALTER TABLE users
          ADD COLUMN IF NOT EXISTS failed_login_attempts INTEGER NOT NULL DEFAULT 0,
          ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ(6)
      `);
    }

    // Only upsert missing official departments to keep cold starts lightweight
    const existingDepts = await prisma.department.findMany({ select: { code: true } });
    const existingDeptCodes = new Set(existingDepts.map((d) => d.code));
    for (const dept of OFFICIAL_DEPARTMENTS) {
      if (!existingDeptCodes.has(dept.code)) {
        await prisma.department.upsert({
          where: { code: dept.code },
          update: {},
          create: { code: dept.code, name: dept.name, is_active: true },
        });
      }
    }
    await prisma.department.updateMany({
      where: { code: 'CHE', name: 'COMPUTER HARDWARE ENGEENING' },
      data: { name: 'COMPUTER HARDWARE ENGINEERING' },
    });

    const userCount = await prisma.user.count();
    if (userCount === 0) {
      const { seed } = await import('./seed');
      await seed();
    }

    // Safely promote any historical pending event registrations on unlocked events without scores so they remain accessible
    await pool.query(
      `UPDATE event_registrations er
       SET approval_status = 'approved'
       FROM events e
       WHERE er.event_id = e.id
         AND er.approval_status = 'pending'
         AND e.results_finalized = false
         AND NOT EXISTS (SELECT 1 FROM scores sc WHERE sc.event_id = e.id)`
    );

    const defaultSettings: Array<{ key: string; value: string }> = [
      { key: 'default_team_max_members', value: String(DEFAULT_TEAM_MAX_MEMBERS) },
      { key: 'team_max_members_by_sport', value: JSON.stringify(DEFAULT_TEAM_MAX_MEMBERS_BY_SPORT) },
      { key: 'allow_team_leave', value: 'true' },
      { key: 'supported_sports', value: JSON.stringify(DEFAULT_TEAM_SPORTS) },
      { key: 'academic_year', value: '2026-2027' },
    ];

    const existingSettings = await prisma.systemSetting.findMany({
      where: { key: { in: defaultSettings.map((s) => s.key) } },
      select: { key: true },
    });
    const existingSettingKeys = new Set(existingSettings.map((s) => s.key));
    for (const s of defaultSettings) {
      if (!existingSettingKeys.has(s.key)) {
        await prisma.systemSetting.upsert({
          where: { key: s.key },
          update: {},
          create: { key: s.key, value: s.value },
        });
      }
    }

    // Isolate optional owner provisioning so invalid config or non-connection errors never abort student/app endpoints
    try {
      await ensureOwnerAccount();
    } catch (ownerErr: any) {
      if (isDatabaseConnectionError(ownerErr)) throw ownerErr;
      console.warn(
        `[OWNER BOOTSTRAP WARNING] Owner provisioning failed non-fatally without blocking API startup: ${ownerErr?.message || 'Unknown error'}`
      );
    }
  })().catch((err) => {
    globalForDb.__initPromise = null;
    throw err;
  });

  return globalForDb.__initPromise;
}

export function resetInitState(): void {
  globalForDb.__initPromise = null;
}

export async function closeDB(): Promise<void> {
  await prisma.$disconnect();
  await pool.end();
}

function resolvePgBinary(name: 'pg_dump' | 'pg_restore' | 'psql'): string {
  const candidates = [
    process.env.PG_BIN_DIR ? path.join(process.env.PG_BIN_DIR, name) : null,
    `/opt/homebrew/opt/postgresql@16/bin/${name}`,
    `/opt/homebrew/opt/libpq/bin/${name}`,
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
    `/usr/bin/${name}`,
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return name;
}

function parsePgConnectionEnv(databaseUrl: string): {
  host: string;
  port: string;
  user: string;
  database: string;
  env: NodeJS.ProcessEnv;
} {
  const parsed = new URL(databaseUrl);
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (parsed.password) {
    env.PGPASSWORD = decodeURIComponent(parsed.password);
  }
  const sslMode = parsed.searchParams.get('sslmode');
  if (sslMode) {
    env.PGSSLMODE = sslMode;
  } else if (process.env.PG_SSL === 'true' || process.env.PG_SSL === 'require') {
    env.PGSSLMODE = 'require';
  }
  return {
    host: parsed.hostname || '127.0.0.1',
    port: parsed.port || '5432',
    user: decodeURIComponent(parsed.username || 'postgres'),
    database: parsed.pathname.replace(/^\//, '') || 'postgres',
    env,
  };
}

export function getBackupDirectory(): string {
  return process.env.BACKUP_DIR
    ? path.resolve(process.env.BACKUP_DIR)
    : path.join(__dirname, '../../data/backups');
}

export async function verifyBackupIntegrity(backupPath: string): Promise<{ valid: boolean; entryCount: number }> {
  if (!fs.existsSync(backupPath)) {
    throw new Error(`Backup file not found: ${backupPath}`);
  }
  const stat = fs.statSync(backupPath);
  if (stat.size === 0) {
    throw new Error(`Backup file is empty: ${backupPath}`);
  }

  if (backupPath.endsWith('.sql')) {
    const content = fs.readFileSync(backupPath, 'utf8');
    const statements = content.split(';').filter((s) => s.trim().length > 0).length;
    if (!content.includes('CREATE TABLE') && !content.includes('COPY ') && !content.includes('INSERT INTO')) {
      throw new Error('SQL backup file failed content validation');
    }
    return { valid: true, entryCount: statements };
  }

  const pgRestore = resolvePgBinary('pg_restore');
  const { stdout } = await execFileAsync(pgRestore, ['--list', backupPath]);
  const lines = stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith(';'));
  if (lines.length === 0) {
    throw new Error('pg_restore --list returned no archive entries');
  }
  return { valid: true, entryCount: lines.length };
}

export async function createDatabaseBackup(targetPath?: string): Promise<string> {
  const databaseUrl = getDatabaseUrl();
  const backupDir = getBackupDirectory();
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = targetPath ? path.resolve(targetPath) : path.join(backupDir, `sports_arts_${stamp}.dump`);
  fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });

  const pgDump = resolvePgBinary('pg_dump');
  const conn = parsePgConnectionEnv(databaseUrl);
  const args = [
    '-h',
    conn.host,
    '-p',
    conn.port,
    '-U',
    conn.user,
    '-d',
    conn.database,
    '--no-owner',
    '--no-privileges',
    ...(dest.endsWith('.sql') ? ['-Fp'] : ['-Fc']),
    '-f',
    dest,
  ];

  await execFileAsync(pgDump, args, { env: conn.env });
  try {
    fs.chmodSync(dest, 0o600);
  } catch {
    /* Host OS manages permissions on Windows */
  }

  await verifyBackupIntegrity(dest);
  return dest;
}

export async function restoreDatabaseBackup(sourcePath: string, options?: { clean?: boolean }): Promise<void> {
  const resolved = path.resolve(sourcePath);
  await verifyBackupIntegrity(resolved);

  const databaseUrl = getDatabaseUrl();
  const conn = parsePgConnectionEnv(databaseUrl);

  if (resolved.endsWith('.sql')) {
    const psql = resolvePgBinary('psql');
    await execFileAsync(
      psql,
      ['-h', conn.host, '-p', conn.port, '-U', conn.user, '-d', conn.database, '-v', 'ON_ERROR_STOP=1', '-f', resolved],
      { env: conn.env }
    );
    return;
  }

  const pgRestore = resolvePgBinary('pg_restore');
  const args = [
    '-h',
    conn.host,
    '-p',
    conn.port,
    '-U',
    conn.user,
    '-d',
    conn.database,
    '--no-owner',
    '--no-privileges',
    ...(options?.clean !== false ? ['--clean', '--if-exists'] : []),
    '--single-transaction',
    resolved,
  ];
  await execFileAsync(pgRestore, args, { env: conn.env });
}
