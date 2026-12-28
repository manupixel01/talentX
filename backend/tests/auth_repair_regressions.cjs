const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');
let server;
let closeDB;
after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (closeDB) await closeDB();
});

test('all roles authenticate, remain isolated, and initialization preserves pending approvals', async () => {
  await prepareTestDatabase('auth_repair');
  process.env.TALENTX_DEMO_SEED = 'false';
  const db = require('../dist/db/database');
  closeDB = db.closeDB;
  await db.initDB();
  const hash = await bcrypt.hash('TestInitialPassword2026', 4);
  const roles = ['owner', 'superadmin', 'admin', 'tutor', 'judge', 'student'];
  for (const role of roles) {
    const user = await db.prisma.user.create({
      data: { username: role + '_test', password_hash: hash, role, must_change_password: true },
    });
    if (['owner', 'superadmin', 'admin'].includes(role))
      await db.prisma.admin.create({ data: { user_id: user.id, name: role } });
    if (role === 'tutor') await db.prisma.tutor.create({
      data: { user_id: user.id, name: role, department_code: 'CHE', department_name: 'COMPUTER HARDWARE ENGINEERING' },
    });
    if (role === 'judge') await db.prisma.judge.create({
      data: { user_id: user.id, name: role, email: 'judge@example.test', phone: '9000000000' },
    });
    if (role === 'student') await db.prisma.student.create({
      data: { user_id: user.id, student_id: 'TESTSTUDENT', prn: 'TESTPRN', name: role, department_code: 'CHE' },
    });
  }
  const pending = await db.prisma.user.create({
    data: { username: 'pending_test', password_hash: hash, role: 'student', is_active: false, approval_status: 'pending' },
  });
  const legacyTutor = await db.prisma.user.create({
    data: { username: 'legacy_tutor_test', password_hash: hash, role: 'admin' },
  });
  await db.prisma.tutor.create({
    data: { user_id: legacyTutor.id, name: 'Legacy tutor', department_code: 'CHE', department_name: 'COMPUTER HARDWARE ENGINEERING' },
  });
  db.resetInitState();
  await db.initDB();
  assert.equal((await db.prisma.user.findUnique({ where: { id: pending.id } })).approval_status, 'pending');
  const { app } = require('../dist/index');
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  async function request(path, method, body, token) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  }
  for (const role of roles) {
    const login = await request('/auth/login', 'POST', { username: role + '_test', password: 'TestInitialPassword2026' });
    assert.equal(login.status, 200, role);
    assert.equal(login.data.user.role, role);
    const token = login.data.token;
    assert.equal((await request('/dashboard', 'GET', undefined, token)).status, 403);
    assert.equal((await request('/auth/change-password', 'POST', {
      currentPassword: 'TestInitialPassword2026', newPassword: 'TestPersonalPassword2026',
    }, token)).status, 200);
    assert.equal((await request('/dashboard', 'GET', undefined, token)).status, 200, role);
    if (role === 'admin') {
      const pages = ['/students', '/tutors', '/judges', '/categories', '/events', '/registrations',
        '/teams', '/results', '/points', '/certificates', '/notifications', '/tournaments', '/calendar',
        '/dashboard/admin-analytics', '/reports/students', '/reports/events', '/reports/results',
        '/reports/points', '/reports/certificates', '/reports/judges', '/reports/department-participation',
        '/reports/team-stats', '/reports/tournament-results', '/reports/student-performance'];
      for (const path of pages) {
        const result = await request(path, 'GET', undefined, token);
        assert.equal(result.status, 200, path);
      }
    }
    assert.equal((await request('/owner/overview', 'GET', undefined, token)).status, role === 'owner' ? 200 : 403);
    assert.equal((await request('/auth/logout', 'POST', {}, token)).status, 200);
    assert.equal((await request('/auth/me', 'GET', undefined, token)).status, 401);
  }
  const legacyLogin = await request('/auth/login', 'POST', { username: 'legacy_tutor_test', password: 'TestInitialPassword2026' });
  assert.equal(legacyLogin.status, 200);
  assert.equal(legacyLogin.data.user.role, 'tutor');
  assert.equal((await request('/owner/overview', 'GET', undefined, legacyLogin.data.token)).status, 403);
  assert.equal((await db.prisma.user.findUnique({ where: { id: legacyTutor.id } })).role, 'admin');
  assert.equal((await request('/auth/login', 'POST', { username: 'pending_test', password: 'TestInitialPassword2026' })).status, 403);
});
