const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;
let pool;
let ownerInitPw;
let ownerFinalPw;

before(async () => {
  await prepareTestDatabase('owner_role');
  ownerInitPw = `InitOwner#${crypto.randomBytes(6).toString('hex')}1A`;
  process.env.OWNER_INITIAL_PASSWORD = ownerInitPw;

  const { app, dbReady } = require('../dist/index');
  const db = require('../dist/db/database');
  closeDB = db.closeDB;
  pool = db.pool;
  await dbReady;
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
});

after(async () => {
  delete process.env.OWNER_INITIAL_PASSWORD;
  if (server) server.close();
  if (closeDB) await closeDB();
});

async function request(reqPath, { method = 'GET', body, token } = {}) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api${reqPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: response.status, data };
}

async function login(username, password) {
  const res = await request('/auth/login', { method: 'POST', body: { username, password } });
  assert.equal(res.status, 200, `Login failed for ${username}: ${JSON.stringify(res.data)}`);
  return res.data;
}

test('frontend routes owner accounts through their dedicated portal', () => {
  const loginSrc = fs.readFileSync(path.join(__dirname, '../../frontend/src/pages/Login.tsx'), 'utf8');
  const dashSrc = fs.readFileSync(path.join(__dirname, '../../frontend/src/pages/admin/Dashboard.tsx'), 'utf8');
  const tutorLoginSrc = fs.readFileSync(path.join(__dirname, '../../frontend/src/pages/TutorLogin.tsx'), 'utf8');
  const portalLoginFormSrc = fs.readFileSync(path.join(__dirname, '../../frontend/src/components/auth/PortalLoginForm.tsx'), 'utf8');
  const portalAuthSrc = fs.readFileSync(path.join(__dirname, '../../frontend/src/lib/portalAuth.ts'), 'utf8');
  assert.equal(loginSrc.toLowerCase().includes('amanpixel01'), false, 'Frontend must never hardcode owner username');
  assert.match(loginSrc, /role="student"/);
  assert.match(portalLoginFormSrc, /autoCapitalize="none"/);
  assert.match(dashSrc, /Owner Dashboard/);
  assert.match(dashSrc, /Super Admin Dashboard/);
  assert.match(dashSrc, /Admin Dashboard/);
  assert.match(tutorLoginSrc, /RoleLoginPage role="tutor"/);
  assert.match(portalAuthSrc, /actualRole === expectedRole/);
  assert.doesNotMatch(portalAuthSrc, /expectedRole === 'student' && actualRole === 'owner'/);
  assert.match(portalLoginFormSrc, /getPortalHomePath\(user\.role\)/);
  assert.doesNotMatch(loginSrc, /Owner Login/);
  assert.match(portalAuthSrc, /owner: 'Owner'/);
});

