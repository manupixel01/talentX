const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;
let pool;

before(async () => {
  await prepareTestDatabase('audit_fixes');
  const { app, dbReady } = require('../dist/index');
  const db = require('../dist/db/database');
  pool = db.pool;
  closeDB = db.closeDB;
  await dbReady;
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
});

after(async () => {
  if (server) server.close();
  if (closeDB) await closeDB();
});

async function rawRequest(reqPath, { method = 'GET', body, token } = {}) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api${reqPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: response.status, data };
}

async function login(username, password) {
  const r = await rawRequest('/auth/login', { method: 'POST', body: { username, password } });
  assert.equal(r.status, 200, `Login failed for ${username}: ${JSON.stringify(r.data)}`);
  return r.data;
}

test('admin, superadmin protection, and tutor password reset permissions', async () => {
  const sa = await login('superadmin', 'Admin@123');
  const admin = await login('admin1', 'Admin@123');

  // superadmin user (id=1) cannot be accessed, edited, or deactivated via /api/admins/:id
  const getSa = await rawRequest('/admins/1', { token: sa.token });
  assert.equal(getSa.status, 404);
  const putSa = await rawRequest('/admins/1', { method: 'PUT', token: sa.token, body: { name: 'Hacked' } });
  assert.equal(putSa.status, 404);
  const delSa = await rawRequest('/admins/1', { method: 'DELETE', token: sa.token });
  assert.equal(delSa.status, 404);

  // Regular admin cannot deactivate admins via /api/admins (requires superadmin)
  const delSelfByAdmin = await rawRequest(`/admins/${admin.user.id}`, { method: 'DELETE', token: admin.token });
  assert.equal(delSelfByAdmin.status, 403);

  // Create a tutor, then verify admin can reset tutor password (by userId), but not superadmin
  const tRes = await rawRequest('/tutors', {
    method: 'POST',
    token: admin.token,
    body: { password: 'TestPassword@2026', name: 'Audit Tutor', username: 'audit_tutor_1', department_code: 'CHE' },
  });
  assert.equal(tRes.status, 201);
  const tutorUserId = tRes.data.user_id;
  assert.ok(tutorUserId);

  const resetTutor = await rawRequest(`/auth/admin-reset-password/${tutorUserId}`, {
    method: 'POST',
    token: admin.token,
    body: { newPassword: 'ResetTutor@2026' },
  });
  assert.equal(resetTutor.status, 200);

  const resetSaByAdmin = await rawRequest('/auth/admin-reset-password/1', {
    method: 'POST',
    token: admin.token,
  });
  assert.equal(resetSaByAdmin.status, 403);
});

