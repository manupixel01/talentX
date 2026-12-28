const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;

after(async () => {
  if (server) server.close();
  if (closeDB) await closeDB();
});

test('department sports teams, PRN invites, tournaments, event registrations, notifications, and analytics', async () => {
  await prepareTestDatabase('upgrade');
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

  const admin = await login('admin1', 'Admin@123');
  const sa = await login('superadmin', 'Admin@123');
  const judge1 = await login('judge1', 'Judge@123');

  await pool.query("UPDATE judges SET email='judge1@example.test', phone='9000000001' WHERE user_id=(SELECT id FROM users WHERE username='judge1')");

  const tCheRes = await request('/tutors', 'POST', { password: 'TestPassword@2026', name: 'CHE Tutor', username: 'tutor_che', department_code: 'CHE' }, admin);
  assert.equal(tCheRes.status, 201);
  const tutorChe = await completePasswordChange(await login('tutor_che', 'TestPassword@2026'), 'TestPassword@2026');

  const createStu = async (name, prn, dept, sem = 1) => {
    const r = await request('/students', 'POST', { password: 'TestPassword@2026', name, prn, class_course: dept, semester: sem, gender: 'male' }, admin);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };

  const s1 = await createStu('CHE Captain', 'PRNCHE001', 'CHE');
  const s2 = await createStu('CHE Player Two', 'PRNCHE002', 'CHE');
  const s3 = await createStu('CHE Player Three', 'PRNCHE003', 'CHE');
  const sCe1 = await createStu('CE Captain', 'PRNCE001', 'CE');
  await createStu('CE Player Two', 'PRNCE002', 'CE');
  const sMe1 = await createStu('ME Captain', 'PRNME001', 'ME');

  const tokChe1 = await completePasswordChange(await login(s1.username, 'TestPassword@2026'), 'TestPassword@2026', 'StudentTest@12345');
  const tokChe2 = await completePasswordChange(await login(s2.username, 'TestPassword@2026'), 'TestPassword@2026', 'StudentTest@12345');
  const tokChe3 = await completePasswordChange(await login(s3.username, 'TestPassword@2026'), 'TestPassword@2026', 'StudentTest@12345');
  const tokCe1 = await completePasswordChange(await login(sCe1.username, 'TestPassword@2026'), 'TestPassword@2026', 'StudentTest@12345');
  const tokMe1 = await completePasswordChange(await login(sMe1.username, 'TestPassword@2026'), 'TestPassword@2026', 'StudentTest@12345');

  const configuredFootballCap = await request('/settings/team-limits', 'PUT', { maxMembersBySport: { football: 2 } }, admin);
  assert.equal(configuredFootballCap.status, 200, JSON.stringify(configuredFootballCap.data));

  const teamCheRes = await request('/teams', 'POST', { name: 'CHE United', sport: 'Football', max_members: 2, allow_member_leave: true }, tokChe1);
  assert.equal(teamCheRes.status, 201, JSON.stringify(teamCheRes.data));
  const teamCheId = teamCheRes.data.id;
  assert.equal(teamCheRes.data.department_code, 'CHE');
  assert.equal(teamCheRes.data.member_count, 1);

  assert.equal((await request('/teams/lookup-prn/PRNCE001', 'GET', undefined, tokChe1)).status, 403);
  assert.equal((await request(`/teams/${teamCheId}/invite`, 'POST', { prn: 'PRNCE001' }, tokChe1)).status, 403);
  assert.equal((await request('/teams/lookup-prn/!!', 'GET', undefined, tokChe1)).status, 400);

  assert.equal((await request('/teams', 'POST', { name: 'CE Strikers', sport: 'Football', department_code: 'CE', captain_prn: 'PRNCE001' }, tutorChe)).status, 403);

  assert.equal((await request(`/teams/${teamCheId}/invite`, 'POST', { prn: 'PRNCHE002' }, tokChe1)).status, 201);
  assert.equal((await request(`/teams/${teamCheId}/invite`, 'POST', { prn: 'PRNCHE002' }, tokChe1)).status, 409);

  const myInv = await request('/teams/my-invitations', 'GET', undefined, tokChe2);
  assert.equal(myInv.status, 200);
  assert.equal(myInv.data.length, 1);
  const notifs2 = await request('/notifications', 'GET', undefined, tokChe2);
  assert.equal(notifs2.status, 200);
  assert.ok(notifs2.data.unreadCount >= 1);

  assert.equal((await request(`/teams/${teamCheId}/respond`, 'POST', { action: 'reject' }, tokChe2)).status, 200);
  assert.equal((await request('/teams/my', 'GET', undefined, tokChe2)).data.length, 0);
  assert.equal((await request(`/teams/${teamCheId}/invite`, 'POST', { prn: 'PRNCHE002' }, tokChe1)).status, 201);
  assert.equal((await request(`/teams/${teamCheId}/respond`, 'POST', { action: 'accept' }, tokChe2)).status, 200);
  assert.equal((await request('/teams/my', 'GET', undefined, tokChe2)).data.length, 1);

  assert.equal((await request(`/teams/${teamCheId}/invite`, 'POST', { prn: 'PRNCHE003' }, tokChe1)).status, 409);
  assert.equal((await request('/teams', 'POST', { name: 'CHE B', sport: 'Football' }, tokChe2)).status, 409);
  assert.equal((await request(`/teams/${teamCheId}/members/${s1.id}`, 'DELETE', undefined, tokChe2)).status, 403);
  assert.equal((await request(`/teams/${teamCheId}/leave`, 'POST', undefined, tokChe1)).status, 400);

  assert.equal((await request(`/teams/${teamCheId}/leave`, 'POST', undefined, tokChe2)).status, 200);
  assert.equal((await request(`/teams/${teamCheId}/invite`, 'POST', { prn: 'PRNCHE002' }, tokChe1)).status, 201);
  assert.equal((await request(`/teams/${teamCheId}/respond`, 'POST', { action: 'accept' }, tokChe2)).status, 200);
  assert.equal((await request(`/teams/${teamCheId}`, 'PUT', { max_members: 5 }, tokChe1)).status, 403);
  assert.equal((await request(`/teams/${teamCheId}`, 'PUT', { allow_member_leave: false }, tokChe1)).status, 200);
  assert.equal((await request(`/teams/${teamCheId}/leave`, 'POST', undefined, tokChe2)).status, 403);

  assert.equal((await request('/settings/team-limits', 'PUT', { maxMembersBySport: { football: 3 } }, admin)).status, 200);
  assert.equal((await request(`/teams/${teamCheId}/invite`, 'POST', { prn: 'PRNCHE003' }, tokChe1)).status, 201);
  assert.equal((await request(`/teams/${teamCheId}/respond`, 'POST', { action: 'accept' }, tokChe3)).status, 200);
  assert.equal((await request(`/teams/${teamCheId}/members/${s3.id}`, 'DELETE', undefined, tokChe1)).status, 200);

  const teamCe = (await request('/teams', 'POST', { name: 'CE Titans', sport: 'Football' }, tokCe1)).data;
  const teamMe = (await request('/teams', 'POST', { name: 'ME Wolves', sport: 'Football' }, tokMe1)).data;

  const tourneyKo = await request('/tournaments', 'POST', { name: 'Inter-Dept Football Cup', sport: 'Football', format: 'knockout', venue: 'Main Ground', max_teams: 8 }, admin);
  assert.equal(tourneyKo.status, 201);
  const koId = tourneyKo.data.id;

  assert.equal((await request(`/tournaments/${koId}/teams`, 'POST', { team_id: teamCheId }, tokChe1)).status, 201);
  assert.equal((await request(`/tournaments/${koId}/teams`, 'POST', { team_id: teamCe.id }, admin)).status, 201);
  assert.equal((await request(`/tournaments/${koId}/teams`, 'POST', { team_id: teamMe.id }, admin)).status, 201);
  assert.equal((await request(`/tournaments/${koId}/teams`, 'POST', { team_id: teamCheId }, admin)).status, 409);

  const cricketTeam = (await request('/teams', 'POST', { name: 'CE XI', sport: 'Cricket' }, tokCe1)).data;
  assert.equal((await request(`/tournaments/${koId}/teams`, 'POST', { team_id: cricketTeam.id }, admin)).status, 400);

  const koFixtures = await request(`/tournaments/${koId}/generate-fixtures`, 'POST', undefined, admin);
  assert.equal(koFixtures.status, 201, JSON.stringify(koFixtures.data));
  const koMatches = koFixtures.data.matches;
  assert.equal(koMatches.length, 3);
  const playableSemi = koMatches.find((m) => m.round_number === 1 && m.status === 'scheduled');
  assert.ok(playableSemi);

  const { rows: judgeRows } = await pool.query("SELECT id FROM judges WHERE user_id = (SELECT id FROM users WHERE username = 'judge1')");
  const schedRes = await request(`/tournaments/${koId}/matches/${playableSemi.id}`, 'PUT', {
    match_date: '2026-12-10', match_time: '15:30', venue: 'Pitch A', official_id: judgeRows[0].id,
  }, admin);
  assert.equal(schedRes.status, 200);

  const semiRes = await request(`/tournaments/${koId}/matches/${playableSemi.id}/result`, 'POST', { score_a: 2, score_b: 1 }, judge1);
  assert.equal(semiRes.status, 200);
  const finalMatch = semiRes.data.matches.find((m) => m.round_name === 'Final');
  assert.ok(finalMatch.team_a_id && finalMatch.team_b_id);

  assert.equal((await request(`/tournaments/${koId}/matches/${finalMatch.id}/result`, 'POST', { score_a: 1, score_b: 1 }, admin)).status, 400);
  const finalDone = await request(`/tournaments/${koId}/matches/${finalMatch.id}/result`, 'POST', {
    score_a: 1, score_b: 1, winner_team_id: finalMatch.team_a_id,
  }, admin);
  assert.equal(finalDone.status, 200);
  assert.equal(finalDone.data.status, 'completed');
  assert.equal(finalDone.data.winner_team_id, finalMatch.team_a_id);

  const tourneyLg = await request('/tournaments', 'POST', { name: 'Football League', sport: 'Football', format: 'league' }, admin);
  const lgId = tourneyLg.data.id;
  await request(`/tournaments/${lgId}/teams`, 'POST', { team_id: teamCheId }, admin);
  await request(`/tournaments/${lgId}/teams`, 'POST', { team_id: teamCe.id }, admin);
  await request(`/tournaments/${lgId}/teams`, 'POST', { team_id: teamMe.id }, admin);
  const lgFix = await request(`/tournaments/${lgId}/generate-fixtures`, 'POST', undefined, admin);
  assert.equal(lgFix.status, 201);
  assert.equal(lgFix.data.matches.length, 3);

  for (let i = 0; i < lgFix.data.matches.length; i++) {
    const m = lgFix.data.matches[i];
    const body = i === 0 ? { score_a: 1, score_b: 1 } : { score_a: 3, score_b: 0 };
    const r = await request(`/tournaments/${lgId}/matches/${m.id}/result`, 'POST', body, admin);
    assert.equal(r.status, 200);
    if (i === lgFix.data.matches.length - 1) {
      assert.equal(r.data.status, 'completed');
      assert.ok(r.data.winner_team_id);
      assert.ok(r.data.standings.some((st) => st.points >= 3));
    }
  }

  const evRes = await request('/events', 'POST', { name: 'Solo Vocal Test', category_id: 1, date: '2026-12-12', venue: 'Auditorium' }, admin);
  assert.equal(evRes.status, 201);
  const evId = evRes.data.id;

  assert.equal((await request(`/registrations/event/${evId}`, 'POST', {}, tokChe1)).status, 201);
  const myRegs = await request('/registrations/me', 'GET', undefined, tokChe1);
  assert.equal(myRegs.status, 200);
  assert.ok(myRegs.data.some((r) => r.event_id === evId && r.status === 'registered' && r.approval_status === 'approved'));

  assert.equal((await request('/attendance/my-passes', 'GET', undefined, tokChe1)).status, 404);
  assert.equal((await request('/attendance', 'GET', undefined, admin)).status, 404);

  const annRes = await request('/notifications/announce', 'POST', {
    title: 'Schedule Reminder', message: 'Report 30 mins early.', target_role: 'student', department_code: 'CHE',
  }, admin);
  assert.equal(annRes.status, 201);
  assert.ok(annRes.data.recipients >= 3);
  assert.equal((await request('/notifications/read-all', 'PUT', undefined, tokChe1)).status, 200);
  const nAfter = await request('/notifications', 'GET', undefined, tokChe1);
  assert.equal(nAfter.data.unreadCount, 0);

  const adminDash = await request('/dashboard', 'GET', undefined, admin);
  assert.equal(adminDash.status, 200);
  assert.ok(adminDash.data.totalTournaments >= 2);
  assert.equal(adminDash.data.attendanceStats, undefined);

  const studentDash = await request('/dashboard', 'GET', undefined, tokChe1);
  assert.equal(studentDash.status, 200);
  assert.ok(studentDash.data.myTeams.length >= 1);

  const tutorDash = await request('/dashboard', 'GET', undefined, tutorChe);
  assert.equal(tutorDash.status, 200);
  assert.equal(tutorDash.data.departmentCode, 'CHE');
  assert.equal(tutorDash.data.attendanceCount, undefined);

  const judgeDash = await request('/dashboard', 'GET', undefined, judge1);
  assert.equal(judgeDash.status, 200);
  assert.ok(typeof judgeDash.data.totalEvents === 'number');
  assert.ok(judgeDash.data.assignedMatches.length >= 1);

  for (const rep of ['department-participation', 'team-stats', 'tournament-results', 'student-performance', 'points']) {
    const r = await request(`/reports/${rep}`, 'GET', undefined, admin);
    assert.equal(r.status, 200, `Report ${rep} failed`);
    assert.ok(Array.isArray(r.data));
  }
  assert.equal((await request('/reports/attendance', 'GET', undefined, admin)).status, 404);

  // Superadmin backup authorization check (non-superadmin rejected)
  assert.equal((await request('/settings/backup', 'POST', {}, admin)).status, 403);
  assert.ok(sa);
});

test('PDF and Excel export engines generate valid output', async () => {
  const ExcelJS = require('../../frontend/node_modules/exceljs');
  const { jsPDF } = require('../../frontend/node_modules/jspdf');

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Team Stats');
  ws.addRow(['Team', 'Sport', 'Wins']);
  ws.addRow(['CHE United', 'Football', 2]);
  const xlsxBuf = await wb.xlsx.writeBuffer();
  assert.ok(xlsxBuf.byteLength > 100);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.text('TalentX Report', 14, 14);
  const pdfOut = doc.output('arraybuffer');
  assert.ok(pdfOut.byteLength > 200);
});
