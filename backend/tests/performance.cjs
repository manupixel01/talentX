const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;

before(async () => {
  await prepareTestDatabase('performance');
  const { app, dbReady } = require('../dist/index');
  const { closeDB: close } = require('../dist/db/database');
  closeDB = close;
  await dbReady;
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
});

after(async () => {
  if (server) server.close();
  if (closeDB) await closeDB();
});

test('database performance indexes and cache primitives', async () => {
  const { pool } = require('../dist/db/database');
  const { getCached, setCached, invalidateCachePrefix, clearCache } = require('../dist/lib/cache');

  const { rows: idxRows } = await pool.query(`
    SELECT indexname FROM pg_indexes
    WHERE schemaname = 'public' AND indexname IN (
      'idx_events_active_status',
      'idx_event_regs_student_status',
      'idx_judge_assign_judge',
      'idx_cert_student',
      'idx_group_members_student',
      'idx_students_dept_sem',
      'idx_students_name',
      'idx_event_regs_registered_at',
      'idx_notifications_dedup'
    )
  `);
  assert.equal(idxRows.length, 9, 'All PostgreSQL performance indexes must exist');

  clearCache();
  setCached('demo:1', { ok: true }, 5000);
  setCached('other:1', { ok: true }, 5000);
  assert.deepEqual(getCached('demo:1'), { ok: true });
  invalidateCachePrefix('demo:');
  assert.equal(getCached('demo:1'), undefined);
  assert.deepEqual(getCached('other:1'), { ok: true });
  clearCache();
});

