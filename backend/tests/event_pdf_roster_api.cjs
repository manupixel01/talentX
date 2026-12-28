const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;
let pool;

before(async () => {
  await prepareTestDatabase('event_pdf_roster_api');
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

test('event registration endpoints return complete student and relay/group team fields with strict RBAC', async () => {
  const admin = await login('admin1', 'Admin@123');
  const judge = await login('judge1', 'Judge@123');

  async function createStudent(name, prn, dept, semester) {
    const res = await request('/students', {
      method: 'POST',
      token: admin,
      body: { password: 'TestPassword@2026', name, prn, class_course: dept, semester, gender: 'male' },
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    assert.equal(res.data.temporary_password, undefined);
    const tok = await login(prn, 'TestPassword@2026');
    assert.equal(
      (await request('/auth/change-password', {
        method: 'POST',
        token: tok,
        body: { currentPassword: 'TestPassword@2026', newPassword: 'RosterStu@1234' },
      })).status,
      200
    );
    return { id: res.data.id, prn, name, dept, semester, chest_number: res.data.chest_number, token: tok };
  }

  async function createTutor(name, username, dept) {
    const res = await request('/tutors', {
      method: 'POST',
      token: admin,
      body: { password: 'TestPassword@2026', name, username, department_code: dept },
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    const tok = await login(username, 'TestPassword@2026');
    assert.equal(
      (await request('/auth/change-password', {
        method: 'POST',
        token: tok,
        body: { currentPassword: 'TestPassword@2026', newPassword: 'RosterTut@1234' },
      })).status,
      200
    );
    return { id: res.data.id, token: tok, dept };
  }

  const cheTutor = await createTutor('CHE Tutor', 'pdf_tutor_che', 'CHE');
  const ceTutor = await createTutor('CE Tutor', 'pdf_tutor_ce', 'CE');

  const cheStudents = [];
  for (let i = 1; i <= 4; i++) {
    cheStudents.push(await createStudent(`CHE Athlete ${i}`, `PDFCHE0${i}`, 'CHE', 3));
  }
  const ceStudents = [];
  for (let i = 1; i <= 4; i++) {
    ceStudents.push(await createStudent(`CE Athlete ${i}`, `PDFCE0${i}`, 'CE', 5));
  }

  const { rows: cats } = await pool.query('SELECT id, name FROM categories');
  const artsCat = cats.find((c) => c.name === 'Arts');
  const trackCat = cats.find((c) => c.name === 'Track & Field Boys');
  assert.ok(artsCat && trackCat);

  const indEv = await request('/events', {
    method: 'POST',
    token: admin,
    body: {
      name: 'PDF 100m Sprint',
      category_id: trackCat.id,
      date: '2026-12-22',
      time: '09:30',
      venue: 'Main Track',
      group_size: 1,
      max_participants: 20,
    },
  });
  assert.equal(indEv.status, 201);
  const indEventId = indEv.data.id;

  const grpEv = await request('/events', {
    method: 'POST',
    token: admin,
    body: {
      name: 'PDF Group Song',
      category_id: artsCat.id,
      date: '2026-12-23',
      time: '14:00',
      venue: 'Main Hall',
      group_size: 3,
      max_participants: 30,
    },
  });
  assert.equal(grpEv.status, 201);
  const grpEventId = grpEv.data.id;

  const relayEv = await request('/events', {
    method: 'POST',
    token: admin,
    body: {
      name: 'PDF 4x100m Relay',
      category_id: trackCat.id,
      date: '2026-12-24',
      time: '16:00',
      venue: 'Athletics Arena',
      group_size: 4,
      max_participants: 32,
    },
  });
  assert.equal(relayEv.status, 201);
  const relayEventId = relayEv.data.id;

  const emptyEv = await request('/events', {
    method: 'POST',
    token: admin,
    body: {
      name: 'PDF Empty Solo',
      category_id: artsCat.id,
      group_size: 1,
      max_participants: 10,
    },
  });
  assert.equal(emptyEv.status, 201);
  const emptyEventId = emptyEv.data.id;

  // Assign judge1 ONLY to indEventId
  const { rows: jRows } = await pool.query(
    "SELECT id FROM judges WHERE user_id = (SELECT id FROM users WHERE username = 'judge1')"
  );
  await request(`/events/${indEventId}/judges`, {
    method: 'POST',
    token: admin,
    body: { judgeId: jRows[0].id },
  });

  // Register 2 students in individual event
  assert.equal((await request(`/registrations/event/${indEventId}`, { method: 'POST', token: cheStudents[0].token })).status, 201);
  assert.equal((await request(`/registrations/event/${indEventId}`, { method: 'POST', token: ceStudents[0].token })).status, 201);

  // Register 3-member group in group event
  const grpCreate = await request(`/group-registrations/event/${grpEventId}`, {
    method: 'POST',
    token: cheStudents[1].token,
    body: { prns: [cheStudents[2].prn, cheStudents[3].prn], team_name: 'Harmony Trio' },
  });
  assert.equal(grpCreate.status, 201, JSON.stringify(grpCreate.data));
  const { rows: invRows } = await pool.query(
    'SELECT id FROM group_registrations WHERE event_id = $1 AND status = $2',
    [grpEventId, 'pending']
  );
  const groupId = invRows[0].id;
  assert.equal((await request(`/group-registrations/${groupId}/respond`, { method: 'POST', token: cheStudents[2].token, body: { action: 'accept' } })).status, 200);
  assert.equal((await request(`/group-registrations/${groupId}/respond`, { method: 'POST', token: cheStudents[3].token, body: { action: 'accept' } })).status, 200);

  // Register CHE & CE relay teams
  const cheRelay = await request(`/relay/events/${relayEventId}/teams`, {
    method: 'POST',
    token: cheTutor.token,
    body: { team_name: 'CHE Flyers', studentIds: cheStudents.map((s) => s.id) },
  });
  assert.equal(cheRelay.status, 201, JSON.stringify(cheRelay.data));

  const ceRelay = await request(`/relay/events/${relayEventId}/teams`, {
    method: 'POST',
    token: ceTutor.token,
    body: { team_name: 'CE Bolts', studentIds: ceStudents.map((s) => s.id) },
  });
  assert.equal(ceRelay.status, 201, JSON.stringify(ceRelay.data));

  // 1. Admin GET /registrations/event/:id returns all student fields for individual event
  const indRoster = await request(`/registrations/event/${indEventId}`, { token: admin });
  assert.equal(indRoster.status, 200);
  assert.equal(indRoster.data.length, 2);
  for (const row of indRoster.data) {
    assert.ok(row.student_name);
    assert.ok(row.prn);
    assert.ok(row.chest_number);
    assert.ok(row.department);
    assert.ok(row.department_name);
    assert.ok(Number.isInteger(row.semester));
    assert.equal(row.status, 'registered');
  }

  // 2. Admin GET /registrations/event/:id returns all group members + team_name
  const grpRoster = await request(`/registrations/event/${grpEventId}`, { token: admin });
  assert.equal(grpRoster.status, 200);
  assert.equal(grpRoster.data.length, 3);
  for (const row of grpRoster.data) {
    assert.equal(row.team_name, 'Harmony Trio');
    assert.ok(row.prn);
    assert.ok(row.chest_number);
    assert.equal(row.department, 'CHE');
    assert.equal(row.semester, 3);
  }

  // 3. Admin GET /registrations/event/:id returns ALL 8 relay team members + team names
  const relayRoster = await request(`/registrations/event/${relayEventId}`, { token: admin });
  assert.equal(relayRoster.status, 200);
  assert.equal(relayRoster.data.length, 8);
  const flyers = relayRoster.data.filter((r) => r.team_name === 'CHE Flyers');
  const bolts = relayRoster.data.filter((r) => r.team_name === 'CE Bolts');
  assert.equal(flyers.length, 4);
  assert.equal(bolts.length, 4);
  assert.deepEqual(flyers.map((r) => r.prn).sort(), cheStudents.map((s) => s.prn).sort());
  assert.deepEqual(bolts.map((r) => r.prn).sort(), ceStudents.map((s) => s.prn).sort());

  // 4. Empty event returns []
  const emptyRoster = await request(`/registrations/event/${emptyEventId}`, { token: admin });
  assert.equal(emptyRoster.status, 200);
  assert.deepEqual(emptyRoster.data, []);

  // 5. GET /registrations?event_ids=... returns strictly selected events and includes team_name
  const multiRoster = await request(`/registrations?event_ids=${indEventId},${relayEventId}&limit=10000&page=1`, {
    token: admin,
  });
  assert.equal(multiRoster.status, 200);
  assert.equal(multiRoster.data.total, 10);
  assert.equal(multiRoster.data.data.length, 10);
  assert.equal(
    multiRoster.data.data.some((r) => r.event_id === grpEventId),
    false,
    'Unrelated group event must not be included'
  );
  assert.equal(
    multiRoster.data.data.filter((r) => r.event_id === relayEventId && r.team_name === 'CHE Flyers').length,
    4
  );

  // Invalid event_ids rejected with 400
  assert.equal((await request('/registrations?event_ids=abc', { token: admin })).status, 400);

  // 6. RBAC checks: unauthenticated -> 401, student/tutor -> 403, unassigned judge -> 403, assigned judge -> no PRN/dept/sem
  assert.equal((await request(`/registrations/event/${indEventId}`)).status, 401);
  assert.equal((await request(`/registrations?event_ids=${indEventId}`)).status, 401);
  assert.equal((await request(`/registrations/event/${indEventId}`, { token: cheStudents[0].token })).status, 403);
  assert.equal((await request(`/registrations?event_ids=${indEventId}`, { token: cheStudents[0].token })).status, 403);
  assert.equal((await request(`/registrations/event/${indEventId}`, { token: cheTutor.token })).status, 403);
  assert.equal((await request(`/registrations?event_ids=${indEventId}`, { token: cheTutor.token })).status, 403);
  assert.equal((await request(`/registrations/event/${relayEventId}`, { token: judge })).status, 403);

  const judgeAssigned = await request(`/registrations/event/${indEventId}`, { token: judge });
  assert.equal(judgeAssigned.status, 200);
  assert.equal(judgeAssigned.data.length, 2);
  for (const row of judgeAssigned.data) {
    assert.ok(row.student_name);
    assert.equal(row.prn, undefined);
    assert.equal(row.department, undefined);
    assert.equal(row.semester, undefined);
  }
});
