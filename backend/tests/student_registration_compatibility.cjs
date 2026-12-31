const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { randomUUID } = require('node:crypto');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

test('students can register and receive approval before migration 0009', async (t) => {
  await prepareTestDatabase('student_registration_compatibility', { beforeMigration: '0009' });
  const { app } = require('../dist/index');
  const { pool, closeDB } = require('../dist/db/database');
  t.after(closeDB);
  // Approving a student needs the chest tables from 0012, which do not depend on 0009.
  await pool.query(fs.readFileSync(path.join(__dirname, '../prisma/migrations/0012_season_chest_allocations/migration.sql'), 'utf8'));
  const password = randomUUID();
  await pool.query("INSERT INTO users (username, password_hash, role) VALUES ('staff', $1, 'admin')", [
    await bcrypt.hash(password, 4),
  ]);

  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  async function request(path, method, body, token) {
    const response = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  const admin = await request('/auth/login', 'POST', { username: 'staff', password });
  assert.equal(admin.status, 200);
  const token = admin.body.token;
  const details = {
    name: 'Fixture Student',
    prn: 'REG123',
    class_course: 'CHE',
    semester: 1,
    gender: 'other',
    date_of_birth: '2005-01-01',
    phone: '+15551234567',
    email: 'fixture@example.test',
  };
  const reg = await request('/auth/register', 'POST', { ...details, password: 'TestPassword@2026', confirmPassword: 'TestPassword@2026' });
  assert.equal(reg.status, 201);
  const signedIn = () => request('/auth/login', 'POST', { username: reg.body.username, password: 'TestPassword@2026' });
  assert.equal((await signedIn()).status, 403);
  assert.equal((await request('/auth/register', 'POST', { ...details, password: 'TestPassword@2026', confirmPassword: 'TestPassword@2026' })).status, 409);

  const endpoint = '/auth/student-approval-requests';
  const pending = await request(endpoint + '/history', 'GET', undefined, token);
  assert.equal(pending.status, 200);
  assert.equal(pending.body.total, 1);
  const id = pending.body.data[0].user_id;
  assert.equal((await request(`${endpoint}/${id}`, 'PUT', { status: 'approved' }, token)).status, 200);
  const approved = await request(endpoint + '/history?status=approved', 'GET', undefined, token);
  assert.equal(approved.status, 200);
  assert.equal(approved.body.data[0].user_id, id);
  assert.ok(approved.body.data[0].decided_at);
  const student = await signedIn();
  assert.equal(student.status, 200);
  assert.equal(student.body.user.mustChangePassword, 0);

  const rejected = await request('/auth/register', 'POST', { confirmPassword: 'TestPassword@2026', password: 'TestPassword@2026',
    ...details,
    prn: 'REG456',
    email: 'rejected@example.test',
  });
  assert.equal(rejected.status, 201);
  const waiting = await request(endpoint + '/history', 'GET', undefined, token);
  const reason = 'Please confirm your details';
  assert.equal(
    (await request(`${endpoint}/${waiting.body.data[0].user_id}`, 'PUT', { status: 'rejected', reason }, token))
      .status,
    200,
  );
  const history = await request(endpoint + '/history?status=rejected', 'GET', undefined, token);
  assert.equal(history.status, 200);
  assert.equal(history.body.data[0].rejection_reason, reason);
  assert.equal(
    (await request('/auth/login', 'POST', { username: rejected.body.username, password: 'TestPassword@2026' })).status,
    403,
  );

  const created = await request('/students', 'POST', { password: 'TestPassword@2026', name: 'Staff Created', prn: 'STAFF123' }, token);
  assert.equal(created.status, 201);
});
