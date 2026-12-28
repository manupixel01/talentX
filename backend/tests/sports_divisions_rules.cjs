const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;
let prisma;

before(async () => {
  await prepareTestDatabase('sports_divisions_rules');
  const { app, dbReady } = require('../dist/index');
  const db = require('../dist/db/database');
  prisma = db.prisma;
  closeDB = db.closeDB;
  await dbReady;
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (closeDB) await closeDB();
});

async function request(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); } catch { data = raw; }
  return { status: response.status, data };
}

async function login(username, password) {
  const result = await request('/auth/login', { method: 'POST', body: { username, password } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.token;
}

test('department team caps, one active team per department/sport, and division-safe event registration', async () => {
  const admin = await login('admin1', 'Admin@123');
  const password = 'SportsRules@1234';
  const passwordHash = await bcrypt.hash(password, 4);
  const students = [];
  async function createStudent(prn, department = 'CHE', gender = 'male') {
    const student = await prisma.student.create({
      data: {
        student_id: `SR-${prn}`,
        prn,
        name: `Student ${prn}`,
        department_name: department,
        semester: 2,
        gender,
        department: { connect: { code: department } },
        user: { create: { username: prn, password_hash: passwordHash, role: 'student', is_active: true, approval_status: 'approved' } },
      },
      select: { id: true, prn: true, department_code: true, gender: true },
    });
    students.push(student);
    return student;
  }

  const roster = [];
  for (let i = 1; i <= 21; i++) roster.push(await createStudent(`SRTEAM${String(i).padStart(2, '0')}`));
  const ceStudent = await createStudent('SRTEAMCE01', 'CE');
  const girl = await createStudent('SRGIRL01', 'CHE', 'female');
  const girl2 = await createStudent('SRGIRL02', 'CHE', 'female');
  const girl3 = await createStudent('SRGIRL03', 'CHE', 'female');
  const studentTokens = new Map();
  async function studentToken(student) {
    if (!studentTokens.has(student.prn)) studentTokens.set(student.prn, await login(student.prn, password));
    return studentTokens.get(student.prn);
  }

  const sportCaps = [['Football', 18], ['Cricket', 16], ['Volleyball', 12]];
  const teamIds = new Map();
  for (const [index, [sport, cap]] of sportCaps.entries()) {
    const created = await request('/teams', {
      method: 'POST', token: admin,
      body: { name: `CHE ${sport}`, sport, department_code: 'CHE', captain_prn: roster[0].prn, max_members: 50 },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.max_members, cap, `${sport} must use its configured default roster cap`);
    teamIds.set(sport, created.data.id);

    const duplicate = await request('/teams', {
      method: 'POST', token: admin,
      body: { name: `Another CHE ${sport}`, sport, department_code: 'CHE', captain_prn: roster[index + 1].prn },
    });
    assert.equal(duplicate.status, 409, `${sport} must have one active team per department`);

    for (let member = 1; member < cap; member++) {
      const invited = await request(`/teams/${created.data.id}/invite`, { method: 'POST', token: admin, body: { prn: roster[member].prn } });
      assert.equal(invited.status, 201, `${sport} invite ${member}: ${JSON.stringify(invited.data)}`);
    }
    const overflow = await request(`/teams/${created.data.id}/invite`, { method: 'POST', token: admin, body: { prn: roster[cap].prn } });
    assert.equal(overflow.status, 409, `${sport} must reject an invitation beyond its cap`);
  }

  const footballTeamId = teamIds.get('Football');
  const studentAdminAttempt = await request('/settings/team-limits', {
    method: 'PUT', token: await studentToken(roster[20]), body: { maxMembersBySport: { football: 17 } },
  });
  assert.equal(studentAdminAttempt.status, 403, 'students cannot edit sport team limits');
  const lowered = await request('/settings/team-limits', {
    method: 'PUT', token: admin, body: { maxMembersBySport: { Football: 15 } },
  });
  assert.equal(lowered.status, 200, JSON.stringify(lowered.data));
  assert.equal(lowered.data.maxMembersBySport.football, 15);
  const storedLimit = await prisma.systemSetting.findUnique({ where: { key: 'team_max_members_by_sport' } });
  assert.equal(JSON.parse(storedLimit.value).football, 15, 'sport limit changes must persist in the database');
  const reducedTeam = await request(`/teams/${footballTeamId}`, { token: admin });
  assert.equal(reducedTeam.data.max_members, 15);
  assert.equal(reducedTeam.data.member_count + reducedTeam.data.pending_count, 18, 'reducing a limit must preserve existing roster and invitations');
  const blockedWhileOverLimit = await request(`/teams/${footballTeamId}/invite`, {
    method: 'POST', token: admin, body: { prn: roster[19].prn },
  });
  assert.equal(blockedWhileOverLimit.status, 409, 'an over-limit team cannot invite more members');
  const accept = await request(`/teams/${footballTeamId}/respond`, {
    method: 'POST', token: await studentToken(roster[1]), body: { action: 'accept' },
  });
  assert.equal(accept.status, 409, 'pending invitation acceptance is blocked if the team is over the reduced limit');

  const raised = await request('/settings/team-limits', {
    method: 'PUT', token: admin, body: { maxMembersBySport: { football: 19 } },
  });
  assert.equal(raised.status, 200);
  const concurrentInvites = await Promise.all([
    request(`/teams/${footballTeamId}/invite`, { method: 'POST', token: admin, body: { prn: roster[18].prn } }),
    request(`/teams/${footballTeamId}/invite`, { method: 'POST', token: admin, body: { prn: roster[19].prn } }),
  ]);
  assert.equal(concurrentInvites.filter((result) => result.status === 201).length, 1, 'concurrent invites must not exceed the latest configured limit');
  assert.equal(concurrentInvites.filter((result) => result.status === 409).length, 1);
  const acceptedAtLatestLimit = await request(`/teams/${footballTeamId}/respond`, {
    method: 'POST', token: await studentToken(roster[1]), body: { action: 'accept' },
  });
  assert.equal(acceptedAtLatestLimit.status, 200, 'an invitation can be accepted when it was counted in the current limit');

  const invalidLimit = await request('/settings/team-limits', {
    method: 'PUT', token: admin, body: { maxMembersBySport: { football: 1 } },
  });
  assert.equal(invalidLimit.status, 400, 'team limits must satisfy server-side range validation');
  const meta = await request('/teams/sports', { token: admin });
  assert.equal(meta.data.maxMembersBySport.football, 19, 'team metadata exposes the current configured size');
  const crossDepartmentInvite = await request(`/teams/${footballTeamId}/invite`, { method: 'POST', token: admin, body: { prn: ceStudent.prn } });
  assert.equal(crossDepartmentInvite.status, 403);
  const ceTeam = await request('/teams', {
    method: 'POST', token: admin,
    body: { name: 'CE Football', sport: 'Football', department_code: 'CE', captain_prn: ceStudent.prn },
  });
  assert.equal(ceTeam.status, 201, 'the one-team limit is scoped to each department');
  assert.equal(ceTeam.data.max_members, 19, 'new teams use the latest configured sport limit');

  const categoriesRes = await request('/categories', { token: admin });
  assert.equal(categoriesRes.status, 200);
  const categories = Object.fromEntries(categoriesRes.data.map((category) => [category.name, category]));
  for (const name of [
    'Badminton Boys Singles', 'Badminton Girls Singles', 'Badminton Boys Doubles', 'Badminton Girls Doubles',
    'Track & Field Boys', 'Track & Field Girls',
  ]) assert.ok(categories[name], `Missing category: ${name}`);

  async function createEvent(name, categoryName, groupSize = 1, allowedDepartments) {
    return request('/events', {
      method: 'POST', token: admin,
      body: { name, category_id: categories[categoryName].id, group_size: groupSize, allowed_departments: allowedDepartments, status: 'upcoming' },
    });
  }
  assert.equal((await createEvent('Badminton singles size mismatch', 'Badminton Boys Singles', 2)).status, 400);
  assert.equal((await createEvent('Badminton doubles size mismatch', 'Badminton Girls Doubles', 1)).status, 400);
  const boys100m = await createEvent('100m Sprint', 'Track & Field Boys');
  const girls100m = await createEvent('100m Sprint', 'Track & Field Girls');
  assert.equal(boys100m.status, 201);
  assert.equal(girls100m.status, 201);
  const girlsJump = await createEvent('Long Jump', 'Track & Field Girls');
  const boysThrow = await createEvent('Shot Put', 'Track & Field Boys');
  assert.equal(girlsJump.status, 201);
  assert.equal(boysThrow.status, 201);

  const girlsTrackRelay = await createEvent('4x100m Relay', 'Track & Field Girls', 4);
  assert.equal(girlsTrackRelay.status, 201);
  const tutor = await request('/tutors', { method: 'POST', token: admin, body: { password: 'TestPassword@2026', name: 'Sports Rules Tutor', username: 'sr_tutor', department_code: 'CHE' } });
  assert.equal(tutor.status, 201, JSON.stringify(tutor.data));
  const tutorToken = await login('sr_tutor', 'TestPassword@2026');
  await request('/auth/change-password', { method: 'POST', token: tutorToken, body: { currentPassword: 'TestPassword@2026', newPassword: 'SportsTutor@1234' } });
  const wrongGenderRelay = await request(`/relay/events/${girlsTrackRelay.data.id}/teams`, {
    method: 'POST', token: tutorToken, body: { studentIds: [roster[1].id, roster[2].id, roster[3].id, roster[4].id] },
  });
  assert.equal(wrongGenderRelay.status, 400);

  const boysToken = await studentToken(roster[10]);
  const girlsToken = await studentToken(girl);
  assert.equal((await request(`/registrations/event/${boys100m.data.id}`, { method: 'POST', token: girlsToken })).status, 400);
  assert.equal((await request(`/registrations/event/${girls100m.data.id}`, { method: 'POST', token: boysToken })).status, 400);
  assert.equal((await request(`/registrations/event/${boys100m.data.id}`, { method: 'POST', token: boysToken })).status, 201);
  assert.equal((await request(`/registrations/event/${boys100m.data.id}`, { method: 'POST', token: boysToken })).status, 409);
  assert.equal((await request(`/registrations/event/${girlsJump.data.id}`, { method: 'POST', token: girlsToken })).status, 201);
  assert.equal((await request(`/registrations/event/${boysThrow.data.id}`, { method: 'POST', token: girlsToken })).status, 400);

  const restricted = await createEvent('CE only Sprint', 'Track & Field Boys', 1, ['CE']);
  assert.equal(restricted.status, 201);
  assert.equal((await request(`/registrations/event/${restricted.data.id}`, { method: 'POST', token: boysToken })).status, 400);

  const boysDoubles = await createEvent('Doubles', 'Badminton Boys Doubles', 2);
  assert.equal(boysDoubles.status, 201);
  const mixedTeam = await request(`/group-registrations/event/${boysDoubles.data.id}`, {
    method: 'POST', token: boysToken, body: { prns: [girl2.prn], team_name: 'Wrong Gender Pair' },
  });
  assert.equal(mixedTeam.status, 400);
  const boysPair = await request(`/group-registrations/event/${boysDoubles.data.id}`, {
    method: 'POST', token: boysToken, body: { prns: [roster[11].prn], team_name: 'Boys Pair' },
  });
  assert.equal(boysPair.status, 201, JSON.stringify(boysPair.data));

  const boysSingles = await createEvent('Singles ranking event', 'Badminton Boys Singles');
  const girlsSingles = await createEvent('Singles ranking event', 'Badminton Girls Singles');
  assert.equal(boysSingles.status, 201);
  assert.equal(girlsSingles.status, 201);
  await prisma.result.create({ data: { event_id: boysSingles.data.id, student_id: roster[10].id, final_score: 90, position: 1, points_awarded: 7, finalized: true } });
  await prisma.result.create({ data: { event_id: girlsSingles.data.id, student_id: girl3.id, final_score: 95, position: 1, points_awarded: 9, finalized: true } });
  const boysRanks = await request(`/points?category_id=${categories['Badminton Boys Singles'].id}`, { token: admin });
  const girlsRanks = await request(`/points?category_id=${categories['Badminton Girls Singles'].id}`, { token: admin });
  assert.equal(boysRanks.status, 200);
  assert.equal(girlsRanks.status, 200);
  assert.equal(boysRanks.data.find((row) => row.student_id === roster[10].id).total_points, 7);
  assert.equal(girlsRanks.data.find((row) => row.student_id === girl3.id).total_points, 9);
  assert.equal(boysRanks.data.find((row) => row.student_id === girl3.id).total_points, 0);
  assert.equal(girlsRanks.data.find((row) => row.student_id === roster[10].id).total_points, 0);
});

test('track divisions are counted consistently and deactivated events no longer award ranking points', async () => {
  const token = await login('admin1', 'Admin@123');
  const { data: categories } = await request('/categories', { token });
  const { data: before } = await request('/dashboard', { token });
  const eventDate = '2029-02-12';

  async function createTrackEvent(name, categoryName) {
    const category = categories.find((entry) => entry.name === categoryName);
    assert.ok(category, categoryName);
    const response = await request('/events', {
      method: 'POST', token,
      body: { name, category_id: category.id, date: eventDate },
    });
    assert.equal(response.status, 201, JSON.stringify(response.data));
    return response.data;
  }

  const track = await createTrackEvent('Division sprint', 'Track & Field Boys');
  const athletics = await createTrackEvent('Division javelin', 'Athletics Boys');
  const { data: dashboard } = await request('/dashboard', { token });
  assert.equal(dashboard.trackEvents, before.trackEvents + 2);
  assert.equal(dashboard.sportsEvents, before.sportsEvents);

  const { data: calendar } = await request('/calendar?event_type=track&date=' + eventDate, { token });
  for (const event of [track, athletics]) {
    assert.ok(calendar.some((entry) => entry.event_id === event.id && entry.event_type === 'track'), event.name);
  }

  const student = await request('/students', {
    method: 'POST', token,
    body: { password: 'TestPassword@2026', name: 'Division Rankings Student', prn: 'SRRANK01', class_course: 'CHE', semester: 1, gender: 'male' },
  });
  assert.equal(student.status, 201, JSON.stringify(student.data));
  await prisma.result.createMany({
    data: [
      { event_id: track.id, student_id: student.data.id, final_score: 90, position: 1, points_awarded: 3, finalized: true },
      { event_id: athletics.id, student_id: student.data.id, final_score: 95, position: 1, points_awarded: 5, finalized: true },
    ],
  });

  async function assertPoints(expected) {
    for (const path of ['/points', '/points/leaderboard', '/reports/points']) {
      const response = await request(path, { token });
      assert.equal(response.status, 200, path);
      const row = response.data.find((entry) => entry.student_id === student.data.id);
      assert.ok(row, path);
      assert.equal(row.track_points, expected, path);
      assert.equal(row.sports_points, 0, path);
      assert.equal(row.total_points, expected, path);
    }
  }

  await assertPoints(8);
  const deleted = await request('/events/' + athletics.id, { method: 'DELETE', token });
  assert.equal(deleted.status, 200, JSON.stringify(deleted.data));
  await assertPoints(3);
});