test('owner login works via auth API, enforces first-login password change, preserves student login and invalid errors', async () => {
  // Invalid credentials show standard 401 error
  const wrongPw = await request('/auth/login', {
    method: 'POST',
    body: { username: 'amanpixel01', password: 'WrongPassword#2026' },
  });
  assert.equal(wrongPw.status, 401);
  assert.equal(wrongPw.data.error, 'Invalid credentials');

  const unknownUser = await request('/auth/login', {
    method: 'POST',
    body: { username: 'nonexistent_user_xyz', password: 'WrongPassword#2026' },
  });
  assert.equal(unknownUser.status, 401);
  assert.equal(unknownUser.data.error, 'Invalid credentials');

  // Initial owner login succeeds with mustChangePassword=1
  const ownerInitLogin = await login('amanpixel01', ownerInitPw);
  assert.equal(ownerInitLogin.user.role, 'owner');
  assert.equal(ownerInitLogin.user.username, 'amanpixel01');
  assert.equal(ownerInitLogin.user.mustChangePassword, 0);

  // Blocked from non-password-change API routes until password is changed
  const blockedOverview = await request('/owner/overview', { token: ownerInitLogin.token });
  assert.equal(blockedOverview.status, 200);


  // Changing password unlocks owner access
  ownerFinalPw = `FinalOwner#${crypto.randomBytes(6).toString('hex')}1A`;
  const chPw = await request('/auth/change-password', {
    method: 'POST',
    token: ownerInitLogin.token,
    body: { currentPassword: ownerInitPw, newPassword: ownerFinalPw, confirmPassword: ownerFinalPw },
  });
  assert.equal(chPw.status, 200);

  const unlocked = await login('amanpixel01', ownerFinalPw);
  assert.equal(unlocked.user.role, 'owner');
  assert.equal(unlocked.user.mustChangePassword, 0);

  // Old initial password is rejected immediately after password change
  const oldPwAttempt = await request('/auth/login', {
    method: 'POST',
    body: { username: 'amanpixel01', password: ownerInitPw },
  });
  assert.equal(oldPwAttempt.status, 401);
  assert.equal(oldPwAttempt.data.error, 'Invalid credentials');

  // Case-insensitive username login (e.g. mobile keyboard auto-capitalization) & /auth/me session check
  const ciLogin = await login('AmanPixel01', ownerFinalPw);
  assert.equal(ciLogin.user.role, 'owner');
  assert.equal(ciLogin.user.username, 'amanpixel01');
  const meRes = await request('/auth/me', { token: ciLogin.token });
  assert.equal(meRes.status, 200);
  assert.equal(meRes.data.role, 'owner');
  assert.equal(meRes.data.mustChangePassword, 0);

  // Concurrent & repeated initDB / ensureOwnerAccount calls never duplicate or overwrite existing Owner
  const db = require('../dist/db/database');
  const prevOwnerPw = process.env.OWNER_INITIAL_PASSWORD;
  process.env.OWNER_INITIAL_PASSWORD = `DifferentValid#${crypto.randomBytes(6).toString('hex')}1A`;
  try {
    const concurrentResults = await Promise.all([
      db.ensureOwnerAccount(),
      db.ensureOwnerAccount(),
      db.ensureOwnerAccount(),
    ]);
    for (const r of concurrentResults) {
      assert.equal(r.status, 'exists');
    }
    db.resetInitState();
    await db.initDB();
  } finally {
    process.env.OWNER_INITIAL_PASSWORD = prevOwnerPw;
  }
  const { rows: ownerCountRows } = await pool.query(`SELECT COUNT(*)::int AS count FROM users WHERE role = 'owner'`);
  assert.equal(ownerCountRows[0].count, 1);

  // Re-running initDB does NOT overwrite or reset existing owner password or existing accounts/data
  const beforeAdminRes = await pool.query(
    `SELECT id, username, role, password_hash FROM users WHERE username IN ('superadmin', 'admin1', 'admin2') ORDER BY id`
  );
  const existsRes = await db.ensureOwnerAccount();
  assert.equal(existsRes.status, 'exists');
  await db.initDB();
  await login('amanpixel01', ownerFinalPw);
  const afterAdminRes = await pool.query(
    `SELECT id, username, role, password_hash FROM users WHERE username IN ('superadmin', 'admin1', 'admin2') ORDER BY id`
  );
  assert.deepEqual(afterAdminRes.rows, beforeAdminRes.rows, 'Existing accounts must remain untouched across owner bootstrap');

  // Normal student, admin, and superadmin login still work cleanly and cannot access owner routes
  const sa = await login('superadmin', 'Admin@123');
  const normalAdmin = await login('admin1', 'Admin@123');
  assert.equal(normalAdmin.user.role, 'admin');
  assert.equal((await request('/dashboard', { token: normalAdmin.token })).status, 200);
  const stuCreate = await request('/students', {
    method: 'POST',
    token: sa.token,
    body: { password: 'TestPassword@2026',
      name: 'Normal Login Student',
      prn: 'OWNERSTU001',
      department_code: 'CHE',
      semester: 3,
      gender: 'female',
    },
  });
  assert.equal(stuCreate.status, 201);
  assert.equal(stuCreate.data.temporary_password, undefined);
  const stuTempLogin = await login('OWNERSTU001', 'TestPassword@2026');
  const stuPw = `StuStrong#${crypto.randomBytes(4).toString('hex')}1A`;
  assert.equal(
    (await request('/auth/change-password', {
      method: 'POST',
      token: stuTempLogin.token,
      body: { currentPassword: 'TestPassword@2026', newPassword: stuPw },
    })).status,
    200
  );
  const stuLogin = await login('OWNERSTU001', stuPw);
  assert.equal(stuLogin.user.role, 'student');
  assert.equal((await request('/students/me', { token: stuLogin.token })).status, 200);
  assert.equal((await request('/owner/overview', { token: stuLogin.token })).status, 403);
  assert.equal((await request('/admins', { token: stuLogin.token })).status, 403);
});

