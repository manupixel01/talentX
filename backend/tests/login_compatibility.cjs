const { test } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { randomUUID } = require('node:crypto');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

test('sign-in works while student approval history migration is pending', async (t) => {
  await prepareTestDatabase('login_compatibility', { beforeMigration: '0009' });
  const { app } = require('../dist/index');
  const { pool, closeDB } = require('../dist/db/database');
  t.after(closeDB);
  const password = randomUUID();
  await pool.query(
    `INSERT INTO users (username, password_hash, role, approval_status) VALUES
      ('staff', $1, 'admin', 'approved'),
      ('learner', $1, 'student', 'approved'),
      ('waiting', $1, 'student', 'pending'),
      ('declined', $1, 'student', 'rejected')`,
    [await bcrypt.hash(password, 4)],
  );
  await pool.query(`INSERT INTO students (user_id, student_id, prn, name)
    SELECT id, 'S1', 'P123', 'Learner' FROM users WHERE username = 'learner'`);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/auth`;
  const login = (username, value = password) =>
    fetch(base + '/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: value }),
    });
  for (const [username, role] of [
    ['staff', 'admin'],
    ['STAFF', 'admin'],
    ['P123', 'student'],
  ]) {
    const result = await login(username);
    assert.equal(result.status, 200, username);
    const { token } = await result.json();
    const me = await fetch(base + '/me', { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).role, role);
  }
  assert.equal((await login('waiting')).status, 403);
  assert.equal((await login('declined')).status, 403);
  assert.equal((await login('staff', randomUUID())).status, 401);
  assert.equal((await login('staff')).status, 200);
});
