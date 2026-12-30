const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

test('category migration preserves records and creates separate events atomically', async (t) => {
  await prepareTestDatabase('category_divisions', { beforeMigration: '0011' });
  const { pool, closeDB } = require('../dist/db/database');
  t.after(closeDB);
  const password = 'FixturePassword@2026';
  const hash = await bcrypt.hash(password, 4);
  const admin = await pool.query("INSERT INTO users (username, password_hash, role) VALUES ('fixture_admin', $1, 'admin') RETURNING id", [hash]);
  assert.ok(admin.rows[0].id);
  const user = await pool.query("INSERT INTO users (username, password_hash, role) VALUES ('fixture_student', $1, 'student') RETURNING id", [hash]);
  const student = await pool.query("INSERT INTO students (user_id, student_id, prn, name) VALUES ($1, 'FIX1', 'FIX1', 'Fixture') RETURNING id", [user.rows[0].id]);
  const category = await pool.query("INSERT INTO categories (name) VALUES ('Badminton Boys Doubles') RETURNING id");
  const event = await pool.query("INSERT INTO events (name, category_id, group_size) VALUES ('Doubles', $1, 2) RETURNING id", [category.rows[0].id]);
  const eventId = event.rows[0].id;
  await pool.query('INSERT INTO event_registrations (student_id, event_id) VALUES ($1, $2)', [student.rows[0].id, eventId]);
  await pool.query('INSERT INTO results (student_id, event_id, points_awarded) VALUES ($1, $2, 7)', [student.rows[0].id, eventId]);
  const judgeUser = await pool.query("INSERT INTO users (username, password_hash, role) VALUES ('fixture_judge', $1, 'judge') RETURNING id", [hash]);
  const judge = await pool.query("INSERT INTO judges (user_id, name) VALUES ($1, 'Fixture Judge') RETURNING id", [judgeUser.rows[0].id]);
  await pool.query('INSERT INTO scores (student_id, event_id, judge_id, score) VALUES ($1, $2, $3, 8)', [student.rows[0].id, eventId, judge.rows[0].id]);
  const ambiguousCategory = await pool.query("INSERT INTO categories (name) VALUES ('Arts') RETURNING id");
  const ambiguous = await pool.query("INSERT INTO events (name, category_id) VALUES ('General Painting', $1) RETURNING id", [ambiguousCategory.rows[0].id]);
  const migration = fs.readFileSync(path.join(__dirname, '../prisma/migrations/0011_event_category_divisions/migration.sql'), 'utf8');
  await pool.query(migration);
  const migrated = await pool.query('SELECT e.name, c.name AS category FROM events e JOIN categories c ON c.id = e.category_id WHERE e.id = $1', [eventId]);
  assert.equal(migrated.rows[0].category, 'Sports – Boys');
  assert.match(migrated.rows[0].name, /Badminton Boys Doubles/);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM event_registrations WHERE event_id = $1', [eventId])).rows[0].n, 1);
  assert.equal((await pool.query('SELECT points_awarded FROM results WHERE event_id = $1', [eventId])).rows[0].points_awarded, 7);
  assert.equal((await pool.query('SELECT score FROM scores WHERE event_id = $1', [eventId])).rows[0].score, 8);
  assert.equal((await pool.query('SELECT category_id FROM events WHERE id = $1', [ambiguous.rows[0].id])).rows[0].category_id, ambiguousCategory.rows[0].id);

  const { app } = require('../dist/index');
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  async function post(url, body, token) {
    const response = await fetch(base + url, { method: 'POST', headers: {
      'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}),
    }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  }
  const login = await post('/auth/login', { username: 'fixture_admin', password });
  assert.equal(login.status, 200);
  const token = login.data.token;
  const payload = { name: '100m Sprint', event_type: 'Track & Field', gender: 'Both', max_participants: 30,
    division_overrides: { Girls: { max_participants: 20 } } };
  const created = await post('/events/divisions', payload, token);
  assert.equal(created.status, 201);
  assert.equal(created.data.ids.length, 2);
  const rows = await pool.query('SELECT e.name, e.max_participants, c.name AS category FROM events e JOIN categories c ON c.id = e.category_id WHERE e.id = ANY($1::int[]) ORDER BY e.id', [created.data.ids]);
  assert.deepEqual(rows.rows.map(r => [r.category, r.max_participants]), [['Track & Field – Boys', 30], ['Track & Field – Girls', 20]]);
  assert.equal((await post('/events/divisions', payload, token)).status, 409);
  const single = await post('/events/divisions', { ...payload, name: 'Long Jump', gender: 'Girls' }, token);
  assert.equal(single.status, 201);
  assert.equal(single.data.ids.length, 1);
  // A conflict in the second division must roll back the first insert.
  await post('/events/divisions', { ...payload, name: 'High Jump', gender: 'Girls' }, token);
  assert.equal((await post('/events/divisions', { ...payload, name: 'High Jump' }, token)).status, 409);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM events WHERE name = 'High Jump – Boys'")).rows[0].n, 0);
  const concurrent = await Promise.all([1, 2].map(() => post('/events/divisions', { ...payload, name: 'Shot Put', gender: 'Boys' }, token)));
  assert.deepEqual(concurrent.map(r => r.status).sort(), [201, 409]);
});
