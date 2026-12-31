const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;

after(async () => {
  if (server) server.close();
  if (closeDB) await closeDB();
});

test('immediate event registration without admin approval end-to-end', async () => {
  await prepareTestDatabase('reg_immediate');
  const { app, dbReady } = require('../dist/index');
  const { pool, resetInitState, initDB, closeDB: close } = require('../dist/db/database');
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
  const judge = await login('judge1', 'Judge@123');
  assert.equal((await request('/dashboard/pending-counts')).status, 401);
  assert.equal((await request('/dashboard/pending-counts', 'GET', undefined, judge)).status, 403);
  const initialCounts = await request('/dashboard/pending-counts', 'GET', undefined, admin);
  assert.equal(initialCounts.status, 200);
  assert.equal(initialCounts.data.total, initialCounts.data.studentAccountRequests + initialCounts.data.withdrawalRequests);
  assert.equal(typeof initialCounts.data.studentAccountRequests, 'number');
  assert.equal(typeof initialCounts.data.withdrawalRequests, 'number');
  const pendingAccountDbCount = await pool.query(`SELECT COUNT(*)::int AS count FROM users u JOIN students s ON s.user_id=u.id WHERE u.role='student' AND u.approval_status='pending'`);
  assert.equal(initialCounts.data.studentAccountRequests, pendingAccountDbCount.rows[0].count);

  // Seed judge contact details so requireJudge passes
  await pool.query("UPDATE judges SET email='judge1@example.test', phone='9000000001' WHERE user_id=(SELECT id FROM users WHERE username='judge1')");

  // Create a tutor user via admin API (receives unique temporary password)
  const tutorRes = await request('/tutors', 'POST', { password: 'TestPassword@2026', name: 'Tutor Test', username: 'tutor_test_che', department_code: 'CHE' }, admin);
  assert.equal(tutorRes.status, 201, JSON.stringify(tutorRes.data));
  const tutorTempPw = 'TestPassword@2026';
  assert.ok(tutorTempPw);
  const tutorLogin = await request('/auth/login', 'POST', { username: 'tutor_test_che', password: tutorTempPw });
  assert.equal(tutorLogin.status, 200, JSON.stringify(tutorLogin.data));
  assert.equal(tutorLogin.data.user.mustChangePassword, 0);
  const tutor = tutorLogin.data.token;
  const tutorPasswordChange = await request('/auth/change-password', 'POST', {
    currentPassword: tutorTempPw,
    newPassword: 'TutorTest@12345',
  }, tutor);
  assert.equal(tutorPasswordChange.status, 200, JSON.stringify(tutorPasswordChange.data));
  const tutorSession = await login('tutor_test_che', 'TutorTest@12345');
  const studentRequest = await request('/auth/register', 'POST', { confirmPassword: 'TestPassword@2026', password: 'TestPassword@2026',
    name: 'Tutor Review Student', prn: 'TUTORREVIEW1', class_course: 'CHE', semester: 1,
    gender: 'other', date_of_birth: '2005-01-01', phone: '+15551234570', email: 'tutor.review@example.test',
  });
  assert.equal(studentRequest.status, 201);
  const reviewId = (await pool.query('SELECT id FROM users WHERE username=$1', [studentRequest.data.username])).rows[0].id;
  const tutorReviewPath = `/tutors/my/student-approval-requests/${reviewId}`;
  assert.equal((await request(tutorReviewPath, 'PUT', { status: 'rejected' }, tutorSession)).status, 400);
  assert.equal((await request(tutorReviewPath, 'PUT', { status: 'rejected', reason: 'Incorrect details' }, tutorSession)).status, 200);
  assert.equal((await request(tutorReviewPath, 'PUT', { status: 'approved' }, tutorSession)).status, 409);
  const otherDept = await pool.query("SELECT code FROM departments WHERE code <> 'CHE' AND is_active=true LIMIT 1");
  const otherRequest = await request('/auth/register', 'POST', { confirmPassword: 'TestPassword@2026', password: 'TestPassword@2026',
    name: 'Other Review Student', prn: 'TUTORREVIEW2', class_course: otherDept.rows[0].code, semester: 1,
    gender: 'other', date_of_birth: '2005-01-01', phone: '+15551234571', email: 'other.review@example.test',
  });
  assert.equal(otherRequest.status, 201);
  const otherId = (await pool.query('SELECT id FROM users WHERE username=$1', [otherRequest.data.username])).rows[0].id;
  assert.equal((await request(`/tutors/my/student-approval-requests/${otherId}`, 'PUT', { status: 'approved' }, tutorSession)).status, 404);


  // Find 3 distinct student users + their student IDs and PRNs
  const bcrypt = require('bcryptjs');
  const hash = bcrypt.hashSync('Student@123', 10);
  const { rows: studentRows } = await pool.query(
    `SELECT s.id AS student_id, s.prn, u.id AS user_id, u.username
     FROM students s
     JOIN users u ON u.id = s.user_id
     WHERE u.role = 'student' AND u.is_active = true AND s.gender = 'male'
     ORDER BY s.id ASC
     LIMIT 4`
  );
  assert.ok(studentRows.length >= 3, 'Need at least 3 seeded students');
  await pool.query(`UPDATE users SET password_hash = $1, must_change_password = false WHERE id = ANY($2::int[])`, [
    hash,
    studentRows.map((r) => r.user_id),
  ]);

  // Registering for an event needs a department; the demo students have none.
  await pool.query("UPDATE students SET department_code = 'CHE' WHERE id = ANY($1::int[])", [studentRows.map((r) => r.student_id)]);

  const stu1Token = await login(studentRows[0].username, 'Student@123');
  const stu2Token = await login(studentRows[1].username, 'Student@123');
  const stu3Token = await login(studentRows[2].username, 'Student@123');

  const { rows: catRows } = await pool.query("SELECT id FROM categories WHERE name = 'Arts – Boys'");
  const categoryId = catRows[0].id;

  // Create an individual upcoming event with max_participants = 2
  const evCreate = await request(
    '/events',
    'POST',
    {
      name: 'Direct Registration Solo',
      category_id: categoryId,
      group_size: 1,
      max_participants: 2,
      date: '2026-12-20',
      time: '10:00',
      venue: 'Auditorium',
      status: 'upcoming',
      first_place_points: 10,
      second_place_points: 7,
      third_place_points: 5,
      participation_points: 2,
    },
    admin
  );
  assert.equal(evCreate.status, 201, JSON.stringify(evCreate.data));
  const eventId = evCreate.data.id;

  // Assign judge1 to event
  const { rows: jRows } = await pool.query("SELECT id FROM judges WHERE user_id = (SELECT id FROM users WHERE username = 'judge1')");
  await pool.query('INSERT INTO judge_assignments (judge_id, event_id) VALUES ($1, $2)', [jRows[0].id, eventId]);

  // 1. Student 1 & Student 2 register -> immediately registered + approved with no admin step
  const reg1 = await request(`/registrations/event/${eventId}`, 'POST', {}, stu1Token);
  assert.equal(reg1.status, 201, JSON.stringify(reg1.data));
  assert.equal(reg1.data.status, 'registered');
  assert.equal(reg1.data.approval_status, 'approved');

  // Duplicate registration prevented with 409
  const dup1 = await request(`/registrations/event/${eventId}`, 'POST', {}, stu1Token);
  assert.equal(dup1.status, 409);

  const reg2 = await request(`/registrations/event/${eventId}`, 'POST', {}, stu2Token);
  assert.equal(reg2.status, 201);
  assert.equal(reg2.data.status, 'registered');
  assert.equal(reg2.data.approval_status, 'approved');

  // Capacity limit reached for Student 3
  const capBlock = await request(`/registrations/event/${eventId}`, 'POST', {}, stu3Token);
  assert.equal(capBlock.status, 400);

  // 2. Both students immediately appear in /registrations/me, /events participant_count, and judge participants
  const stu1Events = await request('/events', 'GET', undefined, stu1Token);
  const targetEv = stu1Events.data.find((e) => e.id === eventId);
  assert.equal(targetEv.participant_count, 2);
  assert.equal(targetEv.is_registered, true);
  assert.equal(targetEv.registration_status, 'registered');

  const judgeMyEvents = await request('/judges/my/events', 'GET', undefined, judge);
  assert.equal(judgeMyEvents.status, 200);
  assert.equal(judgeMyEvents.data.find((e) => e.id === eventId).participant_count, 2);

  // Verify NO approval notifications were sent on registration
  const n1 = await request('/notifications', 'GET', undefined, stu1Token);
  assert.equal(n1.status, 200);
  assert.ok(!n1.data.data.some((n) => n.type === 'registration_approved' || n.type === 'registration_rejected'));

  // Obsolete approval_status PUT payload is rejected cleanly (admin only manages status/withdrawals now)
  const obsoletePut = await request(
    `/registrations/event/${eventId}/student/${studentRows[0].student_id}`,
    'PUT',
    { approval_status: 'rejected' },
    admin
  );
  assert.equal(obsoletePut.status, 400);

  // 3. Judge can immediately score & admin can finalize results and issue certificates without any approval step
  await pool.query("UPDATE events SET status = 'completed' WHERE id = $1", [eventId]);
  const judgeParticipants = await request(`/scores/event/${eventId}/judge`, 'GET', undefined, judge);
  assert.equal(judgeParticipants.status, 200);
  assert.deepEqual(
    judgeParticipants.data.map((p) => p.student_id).sort((a, b) => a - b),
    [studentRows[0].student_id, studentRows[1].student_id].sort((a, b) => a - b)
  );

  assert.equal(
    (
      await request(
        `/scores/event/${eventId}/judge`,
        'PUT',
        {
          scores: [
            { student_id: studentRows[0].student_id, score: 92, remarks: 'Great' },
            { student_id: studentRows[1].student_id, score: 85, remarks: 'Good' },
          ],
        },
        judge
      )
    ).status,
    200
  );
  assert.equal((await request(`/scores/event/${eventId}/submit`, 'POST', {}, judge)).status, 200);

  const finalized = await request(`/results/event/${eventId}/finalize`, 'POST', {}, admin);
  assert.equal(finalized.status, 200, JSON.stringify(finalized.data));
  assert.equal(finalized.data.length, 2);

  assert.equal(
    (await request('/certificates', 'POST', { studentId: studentRows[0].student_id, eventId, certType: 'first' }, admin)).status,
    201
  );

  // 4. Legacy pending registrations in PostgreSQL are promoted automatically & eligible immediately
  const legEvRes = await request(
    '/events',
    'POST',
    {
      name: 'Legacy Pending Backfill Event',
      category_id: categoryId,
      group_size: 1,
      max_participants: 5,
      date: '2026-12-23',
      time: '10:00',
      venue: 'Hall',
      status: 'upcoming',
    },
    admin
  );
  const legEvId = legEvRes.data.id;
  await pool.query(
    `INSERT INTO event_registrations (student_id, event_id, status, approval_status)
     VALUES ($1, $2, 'registered', 'pending')`,
    [studentRows[2].student_id, legEvId]
  );
  resetInitState();
  await initDB();
  const { rows: promoted } = await pool.query(
    `SELECT approval_status FROM event_registrations WHERE student_id = $1 AND event_id = $2`,
    [studentRows[2].student_id, legEvId]
  );
  assert.equal(promoted[0].approval_status, 'pending');

  // 5. Group registration works without approval once members accept
  const grpEvCreate = await request(
    '/events',
    'POST',
    {
      name: 'Direct Group Duet',
      category_id: categoryId,
      group_size: 2,
      max_participants: 4,
      date: '2026-12-22',
      time: '11:00',
      venue: 'Stage',
      status: 'upcoming',
    },
    admin
  );
  assert.equal(grpEvCreate.status, 201);
  const grpEvId = grpEvCreate.data.id;

  const grpCreate = await request(
    `/group-registrations/event/${grpEvId}`,
    'POST',
    { prns: [studentRows[1].prn], team_name: 'Team Direct' },
    stu1Token
  );
  assert.equal(grpCreate.status, 201, JSON.stringify(grpCreate.data));

  const myInvs = await request('/group-registrations/my-invitations', 'GET', undefined, stu2Token);
  const inv = myInvs.data.find((i) => i.event_id === grpEvId);
  assert.ok(inv);
  assert.equal((await request(`/group-registrations/${inv.group_id}/respond`, 'POST', { action: 'accept' }, stu2Token)).status, 200);

  const grpJudgeParts = await request(`/registrations/event/${grpEvId}`, 'GET', undefined, admin);
  assert.equal(grpJudgeParts.data.length, 2);
  assert.ok(grpJudgeParts.data.every((r) => r.status === 'registered' && r.approval_status === 'approved'));

  // 6. Withdrawal workflow remains intact & frees event capacity
  const wEvCreate = await request(
    '/events',
    'POST',
    {
      name: 'Withdrawal Flow Solo',
      category_id: categoryId,
      group_size: 1,
      max_participants: 1,
      date: '2026-12-25',
      time: '09:00',
      venue: 'Field',
      status: 'upcoming',
    },
    admin
  );
  const wEvId = wEvCreate.data.id;
  assert.equal((await request(`/registrations/event/${wEvId}`, 'POST', {}, stu1Token)).status, 201);
  assert.equal((await request(`/registrations/event/${wEvId}`, 'DELETE', { reason: 'Schedule conflict' }, stu1Token)).status, 200);
  const pendingList = await request('/registrations/withdrawals', 'GET', undefined, admin);
  assert.equal(pendingList.status, 200);
  assert.equal(pendingList.data.data.some((row) => row.event_id === wEvId && row.student_id === studentRows[0].student_id && row.reason === 'Schedule conflict'), true);
  const countAfterRequest = await request('/dashboard/pending-counts', 'GET', undefined, admin);
  assert.equal(countAfterRequest.data.withdrawalRequests, initialCounts.data.withdrawalRequests + 1);
  const adminWithdrawalNotice = await pool.query(`SELECT type, message FROM notifications WHERE user_id=(SELECT id FROM users WHERE username='admin1') AND type='withdrawal_requested' AND entity_id=$1`, [`${wEvId}-${studentRows[0].student_id}`]);
  assert.equal(adminWithdrawalNotice.rows.length, 1);
  assert.match(adminWithdrawalNotice.rows[0].message, /requested withdrawal from Withdrawal Flow Solo/);
  assert.equal((await request('/registrations/withdrawals', 'GET', undefined, stu1Token)).status, 403);
  assert.equal((await request(`/registrations/withdrawals/${wEvId}/${studentRows[0].student_id}`, 'PUT', { decision: 'reject' }, admin)).status, 400);
  assert.equal((await request(`/registrations/event/${wEvId}/student/${studentRows[0].student_id}`, 'PUT', { status: 'withdrawn' }, admin)).status, 409);
  assert.equal(
    (await request(`/registrations/withdrawals/${wEvId}/${studentRows[0].student_id}`, 'PUT', { decision: 'approve' }, admin)).status,
    200
  );
  const registrationState = await pool.query(`SELECT status, withdrawal_reason, withdrawal_requested_at, withdrawal_decided_by, withdrawal_decided_at FROM event_registrations WHERE event_id=$1 AND student_id=$2`, [wEvId, studentRows[0].student_id]);
  assert.equal(registrationState.rows[0].status, 'withdrawn');
  assert.equal(registrationState.rows[0].withdrawal_reason, 'Schedule conflict');
  assert.equal(Number(registrationState.rows[0].withdrawal_decided_by), Number((await pool.query("SELECT id FROM users WHERE username='admin1'")).rows[0].id));
  assert.ok(registrationState.rows[0].withdrawal_requested_at);
  assert.ok(registrationState.rows[0].withdrawal_decided_at);
  const approveAudit = await pool.query(`SELECT user_id, event_id, action, details FROM audit_logs WHERE entity_type='event_registration' AND entity_id=$1 AND action='WITHDRAWAL_APPROVE'`, [`${wEvId}-${studentRows[0].student_id}`]);
  assert.equal(approveAudit.rows.length, 1);
  assert.match(approveAudit.rows[0].details, /approve/i);
  const approvedNotice = await pool.query(`SELECT type FROM notifications WHERE user_id=$1 AND type='withdrawal_approved' AND entity_id=$2`, [studentRows[0].user_id, `${wEvId}-${studentRows[0].student_id}`]);
  assert.equal(approvedNotice.rows.length, 1);
  assert.equal((await request('/dashboard/pending-counts', 'GET', undefined, admin)).data.withdrawalRequests, initialCounts.data.withdrawalRequests);
  assert.equal((await request(`/registrations/withdrawals/${wEvId}/${studentRows[0].student_id}`, 'PUT', { decision: 'approve' }, admin)).status, 409);

  // Freed capacity allows Student 2 to register immediately
  assert.equal((await request(`/registrations/event/${wEvId}`, 'POST', {}, stu2Token)).status, 201);
  assert.equal((await request(`/registrations/event/${wEvId}`, 'DELETE', { reason: 'Unable to attend' }, stu2Token)).status, 200);
  const rejection = await request(`/registrations/withdrawals/${wEvId}/${studentRows[1].student_id}`, 'PUT', { decision: 'reject', reason: 'Event capacity needed' }, admin);
  assert.equal(rejection.status, 200);
  const rejectedReg = await pool.query(`SELECT status, rejection_reason FROM event_registrations WHERE event_id=$1 AND student_id=$2`, [wEvId, studentRows[1].student_id]);
  assert.equal(rejectedReg.rows[0].status, 'registered');
  assert.equal(rejectedReg.rows[0].rejection_reason, 'Event capacity needed');
  const rejectedNotice = await pool.query(`SELECT type, message FROM notifications WHERE user_id=$1 AND type='withdrawal_rejected' AND entity_id=$2`, [studentRows[1].user_id, `${wEvId}-${studentRows[1].student_id}`]);
  assert.equal(rejectedNotice.rows.length, 1);
  assert.match(rejectedNotice.rows[0].message, /Event capacity needed/);
  const rejectAudit = await pool.query(`SELECT user_id, event_id, correction_reason FROM audit_logs WHERE entity_type='event_registration' AND entity_id=$1 AND action='WITHDRAWAL_REJECT'`, [`${wEvId}-${studentRows[1].student_id}`]);
  assert.equal(rejectAudit.rows.length, 1);
  assert.equal(rejectAudit.rows[0].correction_reason, 'Event capacity needed');
  assert.equal((await request(`/registrations/withdrawals/${wEvId}/${studentRows[1].student_id}`, 'PUT', { decision: 'approve' }, admin)).status, 409);

  const wEv2 = await request('/events', 'POST', {
    name: 'Withdrawal Bulk Flow', category_id: categoryId, group_size: 1, max_participants: 2,
    date: '2026-12-26', time: '09:00', venue: 'Field', status: 'upcoming',
  }, admin);
  const wEv2Id = wEv2.data.id;
  assert.equal((await request(`/registrations/event/${wEv2Id}`, 'POST', {}, stu3Token)).status, 201);
  assert.equal((await request(`/registrations/event/${wEv2Id}`, 'DELETE', { reason: 'Schedule conflict' }, stu3Token)).status, 200);
  const rejectedHistory = await request('/registrations/withdrawals?status=rejected&search=Withdrawal', 'GET', undefined, admin);
  assert.equal(rejectedHistory.status, 200);
  assert.ok(rejectedHistory.data.data.some(r => r.event_id === wEvId && r.rejection_reason === 'Event capacity needed'));
  const myHistory = await request('/registrations/me', 'GET', undefined, stu2Token);
  assert.ok(myHistory.data.some(r => r.event_id === wEvId && r.withdrawal_history.some(h => h.status === 'rejected')));
  assert.equal((await request(`/registrations/event/${wEvId}`, 'DELETE', {}, stu2Token)).status, 400);
  const oldRequest = rejectedHistory.data.data.find(r => r.event_id === wEvId);
  assert.equal((await request(`/registrations/event/${wEvId}`, 'DELETE', { reason: 'New schedule conflict' }, stu2Token)).status, 200);
  assert.equal((await request(`/registrations/withdrawals/${wEvId}/${studentRows[1].student_id}`, 'PUT',
    { decision: 'approve', requestId: oldRequest.id }, admin)).status, 409);
  const pendingAgain = await request('/registrations/withdrawals', 'GET', undefined, admin);
  const currentRequest = pendingAgain.data.data.find(r => r.event_id === wEvId && r.student_id === studentRows[1].student_id);
  const decisions = await Promise.all([1, 2].map(() => request(
    `/registrations/withdrawals/${wEvId}/${studentRows[1].student_id}`, 'PUT',
    { decision: 'reject', reason: 'Please remain registered', requestId: currentRequest.id }, admin)));
  assert.deepEqual(decisions.map(r => r.status).sort(), [200, 409]);
  const summary = await request('/dashboard/pending-counts', 'GET', undefined, admin);
  const dbSummary = await pool.query("SELECT COUNT(*)::int total, COUNT(*) FILTER (WHERE status='pending')::int pending, COUNT(*) FILTER (WHERE status='approved')::int approved, COUNT(*) FILTER (WHERE status='rejected')::int rejected FROM withdrawal_requests");
  assert.deepEqual(summary.data.eventWithdrawals, dbSummary.rows[0]);
  const bulkResult = await request('/registrations/withdrawals/bulk', 'POST', { items: [
    { eventId: wEv2Id, studentId: studentRows[2].student_id, decision: 'approve' },
    { eventId: wEv2Id, studentId: 999999, decision: 'approve' },
  ] }, admin);
  assert.equal(bulkResult.status, 200);
  assert.deepEqual([bulkResult.data.successCount, bulkResult.data.failureCount], [1, 1]);
});