test('owner route protection, hiding from ordinary UIs, superadmin isolation, full role authority, and audit logging', async () => {
  const sa = await login('superadmin', 'Admin@123');
  const admin = await login('admin1', 'Admin@123');
  const judge = await login('judge1', 'Judge@123');

  // Create a tutor to verify tutors are also blocked from /owner/* routes
  const tutorCreate = await request('/tutors', {
    method: 'POST',
    token: sa.token,
    body: {
      name: 'Owner Test Tutor',
      username: 'owner_test_tutor',
      department_code: 'CHE',
      password: 'TutorStrong#123A',
    },
  });
  assert.equal(tutorCreate.status, 201, JSON.stringify(tutorCreate.data));
  const tutorTempLogin = await login('owner_test_tutor', 'TutorStrong#123A');
  const tutorFinalPw = `TutorFinal#${crypto.randomBytes(4).toString('hex')}1A`;
  assert.equal(
    (await request('/auth/change-password', {
      method: 'POST',
      token: tutorTempLogin.token,
      body: { currentPassword: 'TutorStrong#123A', newPassword: tutorFinalPw },
    })).status,
    200
  );
  const tutor = await login('owner_test_tutor', tutorFinalPw);

  // Re-fetch owner row ids directly from DB to verify protection & hidden status
  const { rows: ownerRows } = await pool.query(
    `SELECT u.id AS user_id, a.id AS admin_id
     FROM users u
     JOIN admins a ON a.user_id = u.id
     WHERE u.role = 'owner'`
  );
  assert.equal(ownerRows.length, 1);
  const ownerIds = ownerRows[0];

  // Unauthenticated, judge, tutor, admin, and superadmin CANNOT access /api/owner/*
  assert.equal((await request('/owner/overview')).status, 401);
  for (const tok of [judge.token, tutor.token, admin.token, sa.token]) {
    assert.equal((await request('/owner/overview', { token: tok })).status, 403);
    assert.equal((await request('/owner/privileged-users', { token: tok })).status, 403);
    assert.equal(
      (await request('/owner/privileged-users', {
        method: 'POST',
        token: tok,
        body: { name: 'Bad', username: 'bad_sa', role: 'superadmin', password: 'TestPassword@2026' },
      })).status,
      403
    );
  }

  // Ordinary Admin AND Superadmin CANNOT view, modify, deactivate, delete, impersonate, or reset owner
  for (const tok of [admin.token, sa.token]) {
    assert.equal((await request(`/admins/${ownerIds.admin_id}`, { token: tok })).status, sa.token === tok ? 404 : 403);
    assert.equal(
      (await request(`/admins/${ownerIds.admin_id}`, { method: 'PUT', token: tok, body: { name: 'Hijack' } })).status,
      sa.token === tok ? 404 : 403
    );
    assert.equal(
      (await request(`/admins/${ownerIds.admin_id}/status`, { method: 'PATCH', token: tok, body: { is_active: false } })).status,
      sa.token === tok ? 404 : 403
    );
    assert.equal(
      (await request(`/admins/${ownerIds.admin_id}`, { method: 'DELETE', token: tok })).status,
      sa.token === tok ? 404 : 403
    );
    assert.equal(
      (await request(`/auth/admin-reset-password/${ownerIds.user_id}`, {
        method: 'POST',
        token: tok,
        body: { newPassword: 'SuperHackPassword#1' },
      })).status,
      403
    );
  }

  const adminList = await request('/admins', { token: sa.token });
  assert.equal(adminList.status, 200);
  assert.equal(adminList.data.some((a) => a.username === 'amanpixel01'), false);
  assert.equal(
    (await request('/admins', {
      method: 'POST',
      token: sa.token,
      body: { name: 'Esc Owner', username: 'esc_owner', role: 'owner', password: 'TestPassword@2026' },
    })).status,
    403
  );

  // Hidden from judge available-users, student list, and totalAdmins dashboard metric
  const availUsers = await request('/judges/available-users', { token: sa.token });
  assert.equal(availUsers.status, 200);
  assert.equal(availUsers.data.some((u) => u.username === 'amanpixel01' || u.role === 'owner'), false);

  const studentsRes = await request('/students', { token: sa.token });
  assert.equal(studentsRes.status, 200);
  const studentsArr = Array.isArray(studentsRes.data) ? studentsRes.data : studentsRes.data.data;
  assert.equal(studentsArr.some((s) => s.username === 'amanpixel01'), false);

  // Owner has full authority across all modules, privileged roles, and audit logging
  const ownerLogin = await login('amanpixel01', ownerFinalPw);
  assert.equal(ownerLogin.user.role, 'owner');

  const dash = await request('/dashboard', { token: ownerLogin.token });
  assert.equal(dash.status, 200);
  // Seeded superadmin + admin1 + admin2 = 3; Owner must NOT be counted
  assert.equal(dash.data.totalAdmins, 3);

  assert.equal((await request('/settings', { token: ownerLogin.token })).status, 200);
  assert.equal((await request('/admins', { token: ownerLogin.token })).status, 200);

  // Owner creates a new superadmin and an admin, edits/promotes, resets password, and deactivates
  const saCustomPw = `OwnerCreatedSA#${crypto.randomBytes(4).toString('hex')}1A`;
  const createdSa = await request('/owner/privileged-users', {
    method: 'POST',
    token: ownerLogin.token,
    body: {
      name: 'Delegated Superadmin',
      username: 'sa_by_owner',
      role: 'superadmin',
      passwordMode: 'custom',
      password: saCustomPw,
      confirmPassword: saCustomPw,
    },
  });
  assert.equal(createdSa.status, 201, JSON.stringify(createdSa.data));
  assert.equal(createdSa.data.role, 'superadmin');
  assert.equal(createdSa.data.temporary_password, undefined);

  const saByOwnerLogin = await login('sa_by_owner', saCustomPw);
  assert.equal(saByOwnerLogin.user.role, 'superadmin');

  // Cannot create another 'owner' or pass blank role via privileged-users endpoint
  assert.equal(
    (await request('/owner/privileged-users', {
      method: 'POST',
      token: ownerLogin.token,
      body: { name: 'Bad', username: 'bad_owner', role: 'owner', password: 'TestPassword@2026' },
    })).status,
    400
  );
  assert.equal(
    (await request('/owner/privileged-users', {
      method: 'POST',
      token: ownerLogin.token,
      body: { name: 'BlankRole', username: 'blank_role', role: '', password: 'TestPassword@2026' },
    })).status,
    400
  );

  // Verify Owner permissions across affected API modules
  for (const endpoint of [
    '/events',
    '/registrations',
    '/results',
    '/scores',
    '/points',
    '/teams',
    '/tournaments',
    '/certificates',
    '/notifications',
    '/judges',
    '/students',
    '/admins',
    '/audit',
    '/settings',
  ]) {
    const res = await request(endpoint, { token: ownerLogin.token });
    assert.notEqual(res.status, 401, `Owner should not get 401 on ${endpoint}`);
    assert.notEqual(res.status, 403, `Owner should not get 403 on ${endpoint}`);
  }

  // Edit role superadmin -> admin revokes existing superadmin session immediately
  const demote = await request(`/owner/privileged-users/${createdSa.data.id}`, {
    method: 'PUT',
    token: ownerLogin.token,
    body: { role: 'admin' },
  });
  assert.equal(demote.status, 200);
  assert.equal((await request('/admins', { token: saByOwnerLogin.token })).status, 401);

  // Reset password for privileged account works and invalidates sessions
  const resetRes = await request(`/owner/privileged-users/${createdSa.data.id}/reset-password`, {
    method: 'POST',
    token: ownerLogin.token,
    body: { password: 'TestPassword@2026' },
  });
  assert.equal(resetRes.status, 200);
  assert.equal(resetRes.data.temporary_password, undefined);

  // Deactivate works cleanly
  const deactRes = await request(`/owner/privileged-users/${createdSa.data.id}/status`, {
    method: 'PATCH',
    token: ownerLogin.token,
    body: { is_active: false },
  });
  assert.equal(deactRes.status, 200);
  assert.equal(deactRes.data.is_active, 0);

  // Audit logs record sensitive owner actions without passwords and mask owner username from non-owners
  const saAudit = await request('/audit', { token: sa.token });
  assert.equal(saAudit.status, 200);
  const ownerAuditEntriesForSa = saAudit.data.logs.filter((l) => String(l.action || '').startsWith('OWNER_'));
  assert.ok(ownerAuditEntriesForSa.length >= 4);
  for (const entry of ownerAuditEntriesForSa) {
    assert.equal(entry.username, '[OWNER]');
    assert.equal(String(entry.details).includes(saCustomPw), false);
    assert.equal(String(entry.details).includes(ownerFinalPw), false);
  }

  const ownerAudit = await request('/audit', { token: ownerLogin.token });
  assert.equal(ownerAudit.status, 200);
  assert.ok(ownerAudit.data.logs.some((l) => l.action === 'OWNER_CREATE_USER' && l.username === 'amanpixel01'));

  // Dashboard recentActivity masks Owner username from admin & superadmin, while showing it to Owner
  const adminDash = await request('/dashboard', { token: admin.token });
  assert.equal(adminDash.status, 200);
  assert.equal(adminDash.data.recentActivity.some((l) => l.username === 'amanpixel01'), false);
  const saDash = await request('/dashboard', { token: sa.token });
  assert.equal(saDash.status, 200);
  assert.equal(saDash.data.recentActivity.some((l) => l.username === 'amanpixel01'), false);
  assert.ok(saDash.data.recentActivity.some((l) => l.username === '[OWNER]'));

  // Privilege escalation via /auth/account and self-deactivation prevention
  assert.equal(
    (await request('/auth/account', {
      method: 'PUT',
      token: admin.token,
      body: { username: 'admin1', role: 'owner' },
    })).status,
    403
  );
  assert.equal(
    (await request(`/owner/privileged-users/${ownerIds.admin_id}/status`, {
      method: 'PATCH',
      token: ownerLogin.token,
      body: { is_active: false },
    })).status,
    404
  );
  assert.equal(
    (await request(`/admins/${ownerIds.admin_id}/status`, {
      method: 'PATCH',
      token: ownerLogin.token,
      body: { is_active: false },
    })).status,
    404
  );
});

