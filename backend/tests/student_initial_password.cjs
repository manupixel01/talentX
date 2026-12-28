const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');
let server, closeDB;
after(async () => { if (server) server.close(); if (closeDB) await closeDB(); });

test('chosen passwords are required, hashed, never returned, and usable without a forced change', async () => {
  await prepareTestDatabase('chosen_password');
  const { app, dbReady } = require('../dist/index');
  const db = require('../dist/db/database');
  closeDB = db.closeDB;
  await dbReady;
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  async function request(path, body, token) {
    const r = await fetch('http://127.0.0.1:' + server.address().port + '/api' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify(body),
    });
    return { status: r.status, data: await r.json() };
  }
  const login = (username, password) => request('/auth/login', { username, password });
  const admin = await login('admin1', 'Admin@123');
  assert.equal(admin.status, 200);
  const token = admin.data.token;
  const student = { name: 'Chosen Student', prn: 'CHOSEN001', class_course: 'CHE', semester: 1, gender: 'female' };
  assert.equal((await request('/students', student, token)).status, 400);
  const created = await request('/students', { ...student, password: 'ChosenStudent@2026' }, token);
  assert.equal(created.status, 201);
  assert.equal(created.data.temporary_password, undefined);
  const row = (await db.pool.query('SELECT password_hash, must_change_password FROM users WHERE username = $1', [created.data.username])).rows[0];
  assert.equal(await bcrypt.compare('ChosenStudent@2026', row.password_hash), true);
  assert.equal(row.must_change_password, false);
  assert.equal((await login(created.data.username, 'ChosenStudent@2026')).data.user.mustChangePassword, 0);
  const reset = '/students/' + created.data.id + '/reset-password';
  assert.equal((await request(reset, {}, token)).status, 400);
  const changed = await request(reset, { password: 'ResetStudent@2026' }, token);
  assert.equal(changed.status, 200);
  assert.equal(changed.data.temporary_password, undefined);
  assert.equal((await login(created.data.username, 'ChosenStudent@2026')).status, 401);
  assert.equal((await login(created.data.username, 'ResetStudent@2026')).status, 200);
  const preview = await request('/students/import/preview', { students: [{ ...student, prn: 'CHOSEN002' }] }, token);
  assert.equal(preview.data.invalidCount, 1);
  const imported = await request('/students/import', { students: [{ ...student, prn: 'CHOSEN002', password: 'Imported@2026' }] }, token);
  assert.equal(imported.data.created, 1);
  assert.equal(imported.data.createdStudents[0].temporary_password, undefined);
  assert.equal((await login(imported.data.createdStudents[0].username, 'Imported@2026')).status, 200);
  const tutor = { name: 'Chosen Tutor', username: 'chosen_tutor', department_code: 'CHE' };
  assert.equal((await request('/tutors', tutor, token)).status, 400);
  const tutorCreated = await request('/tutors', { ...tutor, password: 'ChosenTutor@2026' }, token);
  assert.equal(tutorCreated.status, 201);
  assert.equal(tutorCreated.data.temporary_password, undefined);
  assert.equal((await login(tutor.username, 'ChosenTutor@2026')).status, 200);
  const registration = { ...student, prn: 'CHOSEN003', date_of_birth: '2005-01-01', phone: '+15551234567', email: 'chosen@example.test' };
  assert.equal((await request('/auth/register', registration)).status, 400);
  const validRegistration = { ...registration, password: 'Registered@2026', confirmPassword: 'Registered@2026' };
  for (const field of ['name', 'prn', 'class_course', 'semester', 'gender', 'date_of_birth', 'phone', 'email', 'password', 'confirmPassword']) {
    const incomplete = { ...validRegistration };
    delete incomplete[field];
    const rejected = await request('/auth/register', incomplete);
    assert.equal(rejected.status, 400, `Missing ${field}`);
    assert.ok(rejected.data.fieldErrors?.[field], `Missing field error for ${field}`);
  }
  const registered = await request('/auth/register', { ...registration, password: 'Registered@2026', confirmPassword: 'Registered@2026' });
  assert.equal(registered.status, 201);
  assert.equal(registered.data.temporary_password, undefined);
});