test('students partial update preservation, next-chest format, and CSV formula sanitization', async () => {
  const admin = await login('admin1', 'Admin@123');

  const nextChest = await rawRequest('/students/next-chest?class_course=CE&semester=3', { token: admin.token });
  assert.equal(nextChest.status, 200);
  assert.match(nextChest.data.chest_number, /^CES3\d+$/);
  const nextChestRangeNumber = Number(nextChest.data.chest_number.slice('CES3'.length));
  assert.ok(nextChestRangeNumber >= 301 && nextChestRangeNumber <= 400);
  assert.equal((await rawRequest('/students/next-chest?class_course=CE&semester=7', { token: admin.token })).status, 400);

  const created = await rawRequest('/students', {
    method: 'POST',
    token: admin.token,
    body: { password: 'TestPassword@2026',
      name: '=CMD|calc',
      prn: 'AUDITPRN001',
      class_course: 'CE',
      semester: 3,
      gender: 'male',
    },
  });
  assert.equal(created.status, 201);
  assert.match(created.data.chest_number, /^CES3\d+$/);

  // Partial update without class_course or semester preserves existing CE / 3
  const partialPut = await rawRequest(`/students/${created.data.id}`, {
    method: 'PUT',
    token: admin.token,
    body: { name: '=CMD|calc', prn: 'AUDITPRN001', phone: '9876543210' },
  });
  assert.equal(partialPut.status, 200);
  const fetchedUpdated = await rawRequest(`/students/${created.data.id}`, { token: admin.token });
  assert.equal(fetchedUpdated.status, 200);
  assert.equal(fetchedUpdated.data.department_code, 'CE');
  assert.equal(Number(fetchedUpdated.data.semester), 3);

  // Invalid department code rejected
  const badDept = await rawRequest(`/students/${created.data.id}`, {
    method: 'PUT',
    token: admin.token,
    body: { name: '=CMD|calc', prn: 'AUDITPRN001', class_course: 'INVALID_DEPT' },
  });
  assert.equal(badDept.status, 400);

  // Export CSV prefixes formula cells with leading apostrophe
  const csvRes = await rawRequest('/students/export/csv', { token: admin.token });
  assert.equal(csvRes.status, 200);
  assert.match(String(csvRes.data), /"'=CMD\|CALC"|'=CMD\|CALC/i);
});

test('events bulk-delete validation, judge deactivation finalization, and certificate access', async () => {
  const admin = await login('admin1', 'Admin@123');

  // Empty bulk-delete rejected with 400
  const emptyBulk = await rawRequest('/events/bulk-delete', {
    method: 'POST',
    token: admin.token,
    body: { eventIds: [] },
  });
  assert.equal(emptyBulk.status, 400);

  const s1 = await rawRequest('/students', {
    method: 'POST',
    token: admin.token,
    body: { password: 'TestPassword@2026', name: 'Cert Student', prn: 'AUDITCERT01', class_course: 'CHE', semester: 1, gender: 'female' },
  });
  assert.equal(s1.status, 201);
  assert.equal(s1.data.temporary_password, undefined);
  const stuAuth = await login(s1.data.username, 'TestPassword@2026');
  await rawRequest('/auth/change-password', {
    method: 'POST',
    token: stuAuth.token,
    body: { currentPassword: 'TestPassword@2026', newPassword: 'StudentPass@123' },
  });

  // Student can access certificate assets
  const assets = await rawRequest('/certificates/assets', { token: stuAuth.token });
  assert.equal(assets.status, 200);

  // Create event + second judge, assign both judges, deactivate second judge -> finalization succeeds
  const artsGirls = (await pool.query("SELECT id FROM categories WHERE name = 'Arts – Girls'")).rows[0].id;
  const evRes = await rawRequest('/events', {
    method: 'POST',
    token: admin.token,
    body: { name: 'Audit Solo Song', category_id: artsGirls, date: '2026-10-10', max_participants: 20 },
  });
  assert.equal(evRes.status, 201);
  const evId = evRes.data.id;

  const regRes = await rawRequest(`/registrations/event/${evId}`, {
    method: 'POST',
    token: stuAuth.token,
  });
  assert.equal(regRes.status, 201);

  const j1Auth = await login('judge1', 'Judge@123');
  assert.equal((await rawRequest('/judges/my/profile', {
    method: 'PUT',
    token: j1Auth.token,
    body: { name: 'Judge 1', email: 'judge1@example.test', phone: '9000000001' },
  })).status, 200);
  const { rows: jRows } = await pool.query("SELECT id FROM judges ORDER BY id ASC");
  const j1Id = jRows[0].id;

  const j2Res = await rawRequest('/judges', {
    method: 'POST',
    token: admin.token,
    body: { name: 'Temp Judge', username: 'audit_judge_2', password: 'TempJudge2@Pass123' },
  });
  assert.equal(j2Res.status, 201);

  assert.equal((await rawRequest(`/judges/${j1Id}/assignments`, { method: 'POST', token: admin.token, body: { eventIds: [evId] } })).status, 200);
  assert.equal((await rawRequest(`/judges/${j2Res.data.id}/assignments`, { method: 'POST', token: admin.token, body: { eventIds: [evId] } })).status, 200);

  // Judge 1 submits scores; Judge 2 does NOT submit scores, then gets deactivated
  assert.equal((await rawRequest(`/scores/event/${evId}/judge`, {
    method: 'PUT',
    token: j1Auth.token,
    body: { scores: [{ student_id: s1.data.id, score: 92, remarks: 'Great' }] },
  })).status, 200);
  assert.equal((await rawRequest(`/scores/event/${evId}/submit`, { method: 'POST', token: j1Auth.token })).status, 200);

  assert.equal((await rawRequest(`/judges/${j2Res.data.id}`, { method: 'DELETE', token: admin.token })).status, 200);

  // Finalize succeeds because inactive judge is excluded
  const fin = await rawRequest(`/results/event/${evId}/finalize`, { method: 'POST', token: admin.token });
  assert.equal(fin.status, 200, JSON.stringify(fin.data));

  // Issue certificate & verify /certificates/me returns student_name + chest_number
  const certCreate = await rawRequest('/certificates', {
    method: 'POST',
    token: admin.token,
    body: { studentId: s1.data.id, eventId: evId, certType: 'first' },
  });
  assert.equal(certCreate.status, 201, JSON.stringify(certCreate.data));

  const myCerts = await rawRequest('/certificates/me', { token: stuAuth.token });
  assert.equal(myCerts.status, 200);
  assert.equal(myCerts.data.length, 1);
  assert.equal(myCerts.data[0].student_name, 'CERT STUDENT');
  assert.ok(myCerts.data[0].chest_number);

  // Duplicate bulk-delete with repeated ID returns actual deleted count (1)
  const bulkDel = await rawRequest('/events/bulk-delete', {
    method: 'POST',
    token: admin.token,
    body: { eventIds: [evId, evId] },
  });
  assert.equal(bulkDel.status, 200);
  assert.equal(bulkDel.data.count, 1);
});

test('league cancel completion, finished tournament guard, team deletion after completion, and analytics month registrations', async () => {
  const admin = await login('admin1', 'Admin@123');

  // Create two active students + teams
  const sA = (await rawRequest('/students', {
    method: 'POST',
    token: admin.token,
    body: { password: 'TestPassword@2026', name: 'Tourney Cap A', prn: 'TPRC001', class_course: 'ME', semester: 2, gender: 'male' },
  })).data;
  const sB = (await rawRequest('/students', {
    method: 'POST',
    token: admin.token,
    body: { password: 'TestPassword@2026', name: 'Tourney Cap B', prn: 'TPRC002', class_course: 'EEE', semester: 2, gender: 'male' },
  })).data;

  const teamA = (await rawRequest('/teams', {
    method: 'POST',
    token: admin.token,
    body: { name: 'ME Rockets', sport: 'Volleyball', department_code: 'ME', captain_prn: 'TPRC001' },
  })).data;
  const teamB = (await rawRequest('/teams', {
    method: 'POST',
    token: admin.token,
    body: { name: 'EEE Sparks', sport: 'Volleyball', department_code: 'EEE', captain_prn: 'TPRC002' },
  })).data;

  const league = (await rawRequest('/tournaments', {
    method: 'POST',
    token: admin.token,
    body: { name: 'Audit League Cup', sport: 'Volleyball', format: 'league', max_teams: 4 },
  })).data;
  assert.equal((await rawRequest(`/tournaments/${league.id}/teams`, { method: 'POST', token: admin.token, body: { team_id: teamA.id } })).status, 201);
  assert.equal((await rawRequest(`/tournaments/${league.id}/teams`, { method: 'POST', token: admin.token, body: { team_id: teamB.id } })).status, 201);

  const fixRes = await rawRequest(`/tournaments/${league.id}/generate-fixtures`, { method: 'POST', token: admin.token });
  assert.equal(fixRes.status, 201);
  const onlyMatch = fixRes.data.matches[0];

  // Cancelling the last remaining match completes the league tournament automatically
  const cancelMatch = await rawRequest(`/tournaments/${league.id}/matches/${onlyMatch.id}`, {
    method: 'PUT',
    token: admin.token,
    body: { status: 'cancelled' },
  });
  assert.equal(cancelMatch.status, 200);
  assert.equal(cancelMatch.data.status, 'completed');

  // Cannot submit result to an already completed tournament
  const resAfterDone = await rawRequest(`/tournaments/${league.id}/matches/${onlyMatch.id}/result`, {
    method: 'POST',
    token: admin.token,
    body: { score_a: 3, score_b: 1 },
  });
  assert.equal(resAfterDone.status, 409);

  // Team can be deleted after tournament is completed
  const delTeamA = await rawRequest(`/teams/${teamA.id}`, { method: 'DELETE', token: admin.token });
  assert.equal(delTeamA.status, 200);
  const _unusedStuB = sB;
  const _unusedStuA = sA;

  // Department points detail excludes withdrawn/cancelled tournaments
  const deptPts = await rawRequest('/points/departments/EEE', { token: admin.token });
  assert.equal(deptPts.status, 200);
  assert.equal(deptPts.data.tournament_points, 0);

  // Admin analytics month filter works even if student was created in a different month
  const ev2 = (await rawRequest('/events', {
    method: 'POST',
    token: admin.token,
    body: { name: 'Analytics Event', category_id: 1, date: '2026-11-15', max_participants: 20 },
  })).data;
  await pool.query('UPDATE students SET created_at = $1 WHERE id = $2', ['2025-01-15T10:00:00Z', sB.id]);
  const stuBAuth = await login(sB.username, 'TestPassword@2026');
  await rawRequest('/auth/change-password', {
    method: 'POST',
    token: stuBAuth.token,
    body: { currentPassword: 'TestPassword@2026', newPassword: 'StudentPass@123' },
  });
  assert.equal((await rawRequest(`/registrations/event/${ev2.id}`, { method: 'POST', token: stuBAuth.token })).status, 201);

  const nowMonth = new Date().toISOString().slice(0, 7);
  const analytics = await rawRequest(`/dashboard/admin-analytics?month=${nowMonth}&department=EEE`, { token: admin.token });
  assert.equal(analytics.status, 200);
  const eeeDeptRow = analytics.data.studentAnalytics.byDepartment.find((d) => d.department_code === 'EEE');
  assert.ok(eeeDeptRow && eeeDeptRow.participating_students >= 1, JSON.stringify(eeeDeptRow));
});