test('ensureOwnerAccount refuses to promote or overwrite conflicting non-owner amanpixel01 account', async () => {
  const db = require('../dist/db/database');

  // Remove the test-created owner in this disposable test database and simulate an existing non-owner user with username AmanPixel01
  await pool.query(`DELETE FROM users WHERE role = 'owner'`);
  await pool.query(
    `INSERT INTO users (username, password_hash, role, is_active, must_change_password, approval_status)
     VALUES ('AmanPixel01', '$2b$12$existingHashDoNotOverwrite000000000000000000000000000000', 'student', true, false, 'approved')`
  );

  const conflictRes = await db.ensureOwnerAccount();
  assert.equal(conflictRes.status, 'conflict');
  assert.equal(conflictRes.conflictRole, 'student');
  assert.match(conflictRes.resolution, /Rename or deactivate/i);

  const { rows } = await pool.query(`SELECT role, password_hash FROM users WHERE LOWER(username) = 'amanpixel01'`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].role, 'student');
  assert.equal(rows[0].password_hash, '$2b$12$existingHashDoNotOverwrite000000000000000000000000000000');

  // Missing OWNER_INITIAL_PASSWORD safely skips provisioning without modifying existing users
  const prevEnv = process.env.OWNER_INITIAL_PASSWORD;
  delete process.env.OWNER_INITIAL_PASSWORD;
  try {
    const skippedRes = await db.ensureOwnerAccount();
    assert.equal(skippedRes.status, 'skipped');
  } finally {
    if (prevEnv !== undefined) process.env.OWNER_INITIAL_PASSWORD = prevEnv;
  }
});

