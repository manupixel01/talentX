const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;
let pool;

before(async () => {
  await prepareTestDatabase('audit_regression_fixes');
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
  const r = await request('/auth/login', { method: 'POST', body: { username, password } });
  assert.equal(r.status, 200, `Login failed for ${username}: ${JSON.stringify(r.data)}`);
  return r.data.token;
}

test('duplicate score submit returns 409, certificates include PRN internally but not publicly, and reports exclude withdrawn/deactivated records', async () => {
  const admin = await login('admin1', 'Admin@123');
  const judge = await login('judge1', 'Judge@123');

  // Complete judge profile
  assert.equal(
    (await request('/judges/my/profile', {
      method: 'PUT',
      token: judge,
      body: { name: 'Judge One', email: 'judge1.audit@example.test', phone: '9000000011' },
    })).status,
    200
  );

  // Create 2 students
  const s1Res = await request('/students', {
    method: 'POST',
    token: admin,
    body: { password: 'TestPassword@2026', name: 'Audit Stu One', prn: 'AUDREG001', class_course: 'CHE', semester: 2, gender: 'male' },
  });
  assert.equal(s1Res.status, 201);
  assert.equal(s1Res.data.temporary_password, undefined);
  const s1Tok = await login('AUDREG001', 'TestPassword@2026');
  assert.equal(
    (await request('/auth/change-password', {
      method: 'POST',
      token: s1Tok,
      body: { currentPassword: 'TestPassword@2026', newPassword: 'AuditStu@1234' },
    })).status,
    200
  );

  const s2Res = await request('/students', {
    method: 'POST',
    token: admin,
    body: { password: 'TestPassword@2026', name: 'Audit Stu Two', prn: 'AUDREG002', class_course: 'CHE', semester: 2, gender: 'male' },
  });
  assert.equal(s2Res.status, 201);
  assert.equal(s2Res.data.temporary_password, undefined);
  const s2Tok = await login('AUDREG002', 'TestPassword@2026');
  assert.equal(
    (await request('/auth/change-password', {
      method: 'POST',
      token: s2Tok,
      body: { currentPassword: 'TestPassword@2026', newPassword: 'AuditStu@1234' },
    })).status,
    200
  );

  const { rows: cats } = await pool.query("SELECT id FROM categories WHERE name = 'Arts' LIMIT 1");
  const { rows: jRows } = await pool.query("SELECT id FROM judges WHERE user_id = (SELECT id FROM users WHERE username = 'judge1')");
  const judgeId = jRows[0].id;

  // Event 1: active event for scoring, duplicate submit, certificate PRN check, and withdrawn registration exclusion
  const ev1Res = await request('/events', {
    method: 'POST',
    token: admin,
    body: {
      name: 'Audit Regression Solo',
      category_id: cats[0].id,
      date: '2026-12-26',
      time: '10:00',
      venue: 'Hall C',
      max_participants: 10,
      first_place_points: 10,
    },
  });
  assert.equal(ev1Res.status, 201);
  const ev1Id = ev1Res.data.id;

  // Event 2: event that will be deactivated after registration/points to verify reports exclude deactivated events
  const ev2Res = await request('/events', {
    method: 'POST',
    token: admin,
    body: {
      name: 'Audit Deactivated Event',
      category_id: cats[0].id,
      date: '2026-12-27',
      time: '11:00',
      venue: 'Hall D',
      max_participants: 10,
      first_place_points: 5,
    },
  });
  assert.equal(ev2Res.status, 201);
  const ev2Id = ev2Res.data.id;

  await request(`/events/${ev1Id}/judges`, { method: 'POST', token: admin, body: { judgeId } });

  // Register s1 in ev1 (stays registered) and s2 in ev1 then withdraw s2
  assert.equal((await request(`/registrations/event/${ev1Id}`, { method: 'POST', token: s1Tok })).status, 201);
  assert.equal((await request(`/registrations/event/${ev1Id}`, { method: 'POST', token: s2Tok })).status, 201);
  assert.equal((await request(`/registrations/event/${ev1Id}`, { method: 'DELETE', token: s2Tok, body: { reason: 'Schedule conflict' } })).status, 200);
  assert.equal(
    (await request(`/registrations/withdrawals/${ev1Id}/${s2Res.data.id}`, {
      method: 'PUT',
      token: admin,
      body: { decision: 'approve' },
    })).status,
    200
  );

  // Register s2 in ev2, then deactivate ev2
  assert.equal((await request(`/registrations/event/${ev2Id}`, { method: 'POST', token: s2Tok })).status, 201);
  assert.equal((await request(`/events/${ev2Id}`, { method: 'DELETE', token: admin })).status, 200);

  // Check reports/students: s2 has 0 active events (withdrawn from ev1, deactivated ev2)
  const stuReport = await request('/reports/students', { token: admin });
  assert.equal(stuReport.status, 200);
  const repS1 = stuReport.data.find((r) => r.prn === 'AUDREG001');
  const repS2 = stuReport.data.find((r) => r.prn === 'AUDREG002');
  assert.equal(repS1.event_count, 1);
  assert.equal(repS2.event_count, 0);

  // Judge saves score and submits -> first submit 200, duplicate submit before finalize -> 409
  assert.equal(
    (await request(`/scores/event/${ev1Id}/judge`, {
      method: 'PUT',
      token: judge,
      body: { scores: [{ student_id: s1Res.data.id, score: 88, remarks: 'Great' }] },
    })).status,
    200
  );
  assert.equal((await request(`/scores/event/${ev1Id}/submit`, { method: 'POST', token: judge })).status, 200);
  const dupSubmit = await request(`/scores/event/${ev1Id}/submit`, { method: 'POST', token: judge });
  assert.equal(dupSubmit.status, 409, 'Duplicate score submission must be rejected with 409');

  // Finalize event 1 and issue certificate
  assert.equal((await request(`/results/event/${ev1Id}/finalize`, { method: 'POST', token: admin })).status, 200);
  const certCreate = await request('/certificates', {
    method: 'POST',
    token: admin,
    body: { studentId: s1Res.data.id, eventId: ev1Id, certType: 'first' },
  });
  assert.equal(certCreate.status, 201);

  // Certificate endpoints include PRN for authorized callers, but public verify omits PRN
  const adminCerts = await request(`/certificates?student_id=${s1Res.data.id}`, { token: admin });
  assert.equal(adminCerts.status, 200);
  assert.equal(adminCerts.data[0].prn, 'AUDREG001');

  const meCerts = await request('/certificates/me', { token: s1Tok });
  assert.equal(meCerts.status, 200);
  assert.equal(meCerts.data[0].prn, 'AUDREG001');

  const certDetail = await request(`/certificates/${certCreate.data.cert_id}`, { token: s1Tok });
  assert.equal(certDetail.status, 200);
  assert.equal(certDetail.data.prn, 'AUDREG001');

  const publicVerify = await request(`/certificates/verify/${certCreate.data.verification_code}`);
  assert.equal(publicVerify.status, 200);
  assert.equal(publicVerify.data.prn, undefined);

  // Case-insensitive captain PRN update on sports teams
  const teamCreate = await request('/teams', {
    method: 'POST',
    token: admin,
    body: { name: 'Audit FC', sport: 'Football', department_code: 'CHE', captain_prn: 'audreg001' },
  });
  assert.equal(teamCreate.status, 201);
  const teamId = teamCreate.data.id;
  assert.equal((await request(`/teams/${teamId}/invite`, { method: 'POST', token: admin, body: { prn: 'AUDREG002' } })).status, 201);
  assert.equal((await request(`/teams/${teamId}/respond`, { method: 'POST', token: s2Tok, body: { action: 'accept' } })).status, 200);

  const teamUpdate = await request(`/teams/${teamId}`, {
    method: 'PUT',
    token: admin,
    body: { captain_prn: 'audreg002' },
  });
  assert.equal(teamUpdate.status, 200, JSON.stringify(teamUpdate.data));
  assert.equal(teamUpdate.data.captain_prn, 'AUDREG002');

  // Unapproved student token cannot access protected routes even if user row becomes pending/rejected
  await pool.query("UPDATE users SET approval_status = 'pending' WHERE id = (SELECT user_id FROM students WHERE id = $1)", [
    s1Res.data.id,
  ]);
  assert.equal((await request('/events', { token: s1Tok })).status, 401);
});
