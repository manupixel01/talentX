const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;

after(async () => {
  if (server) server.close();
  if (closeDB) await closeDB();
});

test('student deletion preserves historical data, enforces RBAC/department boundaries, cleans sessions, and updates active list', async () => {
  await prepareTestDatabase('student_deletion');
  const { app, dbReady } = require('../dist/index');
  const { pool, closeDB: close } = require('../dist/db/database');
  closeDB = close;

  await dbReady;
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });

  async function request(path, method = 'GET', body, token) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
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

  async function completePasswordChange(token, currentPassword, newPassword = 'TutorTest@12345') {
    const r = await request('/auth/change-password', 'POST', {
      currentPassword,
      newPassword,
    }, token);
    assert.equal(r.status, 200, `Password change failed: ${JSON.stringify(r.data)}`);
    return token;
  }

  // Confirm PostgreSQL foreign key constraints are active
  const { rows: fkRows } = await pool.query(
    `SELECT COUNT(*)::int AS cnt FROM information_schema.table_constraints
     WHERE constraint_type = 'FOREIGN KEY' AND table_schema = 'public'`
  );
  assert.ok(fkRows[0].cnt >= 20, 'PostgreSQL foreign keys must be enforced');

  const admin = await login('admin1', 'Admin@123');
  const judgeToken = await login('judge1', 'Judge@123');

  const tDelChe = await request('/tutors', 'POST', { password: 'TestPassword@2026', name: 'Tutor CHE', username: 'tutor_del_che', department_code: 'CHE' }, admin);
  assert.equal(tDelChe.status, 201);
  const tDelCe = await request('/tutors', 'POST', { password: 'TestPassword@2026', name: 'Tutor CE', username: 'tutor_del_ce', department_code: 'CE' }, admin);
  assert.equal(tDelCe.status, 201);
  const tutorChe = await completePasswordChange(await login('tutor_del_che', 'TestPassword@2026'), 'TestPassword@2026');
  await completePasswordChange(await login('tutor_del_ce', 'TestPassword@2026'), 'TestPassword@2026');

  const s1Res = await request('/students', 'POST', { password: 'TestPassword@2026', name: 'DEL TEST ONE', prn: 'PRNDEL1001', class_course: 'CHE', semester: 1, gender: 'male' }, admin);
  assert.equal(s1Res.status, 201);
  const s2Res = await request('/students', 'POST', { password: 'TestPassword@2026', name: 'DEL TEST TWO', prn: 'PRNDEL1002', class_course: 'CE', semester: 2, gender: 'female' }, admin);
  assert.equal(s2Res.status, 201);
  const s3Res = await request('/students', 'POST', { password: 'TestPassword@2026', name: 'DEL TEST THREE', prn: 'PRNDEL1003', class_course: 'CHE', semester: 1, gender: 'female' }, admin);
  assert.equal(s3Res.status, 201);

  const stu1Id = Number(s1Res.data.id);
  const stu2Id = Number(s2Res.data.id);
  const stu3Id = Number(s3Res.data.id);
  const stu1Token = await completePasswordChange(
    await login(s1Res.data.username, 'TestPassword@2026'),
    'TestPassword@2026',
    'StudentDel@1234'
  );

  const { rows: catRows } = await pool.query('SELECT id FROM categories WHERE is_active = true LIMIT 1');
  const catId = catRows[0].id;
  const evRes = await request('/events', 'POST', {
    name: 'Deletion Audit Event', category_id: catId, date: '2026-12-15', time: '10:00', venue: 'Auditorium', max_participants: 20,
    first_place_points: 10, participation_points: 2,
  }, admin);
  assert.equal(evRes.status, 201);
  const eventId = Number(evRes.data.id);

  const regRes = await request(`/registrations/event/${eventId}`, 'POST', undefined, stu1Token);
  assert.equal(regRes.status, 201);

  const { rows: judgeRows } = await pool.query('SELECT id FROM judges LIMIT 1');
  const judgeId = judgeRows[0].id;
  await pool.query('INSERT INTO judge_assignments (judge_id, event_id) VALUES ($1, $2)', [judgeId, eventId]);
  await pool.query('INSERT INTO scores (event_id, student_id, judge_id, score, submitted) VALUES ($1, $2, $3, 95, true)', [eventId, stu1Id, judgeId]);
  await pool.query('INSERT INTO results (event_id, student_id, final_score, position, points_awarded, finalized) VALUES ($1, $2, 95, 1, 12, true)', [eventId, stu1Id]);
  await pool.query("UPDATE events SET results_finalized = true, status = 'completed' WHERE id = $1", [eventId]);
  const certRes = await request('/certificates', 'POST', { studentId: stu1Id, eventId, certType: 'first' }, admin);
  assert.equal(certRes.status, 201);

  assert.equal((await request('/students/not-a-number', 'DELETE', undefined, admin)).status, 400);
  assert.equal((await request('/students/0', 'DELETE', undefined, admin)).status, 400);
  assert.equal((await request('/students/999999', 'DELETE', undefined, admin)).status, 404);

  assert.equal((await request(`/students/${stu1Id}`, 'DELETE')).status, 401);
  assert.equal((await request(`/students/${stu2Id}`, 'DELETE', undefined, stu1Token)).status, 403);
  assert.equal((await request(`/students/${stu1Id}`, 'DELETE', undefined, stu1Token)).status, 403);
  assert.equal((await request(`/students/${stu1Id}`, 'DELETE', undefined, judgeToken)).status, 403);
  assert.equal((await request(`/students/${stu2Id}`, 'DELETE', undefined, tutorChe)).status, 403);

  const activeBefore = await request('/students?search=PRNDEL1001', 'GET', undefined, admin);
  assert.equal(activeBefore.status, 200);
  assert.equal(activeBefore.data.data.length, 1);

  const del1 = await request(`/students/${stu1Id}`, 'DELETE', undefined, admin);
  assert.equal(del1.status, 200);
  assert.equal(del1.data.success, true);
  assert.equal(del1.data.mode, 'deactivated');
  assert.equal(del1.data.prn, 'PRNDEL1001');
  assert.equal(del1.data.preservedRecords.eventRegistrations, 1);
  assert.equal(del1.data.preservedRecords.scores, 1);
  assert.equal(del1.data.preservedRecords.results, 1);
  assert.equal(del1.data.preservedRecords.certificates, 1);

  assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM event_registrations WHERE student_id = $1', [stu1Id])).rows[0].c, 1);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM scores WHERE student_id = $1', [stu1Id])).rows[0].c, 1);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM results WHERE student_id = $1', [stu1Id])).rows[0].c, 1);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM certificates WHERE student_id = $1', [stu1Id])).rows[0].c, 1);

  const { rows: stu1UserRows } = await pool.query('SELECT user_id FROM students WHERE id = $1', [stu1Id]);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM sessions WHERE user_id = $1', [stu1UserRows[0].user_id])).rows[0].c, 0);
  assert.equal((await request('/students/me', 'GET', undefined, stu1Token)).status, 401);
  assert.equal((await request('/auth/login', 'POST', { username: s1Res.data.username, password: 'StudentDel@1234' })).status, 403);

  const { rows: auditRows } = await pool.query(
    "SELECT details FROM audit_logs WHERE action = 'DELETE' AND entity_type = 'students' AND entity_id = $1 ORDER BY id DESC LIMIT 1",
    [String(stu1Id)]
  );
  assert.ok(auditRows[0] && auditRows[0].details.includes('PRNDEL1001'));

  const activeAfter = await request('/students?search=PRNDEL1001', 'GET', undefined, admin);
  assert.equal(activeAfter.data.data.length, 0);
  const inactiveAfter = await request('/students?search=PRNDEL1001&status=inactive', 'GET', undefined, admin);
  assert.equal(inactiveAfter.data.data.length, 1);
  assert.equal(inactiveAfter.data.data[0].is_active, 0);
  const allAfter = await request('/students?search=PRNDEL1001&status=all', 'GET', undefined, admin);
  assert.equal(allAfter.data.data.length, 1);

  const repeatDel = await request(`/students/${stu1Id}`, 'DELETE', undefined, admin);
  assert.equal(repeatDel.status, 409);
  assert.equal(repeatDel.data.alreadyInactive, true);

  const tutorDel = await request(`/students/${stu3Id}`, 'DELETE', undefined, tutorChe);
  assert.equal(tutorDel.status, 200);
});
