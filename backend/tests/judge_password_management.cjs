const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;
let pool;

before(async () => {
  await prepareTestDatabase('judge_password_management');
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

function assertNoSecretsInPayload(payload, forbiddenPasswords = []) {
  const serialized = JSON.stringify(payload);
  assert.equal(serialized.includes('password_hash'), false, `Response exposed password_hash: ${serialized}`);
  assert.equal(serialized.includes('temporary_password'), false, `Response exposed temporary_password: ${serialized}`);
  assert.equal(serialized.includes('$2b$'), false, `Response exposed bcrypt hash: ${serialized}`);
  assert.equal(serialized.includes('$2a$'), false, `Response exposed bcrypt hash: ${serialized}`);
  for (const pw of forbiddenPasswords) {
    assert.equal(serialized.includes(pw), false, `Response leaked plain-text password: ${serialized}`);
  }
}

test('admin-controlled judge password creation, strength validation, hashing, login, and audit log', async () => {
  const admin = await login('admin1', 'Admin@123');
  const superadmin = await login('superadmin', 'Admin@123');

  // Missing or weak passwords must be rejected on creation
  const invalidPasswords = [
    undefined,
    '',
    'Short@123',
    'alllowercase12',
    'ALLUPPERCASE12',
    'NoDigitsHereAtAll',
    '123456789012',
    'A'.repeat(73),
  ];

  for (const badPassword of invalidPasswords) {
    const res = await request('/judges', {
      method: 'POST',
      token: admin.token,
      body: {
        name: 'Bad Pw Judge',
        username: `bad_pw_judge_${Math.random().toString(36).slice(2, 8)}`,
        ...(badPassword !== undefined ? { password: badPassword } : {}),
      },
    });
    assert.equal(res.status, 400, `Expected 400 for password=${String(badPassword)}, got ${res.status}`);
  }

  // Valid admin-created judge account
  const initPw = 'JudgeInitial@2026';
  const createRes = await request('/judges', {
    method: 'POST',
    token: admin.token,
    body: {
      name: 'Controlled Judge One',
      username: 'ctrl_judge_1',
      email: 'ctrl_judge_1@test.local',
      phone: '9876543210',
      password: initPw,
    },
  });
  assert.equal(createRes.status, 201, JSON.stringify(createRes.data));
  assert.ok(createRes.data.id);
  assert.ok(createRes.data.user_id);
  assertNoSecretsInPayload(createRes.data, [initPw]);

  // Superadmin can also create judge with initial password
  const saInitPw = 'SuperSetJudge@2026';
  const saCreateRes = await request('/judges', {
    method: 'POST',
    token: superadmin.token,
    body: {
      name: 'Superadmin Judge Two',
      username: 'ctrl_judge_2',
      email: 'ctrl_judge_2@test.local',
      phone: '9876543211',
      password: saInitPw,
    },
  });
  assert.equal(saCreateRes.status, 201, JSON.stringify(saCreateRes.data));
  assertNoSecretsInPayload(saCreateRes.data, [saInitPw]);

  // Verify database stores bcrypt hash (never plaintext) and must_change_password = false
  const { rows: userRows } = await pool.query(
    'SELECT password_hash, must_change_password, role FROM users WHERE id = $1',
    [createRes.data.user_id]
  );
  assert.equal(userRows.length, 1);
  assert.equal(userRows[0].role, 'judge');
  assert.equal(userRows[0].must_change_password, false);
  assert.notEqual(userRows[0].password_hash, initPw);
  assert.match(userRows[0].password_hash, /^\$2[aby]\$12\$/);
  assert.equal(await bcrypt.compare(initPw, userRows[0].password_hash), true);

  // Judge lists & details never expose password hashes
  const listRes = await request('/judges', { token: admin.token });
  assert.equal(listRes.status, 200);
  assertNoSecretsInPayload(listRes.data, [initPw, saInitPw]);
  const detailRes = await request(`/judges/${createRes.data.id}`, { token: admin.token });
  assert.equal(detailRes.status, 200);
  assertNoSecretsInPayload(detailRes.data, [initPw]);

  // Judge logs in directly using the admin-created username and password
  const wrongLogin = await request('/auth/login', {
    method: 'POST',
    body: { username: 'ctrl_judge_1', password: 'WrongPassword@1' },
  });
  assert.equal(wrongLogin.status, 401);

  const judgeLogin = await login('ctrl_judge_1', initPw);
  assert.equal(judgeLogin.user.role, 'judge');
  assert.equal(judgeLogin.user.mustChangePassword, 0);

  // Judge profile is immediately accessible with admin-created password
  const profileRes = await request('/judges/my/profile', { token: judgeLogin.token });
  assert.equal(profileRes.status, 200, JSON.stringify(profileRes.data));
  assertNoSecretsInPayload(profileRes.data, [initPw]);

  // Audit log recorded creation without plaintext password
  const { rows: auditCreateRows } = await pool.query(
    "SELECT action, entity_type, entity_id, details FROM audit_logs WHERE action = 'CREATE' AND entity_type = 'judges' AND entity_id = $1",
    [String(createRes.data.id)]
  );
  assert.ok(auditCreateRows.length >= 1, 'Expected judge creation audit log entry');
  assert.equal(auditCreateRows[0].details.includes(initPw), false);
});

test('admin/superadmin password reset preserves assignments, invalidates old sessions, and enforces strength & audit logging', async () => {
  const admin = await login('admin1', 'Admin@123');
  const superadmin = await login('superadmin', 'Admin@123');

  const initPw = 'AssignJudgeInit@2026';
  const createRes = await request('/judges', {
    method: 'POST',
    token: admin.token,
    body: {
      name: 'Assigned Judge',
      username: 'assigned_pw_judge',
      email: 'assigned_pw_judge@test.local',
      phone: '9876500001',
      password: initPw,
    },
  });
  assert.equal(createRes.status, 201);
  const judgeId = createRes.data.id;
  const judgeUserId = createRes.data.user_id;

  // Create an event and assign the judge to it
  const { rows: cats } = await pool.query("SELECT id FROM categories WHERE name = 'Arts' LIMIT 1");
  const evRes = await request('/events', {
    method: 'POST',
    token: admin.token,
    body: { name: 'Judge PW Reset Test Event', category_id: cats[0].id, max_participants: 20 },
  });
  assert.equal(evRes.status, 201);
  const eventId = evRes.data.id;

  const assignRes = await request(`/judges/${judgeId}/assignments`, {
    method: 'POST',
    token: admin.token,
    body: { eventIds: [eventId] },
  });
  assert.equal(assignRes.status, 200);

  // Judge logs in and verifies event assignment
  const oldSession = await login('assigned_pw_judge', initPw);
  const myEventsBefore = await request('/judges/my/events', { token: oldSession.token });
  assert.equal(myEventsBefore.status, 200);
  assert.ok(myEventsBefore.data.some((e) => e.id === eventId));

  // Weak passwords must fail reset
  for (const bad of ['', 'short', 'nouppercase123', 'NOLOWERCASE123', 'NoDigitsAtAllHere']) {
    const badReset = await request(`/judges/${judgeId}/reset-password`, {
      method: 'POST',
      token: admin.token,
      body: { password: bad },
    });
    assert.equal(badReset.status, 400, `Expected 400 on reset with invalid password: ${bad}`);
  }

  // Non-existent judge ID returns 404
  const missingReset = await request('/judges/999999/reset-password', {
    method: 'POST',
    token: admin.token,
    body: { password: 'ValidNewJudge@2026' },
  });
  assert.equal(missingReset.status, 404);

  // Admin resets judge password via POST /:id/reset-password
  const resetPw1 = 'ResetJudgePass1@2026';
  const resetRes1 = await request(`/judges/${judgeId}/reset-password`, {
    method: 'POST',
    token: admin.token,
    body: { password: resetPw1 },
  });
  assert.equal(resetRes1.status, 200, JSON.stringify(resetRes1.data));
  assertNoSecretsInPayload(resetRes1.data, [resetPw1, initPw]);

  // Old session token is invalidated immediately
  const staleProfileTry = await request('/judges/my/profile', { token: oldSession.token });
  assert.equal(staleProfileTry.status, 401);

  // Old password no longer works
  const oldPwTry = await request('/auth/login', {
    method: 'POST',
    body: { username: 'assigned_pw_judge', password: initPw },
  });
  assert.equal(oldPwTry.status, 401);

  // Login with new password works and preserves assignments & scoring permissions
  const sessionAfterAdminReset = await login('assigned_pw_judge', resetPw1);
  assert.equal(sessionAfterAdminReset.user.mustChangePassword, 0);
  const myEventsAfter1 = await request('/judges/my/events', { token: sessionAfterAdminReset.token });
  assert.equal(myEventsAfter1.status, 200);
  assert.ok(myEventsAfter1.data.some((e) => e.id === eventId), 'Judge event assignment must survive password reset');

  // Superadmin changes judge password via PUT /:id/password
  const resetPw2 = 'SuperResetJudge2@2026';
  const resetRes2 = await request(`/judges/${judgeId}/password`, {
    method: 'PUT',
    token: superadmin.token,
    body: { password: resetPw2 },
  });
  assert.equal(resetRes2.status, 200, JSON.stringify(resetRes2.data));
  assertNoSecretsInPayload(resetRes2.data, [resetPw2, resetPw1]);

  // Previous session invalidated; new login succeeds and event assignment + scoring check still authorized
  assert.equal((await request('/judges/my/events', { token: sessionAfterAdminReset.token })).status, 401);
  const sessionAfterSaReset = await login('assigned_pw_judge', resetPw2);
  const myEventsAfter2 = await request('/judges/my/events', { token: sessionAfterSaReset.token });
  assert.equal(myEventsAfter2.status, 200);
  assert.ok(myEventsAfter2.data.some((e) => e.id === eventId));
  const scoresCheck = await request(`/scores/event/${eventId}`, { token: sessionAfterSaReset.token });
  assert.equal(scoresCheck.status, 200);

  // /auth/admin-reset-password/:userId on a judge account also requires newPassword & hides secrets
  const authMissingRes = await request(`/auth/admin-reset-password/${judgeUserId}`, {
    method: 'POST',
    token: admin.token,
    body: {},
  });
  assert.equal(authMissingRes.status, 400);
  const resetPw3 = 'AuthRouteReset3@2026';
  const authResetRes = await request(`/auth/admin-reset-password/${judgeUserId}`, {
    method: 'POST',
    token: admin.token,
    body: { newPassword: resetPw3 },
  });
  assert.equal(authResetRes.status, 200);
  assertNoSecretsInPayload(authResetRes.data, [resetPw3]);
  const sessionAfterAuthReset = await login('assigned_pw_judge', resetPw3);
  assert.equal((await request('/judges/my/events', { token: sessionAfterAuthReset.token })).status, 200);

  // Audit logs contain password reset entries without leaking plaintext passwords
  const { rows: resetAuditRows } = await pool.query(
    "SELECT action, entity_type, entity_id, details FROM audit_logs WHERE action = 'RESET_JUDGE_PASSWORD' AND entity_type = 'judges' AND entity_id = $1",
    [String(judgeId)]
  );
  assert.equal(resetAuditRows.length, 2, 'Expected 2 RESET_JUDGE_PASSWORD audit entries');
  for (const row of resetAuditRows) {
    assert.equal(row.details.includes(resetPw1), false);
    assert.equal(row.details.includes(resetPw2), false);
  }
});

test('unauthorized users (judge, tutor, student, unauthenticated) cannot access admin judge/account management endpoints', async () => {
  const admin = await login('admin1', 'Admin@123');
  const judgeAuth = await login('judge1', 'Judge@123');

  // Create a tutor and student
  const tutorRes = await request('/tutors', {
    method: 'POST',
    token: admin.token,
    body: { name: 'Unauth Test Tutor', username: 'unauth_pw_tutor', department_code: 'CHE', password: 'TutorInit@2026' },
  });
  assert.equal(tutorRes.status, 201);
  const tutorTemp = await login('unauth_pw_tutor', tutorRes.data.temporary_password);
  assert.equal((await request('/auth/change-password', {
    method: 'POST',
    token: tutorTemp.token,
    body: { currentPassword: tutorRes.data.temporary_password, newPassword: 'TutorFinal@2026' },
  })).status, 200);
  const tutorAuth = await login('unauth_pw_tutor', 'TutorFinal@2026');

  const stuRes = await request('/students', {
    method: 'POST',
    token: tutorAuth.token,
    body: { name: 'Unauth Test Student', prn: 'UNAUTHJ01', admission_number: 'UNAUTHJ01', class_course: 'CHE', semester: 1 },
  });
  assert.equal(stuRes.status, 201);
  assert.equal(stuRes.data.temporary_password, undefined);
  const stuTemp = await login('UNAUTHJ01', '123');
  assert.equal((await request('/auth/change-password', {
    method: 'POST',
    token: stuTemp.token,
    body: { currentPassword: '123', newPassword: 'StudentFinal@2026' },
  })).status, 200);
  const stuAuth = await login('UNAUTHJ01', 'StudentFinal@2026');

  const targetJudgeRes = await request('/judges', {
    method: 'POST',
    token: admin.token,
    body: { name: 'Target Judge', username: 'target_pw_judge', password: 'TargetJudge@2026' },
  });
  assert.equal(targetJudgeRes.status, 201);

  const adminOnlyCalls = [
    ['GET', '/judges'],
    ['GET', '/judges/available-users'],
    ['GET', `/judges/${targetJudgeRes.data.id}`],
    ['POST', '/judges', { name: 'Blocked Judge', username: 'blocked_judge_1', password: 'BlockedJudge@2026' }],
    ['PUT', `/judges/${targetJudgeRes.data.id}`, { name: 'Hijacked Name' }],
    ['DELETE', `/judges/${targetJudgeRes.data.id}`],
    ['POST', `/judges/${targetJudgeRes.data.id}/assignments`, { eventIds: [] }],
    ['POST', `/judges/${targetJudgeRes.data.id}/reset-password`, { password: 'HijackedPassword@1' }],
    ['PUT', `/judges/${targetJudgeRes.data.id}/password`, { password: 'HijackedPassword@1' }],
    ['GET', '/admins'],
    ['POST', '/admins', { name: 'Evil Admin', username: 'evil_admin', password: 'EvilAdmin@2026' }],
    ['GET', '/tutors'],
    ['POST', '/tutors', { name: 'Evil Tutor', username: 'evil_tutor', department_code: 'CHE' }],
    ['POST', `/auth/admin-reset-password/${targetJudgeRes.data.user_id}`, { newPassword: 'HijackedPassword@1' }],
  ];

  // Unauthenticated must receive 401
  for (const [method, url, body] of adminOnlyCalls) {
    const r = await request(url, { method, body });
    assert.equal(r.status, 401, `Expected 401 unauthenticated for ${method} ${url}, got ${r.status}`);
  }

  // Judge, Tutor, and Student must receive 403
  for (const [roleName, token] of [['judge', judgeAuth.token], ['tutor', tutorAuth.token], ['student', stuAuth.token]]) {
    for (const [method, url, body] of adminOnlyCalls) {
      const r = await request(url, { method, token, body });
      assert.equal(r.status, 403, `Expected 403 for ${roleName} calling ${method} ${url}, got ${r.status}`);
    }
  }
});