test('cache headers, automatic cache invalidation, optional pagination, and dataset latency', async () => {
  const { pool, prisma } = require('../dist/db/database');
  const { clearCache } = require('../dist/lib/cache');

  async function request(path, method = 'GET', body, token) {
    const start = performance.now();
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const elapsedMs = performance.now() - start;
    const text = await response.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data, headers: response.headers, bytes: Buffer.byteLength(text, 'utf8'), elapsedMs };
  }

  async function login(username, password) {
    const r = await request('/auth/login', 'POST', { username, password });
    assert.equal(r.status, 200);
    return r.data.token;
  }

  clearCache();
  const admin = await login('admin1', 'Admin@123');

  const depts = ['CHE', 'CE', 'ME', 'EE', 'EL', 'IE'];
  await prisma.$transaction(async (tx) => {
    const usersData = [];
    for (let i = 1; i <= 1000; i++) {
      usersData.push({
        username: `perf_stu_${i}`,
        password_hash: 'x',
        role: 'student',
        approval_status: 'approved',
        is_active: true,
      });
    }
    await tx.user.createMany({ data: usersData });
    const createdUsers = await tx.user.findMany({
      where: { username: { startsWith: 'perf_stu_' } },
      select: { id: true, username: true },
      orderBy: { id: 'asc' },
    });

    const studentsData = createdUsers.map((u, idx) => {
      const i = idx + 1;
      const dept = depts[i % depts.length];
      return {
        user_id: u.id,
        student_id: `STDPERF${i}`,
        prn: `PRNPERF${10000 + i}`,
        name: `Perf Student ${i}`,
        chest_number: `P${1000 + i}`,
        department_code: dept,
        department_name: dept,
        semester: (i % 6) + 1,
        gender: i % 2 === 0 ? 'female' : 'male',
      };
    });
    await tx.student.createMany({ data: studentsData });
    const createdStudents = await tx.student.findMany({
      where: { student_id: { startsWith: 'STDPERF' } },
      select: { id: true },
    });
    const studentIds = createdStudents.map((s) => s.id);

    const catRow = await tx.category.findFirst({ where: { is_active: true }, select: { id: true } });
    const eventIds = [];
    for (let i = 1; i <= 50; i++) {
      const ev = await tx.event.create({
        data: {
          name: `Perf Event ${i}`, category_id: catRow.id, date: new Date('2026-12-10T00:00:00Z'),
          time: '10:00', venue: 'Main Arena', max_participants: 200, group_size: 1, status: 'upcoming', is_active: true,
        },
      });
      eventIds.push(ev.id);
    }

    const pairs = new Set();
    const regData = [];
    for (let i = 0; i < 1000; i++) {
      const sid = studentIds[i % studentIds.length];
      const eid = eventIds[i % eventIds.length];
      const key = `${sid}:${eid}`;
      if (!pairs.has(key)) {
        pairs.add(key);
        regData.push({ student_id: sid, event_id: eid, status: 'registered', approval_status: 'approved' });
      }
    }
    await tx.eventRegistration.createMany({ data: regData, skipDuplicates: true });
  }, { timeout: 60000 });

  const catCold = await request('/categories', 'GET', undefined, admin);
  const catWarm = await request('/categories', 'GET', undefined, admin);
  assert.equal(catCold.status, 200);
  assert.match(catWarm.headers.get('cache-control') || '', /max-age=30/);
  assert.equal(catWarm.data.length, catCold.data.length);

  const createdCat = await request('/categories', 'POST', { name: 'Literary Perf Test', color: '#111111' }, admin);
  assert.equal(createdCat.status, 201);
  const catAfterMutation = await request('/categories', 'GET', undefined, admin);
  assert.equal(catAfterMutation.data.length, catCold.data.length + 1);

  const sportsRes = await request('/teams/sports', 'GET', undefined, admin);
  assert.equal(sportsRes.status, 200);
  assert.ok(Array.isArray(sportsRes.data.sports));
  assert.match(sportsRes.headers.get('cache-control') || '', /max-age=30/);

  const deptsCold = await request('/points/departments', 'GET', undefined, admin);
  const deptsWarm = await request('/points/departments', 'GET', undefined, admin);
  assert.equal(deptsCold.status, 200);
  assert.equal(deptsWarm.status, 200);
  assert.match(deptsWarm.headers.get('cache-control') || '', /max-age=15/);
  assert.equal(deptsWarm.data.length, deptsCold.data.length);

  const eventsFull = await request('/events', 'GET', undefined, admin);
  const eventsPage = await request('/events?page=1&limit=10', 'GET', undefined, admin);
  assert.equal(eventsFull.status, 200);
  assert.equal(eventsPage.status, 200);
  assert.ok(Array.isArray(eventsFull.data));
  assert.equal(eventsPage.data.data.length, 10);
  assert.equal(eventsPage.data.total, eventsFull.data.length);
  assert.ok(eventsPage.bytes < eventsFull.bytes, 'Paginated payload should be smaller than full event payload');

  const pointsPage = await request('/points?page=2&limit=25', 'GET', undefined, admin);
  assert.equal(pointsPage.status, 200);
  assert.equal(pointsPage.data.page, 2);
  assert.equal(pointsPage.data.data.length, 25);

  const reportPerf = await request('/reports/student-performance?page=1&limit=20', 'GET', undefined, admin);
  assert.equal(reportPerf.status, 200);
  assert.equal(reportPerf.data.data.length, 20);
  assert.ok(reportPerf.data.total >= 1000);

  const studentsPage = await request('/students?page=25&limit=20', 'GET', undefined, admin);
  assert.equal(studentsPage.status, 200);
  assert.equal(studentsPage.data.data.length, 20);
  assert.ok(studentsPage.data.total >= 1000);

  const analyticsRes = await request('/dashboard/admin-analytics', 'GET', undefined, admin);
  assert.equal(analyticsRes.status, 200);
  assert.ok(analyticsRes.data.overview.totalRegisteredStudents.value >= 1000);

  const dashRes = await request('/dashboard', 'GET', undefined, admin);
  assert.equal(dashRes.status, 200);
  assert.ok(dashRes.data.totalStudents >= 1000);
  assert.ok(dashRes.data.totalEvents >= 50);

  // Also ensure pool query works cleanly
  const { rows: cntRows } = await pool.query('SELECT COUNT(*)::int AS cnt FROM students');
  assert.ok(cntRows[0].cnt >= 1015);

  console.log('[PERF BENCHMARK]', JSON.stringify({
    eventsFullMs: Number(eventsFull.elapsedMs.toFixed(2)),
    eventsFullBytes: eventsFull.bytes,
    eventsPage10Ms: Number(eventsPage.elapsedMs.toFixed(2)),
    eventsPage10Bytes: eventsPage.bytes,
    deptsColdMs: Number(deptsCold.elapsedMs.toFixed(2)),
    deptsWarmMs: Number(deptsWarm.elapsedMs.toFixed(2)),
    categoriesColdMs: Number(catCold.elapsedMs.toFixed(2)),
    categoriesWarmMs: Number(catWarm.elapsedMs.toFixed(2)),
    reportsPage20Ms: Number(reportPerf.elapsedMs.toFixed(2)),
    dashboardMs: Number(dashRes.elapsedMs.toFixed(2)),
  }));
});
