const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;

before(async () => {
  await prepareTestDatabase('stabilization_regressions');
  const { app, dbReady } = require('../dist/index');
  const { closeDB: close } = require('../dist/db/database');
  closeDB = close;
  await dbReady;
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
});

after(async () => {
  if (server) server.close();
  if (closeDB) await closeDB();
});

async function rawRequest(reqPath, { method = 'GET', body, token, rawBody } = {}) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api${reqPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: rawBody !== undefined ? rawBody : body === undefined ? undefined : JSON.stringify(body),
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
  const r = await rawRequest('/auth/login', { method: 'POST', body: { username, password } });
  assert.equal(r.status, 200, `Login failed for ${username}: ${JSON.stringify(r.data)}`);
  return r.data.token;
}

test('health endpoint, malformed JSON rejection, and case-insensitive PRN login', async () => {
  const health = await rawRequest('/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.status, 'ok');
  assert.equal(health.data.database, 'connected');

  const badJson = await rawRequest('/auth/login', {
    method: 'POST',
    rawBody: '{"username":"admin1"',
  });
  assert.equal(badJson.status, 400);

  const admin = await login('admin1', 'Admin@123');
  const s1 = await rawRequest('/students', {
    method: 'POST',
    token: admin,
    body: { password: 'TestPassword@2026', name: 'Case Login Stu', prn: 'CASEPRN01', class_course: 'CHE', semester: 1, gender: 'male' },
  });
  assert.equal(s1.status, 201);
  assert.equal(s1.data.temporary_password, undefined);

  const loginLower = await rawRequest('/auth/login', {
    method: 'POST',
    body: { username: '  caseprn01 ', password: 'TestPassword@2026' },
  });
  assert.equal(loginLower.status, 200);
  assert.equal(loginLower.data.user.role, 'student');
});

test('certificate RBAC isolation, registration deadline/no-duplicate-group rows, notification dedup, tournament & team race guards', async () => {
  const { prisma } = require('../dist/db/database');
  const { createNotification, notifyUsers } = require('../dist/lib/notifications');

  async function loginAndActivate(username, tempPassword, newPassword) {
    const token = await login(username, tempPassword);
    const ch = await rawRequest('/auth/change-password', {
      method: 'POST',
      token,
      body: { currentPassword: tempPassword, newPassword },
    });
    assert.equal(ch.status, 200, JSON.stringify(ch.data));
    return token;
  }

  const admin = await login('admin1', 'Admin@123');
  const judge = await login('judge1', 'Judge@123');
  assert.equal((await rawRequest('/judges/my/profile', {
    method: 'PUT',
    token: judge,
    body: { name: 'Judge 1', email: 'judge1@example.test', phone: '9000000001' },
  })).status, 200);

  // Create two tutors in CHE and CE, plus students in CHE and CE
  const tutChe = await rawRequest('/tutors', {
    method: 'POST',
    token: admin,
    body: { name: 'Tutor CHE Reg', username: 'tut_che_reg', password: 'Password@123', department_code: 'CHE' },
  });
  assert.equal(tutChe.status, 201);
  const tutCe = await rawRequest('/tutors', {
    method: 'POST',
    token: admin,
    body: { name: 'Tutor CE Reg', username: 'tut_ce_reg', password: 'Password@123', department_code: 'CE' },
  });
  assert.equal(tutCe.status, 201);

  const tutCheToken = await loginAndActivate('tut_che_reg', 'Password@123', 'Password@1234');
  const tutCeToken = await loginAndActivate('tut_ce_reg', 'Password@123', 'Password@1234');

  const stuCheA = await rawRequest('/students', {
    method: 'POST',
    token: admin,
    body: { password: 'TestPassword@2026', name: 'Alpha Che', prn: 'REGCHE01', class_course: 'CHE', semester: 1, gender: 'male' },
  });
  const stuCheB = await rawRequest('/students', {
    method: 'POST',
    token: admin,
    body: { password: 'TestPassword@2026', name: 'Beta Che', prn: 'REGCHE02', class_course: 'CHE', semester: 1, gender: 'male' },
  });
  const stuCheC = await rawRequest('/students', {
    method: 'POST',
    token: admin,
    body: { password: 'TestPassword@2026', name: 'Gamma Che', prn: 'REGCHE03', class_course: 'CHE', semester: 1, gender: 'male' },
  });
  assert.equal(stuCheA.status, 201);
  assert.equal(stuCheB.status, 201);
  assert.equal(stuCheC.status, 201);

  const stuAToken = await loginAndActivate('REGCHE01', 'TestPassword@2026', 'Student@12345');
  const stuBToken = await loginAndActivate('REGCHE02', 'TestPassword@2026', 'Student@12345');
  const stuCToken = await loginAndActivate('REGCHE03', 'TestPassword@2026', 'Student@12345');

  const cats = await rawRequest('/categories', { token: admin });
  const artsCat = cats.data.find((c) => c.name === 'Arts') || cats.data[0];

  // Past-deadline event blocks registration
  const pastEvent = await rawRequest('/events', {
    method: 'POST',
    token: admin,
    body: {
      name: 'Expired Deadline Event',
      category_id: artsCat.id,
      date: '2099-12-10',
      registration_deadline: '2020-01-01',
    },
  });
  assert.equal(pastEvent.status, 201);
  const lateReg = await rawRequest(`/registrations/event/${pastEvent.data.id}`, {
    method: 'POST',
    token: stuAToken,
  });
  assert.equal(lateReg.status, 400);

  // Cancelled event appears in calendar with cancelled status
  const cancelEvent = await rawRequest('/events', {
    method: 'POST',
    token: admin,
    body: {
      name: 'Cancelled Calendar Solo',
      category_id: artsCat.id,
      date: '2026-11-15',
    },
  });
  assert.equal(cancelEvent.status, 201);
  const updCancel = await rawRequest(`/events/${cancelEvent.data.id}`, {
    method: 'PUT',
    token: admin,
    body: { status: 'cancelled' },
  });
  assert.equal(updCancel.status, 200);
  const calRes = await rawRequest('/calendar', { token: admin });
  assert.equal(calRes.status, 200);
  const cancelledItem = calRes.data.find((item) => item.event_id === cancelEvent.data.id && item.source === 'event');
  assert.ok(cancelledItem);
  assert.equal(cancelledItem.status, 'cancelled');

  // Certificate RBAC isolation + finalization + verification
  const soloEv = await rawRequest('/events', {
    method: 'POST',
    token: admin,
    body: { name: 'Cert RBAC Event', category_id: artsCat.id, date: '2026-12-20' },
  });
  assert.equal(soloEv.status, 201);
  assert.equal((await rawRequest(`/registrations/event/${soloEv.data.id}`, { method: 'POST', token: stuAToken })).status, 201);
  const judgeMe = await rawRequest('/judges/my/profile', { token: judge });
  assert.equal((await rawRequest(`/events/${soloEv.data.id}/judges`, { method: 'POST', token: admin, body: { judge_id: judgeMe.data.id } })).status, 201);
  assert.equal((await rawRequest(`/scores/event/${soloEv.data.id}/judge`, {
    method: 'PUT',
    token: judge,
    body: { scores: [{ student_id: stuCheA.data.id, score: 95, remarks: 'Great' }] },
  })).status, 200);
  assert.equal((await rawRequest(`/scores/event/${soloEv.data.id}/submit`, {
    method: 'POST',
    token: judge,
  })).status, 200);
  assert.equal((await rawRequest(`/results/event/${soloEv.data.id}/finalize`, { method: 'POST', token: admin })).status, 200);

  const issuedCert = await rawRequest('/certificates', {
    method: 'POST',
    token: admin,
    body: { studentId: stuCheA.data.id, eventId: soloEv.data.id, certType: 'first' },
  });
  assert.equal(issuedCert.status, 201);
  const certId = issuedCert.data.cert_id;

  assert.equal((await rawRequest(`/certificates/${certId}`, { token: stuAToken })).status, 200);
  assert.equal((await rawRequest(`/certificates/${certId}`, { token: stuBToken })).status, 403);
  assert.equal((await rawRequest(`/certificates/${certId}`, { token: tutCheToken })).status, 200);
  assert.equal((await rawRequest(`/certificates/${certId}`, { token: tutCeToken })).status, 403);
  assert.equal((await rawRequest(`/certificates/${certId}`, { token: admin })).status, 200);

  // Notification deduplication + link sanitization
  const stuAUser = await prisma.student.findUnique({ where: { id: stuCheA.data.id }, select: { user_id: true } });
  const beforeNotifs = await prisma.notification.count({ where: { user_id: stuAUser.user_id, type: 'custom_dedup' } });
  assert.equal(beforeNotifs, 0);
  await createNotification({
    userId: stuAUser.user_id,
    type: 'custom_dedup',
    title: 'Dedup Check',
    message: 'Same message',
    link: 'javascript:alert(1)',
    entityType: 'test',
    entityId: 42,
  });
  await createNotification({
    userId: stuAUser.user_id,
    type: 'custom_dedup',
    title: 'Dedup Check',
    message: 'Same message',
    link: '/student/events',
    entityType: 'test',
    entityId: 42,
  });
  await notifyUsers([stuAUser.user_id], {
    type: 'custom_dedup',
    title: 'Dedup Check',
    message: 'Same message',
    entityType: 'test',
    entityId: 42,
  });
  const storedNotifs = await prisma.notification.findMany({
    where: { user_id: stuAUser.user_id, type: 'custom_dedup' },
  });
  assert.equal(storedNotifs.length, 1);
  assert.equal(storedNotifs[0].link, null);

  // Pending invitations reserve roster spots, so invite both available places before either accepts.
  const configuredTableTennisCap = await rawRequest('/settings/team-limits', {
    method: 'PUT', token: admin, body: { maxMembersBySport: { 'table tennis': 3 } },
  });
  assert.equal(configuredTableTennisCap.status, 200, JSON.stringify(configuredTableTennisCap.data));
  const teamRes = await rawRequest('/teams', {
    method: 'POST',
    token: stuAToken,
    body: { name: 'Che Cap Two', sport: 'Table Tennis', max_members: 3 },
  });
  assert.equal(teamRes.status, 201);
  const teamId = teamRes.data.id;
  assert.equal((await rawRequest(`/teams/${teamId}/invite`, { method: 'POST', token: stuAToken, body: { prn: 'REGCHE02' } })).status, 201);
  assert.equal((await rawRequest(`/teams/${teamId}/invite`, { method: 'POST', token: stuAToken, body: { prn: 'REGCHE03' } })).status, 201);

  const [accB, accC] = await Promise.all([
    rawRequest(`/teams/${teamId}/respond`, { method: 'POST', token: stuBToken, body: { action: 'accept' } }),
    rawRequest(`/teams/${teamId}/respond`, { method: 'POST', token: stuCToken, body: { action: 'accept' } }),
  ]);
  const statuses = [accB.status, accC.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 200]);

  // Cancelled tournament blocks result submission + downstream knockout edit guard
  const stuMe = await rawRequest('/students', {
    method: 'POST',
    token: admin,
    body: { password: 'TestPassword@2026', name: 'Me Captain Reg', prn: 'REGME01', class_course: 'ME', semester: 1, gender: 'male' },
  });
  assert.equal(stuMe.status, 201);

  const t2Res = await rawRequest('/teams', {
    method: 'POST',
    token: admin,
    body: { name: 'ME Strikers Test', sport: 'Table Tennis', department_code: 'ME', captain_prn: 'REGME01', max_members: 10 },
  });
  assert.equal(t2Res.status, 201);

  const tourney = await rawRequest('/tournaments', {
    method: 'POST',
    token: admin,
    body: { name: 'TT Cup Regression', sport: 'Table Tennis', format: 'knockout', max_teams: 4 },
  });
  assert.equal(tourney.status, 201);
  const tid = tourney.data.id;
  assert.equal((await rawRequest(`/tournaments/${tid}/teams`, { method: 'POST', token: admin, body: { team_id: teamId } })).status, 201);
  assert.equal((await rawRequest(`/tournaments/${tid}/teams`, { method: 'POST', token: admin, body: { team_id: t2Res.data.id } })).status, 201);
  assert.equal((await rawRequest(`/tournaments/${tid}/generate-fixtures`, { method: 'POST', token: admin })).status, 201);

  assert.equal((await rawRequest(`/tournaments/${tid}`, { method: 'DELETE', token: admin })).status, 200);
  const cancelledTourneyDetail = await rawRequest(`/tournaments/${tid}`, { token: admin });
  const firstMatch = cancelledTourneyDetail.data.matches[0];
  const resOnCancelled = await rawRequest(`/tournaments/${tid}/matches/${firstMatch.id}/result`, {
    method: 'POST',
    token: admin,
    body: { score_a: 3, score_b: 1 },
  });
  assert.equal(resOnCancelled.status, 409);

  // Verify /registrations/me returns no duplicate rows even when a student belongs to multiple group registrations
  const grpEv1 = await rawRequest('/events', {
    method: 'POST',
    token: admin,
    body: { name: 'Group Duet 1', category_id: artsCat.id, date: '2026-12-22', group_size: 2 },
  });
  const grpEv2 = await rawRequest('/events', {
    method: 'POST',
    token: admin,
    body: { name: 'Group Duet 2', category_id: artsCat.id, date: '2026-12-23', group_size: 2 },
  });
  assert.equal(grpEv1.status, 201);
  assert.equal(grpEv2.status, 201);
  assert.equal((await rawRequest(`/group-registrations/event/${grpEv1.data.id}`, {
    method: 'POST',
    token: stuAToken,
    body: { prns: ['REGCHE02'], team_name: 'Duo One' },
  })).status, 201);
  assert.equal((await rawRequest(`/group-registrations/event/${grpEv2.data.id}`, {
    method: 'POST',
    token: stuAToken,
    body: { prns: ['REGCHE02'], team_name: 'Duo Two' },
  })).status, 201);

  const myRegs = await rawRequest('/registrations/me', { token: stuAToken });
  assert.equal(myRegs.status, 200);
  const eventIdCounts = new Map();
  for (const reg of myRegs.data) {
    eventIdCounts.set(reg.event_id, (eventIdCounts.get(reg.event_id) || 0) + 1);
  }
  for (const [eid, cnt] of eventIdCounts.entries()) {
    assert.equal(cnt, 1, `Expected 1 registration row for event ${eid}, got ${cnt}`);
  }

  // Solo registration must be rejected for non-relay group events (group_size > 1)
  const soloOnGroup = await rawRequest(`/registrations/event/${grpEv1.data.id}`, {
    method: 'POST',
    token: stuBToken,
  });
  assert.equal(soloOnGroup.status, 400);

  // Declining/cancelling a group registration clears is_registered in GET /events for the student
  const invites = await rawRequest('/group-registrations/my-invitations', { token: stuBToken });
  assert.equal(invites.status, 200);
  const inv1 = invites.data.find((i) => i.event_id === grpEv1.data.id);
  assert.ok(inv1);
  assert.equal((await rawRequest(`/group-registrations/${inv1.group_id}/respond`, {
    method: 'POST',
    token: stuBToken,
    body: { action: 'decline' },
  })).status, 200);
  const stuEventsAfterDecline = await rawRequest('/events', { token: stuAToken });
  assert.equal(stuEventsAfterDecline.status, 200);
  const declinedEv = stuEventsAfterDecline.data.find((e) => e.id === grpEv1.data.id);
  assert.ok(declinedEv);
  assert.equal(declinedEv.is_registered, false);

  // Department detail endpoint respects academic_year filter for tournament points
  const pastTourney = await rawRequest('/tournaments', {
    method: 'POST',
    token: admin,
    body: {
      name: 'Past Year Cup',
      sport: 'Table Tennis',
      format: 'league',
      academic_year: '2024-2025',
    },
  });
  assert.equal(pastTourney.status, 201);
  assert.equal((await rawRequest(`/tournaments/${pastTourney.data.id}/teams`, {
    method: 'POST',
    token: admin,
    body: { team_id: teamId },
  })).status, 201);
  assert.equal((await rawRequest(`/tournaments/${pastTourney.data.id}/teams`, {
    method: 'POST',
    token: admin,
    body: { team_id: t2Res.data.id },
  })).status, 201);
  assert.equal((await rawRequest(`/tournaments/${pastTourney.data.id}/generate-fixtures`, {
    method: 'POST',
    token: admin,
  })).status, 201);
  const pastDetail = await rawRequest(`/tournaments/${pastTourney.data.id}`, { token: admin });
  const pastMatch = pastDetail.data.matches[0];
  assert.equal((await rawRequest(`/tournaments/${pastTourney.data.id}/matches/${pastMatch.id}/result`, {
    method: 'POST',
    token: admin,
    body: { score_a: pastMatch.team_a_id === teamId ? 2 : 0, score_b: pastMatch.team_b_id === teamId ? 2 : 0 },
  })).status, 200);

  const che2026 = await rawRequest('/points/departments/CHE?academic_year=2026-2027', { token: admin });
  assert.equal(che2026.status, 200);
  assert.equal(che2026.data.tournament_points, 0);
  const che2024 = await rawRequest('/points/departments/CHE?academic_year=2024-2025', { token: admin });
  assert.equal(che2024.status, 200);
  assert.ok(che2024.data.tournament_points > 0);
});
