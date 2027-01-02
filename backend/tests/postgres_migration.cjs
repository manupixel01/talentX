const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;
const tempFiles = [];

after(async () => {
  if (server) server.close();
  if (closeDB) await closeDB();
  for (const f of tempFiles) {
    try {
      fs.rmSync(f, { recursive: true, force: true });
    } catch { /* ignore */ }
  }
});

test('duplicate PRN prevention, department management, concurrent users, SQLite->Postgres migration, and backup/restore', async () => {
  await prepareTestDatabase('pg_migration');
  const { app, dbReady } = require('../dist/index');
  const {
    pool,
    prisma,
    createDatabaseBackup,
    verifyBackupIntegrity,
    restoreDatabaseBackup,
    closeDB: close,
  } = require('../dist/db/database');
  const { migrateSqliteToPostgres } = require('../dist/scripts/migrate_sqlite_to_postgres');
  closeDB = close;

  await dbReady;
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });

  async function request(reqPath, method = 'GET', body, token) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${reqPath}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  }

  async function login(username, password) {
    const r = await request('/auth/login', 'POST', { username, password });
    assert.equal(r.status, 200, `Login failed for ${username}: ${JSON.stringify(r.data)}`);
    return r.data.token;
  }

  const admin = await login('admin1', 'Admin@123');
  const sa = await login('superadmin', 'Admin@123');

  // 1. Department management
  const deptListBefore = await request('/tutors/departments', 'GET', undefined, admin);
  assert.equal(deptListBefore.status, 200);
  assert.ok(deptListBefore.data.length >= 6);

  const newDeptRes = await request('/tutors/departments', 'POST', { code: 'TSTAI', name: 'TEST ARTIFICIAL INTELLIGENCE' }, admin);
  assert.equal(newDeptRes.status, 201);
  assert.equal(newDeptRes.data.code, 'TSTAI');
  assert.equal((await request('/tutors/departments', 'POST', { code: 'TSTAI', name: 'DUPLICATE' }, admin)).status, 409);

  // 2. Duplicate PRN prevention
  const createS1 = await request('/students', 'POST', { password: 'TestPassword@2026',
    name: 'PRN GUARD ONE',
    prn: 'PRNGUARD01',
    class_course: 'TSTAI',
    semester: 1,
    gender: 'male',
  }, admin);
  assert.equal(createS1.status, 201);
  // A new department gets the next free block of chest numbers, and it can be edited.
  assert.equal(createS1.data.chest_number, 'TSTAIS1701');
  const ranges = (await request('/settings/chest-ranges', 'GET', undefined, admin)).data;
  const newRange = ranges.find((r) => r.department_code === 'TSTAI');
  assert.deepEqual([newRange.start_number, newRange.end_number], [701, 800]);
  newRange.end_number = 900;
  assert.equal((await request('/settings/chest-ranges', 'PUT', { ranges }, admin)).status, 200);
  const moreDepts = await Promise.all(['TSTB', 'TSTC'].map((code) =>
    request('/tutors/departments', 'POST', { code, name: `TEST ${code}` }, admin)));
  assert.deepEqual(moreDepts.map((r) => r.status), [201, 201]);
  const starts = (await request('/settings/chest-ranges', 'GET', undefined, admin)).data
    .filter((r) => ['TSTB', 'TSTC'].includes(r.department_code)).map((r) => r.start_number).sort((a, b) => a - b);
  assert.deepEqual(starts, [901, 1001]);

  const dupCreate = await request('/students', 'POST', { password: 'TestPassword@2026',
    name: 'PRN GUARD DUP',
    prn: 'PRNGUARD01',
    class_course: 'TSTAI',
    semester: 1,
  }, admin);
  assert.equal(dupCreate.status, 409);

  const dupReg = await request('/auth/register', 'POST', { confirmPassword: 'TestPassword@2026', password: 'TestPassword@2026',
    name: 'Self Reg Dup',
    prn: 'prnguard01',
    semester: 1,
    class_course: 'TSTAI',
    gender: 'female',
    date_of_birth: '2004-02-03',
    phone: '5551234567',
    email: 'self.reg.dup@example.test',
  });
  assert.equal(dupReg.status, 409);

  // 3. Concurrent users creating students & registering simultaneously (no sequence/chest collision)
  const concurrentAdminCreates = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      request('/students', 'POST', { password: 'TestPassword@2026',
        name: `CONCURRENT USER ${i + 1}`,
        prn: `PRNCONC${100 + i}`,
        class_course: 'CHE',
        semester: 2,
        gender: i % 2 === 0 ? 'male' : 'female',
      }, admin)
    )
  );
  for (const r of concurrentAdminCreates) {
    assert.equal(r.status, 201, `Concurrent creation failed: ${JSON.stringify(r.data)}`);
  }
  const chestSet = new Set(concurrentAdminCreates.map((r) => r.data.chest_number));
  assert.equal(chestSet.size, 8, 'Concurrent chest number generation must yield 8 unique chest numbers');

  const concurrentLogins = await Promise.all([
    login('admin1', 'Admin@123'),
    login('superadmin', 'Admin@123'),
    login('judge1', 'Judge@123'),
    login(concurrentAdminCreates[0].data.username, 'TestPassword@2026'),
    login(concurrentAdminCreates[1].data.username, 'TestPassword@2026'),
  ]);
  assert.equal(concurrentLogins.length, 5);

  // 4. Backup and Restore Integrity Test (pg_dump + pg_restore --list + pg_restore)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arts-sports-pg-'));
  tempFiles.push(tmpDir);
  const backupFile = path.join(tmpDir, 'test_backup.dump');

  const bkpRes = await request('/settings/backup', 'POST', {}, sa);
  assert.equal(bkpRes.status, 201, `Backup endpoint failed: ${JSON.stringify(bkpRes.data)}`);
  tempFiles.push(path.join(__dirname, '../data/backups', bkpRes.data.filename));

  await createDatabaseBackup(backupFile);
  const check = await verifyBackupIntegrity(backupFile);
  assert.equal(check.valid, true);
  assert.ok(check.entryCount > 0);

  // Mutate a setting, then restore from backup and verify original value comes back
  await prisma.systemSetting.update({
    where: { key: 'institution_name' },
    data: { value: 'TEMPORARY MUTATED ACADEMY' },
  });
  await restoreDatabaseBackup(backupFile, { clean: true });
  const restoredSetting = await prisma.systemSetting.findUnique({ where: { key: 'institution_name' } });
  assert.equal(restoredSetting.value, 'Springfield Academy');

  // 5. SQLite-to-PostgreSQL Data Migration Test
  const sqliteFile = path.join(tmpDir, 'legacy_source.db');
  const sqlite = new Database(sqliteFile);
  sqlite.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, email TEXT UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL, is_active INTEGER DEFAULT 1, must_change_password INTEGER DEFAULT 0, approval_status TEXT DEFAULT 'approved', created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, description TEXT, color TEXT DEFAULT '#8B5CF6', icon TEXT DEFAULT 'star', is_active INTEGER DEFAULT 1, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE admins (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER UNIQUE NOT NULL, name TEXT NOT NULL, email TEXT, phone TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE tutors (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER UNIQUE NOT NULL, name TEXT NOT NULL, email TEXT, phone TEXT, department_code TEXT NOT NULL, department_name TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE students (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER UNIQUE NOT NULL, student_id TEXT UNIQUE NOT NULL, prn TEXT UNIQUE NOT NULL, admission_number TEXT UNIQUE, name TEXT NOT NULL, department_code TEXT, department_name TEXT, branch_code TEXT, branch_name TEXT, class_course TEXT, division TEXT, semester INTEGER DEFAULT 1, gender TEXT, date_of_birth DATE, phone TEXT, email TEXT, chest_number TEXT UNIQUE, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE chest_number_sequences (department_code TEXT NOT NULL, semester INTEGER NOT NULL, last_sequence INTEGER DEFAULT 0, PRIMARY KEY (department_code, semester));
    CREATE TABLE judges (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER UNIQUE NOT NULL, name TEXT NOT NULL, email TEXT, phone TEXT, is_active INTEGER DEFAULT 1, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, category_id INTEGER NOT NULL, date DATE, time TEXT, venue TEXT, max_participants INTEGER DEFAULT 50, group_size INTEGER DEFAULT 1, status TEXT DEFAULT 'upcoming', allowed_semesters TEXT, allowed_departments TEXT, academic_year TEXT, registration_deadline DATE, results_finalized INTEGER DEFAULT 0, first_place_points INTEGER DEFAULT 5, second_place_points INTEGER DEFAULT 3, third_place_points INTEGER DEFAULT 1, participation_points INTEGER DEFAULT 0, created_by INTEGER, is_active INTEGER DEFAULT 1, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE judge_assignments (id INTEGER PRIMARY KEY AUTOINCREMENT, judge_id INTEGER NOT NULL, event_id INTEGER NOT NULL, assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE event_registrations (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL, event_id INTEGER NOT NULL, group_reg_id INTEGER, registered_at DATETIME DEFAULT CURRENT_TIMESTAMP, status TEXT DEFAULT 'registered', approval_status TEXT DEFAULT 'approved');
    CREATE TABLE scores (id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER NOT NULL, student_id INTEGER NOT NULL, judge_id INTEGER NOT NULL, score REAL, remarks TEXT, submitted INTEGER DEFAULT 0, submitted_at DATETIME, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE results (id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER NOT NULL, student_id INTEGER NOT NULL, final_score REAL DEFAULT 0, position INTEGER, points_awarded INTEGER DEFAULT 0, finalized INTEGER DEFAULT 0, finalized_at DATETIME, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE certificates (id INTEGER PRIMARY KEY AUTOINCREMENT, cert_id TEXT UNIQUE NOT NULL, verification_code TEXT, status TEXT DEFAULT 'valid', student_id INTEGER NOT NULL, event_id INTEGER NOT NULL, cert_type TEXT NOT NULL, issued_by INTEGER NOT NULL, issued_at DATETIME DEFAULT CURRENT_TIMESTAMP, is_printed INTEGER DEFAULT 0, revoked_at DATETIME, revoked_by INTEGER, revoke_reason TEXT);
    CREATE TABLE sports_teams (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, sport TEXT NOT NULL, department_code TEXT NOT NULL, department_name TEXT NOT NULL, captain_student_id INTEGER NOT NULL, max_members INTEGER DEFAULT 15, allow_member_leave INTEGER DEFAULT 1, status TEXT DEFAULT 'active', created_by INTEGER, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE sports_team_members (id INTEGER PRIMARY KEY AUTOINCREMENT, team_id INTEGER NOT NULL, student_id INTEGER NOT NULL, role TEXT DEFAULT 'member', status TEXT DEFAULT 'pending', invited_by INTEGER, invited_at DATETIME DEFAULT CURRENT_TIMESTAMP, responded_at DATETIME);
    CREATE TABLE audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, action TEXT NOT NULL, entity_type TEXT, entity_id TEXT, details TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE system_settings (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT UNIQUE NOT NULL, value TEXT, updated_by INTEGER, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP);

    INSERT INTO users (id, username, email, password_hash, role, is_active) VALUES
      (10, 'legacy_admin', 'adm@test.edu', '$2a$10$abcdefghijklmnopqrstuv', 'admin', 1),
      (20, 'legacy_judge', 'j@test.edu', '$2a$10$abcdefghijklmnopqrstuv', 'judge', 1),
      (30, 'legacy_stu1', 's1@test.edu', '$2a$10$abcdefghijklmnopqrstuv', 'student', 1),
      (31, 'legacy_stu2', 's2@test.edu', '$2a$10$abcdefghijklmnopqrstuv', 'student', 1);
    INSERT INTO admins (id, user_id, name) VALUES (5, 10, 'Legacy Admin');
    INSERT INTO judges (id, user_id, name, email, phone) VALUES (6, 20, 'Legacy Judge', 'j@test.edu', '9999999999');
    INSERT INTO students (id, user_id, student_id, prn, name, department_code, department_name, semester, gender, date_of_birth, chest_number) VALUES
      (100, 30, 'STU100', 'LEGPRN100', 'LEGACY STUDENT 1', 'CHE', 'COMPUTER HARDWARE ENGEENING', 1, 'male', '2005-05-12', 'CHES10001'),
      (101, 31, 'STU101', 'LEGPRN101', 'LEGACY STUDENT 2', 'ELE', 'ELECTRICAL ENGINEERING', 1, 'female', '2005-08-22', 'CHES10002');
    INSERT INTO chest_number_sequences (department_code, semester, last_sequence) VALUES ('CHE', 1, 2);
    INSERT INTO categories (id, name, color, icon) VALUES (1, 'Arts', '#8B5CF6', 'palette'), (2, 'Sports', '#10B981', 'trophy');
    INSERT INTO events (id, name, category_id, date, time, venue, results_finalized, status, created_by) VALUES
      (50, 'Legacy Poetry', 1, '2026-10-01', '10:00', 'Hall A', 1, 'completed', 10);
    INSERT INTO judge_assignments (id, judge_id, event_id) VALUES (70, 6, 50);
    INSERT INTO event_registrations (id, student_id, event_id, status, approval_status) VALUES (80, 100, 50, 'confirmed', 'approved');
    INSERT INTO scores (id, event_id, student_id, judge_id, score, submitted) VALUES (90, 50, 100, 6, 92.5, 1);
    INSERT INTO results (id, event_id, student_id, final_score, position, points_awarded, finalized) VALUES (95, 50, 100, 92.5, 1, 5, 1);
    INSERT INTO certificates (id, cert_id, verification_code, status, student_id, event_id, cert_type, issued_by) VALUES
      (110, 'CERT-2026-LEG001', 'VER-2026-LEG001', 'valid', 100, 50, 'first', 10);
    INSERT INTO sports_teams (id, name, sport, department_code, department_name, captain_student_id, created_by) VALUES
      (200, 'Legacy Strikers', 'Football', 'CHE', 'COMPUTER HARDWARE ENGEENING', 100, 10);
    INSERT INTO sports_team_members (id, team_id, student_id, role, status, invited_by) VALUES
      (210, 200, 100, 'captain', 'accepted', 10),
      (211, 200, 101, 'member', 'pending', 10);
    INSERT INTO audit_logs (id, user_id, action, entity_type, entity_id, details) VALUES
      (300, 10, 'CREATE', 'events', '50', 'Legacy event created');
    INSERT INTO system_settings (id, key, value, updated_by) VALUES
      (1, 'institution_name', 'Legacy College', 10);
  `);
  sqlite.close();
  const originalSqliteStat = fs.statSync(sqliteFile);

  const report = await migrateSqliteToPostgres(sqliteFile, { clearExistingPostgresData: true });
  assert.equal(report.verified, true);
  // The official departments keep their ranges; departments that were cleared lose theirs.
  assert.deepEqual((await prisma.chestNumberRange.findMany({ orderBy: { start_number: 'asc' } })).map((r) => r.department_code),
    ['CHE', 'ME', 'CE', 'EE', 'EL', 'IE']);

  // Ensure original SQLite database was neither deleted nor altered
  assert.equal(fs.existsSync(sqliteFile), true);
  assert.equal(fs.statSync(sqliteFile).size, originalSqliteStat.size);

  // Verify preserved IDs and relationships in PostgreSQL
  const migratedStudent = await prisma.student.findUnique({ where: { id: 100 } });
  assert.equal(migratedStudent.prn, 'LEGPRN100');
  assert.equal(migratedStudent.user_id, 30);
  const renamed = await prisma.student.findUnique({ where: { id: 101 } });
  assert.equal(renamed.department_code, 'EE', 'old department codes are renamed on import');

  const migratedCert = await prisma.certificate.findUnique({ where: { id: 110 } });
  assert.equal(migratedCert.cert_id, 'CERT-2026-LEG001');
  assert.equal(migratedCert.student_id, 100);

  const migratedTeam = await prisma.sportsTeam.findUnique({ where: { id: 200 }, include: { members: true } });
  assert.equal(migratedTeam.name, 'Legacy Strikers');
  assert.equal(migratedTeam.members.length, 2);

  // Verify SERIAL sequences were advanced so new inserts succeed without PK collision
  const nextUser = await prisma.user.create({
    data: { username: 'post_migration_user', password_hash: 'x', role: 'student' },
  });
  assert.ok(nextUser.id > 31, `Expected new user ID > 31, got ${nextUser.id}`);

  // 6. Security verification: frontend must never reference DB credentials or connection strings
  const frontendSrc = path.join(__dirname, '../../frontend/src');
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
        const content = fs.readFileSync(full, 'utf8');
        assert.ok(!content.includes('DATABASE_URL'), `Frontend must not reference DATABASE_URL (${full})`);
        assert.ok(!content.includes('PGPASSWORD'), `Frontend must not reference PGPASSWORD (${full})`);
        assert.ok(!/postgresql:\/\//i.test(content), `Frontend must not contain postgresql:// URLs (${full})`);
      }
    }
  };
  walk(frontendSrc);
});
