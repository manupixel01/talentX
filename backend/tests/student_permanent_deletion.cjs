const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;

after(async () => {
  if (server) server.close();
  if (closeDB) await closeDB();
});

test('permanent student deletion anonymizes only the selected student and preserves competition history', async () => {
  await prepareTestDatabase('student_permanent_deletion');
  const { app, dbReady } = require('../dist/index');
  const { pool, closeDB: close } = require('../dist/db/database');
  closeDB = close;
  await dbReady;
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });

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
    const response = await request('/auth/login', 'POST', { username, password });
    assert.equal(response.status, 200, `Login failed for ${username}: ${JSON.stringify(response.data)}`);
    return response.data.token;
  }

  const admin = await login('admin1', 'Admin@123');
  const superadmin = await login('superadmin', 'Admin@123');
  const first = await request('/students', 'POST', {
    name: 'PERMANENT DELETE FIXTURE ONE', prn: 'PRNPD1001', class_course: 'CHE', semester: 1,
    gender: 'female', date_of_birth: '2004-02-03', phone: '555-1001', email: 'pd-one@example.invalid',
    admission_number: 'PD-ADM-1001', password: 'StudentPD@12345',
  }, admin);
  const second = await request('/students', 'POST', {
    name: 'PERMANENT DELETE FIXTURE TWO', prn: 'PRNPD1002', class_course: 'CHE', semester: 2,
    password: 'StudentPD@12345',
  }, admin);
  const survivor = await request('/students', 'POST', {
    name: 'PERMANENT DELETE SURVIVOR', prn: 'PRNPD1003', class_course: 'CE', semester: 1,
    password: 'StudentPD@12345',
  }, admin);
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  assert.equal(survivor.status, 201);
  const studentId = Number(first.data.id);
  const inactiveStudentId = Number(second.data.id);
  const survivorId = Number(survivor.data.id);
  const studentToken = await login(first.data.username, 'StudentPD@12345');

  const { rows: [adminRow] } = await pool.query("SELECT id FROM users WHERE username = 'admin1'");
  const { rows: [category] } = await pool.query('SELECT id FROM categories WHERE is_active = true ORDER BY id LIMIT 1');
  const event = await request('/events', 'POST', {
    name: 'Permanent Delete Fixture Event', category_id: category.id, date: '2026-12-15', time: '10:00',
    venue: 'Fixture Field', max_participants: 20, first_place_points: 10, participation_points: 2,
  }, admin);
  assert.equal(event.status, 201);
  const eventId = Number(event.data.id);
  const { rows: [registration] } = await pool.query(
    `INSERT INTO event_registrations (student_id, event_id, withdrawal_reason, rejection_reason)
     VALUES ($1, $2, 'PRIVATE WITHDRAWAL NOTE', 'PRIVATE REVIEW NOTE') RETURNING id`,
    [studentId, eventId]
  );
  const { rows: [group] } = await pool.query(
    `INSERT INTO group_registrations (event_id, leader_student_id, team_name)
     VALUES ($1, $2, 'Fixture student private team name') RETURNING id`,
    [eventId, studentId]
  );
  await pool.query('UPDATE event_registrations SET group_reg_id = $1 WHERE id = $2', [group.id, registration.id]);
  await pool.query(
    `INSERT INTO group_members (group_id, student_id, status) VALUES ($1, $2, 'accepted')`,
    [group.id, studentId]
  );
  await pool.query(
    `INSERT INTO withdrawal_requests (registration_id, status, reason, rejection_reason)
     VALUES ($1, 'approved', 'PRIVATE REQUEST NOTE', 'PRIVATE DECISION NOTE')`,
    [registration.id]
  );
  await pool.query(
    `INSERT INTO scores (event_id, student_id, judge_id, score, remarks, submitted)
     SELECT $1, $2, id, 95, 'PRIVATE JUDGE NOTE', true FROM judges ORDER BY id LIMIT 1`,
    [eventId, studentId]
  );
  await pool.query(
    `INSERT INTO results (event_id, student_id, final_score, position, points_awarded, finalized)
     VALUES ($1, $2, 95, 1, 12, true)`,
    [eventId, studentId]
  );
  await pool.query("UPDATE events SET results_finalized = true, status = 'completed' WHERE id = $1", [eventId]);
  const { rows: [certificate] } = await pool.query(
    `INSERT INTO certificates (cert_id, verification_code, student_id, event_id, cert_type, issued_by, revoke_reason)
     VALUES ('PD-CERT-FIXTURE-1', 'PD-VERIFY-FIXTURE-1', $1, $2, 'first', $3, 'PRIVATE CERTIFICATE NOTE') RETURNING id`,
    [studentId, eventId, adminRow.id]
  );
  await pool.query(
    `INSERT INTO certificate_verifications
       (certificate_id, cert_id, verification_code, checked_by_user_id, action, status_snapshot, notes)
     VALUES ($1, 'PD-CERT-FIXTURE-1', 'PD-VERIFY-FIXTURE-1', $2, 'verified', 'valid', 'PRIVATE VERIFICATION NOTE')`,
    [certificate.id, adminRow.id]
  );
  await pool.query('INSERT INTO attendance (event_id, student_id, status, notes) VALUES ($1, $2, \'present\', \'PRIVATE ATTENDANCE NOTE\')', [eventId, studentId]);
  const { rows: [team] } = await pool.query(
    `INSERT INTO sports_teams (name, sport, department_code, department_name, captain_student_id)
     VALUES ('Delete Fixture Team', 'Fixture Sport', 'CHE', 'Computer Hardware Engineering', $1) RETURNING id`,
    [studentId]
  );
  await pool.query("INSERT INTO sports_team_members (team_id, student_id, role, status) VALUES ($1, $2, 'captain', 'accepted')", [team.id, studentId]);
  const { rows: [tournament] } = await pool.query(
    `INSERT INTO tournaments (name, sport, format, status, max_teams)
     VALUES ('Delete Fixture Championship', 'Fixture Sport', 'knockout', 'completed', 2) RETURNING id`
  );
  await pool.query("INSERT INTO tournament_teams (tournament_id, team_id, status, wins) VALUES ($1, $2, 'registered', 2)", [tournament.id, team.id]);
  await pool.query(
    `INSERT INTO tournament_matches (tournament_id, team_a_id, team_b_id, winner_team_id, status)
     VALUES ($1, $2, $2, $2, 'completed')`,
    [tournament.id, team.id]
  );
  await pool.query(
    `INSERT INTO notifications (user_id, type, title, message, entity_type, entity_id)
     VALUES ((SELECT user_id FROM students WHERE id = $1), 'system', 'Fixture', 'Student notification', 'student', $1::text),
            ($2, 'system', 'Fixture', 'Student related notification', 'student', $1::text)`,
    [studentId, adminRow.id]
  );
  await pool.query(
    `INSERT INTO notifications (user_id, type, title, message, entity_type, entity_id)
     VALUES ($1, 'team_fixture', 'Fixture', 'PRNPD1001 team update', 'sports_team', $2::text)`,
    [adminRow.id, team.id]
  );
  await pool.query(
    `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, change_data, correction_reason)
     SELECT user_id, 'UPDATE', 'student', $1::text, 'PRIVATE AUDIT NOTE', '{"private":"fixture"}'::jsonb, 'PRIVATE REASON'
     FROM students WHERE id = $1::int`,
    [studentId]
  );
  await pool.query(
    `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
     VALUES ($1, 'INVITE', 'sports_team_members', $2::text, 'Invited PRNPD1001 to fixture team')`,
    [adminRow.id, `${team.id}-${studentId}`]
  );

  const missingConfirm = await request(`/students/${studentId}/permanent-delete`, 'POST', {}, admin);
  assert.equal(missingConfirm.status, 400);
  const deniedStudent = await request(`/students/${studentId}/permanent-delete`, 'POST', { confirmation: 'DELETE' }, studentToken);
  assert.equal(deniedStudent.status, 403);
  const before = await pool.query('SELECT id, name, prn FROM students WHERE id = $1', [studentId]);
  assert.equal(before.rows[0].name, 'PERMANENT DELETE FIXTURE ONE');

  const deleted = await request(`/students/${studentId}/permanent-delete`, 'POST', { confirmation: 'DELETE' }, admin);
  assert.equal(deleted.status, 200, JSON.stringify(deleted.data));
  assert.equal(deleted.data.mode, 'permanently_deleted');
  assert.equal(deleted.data.anonymizedRecords.results, 1);
  assert.equal(deleted.data.anonymizedRecords.certificates, 1);
  assert.equal(deleted.data.anonymizedRecords.scores, 1);

  const { rows: [tombstone] } = await pool.query(
    `SELECT s.*, u.username, u.email AS user_email, u.is_active
     FROM students s JOIN users u ON u.id = s.user_id WHERE s.id = $1`,
    [studentId]
  );
  assert.equal(tombstone.name, 'Deleted Student');
  assert.match(tombstone.student_id, /^DELETED-/);
  assert.match(tombstone.prn, /^DELETED-/);
  assert.equal(tombstone.phone, null);
  assert.equal(tombstone.email, null);
  assert.equal(tombstone.user_email, null);
  assert.equal(tombstone.department_code, null);
  assert.equal(tombstone.is_active, false);
  assert.match(tombstone.username, /^deleted_student_/);
  await assert.rejects(
    pool.query("UPDATE students SET name = 'Restored Student' WHERE id = $1", [studentId]),
    /Anonymized student records are immutable/
  );
  await assert.rejects(
    pool.query('UPDATE users SET is_active = true WHERE id = $1', [tombstone.user_id]),
    /cannot be reactivated/
  );
  assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM sessions WHERE user_id = $1', [tombstone.user_id])).rows[0].c, 0);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM chest_number_allocations WHERE student_id = $1', [studentId])).rows[0].c, 0);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM notifications WHERE entity_type = \'student\' AND entity_id = $1::text', [studentId])).rows[0].c, 0);
  assert.equal((await pool.query("SELECT COUNT(*)::int AS c FROM notifications WHERE entity_type = 'sports_team' AND entity_id = $1::text", [team.id])).rows[0].c, 0);

  assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM event_registrations WHERE student_id = $1', [studentId])).rows[0].c, 1);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM scores WHERE student_id = $1 AND remarks IS NULL', [studentId])).rows[0].c, 1);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM results WHERE student_id = $1 AND finalized = true AND points_awarded = 12', [studentId])).rows[0].c, 1);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM certificates WHERE id = $1 AND status = \'valid\' AND revoke_reason IS NULL', [certificate.id])).rows[0].c, 1);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM certificate_verifications WHERE certificate_id = $1 AND notes IS NULL', [certificate.id])).rows[0].c, 1);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM attendance WHERE student_id = $1 AND notes IS NULL', [studentId])).rows[0].c, 1);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM sports_teams WHERE id = $1', [team.id])).rows[0].c, 1);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM tournament_teams WHERE tournament_id = $1 AND team_id = $2', [tournament.id, team.id])).rows[0].c, 1);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM tournament_matches WHERE tournament_id = $1 AND winner_team_id = $2', [tournament.id, team.id])).rows[0].c, 1);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM group_registrations WHERE id = $1 AND team_name IS NULL', [group.id])).rows[0].c, 1);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM withdrawal_requests WHERE registration_id = $1 AND reason IS NULL AND rejection_reason IS NULL', [registration.id])).rows[0].c, 1);
  const { rows: [scrubbedAudit] } = await pool.query(
    "SELECT details, change_data, correction_reason FROM audit_logs WHERE user_id = $1 AND action = 'UPDATE' ORDER BY id DESC LIMIT 1",
    [tombstone.user_id]
  );
  assert.equal(scrubbedAudit.details, 'Identifying details removed by permanent student deletion');
  assert.equal(scrubbedAudit.change_data, null);
  assert.equal(scrubbedAudit.correction_reason, null);
  const { rows: [scrubbedTeamAudit] } = await pool.query(
    "SELECT details FROM audit_logs WHERE entity_type = 'sports_team_members' AND entity_id = $1::text ORDER BY id DESC LIMIT 1",
    [`${team.id}-${studentId}`]
  );
  assert.equal(scrubbedTeamAudit.details, 'Identifying details removed by permanent student deletion');
  assert.equal((await pool.query("SELECT COUNT(*)::int AS c FROM audit_logs WHERE action = 'PERMANENT_DELETE' AND entity_id = $1", [String(studentId)])).rows[0].c, 1);

  assert.equal((await request(`/students/${studentId}`, 'GET', undefined, admin)).status, 404);
  assert.equal((await request('/students?search=PRNPD1001&status=all', 'GET', undefined, admin)).data.total, 0);
  assert.equal((await request(`/students?search=PRNPD1003&status=all`, 'GET', undefined, admin)).data.data[0].id, survivorId);
  assert.equal((await pool.query("SELECT COUNT(*)::int AS c FROM students WHERE id = $1 AND student_id NOT LIKE 'DELETED-%'", [inactiveStudentId])).rows[0].c, 1);

  const deactivated = await request(`/students/${inactiveStudentId}`, 'DELETE', undefined, admin);
  assert.equal(deactivated.status, 200);
  const deletedInactive = await request(`/students/${inactiveStudentId}/permanent-delete`, 'POST', { confirmation: 'DELETE' }, superadmin);
  assert.equal(deletedInactive.status, 200, JSON.stringify(deletedInactive.data));
  assert.equal(deletedInactive.data.mode, 'permanently_deleted');
});
