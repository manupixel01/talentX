const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;

after(async () => {
  if (server) server.close();
  if (closeDB) await closeDB();
});

test('security and complete competition workflow', async () => {
  await prepareTestDatabase('integration');
  const { app, dbReady } = require('../dist/index');
  const { pool, closeDB: close } = require('../dist/db/database');
  const { rankScores } = require('../dist/lib/competition');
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
    assert.equal(r.status, 200);
    return r.data.token;
  }

  const admin = await login('admin1', 'Admin@123');
  await login('superadmin', 'Admin@123');
  let judge = await login('judge1', 'Judge@123');
  const judge2 = await login('judge2', 'Judge@123');

  // The judge middleware requires complete contact details; populate test-only fixture profiles.
  await pool.query("UPDATE judges SET email='judge1@example.test', phone='9000000001' WHERE user_id=(SELECT id FROM users WHERE username='judge1')");
  await pool.query("UPDATE judges SET email='judge2@example.test', phone='9000000002' WHERE user_id=(SELECT id FROM users WHERE username='judge2')");

  assert.equal((await request('/auth/admin-reset-password/1', 'POST', { password: 'TestPassword@2026' }, admin)).status, 403);
  assert.equal((await request('/judges/available-users', 'GET', undefined, admin)).status, 200);
  assert.equal((await request('/scores/event/1/judge', 'GET', undefined, judge)).status, 200);
  assert.equal((await request('/results/event/6', 'GET', undefined, judge)).status, 403);
  assert.equal((await request('/results/event/1/finalize', 'POST', {}, admin)).status, 400);
  assert.equal((await request('/scores/event/1/student/1', 'PUT', { score: 101 }, judge)).status, 400);
  assert.equal((await request('/scores/event/1/student/15', 'PUT', { score: 50 }, judge)).status, 400);
  assert.equal((await request('/scores/event/1/submit', 'POST', {}, judge)).status, 400);

  const people = (await request('/scores/event/1/judge', 'GET', undefined, judge)).data;
  const scores = people.map((p, i) => ({ student_id: p.student_id, score: i < 2 ? 90 : 70 - i, remarks: '' }));
  for (const t of [judge, judge2]) {
    assert.equal((await request('/scores/event/1/judge', 'PUT', { scores }, t)).status, 200);
    assert.equal((await request('/scores/event/1/submit', 'POST', {}, t)).status, 200);
  }
  assert.equal((await request('/scores/event/1/judge', 'PUT', { scores }, judge)).status, 409);

  const result = await request('/results/event/1/finalize', 'POST', {}, admin);
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.deepEqual(result.data.map((x) => x.position), [1, 1, 3, 4, 5]);
  assert.equal((await request('/results/event/1/finalize', 'POST', {}, admin)).status, 409);
  assert.equal((await request('/scores/event/1/submit', 'POST', {}, judge)).status, 409);
  assert.equal((await request('/certificates', 'POST', { studentId: people[2].student_id, eventId: 1, certType: 'first' }, admin)).status, 400);

  await assert.rejects(
    () => pool.query('DELETE FROM judge_assignments WHERE event_id = 1'),
    /roster is locked/
  );

  const cert = { studentId: people[0].student_id, eventId: 1, certType: 'first' };
  assert.equal((await request('/certificates', 'POST', cert, admin)).status, 201);
  assert.equal((await request('/certificates', 'POST', cert, admin)).status, 409);
  const studentResetTarget = await pool.query("SELECT s.id, u.username FROM students s JOIN users u ON u.id = s.user_id WHERE u.username = 'student001'");
  assert.equal((await request(`/students/${studentResetTarget.rows[0].id}/reset-password`, 'POST', { password: 'TestPassword@2026' }, judge)).status, 403);
  assert.equal((await request('/auth/logout', 'POST', {}, judge)).status, 200);
  assert.equal((await request('/scores/event/1/judge', 'GET', undefined, judge)).status, 401);

  judge = await login('judge1', 'Judge@123');
  await pool.query("UPDATE users SET is_active = false WHERE username = 'judge1'");
  assert.equal((await request('/scores/event/1/judge', 'GET', undefined, judge)).status, 401);

  const stuReset = await request(`/students/${studentResetTarget.rows[0].id}/reset-password`, 'POST', { password: 'TestPassword@2026' }, admin);
  assert.equal(stuReset.status, 200);
  assert.equal(stuReset.data.success, true);
  assert.equal(stuReset.data.temporary_password, undefined);
  const fixtureStudent = (await pool.query("SELECT id FROM students WHERE user_id=(SELECT id FROM users WHERE username='student001')")).rows[0];
  const fixtureReset = await request(`/students/${fixtureStudent.id}/reset-password`, 'POST', { password: 'TestPassword@2026' }, admin);
  assert.equal(fixtureReset.status, 200);
  const stuFirst = await request('/auth/login', 'POST', { username: 'student001', password: 'TestPassword@2026' });
  assert.equal(stuFirst.status, 200);
  assert.equal(stuFirst.data.user.mustChangePassword, 0);
  assert.equal((await request('/events', 'GET', undefined, stuFirst.data.token)).status, 200);
  assert.equal((await request('/auth/change-password', 'POST', {
    currentPassword: 'TestPassword@2026',
    newPassword: 'StudentFirst@1234',
  }, stuFirst.data.token)).status, 200);
  assert.equal((await request('/events', 'GET', undefined, stuFirst.data.token)).status, 200);

  const reg = await request('/auth/register', 'POST', { confirmPassword: 'TestPassword@2026', password: 'TestPassword@2026',
    name: 'Test Student', prn: 'TEST123', semester: 1, class_course: 'CHE', gender: 'other',
    date_of_birth: '2005-01-01', phone: '+15551234567', email: 'test.student@example.test',
  });
  assert.equal(reg.status, 201);
  assert.match(reg.data.message, /approval/i);
  assert.equal(reg.data.temporary_password, undefined);
  assert.equal((await request('/auth/login', 'POST', { username: reg.data.username, password: 'TestPassword@2026' })).status, 403);

  const { rows: pendingRows } = await pool.query('SELECT id, is_active, approval_status FROM users WHERE username = $1', [reg.data.username]);
  const pending = pendingRows[0];
  assert.equal(pending.approval_status, 'pending');
  assert.equal(pending.is_active, false);
  assert.equal((await request('/auth/student-approval-requests', 'GET', undefined, admin)).status, 200);
  assert.equal((await request('/auth/student-approval-requests/' + pending.id, 'PUT', { status: 'approved' }, admin)).status, 200);
  const approvedToken = await login(reg.data.username, 'TestPassword@2026');
  assert.ok(approvedToken);
  assert.equal((await request('/auth/change-password', 'POST', {
    currentPassword: 'TestPassword@2026',
    newPassword: 'ApprovedStu@1234',
  }, approvedToken)).status, 200);

  const rejectedReg = await request('/auth/register', 'POST', { confirmPassword: 'TestPassword@2026', password: 'TestPassword@2026',
    name: 'Rejected Student', prn: 'TEST124', semester: 2, class_course: 'CHE', gender: 'other',
    date_of_birth: '2005-01-01', phone: '+15551234568', email: 'rejected.student@example.test',
  });
  assert.equal(rejectedReg.status, 201);
  const rejectedUser = (await pool.query('SELECT id FROM users WHERE username=$1', [rejectedReg.data.username])).rows[0].id;
  const approvalPath = `/auth/student-approval-requests/${rejectedUser}`;
  assert.equal((await request(approvalPath, 'PUT', { status: 'rejected' }, admin)).status, 400);
  assert.equal((await request(approvalPath, 'PUT', { status: 'approved' }, stuFirst.data.token)).status, 403);
  assert.equal((await request(approvalPath, 'PUT', { status: 'rejected', reason: 'PRN needs correction' }, admin)).status, 200);
  assert.equal((await request(approvalPath, 'PUT', { status: 'approved' }, admin)).status, 409);
  const history = await request('/auth/student-approval-requests/history?status=rejected&search=TEST124', 'GET', undefined, admin);
  assert.equal(history.data.data[0].rejection_reason, 'PRN needs correction');
  const rejectedLogin = await request('/auth/login', 'POST', { username: rejectedReg.data.username, password: 'TestPassword@2026' });
  assert.equal(rejectedLogin.status, 403);
  assert.match(rejectedLogin.data.error, /PRN needs correction/);
  const notice = await pool.query("SELECT message FROM notifications WHERE user_id=$1 AND type='student_rejected'", [rejectedUser]);
  assert.match(notice.rows[0].message, /PRN needs correction/);
  const audit = await pool.query("SELECT correction_reason FROM audit_logs WHERE entity_id=$1 AND action='REJECT_STUDENT_ACCOUNT'", [String(rejectedUser)]);
  assert.equal(audit.rows[0].correction_reason, 'PRN needs correction');
  const bulkReg = await request('/auth/register', 'POST', { confirmPassword: 'TestPassword@2026', password: 'TestPassword@2026',
    name: 'Bulk Student', prn: 'TEST125', semester: 1, class_course: 'CHE', gender: 'other',
    date_of_birth: '2005-01-01', phone: '+15551234569', email: 'bulk.student@example.test',
  });
  assert.equal(bulkReg.status, 201);
  const bulkUser = (await pool.query('SELECT id FROM users WHERE username=$1', [bulkReg.data.username])).rows[0].id;
  const bulk = await request('/auth/student-approval-requests/bulk', 'POST', { userIds: [bulkUser, pending.id, rejectedUser] }, admin);
  assert.deepEqual([bulk.data.successCount, bulk.data.failureCount], [1, 2]);
  const counts = await request('/dashboard/pending-counts', 'GET', undefined, admin);
  assert.ok(counts.data.studentApprovals.approved >= 1 && counts.data.studentApprovals.rejected >= 1);

  const oldSession = await login('admin2', 'Admin@123');
  const before = await login('admin2', 'Admin@123');
  assert.equal((await request('/auth/change-password', 'POST', { currentPassword: 'Admin@123', newPassword: 'short' }, before)).status, 400);
  assert.equal((await request('/auth/change-password', 'POST', { currentPassword: 'Admin@123', newPassword: 'Updated@1234' }, before)).status, 200);
  assert.equal((await request('/events', 'GET', undefined, before)).status, 200);
  assert.equal((await request('/events', 'GET', undefined, oldSession)).status, 401);
  const attempts = await Promise.all(Array.from({ length: 7 }, () =>
    request('/auth/login', 'POST', { username: 'admin2', password: 'incorrect-password' })
  ));
  assert.ok(attempts.some((result) => result.status === 423));
  const locked = await pool.query("SELECT failed_login_attempts, locked_until FROM users WHERE username = 'admin2'");
  assert.equal(locked.rows[0].failed_login_attempts, 5);
  assert.ok(new Date(locked.rows[0].locked_until).getTime() > Date.now());
  assert.equal((await request('/auth/login', 'POST', { username: 'admin2', password: 'Updated@1234' })).status, 423);
  assert.deepEqual(rankScores([{ student_id: 1, avg_score: 0 }, { student_id: 2, avg_score: 0 }]).map((x) => x.position), [1, 1]);
});

test('Excel export engine round trips zero values and text safely', async () => {
  const ExcelJS = require('../../frontend/node_modules/exceljs');
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Results');
  sheet.addRow(['Name', 'Score']);
  sheet.addRow(['=1+1', 0]);
  const bytes = await book.xlsx.writeBuffer();
  const restored = new ExcelJS.Workbook();
  await restored.xlsx.load(bytes);
  assert.equal(restored.getWorksheet(1).getCell('B2').value, 0);
  assert.equal(restored.getWorksheet(1).getCell('A2').value, '=1+1');
});