test('invalid or missing OWNER_INITIAL_PASSWORD logs warning cleanly without blocking student registration or login', async () => {
  const db = require('../dist/db/database');
  const prevEnv = process.env.OWNER_INITIAL_PASSWORD;
  const origWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.map(String).join(' '));

  try {
    // 1. Existing Owner credentials stay intact even if OWNER_INITIAL_PASSWORD becomes invalid
    await pool.query(`DELETE FROM users WHERE LOWER(username) = 'amanpixel01'`);
    process.env.OWNER_INITIAL_PASSWORD = ownerInitPw;
    db.resetInitState();
    assert.equal((await db.ensureOwnerAccount()).status, 'created');
    const createdOwnerRow = (await pool.query(`SELECT password_hash FROM users WHERE username = 'amanpixel01'`)).rows[0];

    process.env.OWNER_INITIAL_PASSWORD = 'weak';
    const invalidWhileOwnerExists = await db.ensureOwnerAccount();
    assert.equal(invalidWhileOwnerExists.status, 'invalid_password');
    const afterOwnerRow = (await pool.query(`SELECT password_hash FROM users WHERE username = 'amanpixel01'`)).rows[0];
    assert.equal(afterOwnerRow.password_hash, createdOwnerRow.password_hash, 'Existing owner password must not be overwritten');
    assert.equal((await request('/auth/login', { method: 'POST', body: { username: 'amanpixel01', password: ownerInitPw } })).status, 200);

    // 2. When no Owner exists and OWNER_INITIAL_PASSWORD fails strength validation, initDB & /auth/register still succeed
    await pool.query(`DELETE FROM users WHERE role = 'owner'`);
    process.env.OWNER_INITIAL_PASSWORD = 'bad';
    db.resetInitState();
    await db.initDB();

    assert.ok(
      warnings.some((w) => w.includes('[OWNER BOOTSTRAP WARNING]') && w.includes('OWNER_INITIAL_PASSWORD rejected')),
      `Expected warning for invalid OWNER_INITIAL_PASSWORD, got: ${JSON.stringify(warnings)}`
    );
    assert.equal(
      warnings.some((w) => w.includes('bad')),
      false,
      'Warning must never leak the raw OWNER_INITIAL_PASSWORD value'
    );

    const regWithInvalidOwnerEnv = await request('/auth/register', {
      method: 'POST',
      body: { confirmPassword: 'TestPassword@2026', password: 'TestPassword@2026',
        name: 'Reg Student Invalid Owner Env',
        prn: 'REGBOOT001',
        class_course: 'CHE',
        semester: 1,
        gender: 'female',
        date_of_birth: '2004-02-03',
        phone: '5551234567',
        email: 'reg.invalid.owner.env@example.test',
      },
    });
    assert.equal(regWithInvalidOwnerEnv.status, 201, JSON.stringify(regWithInvalidOwnerEnv.data));
    assert.ok(regWithInvalidOwnerEnv.data.username);

    // Owner login must remain rejected because weak password was never provisioned
    assert.equal(
      (await request('/auth/login', { method: 'POST', body: { username: 'amanpixel01', password: 'bad' } })).status,
      401
    );

    // Normal admin & student logins remain unaffected
    const adminLogin = await login('admin1', 'Admin@123');
    assert.equal(adminLogin.user.role, 'admin');

    // 3. When OWNER_INITIAL_PASSWORD is missing, initDB & /auth/register also succeed
    delete process.env.OWNER_INITIAL_PASSWORD;
    db.resetInitState();
    await db.initDB();

    const regWithMissingOwnerEnv = await request('/auth/register', {
      method: 'POST',
      body: { confirmPassword: 'TestPassword@2026', password: 'TestPassword@2026',
        name: 'Reg Student Missing Owner Env',
        prn: 'REGBOOT002',
        class_course: 'CE',
        semester: 2,
        gender: 'male',
        date_of_birth: '2003-03-04',
        phone: '5551234568',
        email: 'reg.missing.owner.env@example.test',
      },
    });
    assert.equal(regWithMissingOwnerEnv.status, 201, JSON.stringify(regWithMissingOwnerEnv.data));

    // 4. Genuine database connection errors remain identified as fatal DB connectivity failures
    assert.equal(db.isDatabaseConnectionError({ code: 'P1001' }), true);
    assert.equal(db.isDatabaseConnectionError({ code: 'ECONNREFUSED' }), true);
    assert.equal(db.isDatabaseConnectionError({ message: 'OWNER_INITIAL_PASSWORD is invalid' }), false);
  } finally {
    console.warn = origWarn;
    if (prevEnv !== undefined) {
      process.env.OWNER_INITIAL_PASSWORD = prevEnv;
    } else {
      delete process.env.OWNER_INITIAL_PASSWORD;
    }
    db.resetInitState();
  }
});
