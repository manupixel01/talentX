const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

function validateTestDatabaseTarget(baseUrl, explicitTestUrl, dbName) {
  const parsed = new URL(baseUrl);
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new Error('Tests require a PostgreSQL URL');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  const database = decodeURIComponent(parsed.pathname.slice(1));
  if (!local && (!explicitTestUrl || !/^sports_arts_test_/i.test(database))) {
    throw new Error('Remote tests require an explicit TEST_DATABASE_URL naming a sports_arts_test_ database');
  }
  if (database.toLowerCase() === dbName.toLowerCase()) {
    throw new Error('Refusing to replace the configured database');
  }
  return parsed;
}

async function prepareTestDatabase(suiteName, { beforeMigration } = {}) {
  const baseUrl =
    process.env.TEST_DATABASE_URL ||
    process.env.DATABASE_URL ||
    'postgresql://postgres:postgres@127.0.0.1:5432/postgres';

  const dbName = `sports_arts_test_${suiteName.replace(/[^a-z0-9_]/gi, '_').toLowerCase()}`;
  const parsed = validateTestDatabaseTarget(baseUrl, Boolean(process.env.TEST_DATABASE_URL), dbName);
  const adminUrl = new URL(parsed.toString());
  adminUrl.pathname = '/postgres';
  adminUrl.search = '';

  const adminPool = new Pool({ connectionString: adminUrl.toString() });
  try {
    await adminPool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [dbName]
    );
    await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}"`);
    await adminPool.query(`CREATE DATABASE "${dbName}"`);
  } finally {
    await adminPool.end();
  }

  const suiteUrl = new URL(parsed.toString());
  suiteUrl.pathname = `/${dbName}`;
  suiteUrl.search = '?schema=public';
  process.env.DATABASE_URL = suiteUrl.toString();
  process.env.JWT_SECRET =
    process.env.JWT_SECRET || 'test-only-secret-that-is-at-least-thirty-two-characters';

  const migrationsRoot = path.join(__dirname, '../../prisma/migrations');
  const migrationDirs = fs
    .readdirSync(migrationsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  const suitePool = new Pool({ connectionString: suiteUrl.toString() });
  try {
    for (const dir of migrationDirs) {
      if (beforeMigration && dir >= beforeMigration) break;
      const migrationPath = path.join(migrationsRoot, dir, 'migration.sql');
      if (fs.existsSync(migrationPath)) {
        const migrationSql = fs.readFileSync(migrationPath, 'utf8');
        await suitePool.query(migrationSql);
      }
    }
  } finally {
    await suitePool.end();
  }

  return suiteUrl.toString();
}

module.exports = { prepareTestDatabase, validateTestDatabaseTarget };
