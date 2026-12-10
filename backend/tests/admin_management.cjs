const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;
let pool;

before(async () => {
  await prepareTestDatabase('admin_management');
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

function assertNoLeakedSecrets(payload, plainSecrets = []) {
  const serialized = JSON.stringify(payload);
  assert.equal(serialized.includes('password_hash'), false);
  assert.equal(serialized.includes('$2b$'), false);
  assert.equal(serialized.includes('$2a$'), false);
  for (const secret of plainSecrets) {
    assert.equal(serialized.includes(secret), false, `Response or log leaked plain-text password`);
  }
}

test('admin validation rejects password mismatch, weak passwords, duplicate usernames/emails, and role escalation', async () => {
  const sa = await login('superadmin', 'Admin@123');
  const customPw = 'ValidAdminPass#2026';

  const mismatch = await request('/admins', {
    method: 'POST',
    token: sa.token,
    body: {
      name: 'Mismatch Admin',
      username: 'mismatch_admin',
      passwordMode: 'custom',
      password: customPw,
      confirmPassword: 'DifferentAdminPass#2026',
    },
  });
  assert.equal(mismatch.status, 400);
  assert.match(mismatch.data.error, /match/i);

  const weakCases = ['short', 'alllowercase1234', 'ALLUPPERCASE1234', 'NoNumbersHereAtAll', 'Admin@123'];
  for (const weak of weakCases) {
    const res = await request('/admins', {
      method: 'POST',
      token: sa.token,
      body: {
        name: 'Weak Admin',
        username: 'weak_admin',
        passwordMode: 'custom',
        password: weak,
        confirmPassword: weak,
      },
    });
    assert.equal(res.status, 400, `Expected weak password "${weak}" to be rejected`);
  }

  const dupUsername = await request('/admins', {
    method: 'POST',
    token: sa.token,
    body: {
      name: 'Dup Admin',
      username: 'ADMIN1',
      passwordMode: 'custom',
      password: customPw,
      confirmPassword: customPw,
    },
  });
  assert.equal(dupUsername.status, 409);

  const escalate = await request('/admins', {
    method: 'POST',
    token: sa.token,
    body: {
      name: 'Escalated Admin',
      username: 'esc_admin',
      role: 'superadmin',
      passwordMode: 'custom',
      password: customPw,
      confirmPassword: customPw,
    },
  });
  assert.equal(escalate.status, 403);
});

test('superadmin can create multiple active admins (>2) with custom/temporary passwords, edit, deactivate, reactivate, and unauthorized users are blocked', async () => {
  const sa = await login('superadmin', 'Admin@123');
  const judgeLogin = await login('judge1', 'Judge@123');
  const customPw = 'CustomAdminPass#2026';

  // Seed starts with 2 active admins (admin1, admin2). Superadmin can create a 3rd active admin directly.
  const created = await request('/admins', {
    method: 'POST',
    token: sa.token,
    body: {
      name: 'Third Admin',
      username: 'admin_custom_3',
      email: 'admin3@college.edu',
      phone: '+91 9876543210',
      passwordMode: 'custom',
      password: customPw,
      confirmPassword: customPw,
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.temporary_password, undefined, 'Manual custom password must never be echoed');
  assert.equal(created.data.must_change_password, false);
  assertNoLeakedSecrets(created.data, [customPw]);

  const { rows: userRows } = await pool.query('SELECT password_hash, role, must_change_password FROM users WHERE id = $1', [created.data.user_id]);
  assert.equal(userRows[0].role, 'admin');
  assert.equal(userRows[0].must_change_password, false);
  assert.notEqual(userRows[0].password_hash, customPw);
  assert.equal(await bcrypt.compare(customPw, userRows[0].password_hash), true);

  // Audit log must not contain plaintext password
  const { rows: auditRows } = await pool.query(
    `SELECT details FROM audit_logs WHERE entity_type = 'admins' AND entity_id = $1 ORDER BY id DESC LIMIT 1`,
    [String(created.data.id)]
  );
  assert.ok(auditRows[0]);
  assert.equal(auditRows[0].details.includes(customPw), false);

  // Login works directly with custom password and no forced password change
  const customLogin = await login('admin_custom_3', customPw);
  assert.equal(customLogin.user.role, 'admin');
  assert.equal(customLogin.user.mustChangePassword, 0);

  // Superadmin can also create a 4th active admin with a temporary password
  const fourthAdmin = await request('/admins', {
    method: 'POST',
    token: sa.token,
    body: {
      name: 'Fourth Admin',
      username: 'admin_temp_4',
      email: 'temp4@college.edu',
      passwordMode: 'temporary',
    },
  });
  assert.equal(fourthAdmin.status, 201, JSON.stringify(fourthAdmin.data));
  assert.ok(fourthAdmin.data.temporary_password);
  assert.equal(fourthAdmin.data.must_change_password, true);

  // Unauthorized users (unauthenticated, regular admin, judge) cannot create, list, edit, reset password, or toggle status of admins
  assert.equal((await request('/admins', { method: 'POST', body: { name: 'NoAuth', username: 'noauth_admin', passwordMode: 'temporary' } })).status, 401);
  for (const unauthToken of [customLogin.token, judgeLogin.token]) {
    assert.equal((await request('/admins', { token: unauthToken })).status, 403);
    assert.equal(
      (await request('/admins', { method: 'POST', token: unauthToken, body: { name: 'X', username: 'x_unauth', passwordMode: 'temporary' } })).status,
      403
    );
    assert.equal(
      (await request(`/admins/${created.data.id}`, { method: 'PUT', token: unauthToken, body: { name: 'Edited' } })).status,
      403
    );
    assert.equal(
      (await request(`/admins/${created.data.id}/reset-password`, { method: 'POST', token: unauthToken, body: { passwordMode: 'temporary' } })).status,
      403
    );
    assert.equal(
      (await request(`/admins/${created.data.id}/status`, { method: 'PATCH', token: unauthToken, body: { is_active: false } })).status,
      403
    );
  }

  // List returns all 4 active admins with created_at and email
  const listRes = await request('/admins', { token: sa.token });
  assert.equal(listRes.status, 200);
  const activeAdmins = listRes.data.filter((a) => Number(a.is_active) === 1);
  assert.equal(activeAdmins.length >= 4, true, `Expected at least 4 active admins, got ${activeAdmins.length}`);
  const found = listRes.data.find((a) => a.id === created.data.id);
  assert.ok(found);
  assert.equal(found.email, 'admin3@college.edu');
  assert.ok(found.created_at);

  // Edit admin
  const editRes = await request(`/admins/${created.data.id}`, {
    method: 'PUT',
    token: sa.token,
    body: { name: 'Third Admin Updated', username: 'admin_custom_3b', email: 'admin3b@college.edu', phone: '9876500000' },
  });
  assert.equal(editRes.status, 200);

  // Duplicate email rejected on edit
  const dupEmailEdit = await request(`/admins/${created.data.id}`, {
    method: 'PUT',
    token: sa.token,
    body: { email: 'TEMP4@college.edu' },
  });
  assert.equal(dupEmailEdit.status, 409);

  // Deactivate admin -> session invalidated immediately
  const deactivateRes = await request(`/admins/${created.data.id}/status`, {
    method: 'PATCH',
    token: sa.token,
    body: { is_active: false },
  });
  assert.equal(deactivateRes.status, 200);
  assert.equal(deactivateRes.data.is_active, 0);
  assert.equal((await request('/events', { token: customLogin.token })).status, 401);

  // Reactivate succeeds even with multiple other active admins
  const reactivateOk = await request(`/admins/${created.data.id}/status`, {
    method: 'PATCH',
    token: sa.token,
    body: { is_active: true },
  });
  assert.equal(reactivateOk.status, 200);
  assert.equal(reactivateOk.data.is_active, 1);

  // Reset admin_custom_3b to temporary password and verify session invalidation + forced password change
  const sessionBeforeReset = await login('admin_custom_3b', customPw);
  const resetTemp = await request(`/admins/${created.data.id}/reset-password`, {
    method: 'POST',
    token: sa.token,
    body: { passwordMode: 'temporary' },
  });
  assert.equal(resetTemp.status, 200);
  assert.ok(resetTemp.data.temporary_password);
  assert.equal(resetTemp.data.must_change_password, true);
  assert.equal((await request('/events', { token: sessionBeforeReset.token })).status, 401);

  // Login with temporary password forces password change
  const tempLogin = await login('admin_custom_3b', resetTemp.data.temporary_password);
  assert.equal(tempLogin.user.mustChangePassword, 1);
  const blockedRes = await request('/events', { token: tempLogin.token });
  assert.equal(blockedRes.status, 403);
  assert.equal(blockedRes.data.code, 'MUST_CHANGE_PASSWORD');

  const changedPw = 'FinalStrongAdmin#2026';
  const changeRes = await request('/auth/change-password', {
    method: 'POST',
    token: tempLogin.token,
    body: { currentPassword: resetTemp.data.temporary_password, newPassword: changedPw },
  });
  assert.equal(changeRes.status, 200);
  assert.equal((await request('/events', { token: tempLogin.token })).status, 200);

  // Reset with custom password -> does not echo password, invalidates old session
  const nextCustomPw = 'NextCustomAdmin#2026';
  const resetCustom = await request(`/admins/${created.data.id}/reset-password`, {
    method: 'POST',
    token: sa.token,
    body: { passwordMode: 'custom', password: nextCustomPw, confirmPassword: nextCustomPw },
  });
  assert.equal(resetCustom.status, 200);
  assert.equal(resetCustom.data.temporary_password, undefined);
  assertNoLeakedSecrets(resetCustom.data, [nextCustomPw]);
  assert.equal((await request('/events', { token: tempLogin.token })).status, 401);
  const finalLogin = await login('admin_custom_3b', nextCustomPw);
  assert.equal(finalLogin.user.mustChangePassword, 0);
});

test('concurrent admin creation supports creating more than 2 active admins without artificial limit', async () => {
  const sa = await login('superadmin', 'Admin@123');
  const results = await Promise.all([
    request('/admins', { method: 'POST', token: sa.token, body: { name: 'Multi Admin 5', username: 'multi_admin_5', passwordMode: 'temporary' } }),
    request('/admins', { method: 'POST', token: sa.token, body: { name: 'Multi Admin 6', username: 'multi_admin_6', passwordMode: 'temporary' } }),
  ]);
  assert.deepEqual(results.map((r) => r.status), [201, 201]);

  const listRes = await request('/admins', { token: sa.token });
  assert.equal(listRes.status, 200);
  const activeCount = listRes.data.filter((a) => Number(a.is_active) === 1).length;
  assert.equal(activeCount >= 6, true, `Expected at least 6 active admins, got ${activeCount}`);
});

test('admin and superadmin My Account settings manage own username and password safely', async () => {
  const adminSession1 = await login('admin1', 'Admin@123');
  const adminSession2 = await login('admin1', 'Admin@123');
  const saSession1 = await login('superadmin', 'Admin@123');
  const saSession2 = await login('superadmin', 'Admin@123');
  const judgeLogin = await login('judge1', 'Judge@123');

  // Unauthenticated and non-admin roles cannot access account settings endpoints
  assert.equal((await request('/auth/account')).status, 401);
  assert.equal((await request('/auth/account', { token: judgeLogin.token })).status, 403);
  assert.equal(
    (await request('/auth/account', { method: 'PUT', token: judgeLogin.token, body: { username: 'judge_hack' } })).status,
    403
  );
  assert.equal(
    (await request('/auth/account/password', {
      method: 'POST',
      token: judgeLogin.token,
      body: { currentPassword: 'Judge@123', newPassword: 'NewJudgePass#2026', confirmPassword: 'NewJudgePass#2026' },
    })).status,
    403
  );

  // Admin & Superadmin can view own username without exposing password hashes
  const adminMe = await request('/auth/account', { token: adminSession1.token });
  assert.equal(adminMe.status, 200);
  assert.equal(adminMe.data.username, 'admin1');
  assert.equal(adminMe.data.role, 'admin');
  assertNoLeakedSecrets(adminMe.data, ['Admin@123']);

  const saMe = await request('/auth/account', { token: saSession1.token });
  assert.equal(saMe.status, 200);
  assert.equal(saMe.data.username, 'superadmin');
  assert.equal(saMe.data.role, 'superadmin');
  assertNoLeakedSecrets(saMe.data, ['Admin@123']);

  // Block role/permission escalation or targeting another user's ID
  assert.equal(
    (await request('/auth/account', { method: 'PUT', token: adminSession1.token, body: { username: 'admin1_esc', role: 'superadmin' } })).status,
    403
  );
  assert.equal(
    (await request('/auth/account', { method: 'PUT', token: adminSession1.token, body: { username: 'admin1_perm', permissions: ['all'] } })).status,
    403
  );
  assert.equal(
    (await request('/auth/account', {
      method: 'PUT',
      token: adminSession1.token,
      body: { username: 'hijacked_sa', userId: saSession1.user.id },
    })).status,
    403
  );
  assert.equal(
    (await request('/auth/account/password', {
      method: 'POST',
      token: adminSession1.token,
      body: {
        userId: saSession1.user.id,
        currentPassword: 'Admin@123',
        newPassword: 'AdminOwnPass#2026',
        confirmPassword: 'AdminOwnPass#2026',
      },
    })).status,
    403
  );

  // Reject invalid and duplicate usernames (case-insensitive)
  assert.equal((await request('/auth/account', { method: 'PUT', token: adminSession1.token, body: { username: 'x' } })).status, 400);
  assert.equal((await request('/auth/account', { method: 'PUT', token: adminSession1.token, body: { username: 'bad user!' } })).status, 400);
  const dupUsername = await request('/auth/account', {
    method: 'PUT',
    token: adminSession1.token,
    body: { username: 'ADMIN2' },
  });
  assert.equal(dupUsername.status, 409);

  // Admin updates own username -> refreshed session works and new username logs in
  const adminUsernameRes = await request('/auth/account', {
    method: 'PUT',
    token: adminSession1.token,
    body: { username: 'admin_renamed_1' },
  });
  assert.equal(adminUsernameRes.status, 200, JSON.stringify(adminUsernameRes.data));
  assert.equal(adminUsernameRes.data.user.username, 'admin_renamed_1');
  assert.equal(adminUsernameRes.data.user.role, 'admin');
  assert.ok(adminUsernameRes.data.token);
  assert.equal((await request('/auth/me', { token: adminUsernameRes.data.token })).data.username, 'admin_renamed_1');
  assert.equal((await request('/auth/me', { token: adminSession1.token })).data.username, 'admin_renamed_1');

  const oldUsernameLogin = await request('/auth/login', {
    method: 'POST',
    body: { username: 'admin1', password: 'Admin@123' },
  });
  assert.equal(oldUsernameLogin.status, 401);
  await login('admin_renamed_1', 'Admin@123');

  // Admin password change validation: wrong current, mismatch, weak password, same password
  const wrongCurrent = await request('/auth/account/password', {
    method: 'POST',
    token: adminUsernameRes.data.token,
    body: { currentPassword: 'WrongPassword#2026', newPassword: 'AdminUpdated#2026', confirmPassword: 'AdminUpdated#2026' },
  });
  assert.equal(wrongCurrent.status, 401);

  const mismatch = await request('/auth/account/password', {
    method: 'POST',
    token: adminUsernameRes.data.token,
    body: { currentPassword: 'Admin@123', newPassword: 'AdminUpdated#2026', confirmPassword: 'MismatchPass#2026' },
  });
  assert.equal(mismatch.status, 400);

  const missingConfirm = await request('/auth/account/password', {
    method: 'POST',
    token: adminUsernameRes.data.token,
    body: { currentPassword: 'Admin@123', newPassword: 'AdminUpdated#2026' },
  });
  assert.equal(missingConfirm.status, 400);

  const weakPw = await request('/auth/account/password', {
    method: 'POST',
    token: adminUsernameRes.data.token,
    body: { currentPassword: 'Admin@123', newPassword: 'weak', confirmPassword: 'weak' },
  });
  assert.equal(weakPw.status, 400);

  const samePw = await request('/auth/account/password', {
    method: 'POST',
    token: adminUsernameRes.data.token,
    body: { currentPassword: 'Admin@123', newPassword: 'Admin@123', confirmPassword: 'Admin@123' },
  });
  assert.equal(samePw.status, 400);

  // Valid admin password change keeps current session alive and invalidates other active sessions
  const newAdminPw = 'AdminUpdatedStrong#2026';
  const adminPwChange = await request('/auth/account/password', {
    method: 'POST',
    token: adminUsernameRes.data.token,
    body: { currentPassword: 'Admin@123', newPassword: newAdminPw, confirmPassword: newAdminPw },
  });
  assert.equal(adminPwChange.status, 200);
  assertNoLeakedSecrets(adminPwChange.data, ['Admin@123', newAdminPw]);
  assert.equal((await request('/auth/account', { token: adminUsernameRes.data.token })).status, 200);
  assert.equal((await request('/auth/account', { token: adminSession2.token })).status, 401);

  // Old password rejected, new password succeeds
  assert.equal(
    (await request('/auth/login', { method: 'POST', body: { username: 'admin_renamed_1', password: 'Admin@123' } })).status,
    401
  );
  await login('admin_renamed_1', newAdminPw);

  // Audit log records admin username & password changes without plain-text passwords
  const { rows: adminAudits } = await pool.query(
    `SELECT action, details FROM audit_logs WHERE user_id = $1 ORDER BY id DESC LIMIT 5`,
    [adminSession1.user.id]
  );
  assert.ok(adminAudits.some((r) => r.action === 'UPDATE_USERNAME' && r.details.includes('admin_renamed_1')));
  assert.ok(adminAudits.some((r) => r.action === 'CHANGE_PASSWORD'));
  for (const row of adminAudits) {
    assert.equal(row.details.includes(newAdminPw), false);
    assert.equal(row.details.includes('Admin@123'), false);
  }

  // Superadmin updates own username and password safely
  const saRename = await request('/auth/account', {
    method: 'PUT',
    token: saSession1.token,
    body: { username: 'superadmin_updated' },
  });
  assert.equal(saRename.status, 200);
  assert.equal(saRename.data.user.username, 'superadmin_updated');
  assert.equal(saRename.data.user.role, 'superadmin');

  const newSaPw = 'SuperAdminStrong#2026';
  const saPwChange = await request('/auth/account/password', {
    method: 'POST',
    token: saRename.data.token,
    body: { currentPassword: 'Admin@123', newPassword: newSaPw, confirmPassword: newSaPw },
  });
  assert.equal(saPwChange.status, 200);
  assert.equal((await request('/auth/account', { token: saRename.data.token })).status, 200);
  assert.equal((await request('/auth/account', { token: saSession2.token })).status, 401);
  const saRelogin = await login('superadmin_updated', newSaPw);
  assert.equal(saRelogin.user.role, 'superadmin');

  // Verify database hash changed and isn't plain text
  const { rows: saUserRows } = await pool.query('SELECT password_hash, role FROM users WHERE id = $1', [saSession1.user.id]);
  assert.equal(saUserRows[0].role, 'superadmin');
  assert.notEqual(saUserRows[0].password_hash, newSaPw);
  assert.equal(await bcrypt.compare(newSaPw, saUserRows[0].password_hash), true);
});
