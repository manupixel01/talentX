const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;

after(async () => {
  if (server) server.close();
  if (closeDB) await closeDB();
});

test('admin analytics API security, validation, deduplication, and filters', async () => {
  await prepareTestDatabase('admin_analytics');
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
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data.token;
  }

  const admin = await login('admin1', 'Admin@123');
  const superadmin = await login('superadmin', 'Admin@123');
  const judge = await login('judge1', 'Judge@123');

  // Create a tutor and login as tutor + student
  const tutorRes = await request('/tutors', 'POST', { password: 'TestPassword@2026', name: 'Analytics Tutor', username: 'tutor_analytics_che', department_code: 'CHE' }, admin);
  assert.equal(tutorRes.status, 201);
  const tutor = await login('tutor_analytics_che', 'TestPassword@2026');
  assert.equal(
    (await request('/auth/change-password', 'POST', { currentPassword: 'TestPassword@2026', newPassword: 'TutorTest@12345' }, tutor)).status,
    200
  );

  const stuCreate = await request(
    '/students',
    'POST',
    { password: 'TestPassword@2026', name: 'ANALYTICS STUDENT ONE', prn: 'PRNANA1001', class_course: 'CHE', semester: 3, gender: 'female' },
    admin
  );
  assert.equal(stuCreate.status, 201);
  assert.equal(stuCreate.data.temporary_password, undefined);
  const stuId = stuCreate.data.id;
  const stuToken = await login(stuCreate.data.username, 'TestPassword@2026');
  assert.equal(
    (await request('/auth/change-password', 'POST', { currentPassword: 'TestPassword@2026', newPassword: 'StudentAna@1234' }, stuToken)).status,
    200
  );

  // 1. Authorization checks: only admin & superadmin allowed
  assert.equal((await request('/dashboard/admin-analytics')).status, 401);
  assert.equal((await request('/dashboard/admin-analytics', 'GET', undefined, stuToken)).status, 403);
  assert.equal((await request('/dashboard/admin-analytics', 'GET', undefined, tutor)).status, 403);
  assert.equal((await request('/dashboard/admin-analytics', 'GET', undefined, judge)).status, 403);
  assert.equal((await request('/dashboard/admin-analytics/filters', 'GET', undefined, tutor)).status, 403);

  assert.equal((await request('/dashboard/admin-analytics/filters', 'GET', undefined, admin)).status, 200);
  assert.equal((await request('/dashboard/admin-analytics', 'GET', undefined, superadmin)).status, 200);

  // 2. Backend filter validation
  assert.equal((await request('/dashboard/admin-analytics?academic_year=bad', 'GET', undefined, admin)).status, 400);
  assert.equal((await request('/dashboard/admin-analytics?month=2026-99', 'GET', undefined, admin)).status, 400);
  assert.equal((await request('/dashboard/admin-analytics?category=music', 'GET', undefined, admin)).status, 400);
  assert.equal((await request('/dashboard/admin-analytics?department=UNKNOWNDEPT', 'GET', undefined, admin)).status, 400);

  // 3. Verify deduplication across Arts events, Sports events, and Sports teams for a filtered month
  const { rows: catRows } = await pool.query("SELECT id, name FROM categories WHERE name IN ('Arts', 'Sports')");
  const artsCatId = catRows.find((c) => c.name === 'Arts').id;
  const sportsCatId = catRows.find((c) => c.name === 'Sports').id;

  const artsEvRes = await request(
    '/events',
    'POST',
    {
      name: 'Analytics Solo Recital',
      category_id: artsCatId,
      date: '2026-10-15',
      academic_year: '2026-2027',
      max_participants: 20,
      status: 'upcoming',
    },
    admin
  );
  assert.equal(artsEvRes.status, 201);

  const sportsEvRes = await request(
    '/events',
    'POST',
    {
      name: 'Analytics Track Dash',
      category_id: sportsCatId,
      date: '2026-10-16',
      academic_year: '2026-2027',
      max_participants: 20,
      status: 'upcoming',
    },
    admin
  );
  assert.equal(sportsEvRes.status, 201);

  // Register same student in BOTH events and move both registrations into distinct test month 2026-10
  assert.equal((await request(`/registrations/event/${artsEvRes.data.id}`, 'POST', {}, stuToken)).status, 201);
  assert.equal((await request(`/registrations/event/${sportsEvRes.data.id}`, 'POST', {}, stuToken)).status, 201);
  await pool.query(
    `UPDATE event_registrations SET registered_at = TIMESTAMPTZ '2026-10-10 10:00:00+00' WHERE student_id = $1 AND event_id = ANY($2::int[])`,
    [stuId, [artsEvRes.data.id, sportsEvRes.data.id]]
  );

  // Also add the SAME student as accepted captain of a newly created CHE team in 2026-10
  const { rows: teamIns } = await pool.query(
    `INSERT INTO sports_teams (name, sport, department_code, department_name, captain_student_id, status, created_by, created_at)
     VALUES ('Analytics Blazers', 'Cricket', 'CHE', 'COMPUTER HARDWARE ENGEENING', $1, 'active', $2, TIMESTAMPTZ '2026-10-11 10:00:00+00')
     RETURNING id`,
    [stuId, (await pool.query("SELECT id FROM users WHERE username = 'tutor_analytics_che'")).rows[0].id]
  );
  await pool.query(
    `INSERT INTO sports_team_members (team_id, student_id, role, status, invited_at, responded_at, created_at)
     VALUES ($1, $2, 'captain', 'accepted', TIMESTAMPTZ '2026-10-11 10:00:00+00', TIMESTAMPTZ '2026-10-11 10:00:00+00', TIMESTAMPTZ '2026-10-11 10:00:00+00')`,
    [teamIns[0].id, stuId]
  );

  // Query month=2026-10 & department=CHE: student registered in 2 events + 1 team -> totalParticipants MUST equal 1, registrations = 2!
  const octAnalytics = await request('/dashboard/admin-analytics?month=2026-10&department=CHE&academic_year=2026-2027', 'GET', undefined, admin);
  assert.equal(octAnalytics.status, 200, JSON.stringify(octAnalytics.data));
  assert.equal(octAnalytics.data.overview.totalEventRegistrations.value, 2);
  assert.equal(octAnalytics.data.overview.totalParticipants.value, 1, 'Unique participant count must not double-count across events and teams');
  assert.equal(octAnalytics.data.overview.totalSportsTeams.value, 1);
  assert.equal(octAnalytics.data.overview.totalArtsEvents.value, 1);
  assert.equal(octAnalytics.data.overview.totalSportsEvents.value, 1);

  // Filter category=arts -> sports counts must zero out cleanly
  const artsOnly = await request('/dashboard/admin-analytics?month=2026-10&department=CHE&category=arts', 'GET', undefined, admin);
  assert.equal(artsOnly.status, 200);
  assert.equal(artsOnly.data.overview.totalArtsEvents.value, 1);
  assert.equal(artsOnly.data.overview.totalSportsEvents.value, 0);
  assert.equal(artsOnly.data.overview.totalSportsTeams.value, 0);
  assert.equal(artsOnly.data.overview.totalEventRegistrations.value, 1);

  // Filter category=sports -> arts counts must zero out cleanly
  const sportsOnly = await request('/dashboard/admin-analytics?month=2026-10&department=CHE&category=sports', 'GET', undefined, admin);
  assert.equal(sportsOnly.status, 200);
  assert.equal(sportsOnly.data.overview.totalArtsEvents.value, 0);
  assert.equal(sportsOnly.data.overview.totalSportsEvents.value, 1);
  assert.equal(sportsOnly.data.overview.totalSportsTeams.value, 1);

  // Check Tutor analytics & privacy guard (no student PRN/email/phone in payload)
  const fullAnalytics = await request('/dashboard/admin-analytics', 'GET', undefined, admin);
  assert.equal(fullAnalytics.status, 200);
  assert.ok(fullAnalytics.data.tutorAnalytics.totalTutors >= 1);
  assert.ok(fullAnalytics.data.tutorAnalytics.tutors.some((t) => t.name === 'Analytics Tutor' && t.teams_created >= 1));

  const serialized = JSON.stringify(fullAnalytics.data);
  assert.ok(!serialized.includes('PRNANA1001'), 'Analytics payload must not expose student PRNs');
  assert.ok(!serialized.includes('ANALYTICS STUDENT ONE'), 'Analytics payload must not expose individual student names');
});
