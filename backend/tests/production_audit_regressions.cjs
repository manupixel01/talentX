const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;
let pool;

before(async () => {
  await prepareTestDatabase('production_audit_regressions');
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
  const r = await request('/auth/login', { method: 'POST', body: { username, password } });
  assert.equal(r.status, 200, `Login failed for ${username}: ${JSON.stringify(r.data)}`);
  return r.data;
}

test('judge-only relay scoring, deactivated judge score exclusion on finalize, and concurrent finalize safety', async () => {
  const admin = await login('admin1', 'Admin@123');
  const judge1Auth = await login('judge1', 'Judge@123');

  // Create CHE tutor and second judge
  const tCheCreate = await request('/tutors', {
    method: 'POST',
    token: admin.token,
    body: { password: 'TestPassword@2026', name: 'Audit CHE Tutor', username: 'audit_tutor_che', department_code: 'CHE' },
  });
  assert.equal(tCheCreate.status, 201, JSON.stringify(tCheCreate.data));
  const tCheTemp = await login('audit_tutor_che', 'TestPassword@2026');
  assert.equal((await request('/auth/change-password', {
    method: 'POST',
    token: tCheTemp.token,
    body: { currentPassword: 'TestPassword@2026', newPassword: 'TutorChe@Password123' },
  })).status, 200);
  const tutorChe = await login('audit_tutor_che', 'TutorChe@Password123');

  const j2Create = await request('/judges', {
    method: 'POST',
    token: admin.token,
    body: { name: 'Deactivated Judge', username: 'audit_rel_judge2', password: 'Judge2@Password123' },
  });
  assert.equal(j2Create.status, 201, JSON.stringify(j2Create.data));
  assert.equal(j2Create.data.temporary_password, undefined);
  const j2Auth = await login('audit_rel_judge2', 'Judge2@Password123');
  assert.equal((await request('/judges/my/profile', {
    method: 'PUT',
    token: judge1Auth.token,
    body: { name: 'Judge 1', email: 'judge1@audit.local', phone: '9000000001' },
  })).status, 200);
  assert.equal((await request('/judges/my/profile', {
    method: 'PUT',
    token: j2Auth.token,
    body: { name: 'Deactivated Judge', email: 'judge2@audit.local', phone: '9000000002' },
  })).status, 200);

  const { rows: j1Rows } = await pool.query("SELECT id FROM judges WHERE user_id = (SELECT id FROM users WHERE username = 'judge1') LIMIT 1");
  const judge1Id = j1Rows[0].id;
  const judge2Id = j2Create.data.id;

  // Create Track & Field relay event (group_size = 4)
  const { rows: tfCats } = await pool.query("SELECT id FROM categories WHERE name = 'Track & Field Boys' LIMIT 1");
  const tfCatId = tfCats[0].id;
  const relayEvRes = await request('/events', {
    method: 'POST',
    token: admin.token,
    body: {
      name: 'Audit 4x400m Relay',
      category_id: tfCatId,
      date: '2026-11-10',
      max_participants: 40,
      group_size: 4,
      first_place_points: 10,
      participation_points: 1,
    },
  });
  assert.equal(relayEvRes.status, 201);
  const relayId = relayEvRes.data.id;

  // Create 4 CHE students
  const studentIds = [];
  let firstStudentCreds = null;
  for (let i = 1; i <= 4; i++) {
    const cr = await request('/students', {
      method: 'POST',
      token: tutorChe.token,
      body: { password: 'TestPassword@2026',
        name: `Relay Runner ${i}`,
        prn: `AUDPRN${i}`,
        admission_number: `AUDADM${i}`,
        class_course: 'CHE',
        semester: 1,
        gender: 'male',
        username: `aud_rel_stu_${i}`,
      },
    });
    assert.equal(cr.status, 201, JSON.stringify(cr.data));
    studentIds.push(cr.data.id);
    if (i === 1) firstStudentCreds = { username: `AUDPRN${i}`, password: 'TestPassword@2026' };
  }

  // Tutor adds relay team of 4 from CHE
  const teamRes = await request(`/relay/events/${relayId}/teams`, {
    method: 'POST',
    token: tutorChe.token,
    body: { team_name: 'CHE Flyers', studentIds },
  });
  assert.equal(teamRes.status, 201, JSON.stringify(teamRes.data));

  // Assign both judges to relay event
  assert.equal((await request(`/events/${relayId}/judges`, { method: 'POST', token: admin.token, body: { judgeId: judge1Id } })).status, 201);
  assert.equal((await request(`/events/${relayId}/judges`, { method: 'POST', token: admin.token, body: { judgeId: judge2Id } })).status, 201);

  // Student, tutor, and admin cannot enter or submit relay scores
  const stuLogin = await login(firstStudentCreds.username, firstStudentCreds.password);
  assert.equal((await request('/auth/change-password', {
    method: 'POST',
    token: stuLogin.token,
    body: { currentPassword: firstStudentCreds.password, newPassword: 'Runner1@Password123' },
  })).status, 200);
  const stuAuth = await login(firstStudentCreds.username, 'Runner1@Password123');

  const payloadScores = studentIds.map((sid) => ({ student_id: sid, score: 88, remarks: 'Attempt' }));
  for (const actorToken of [stuAuth.token, tutorChe.token, admin.token]) {
    const putTry = await request(`/scores/event/${relayId}/judge`, {
      method: 'PUT',
      token: actorToken,
      body: { scores: payloadScores },
    });
    assert.equal(putTry.status, 403);
    const submitTry = await request(`/scores/event/${relayId}/submit`, {
      method: 'POST',
      token: actorToken,
    });
    assert.equal(submitTry.status, 403);
  }

  // Both judges save & submit scores (judge1 = 92, judge2 = 40)
  assert.equal((await request(`/scores/event/${relayId}/judge`, {
    method: 'PUT',
    token: judge1Auth.token,
    body: { scores: studentIds.map((sid) => ({ student_id: sid, score: 92, remarks: 'Gold pace' })) },
  })).status, 200);
  assert.equal((await request(`/scores/event/${relayId}/submit`, { method: 'POST', token: judge1Auth.token })).status, 200);

  assert.equal((await request(`/scores/event/${relayId}/judge`, {
    method: 'PUT',
    token: j2Auth.token,
    body: { scores: studentIds.map((sid) => ({ student_id: sid, score: 40, remarks: 'Old score' })) },
  })).status, 200);
  assert.equal((await request(`/scores/event/${relayId}/submit`, { method: 'POST', token: j2Auth.token })).status, 200);

  // Deactivate judge2 before finalization
  assert.equal((await request(`/judges/${judge2Id}`, { method: 'DELETE', token: admin.token })).status, 200);

  // Admin scores matrix must ignore deactivated judge2
  const scoreMatrix = await request(`/scores/event/${relayId}`, { token: admin.token });
  assert.equal(scoreMatrix.status, 200);
  assert.equal(scoreMatrix.data.length, 4);
  assert.equal(scoreMatrix.data[0].avg_score, 92);

  // Concurrent finalization: only 1 succeeds (200), duplicates return 409
  const finResults = await Promise.all([
    request(`/results/event/${relayId}/finalize`, { method: 'POST', token: admin.token }),
    request(`/results/event/${relayId}/finalize`, { method: 'POST', token: admin.token }),
    request(`/results/event/${relayId}/finalize`, { method: 'POST', token: admin.token }),
  ]);
  const fin200 = finResults.filter((r) => r.status === 200);
  const fin409 = finResults.filter((r) => r.status === 409);
  assert.equal(fin200.length, 1);
  assert.equal(fin409.length, 2);

  // Final score must be 92 (deactivated judge's 40 excluded!)
  const eventResults = await request(`/results/event/${relayId}`, { token: admin.token });
  assert.equal(eventResults.status, 200);
  assert.equal(eventResults.data.length, 4);
  for (const row of eventResults.data) {
    assert.equal(row.final_score, 92);
    assert.equal(row.points_awarded, 11); // 10 first_place + 1 participation
  }

  const correctionScores = studentIds.map((sid, index) => ({ student_id: sid, score: index === 0 ? 100 : 92, remarks: 'Verified correction' }));
  assert.equal((await request(`/results/event/${relayId}/correct`, { method: 'POST', token: admin.token, body: { reason: 'Corrected transcription error', scores: correctionScores } })).status, 403);
  assert.equal((await request(`/results/event/${relayId}/correct`, { method: 'POST', token: judge1Auth.token, body: { reason: 'short', scores: correctionScores } })).status, 400);
  const corrected = await request(`/results/event/${relayId}/correct`, {
    method: 'POST', token: judge1Auth.token,
    body: { reason: 'Corrected transcription error after reviewing signed score sheet', scores: correctionScores },
  });
  assert.equal(corrected.status, 200, JSON.stringify(corrected.data));
  assert.equal(corrected.data.find((row) => row.student_id === studentIds[0]).final_score, 100);
  assert.equal(corrected.data.find((row) => row.student_id === studentIds[1]).position, 2);
  assert.equal(corrected.data.find((row) => row.student_id === studentIds[1]).points_awarded, 4);

  // Concurrent duplicate certificate issuance -> strictly 1 created
  const certReqs = await Promise.all([
    request('/certificates', { method: 'POST', token: admin.token, body: { studentId: studentIds[0], eventId: relayId, certType: 'first' } }),
    request('/certificates', { method: 'POST', token: admin.token, body: { studentId: studentIds[0], eventId: relayId, certType: 'first' } }),
    request('/certificates', { method: 'POST', token: admin.token, body: { studentId: studentIds[0], eventId: relayId, certType: 'first' } }),
  ]);
  assert.equal(certReqs.filter((r) => r.status === 201).length, 1);
  assert.equal(certReqs.filter((r) => r.status === 409).length, 2);
});

test('concurrent judge assignment respects max 5 active judges and rejects inactive judge', async () => {
  const admin = await login('admin1', 'Admin@123');
  const { rows: cats } = await pool.query("SELECT id FROM categories WHERE name = 'Arts' LIMIT 1");
  const ev = await request('/events', {
    method: 'POST',
    token: admin.token,
    body: { name: 'Judge Cap Test Event', category_id: cats[0].id, max_participants: 20 },
  });
  assert.equal(ev.status, 201);
  const evId = ev.data.id;

  const createdJudgeIds = [];
  for (let i = 1; i <= 6; i++) {
    const j = await request('/judges', {
      method: 'POST',
      token: admin.token,
      body: { name: `Cap Judge ${i}`, username: `cap_judge_${i}`, password: `CapJudge${i}@Pass123` },
    });
    assert.equal(j.status, 201);
    createdJudgeIds.push(j.data.id);
  }

  // Concurrently assign 6 judges -> max 5 succeed, at least 1 rejected with 400
  const assignResults = await Promise.all(
    createdJudgeIds.map((jid) => request(`/events/${evId}/judges`, { method: 'POST', token: admin.token, body: { judgeId: jid } }))
  );
  assert.equal(assignResults.filter((r) => r.status === 201).length, 5);
  assert.equal(assignResults.filter((r) => r.status === 400).length, 1);

  // Deactivated or non-existent judge cannot be assigned
  assert.equal((await request(`/judges/${createdJudgeIds[5]}`, { method: 'DELETE', token: admin.token })).status, 200);
  const inactiveAssign = await request(`/events/${evId}/judges`, {
    method: 'POST',
    token: admin.token,
    body: { judgeId: createdJudgeIds[5] },
  });
  assert.equal(inactiveAssign.status, 404);
});

test('category partial update preserves description, blank username rejected, and invalid numeric IDs return 400 instead of 500', async () => {
  const admin = await login('admin1', 'Admin@123');
  const stuCreate = await request('/students', {
    method: 'POST',
    token: admin.token,
    body: { password: 'TestPassword@2026', name: 'Bad Param Test Student', prn: 'AUDPARAM1', class_course: 'CHE', semester: 1, gender: 'male' },
  });
  assert.equal(stuCreate.status, 201);
  const stuTemp = await login('AUDPARAM1', 'TestPassword@2026');
  assert.equal((await request('/auth/change-password', {
    method: 'POST',
    token: stuTemp.token,
    body: { currentPassword: 'TestPassword@2026', newPassword: 'AuditStu@Password123' },
  })).status, 200);
  const stu = await login('AUDPARAM1', 'AuditStu@Password123');

  // Category partial PUT preserves omitted fields & rejects blank name
  const catCreate = await request('/categories', {
    method: 'POST',
    token: admin.token,
    body: { name: 'Audit Category', description: 'Keep me intact', color: '#112233', icon: 'music' },
  });
  assert.equal(catCreate.status, 201);
  const catId = catCreate.data.id;

  const blankPut = await request(`/categories/${catId}`, { method: 'PUT', token: admin.token, body: { name: '   ' } });
  assert.equal(blankPut.status, 400);

  const partialPut = await request(`/categories/${catId}`, { method: 'PUT', token: admin.token, body: { name: 'Audit Category Updated' } });
  assert.equal(partialPut.status, 200);

  const catsAfter = await request('/categories', { token: admin.token });
  const updatedCat = catsAfter.data.find((c) => c.id === catId);
  assert.equal(updatedCat.name, 'Audit Category Updated');
  assert.equal(updatedCat.description, 'Keep me intact');
  assert.equal(updatedCat.color, '#112233');
  assert.equal(updatedCat.icon, 'music');

  // Student update rejects whitespace username
  const { rows: stuRows } = await pool.query('SELECT id, name, prn, admission_number, department_code, semester FROM students ORDER BY id ASC LIMIT 1');
  const sRow = stuRows[0];
  const badUsernamePut = await request(`/students/${sRow.id}`, {
    method: 'PUT',
    token: admin.token,
    body: {
      name: sRow.name,
      prn: sRow.prn,
      admission_number: sRow.admission_number,
      department_code: sRow.department_code,
      semester: sRow.semester,
      username: '   ',
    },
  });
  assert.equal(badUsernamePut.status, 400);

  // Invalid numeric ID / query parameter checks must never return 500
  const checks = [
    await request('/scores/event/abc/submit', { method: 'POST', token: admin.token }), // requireJudge -> 403 or 400, check with judge below
    await request('/certificates?student_id=abc', { token: admin.token }),
    await request('/certificates?event_id=abc', { token: admin.token }),
    await request('/certificates/student/abc', { token: admin.token }),
    await request('/notifications/abc/read', { method: 'PUT', token: admin.token }),
    await request('/registrations/event/abc', { method: 'DELETE', token: stu.token }),
    await request('/group-registrations/abc', { method: 'DELETE', token: stu.token }),
    await request('/group-registrations/event/abc', { token: admin.token }),
    await request('/points/departments?event_id=abc', { token: admin.token }),
    await request('/points/departments?category_id=abc', { token: admin.token }),
    await request('/points/student/abc', { token: admin.token }),
    await request('/tournaments/abc/teams', { method: 'POST', token: admin.token, body: { team_id: 1 } }),
    await request('/tournaments/abc/teams/xyz', { method: 'DELETE', token: admin.token }),
    await request('/tournaments/abc/generate-fixtures', { method: 'POST', token: admin.token }),
    await request('/tournaments/abc/matches/xyz', { method: 'PUT', token: admin.token, body: {} }),
    await request('/calendar/abc', { method: 'PUT', token: admin.token, body: {} }),
    await request('/calendar/abc', { method: 'DELETE', token: admin.token }),
  ];

  // Skip first item (admin hitting requireJudge gets 403), test judge1 on /scores/event/abc/submit separately
  for (let i = 1; i < checks.length; i++) {
    assert.equal(checks[i].status, 400, `Check #${i} expected 400, got ${checks[i].status}: ${JSON.stringify(checks[i].data)}`);
  }

  const j1 = await login('judge1', 'Judge@123');
  assert.equal((await request('/judges/my/profile', {
    method: 'PUT',
    token: j1.token,
    body: { name: 'Judge 1', email: 'judge1@audit.local', phone: '9000000001' },
  })).status, 200);
  const badJudgeSubmit = await request('/scores/event/abc/submit', { method: 'POST', token: j1.token });
  assert.equal(badJudgeSubmit.status, 400);
});
