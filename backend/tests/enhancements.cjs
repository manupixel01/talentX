const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;
const futureDate = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

after(async () => {
  if (server) server.close();
  if (closeDB) await closeDB();
});

test('department leaderboard, activity timeline, calendar, certificate verification, bulk students, and audit logs', async () => {
  await prepareTestDatabase('enhancements');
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

  const admin = await login('admin1', 'Admin@123');
  const badmintonCat = await pool.query("SELECT id FROM categories WHERE name = 'Badminton Boys Singles' LIMIT 1");
  assert.ok(badmintonCat.rows[0]);
  // Events belong to a boys or a girls division, so both arts entrants below are girls.
  const artsCatId = (await pool.query("SELECT id FROM categories WHERE name = 'Arts – Girls'")).rows[0].id;
  const sa = await login('superadmin', 'Admin@123');
  const judge1 = await login('judge1', 'Judge@123');
  await pool.query("UPDATE judges SET email='j1@test.local', phone='9000000001' WHERE user_id=(SELECT id FROM users WHERE username='judge1')");

  const tutorRes = await request('/tutors', 'POST', { password: 'TestPassword@2026', name: 'Tutor CHE', username: 'tutor_che_enh', department_code: 'CHE' }, admin);
  assert.equal(tutorRes.status, 201);
  const tutorTempPw = 'TestPassword@2026';
  assert.ok(tutorTempPw);
  const tutorLogin = await request('/auth/login', 'POST', { username: 'tutor_che_enh', password: tutorTempPw });
  assert.equal(tutorLogin.status, 200, JSON.stringify(tutorLogin.data));
  assert.equal(tutorLogin.data.user.mustChangePassword, 0);
  const tutorChe = tutorLogin.data.token;
  const tutorPasswordChange = await request('/auth/change-password', 'POST', {
    currentPassword: tutorTempPw,
    newPassword: 'TutorTest@12345',
  }, tutorChe);
  assert.equal(tutorPasswordChange.status, 200, JSON.stringify(tutorPasswordChange.data));

  const previewRes = await request('/students/import/preview', 'POST', {
    students: [
      { password: 'TestPassword@2026', name: 'Alice CHE', prn: 'PRN26001', department_code: 'CHE', semester: 1, gender: 'female', email: 'alice@college.test' },
      { password: 'TestPassword@2026', name: 'Bob CHE', prn: 'PRN26002', department_code: 'CHE', semester: 2, gender: 'male' },
      { password: 'TestPassword@2026', name: 'Dup Batch', prn: 'PRN26001', department_code: 'CHE', semester: 1 },
      { password: 'TestPassword@2026', name: 'Bad Sem', prn: 'PRN26003', department_code: 'CHE', semester: 9 },
      { password: 'TestPassword@2026', name: 'Cross Dept', prn: 'PRN26004', department_code: 'CE', semester: 1 },
    ],
  }, tutorChe);
  assert.equal(previewRes.status, 200);
  assert.equal(previewRes.data.validCount, 2);
  assert.equal(previewRes.data.invalidCount, 3);
  assert.match(previewRes.data.rows[2].reasons.join(' '), /Duplicate PRN/i);
  assert.match(previewRes.data.rows[4].reasons.join(' '), /Tutor restricted to CHE/i);

  const importRes = await request('/students/import', 'POST', {
    students: [
      { password: 'TestPassword@2026', name: 'Alice CHE', prn: 'PRN26001', department_code: 'CHE', semester: 1, gender: 'female', email: 'alice@college.test' },
      { password: 'TestPassword@2026', name: 'Bob CHE', prn: 'PRN26002', department_code: 'CHE', semester: 2, gender: 'male' },
    ],
  }, tutorChe);
  assert.equal(importRes.status, 200);
  assert.equal(importRes.data.created, 2);

  assert.equal((await request('/students/import', 'POST', {
    students: [{ password: 'TestPassword@2026', name: 'Alice Updated', prn: 'PRN26001', department_code: 'CHE', semester: 1 }],
    updateExisting: true, confirmOverwrite: false,
  }, tutorChe)).status, 400);

  const overwriteRes = await request('/students/import', 'POST', {
    students: [{ password: 'TestPassword@2026', name: 'Alice Updated', prn: 'PRN26001', department_code: 'CHE', semester: 1 }],
    updateExisting: true, confirmOverwrite: true,
  }, tutorChe);
  assert.equal(overwriteRes.status, 200);
  assert.equal(overwriteRes.data.updated, 1);

  const ceImp = await request('/students/import', 'POST', {
    students: [{ password: 'TestPassword@2026', name: 'Charlie CE', prn: 'PRNCE2601', department_code: 'CE', semester: 1, gender: 'female' }],
  }, admin);
  assert.equal(ceImp.status, 200);
  assert.equal(ceImp.data.created, 1);

  const aliceRow = (await pool.query("SELECT s.id, u.username FROM students s JOIN users u ON u.id = s.user_id WHERE s.prn = 'PRN26001'")).rows[0];
  const bobRow = (await pool.query("SELECT s.id, u.username FROM students s JOIN users u ON u.id = s.user_id WHERE s.prn = 'PRN26002'")).rows[0];
  const charlieRow = (await pool.query("SELECT s.id, u.username FROM students s JOIN users u ON u.id = s.user_id WHERE s.prn = 'PRNCE2601'")).rows[0];

  assert.equal((await request('/students/bulk-update', 'POST', { studentIds: [aliceRow.id, charlieRow.id], division: 'B' }, tutorChe)).status, 403);
  assert.equal((await request('/students/bulk-update', 'POST', { studentIds: [aliceRow.id, bobRow.id], division: 'A' }, tutorChe)).status, 200);

  const aliceCred = (importRes.data.createdStudents || []).find((c) => c.username === aliceRow.username);
  const bobCred = (importRes.data.createdStudents || []).find((c) => c.username === bobRow.username);
  const charlieCred = (ceImp.data.createdStudents || []).find((c) => c.username === charlieRow.username);
  assert.ok(aliceCred && bobCred && charlieCred);
  assert.equal(aliceCred.temporary_password, undefined);
  assert.equal(bobCred.temporary_password, undefined);
  assert.equal(charlieCred.temporary_password, undefined);

  async function loginStudentAndActivate(username, tempPw) {
    const tok = await login(username, tempPw);
    const ch = await request('/auth/change-password', 'POST', {
      currentPassword: tempPw,
      newPassword: 'StudentTest@12345',
    }, tok);
    assert.equal(ch.status, 200, JSON.stringify(ch.data));
    return tok;
  }

  const tokAlice = await loginStudentAndActivate(aliceRow.username, 'TestPassword@2026');
  const tokBob = await loginStudentAndActivate(bobRow.username, 'TestPassword@2026');
  const tokCharlie = await loginStudentAndActivate(charlieRow.username, 'TestPassword@2026');

  assert.equal((await request('/calendar', 'POST', { title: 'Invalid Date', event_type: 'arts', event_date: '2026-02-30' }, admin)).status, 400);
  assert.equal((await request('/calendar', 'POST', { title: 'Bad Range', event_type: 'arts', event_date: '2026-12-20', end_date: '2026-12-19' }, admin)).status, 400);
  assert.equal((await request('/calendar', 'POST', { title: 'Bad Time', event_type: 'arts', event_date: '2026-12-20', start_time: '14:00', end_time: '13:00' }, admin)).status, 400);
  assert.equal((await request('/calendar', 'POST', { title: 'Unauthorized', event_type: 'general', event_date: '2026-12-20' }, tokAlice)).status, 403);

  const cal1 = await request('/calendar', 'POST', {
    title: 'Arts Inauguration', event_type: 'arts', department_code: 'CHE', event_date: '2026-12-20',
    start_time: '10:00', end_time: '11:30', venue: 'Main Auditorium',
  }, admin);
  assert.equal(cal1.status, 201);

  assert.equal((await request('/calendar', 'POST', {
    title: 'Overlap Attempt', event_type: 'general', event_date: '2026-12-20',
    start_time: '11:00', end_time: '12:00', venue: 'main auditorium',
  }, admin)).status, 409);

  const artsEv = await request('/events', 'POST', {
    name: 'Classical Solo Dance', category_id: artsCatId, date: futureDate(4), time: '14:00', venue: 'Stage 1',
    academic_year: '2026-2027', registration_deadline: futureDate(1),
    first_place_points: 10, second_place_points: 6, third_place_points: 3,
  }, admin);
  assert.equal(artsEv.status, 201);
  const artsEvId = artsEv.data.id;

  const sportsEv = await request('/events', 'POST', {
    name: 'Badminton Singles', category_id: badmintonCat.rows[0].id, date: futureDate(5), time: '09:00', venue: 'Indoor Court', group_size: 1,
    academic_year: '2026-2027', first_place_points: 8, second_place_points: 5,
  }, admin);
  assert.equal(sportsEv.status, 201);
  const sportsEvId = sportsEv.data.id;

  const j1Id = (await pool.query("SELECT id FROM judges WHERE user_id = (SELECT id FROM users WHERE username = 'judge1')")).rows[0].id;
  await request(`/events/${artsEvId}/judges`, 'POST', { judgeId: j1Id }, admin);
  await request(`/events/${sportsEvId}/judges`, 'POST', { judgeId: j1Id }, admin);

  assert.equal((await request(`/registrations/event/${artsEvId}`, 'POST', {}, tokAlice)).status, 201);
  assert.equal((await request(`/registrations/event/${artsEvId}`, 'POST', {}, tokCharlie)).status, 201);
  assert.equal((await request(`/registrations/event/${sportsEvId}`, 'POST', {}, tokBob)).status, 201);

  const calAll = await request('/calendar', 'GET', undefined, tokAlice);
  assert.equal(calAll.status, 200);
  assert.ok(calAll.data.some((x) => x.event_type === 'deadline' && x.date === futureDate(1)));
  assert.ok(calAll.data.some((x) => x.event_type === 'arts' && x.title === 'Classical Solo Dance'));
  assert.ok(calAll.data.some((x) => x.event_type === 'sports' && x.title === 'Badminton Singles'));

  await request(`/scores/event/${artsEvId}/judge`, 'PUT', {
    scores: [
      { student_id: aliceRow.id, score: 95, remarks: 'Great' },
      { student_id: charlieRow.id, score: 85, remarks: 'Good' },
    ],
  }, judge1);
  await request(`/scores/event/${artsEvId}/submit`, 'POST', {}, judge1);
  assert.equal((await request(`/results/event/${artsEvId}/finalize`, 'POST', {}, admin)).status, 200);

  await request(`/scores/event/${sportsEvId}/judge`, 'PUT', {
    scores: [{ student_id: bobRow.id, score: 90, remarks: 'Winner' }],
  }, judge1);
  await request(`/scores/event/${sportsEvId}/submit`, 'POST', {}, judge1);
  assert.equal((await request(`/results/event/${sportsEvId}/finalize`, 'POST', {}, admin)).status, 200);

  const lbRes = await request('/points/departments?academic_year=2026-2027', 'GET', undefined, tokAlice);
  assert.equal(lbRes.status, 200);
  const cheEntry = lbRes.data.find((d) => d.department_code === 'CHE');
  const ceEntry = lbRes.data.find((d) => d.department_code === 'CE');
  assert.ok(cheEntry && ceEntry);
  assert.equal(cheEntry.arts_points, 10);
  assert.equal(cheEntry.sports_points, 8);
  assert.equal(cheEntry.total_points, 18);
  assert.equal(cheEntry.rank, 1);
  assert.equal(ceEntry.arts_points, 6);
  assert.equal(ceEntry.sports_points, 0);

  const artsOnlyLb = await request(`/points/departments?category_id=${artsCatId}`, 'GET', undefined, admin);
  const cheArtsOnly = artsOnlyLb.data.find((d) => d.department_code === 'CHE');
  assert.equal(cheArtsOnly.arts_points, 10);
  assert.equal(cheArtsOnly.sports_points, 0);
  assert.equal(cheArtsOnly.total_points, 10);

  const cheDetail = await request('/points/departments/CHE', 'GET', undefined, tokAlice);
  assert.equal(cheDetail.status, 200);
  assert.equal(cheDetail.data.arts_points, 10);
  assert.equal(cheDetail.data.sports_points, 8);
  assert.ok(cheDetail.data.achievements.length >= 2);

  const certRes = await request('/certificates', 'POST', { studentId: aliceRow.id, eventId: artsEvId, certType: 'first' }, admin);
  assert.equal(certRes.status, 201);
  assert.ok(certRes.data.verification_code.startsWith('VER-'));

  const pubVerify = await request(`/certificates/verify/${certRes.data.verification_code}`, 'GET');
  assert.equal(pubVerify.status, 200);
  assert.equal(pubVerify.data.status, 'valid');
  assert.equal(pubVerify.data.holder_name, 'ALICE UPDATED');
  assert.equal(pubVerify.data.prn, undefined);
  assert.equal(pubVerify.data.email, undefined);

  assert.equal((await request(`/certificates/${certRes.data.id}/verify`, 'POST', {}, admin)).status, 200);
  assert.equal((await request(`/certificates/${certRes.data.id}/revoke`, 'POST', { reason: '' }, admin)).status, 400);
  assert.equal((await request(`/certificates/${certRes.data.id}/revoke`, 'POST', { reason: 'Incorrect score sheet' }, admin)).status, 200);

  const pubRevoked = await request(`/certificates/verify/${certRes.data.verification_code}`, 'GET');
  assert.equal(pubRevoked.status, 200);
  assert.equal(pubRevoked.data.status, 'revoked');
  assert.equal(pubRevoked.data.revoke_reason, 'Incorrect score sheet');

  const histRes = await request(`/certificates/${certRes.data.id}/history`, 'GET', undefined, admin);
  assert.equal(histRes.status, 200);
  assert.ok(histRes.data.history.some((h) => h.action === 'revoked'));
  assert.ok(histRes.data.history.some((h) => h.action === 'public_lookup'));

  assert.equal((await request('/dashboard/student-timeline', 'GET', undefined, admin)).status, 403);
  const tlAlice = await request('/dashboard/student-timeline?page=1&limit=2', 'GET', undefined, tokAlice);
  assert.equal(tlAlice.status, 200);
  assert.equal(tlAlice.data.data.length, 2);
  assert.equal(tlAlice.data.hasMore, true);

  const tlCharlie = await request('/dashboard/student-timeline?page=1&limit=20', 'GET', undefined, tokCharlie);
  assert.equal(tlCharlie.status, 200);
  assert.ok(!tlCharlie.data.data.some((item) => item.description.includes(certRes.data.cert_id)));

  assert.equal((await request('/audit', 'GET', undefined, tokAlice)).status, 403);
  assert.equal((await request('/audit', 'GET', undefined, tutorChe)).status, 403);
  assert.equal((await request('/audit?action=REVOKE&search=Incorrect', 'GET', undefined, admin)).status, 200);
  const saAudit = await request('/audit?page=1&limit=10', 'GET', undefined, sa);
  assert.equal(saAudit.status, 200);
  assert.ok(saAudit.data.logs.length >= 1);
  assert.equal((await request('/audit/1', 'DELETE', undefined, sa)).status, 404);
  assert.equal((await request('/audit/1', 'PUT', { action: 'TAMPER' }, sa)).status, 404);
});
