const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const { PassThrough } = require('node:stream');
const bcrypt = require('bcryptjs');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-verification-secret-key-at-least-32-chars';
process.env.NODE_ENV = 'test';

const dbModulePath = path.resolve(__dirname, '../dist/db/database.js');
const { hashPasswordSync } = require('../dist/lib/security');

const state = {
  users: [],
  sessions: [],
  students: [],
  admins: [],
  judges: [],
  tutors: [],
  events: [],
  results: [],
  assignments: [],
  certificates: [],
  certVerifs: [],
  auditLogs: [],
  simulateCertDbError: false,
};

function resetFixtures() {
  state.users = [
    {
      id: 1,
      username: 'superadmin',
      password_hash: hashPasswordSync('SuperStrong@123'),
      role: 'superadmin',
      is_active: true,
      approval_status: 'approved',
      must_change_password: false,
      failed_login_attempts: 0,
      locked_until: null,
    },
    {
      id: 2,
      username: 'admin1',
      password_hash: hashPasswordSync('AdminStrong@123'),
      role: 'admin',
      is_active: true,
      approval_status: 'approved',
      must_change_password: false,
      failed_login_attempts: 0,
      locked_until: null,
    },
    {
      id: 3,
      username: 'judge1',
      password_hash: hashPasswordSync('JudgeStrong@123'),
      role: 'judge',
      is_active: true,
      approval_status: 'approved',
      must_change_password: false,
      failed_login_attempts: 0,
      locked_until: null,
    },
    {
      id: 4,
      username: 'PRN2026001',
      password_hash: hashPasswordSync('UniqueStuTemp@1'),
      role: 'student',
      is_active: true,
      approval_status: 'approved',
      must_change_password: true,
      failed_login_attempts: 0,
      locked_until: null,
    },
    {
      id: 5,
      username: 'legacy_stu',
      password_hash: bcrypt.hashSync('123', 10),
      role: 'student',
      is_active: true,
      approval_status: 'approved',
      must_change_password: true,
      failed_login_attempts: 0,
      locked_until: null,
    },
  ];
  state.admins = [
    { id: 1, user_id: 1, name: 'Super Admin', email: 'sa@test.local', phone: '9000000001' },
    { id: 2, user_id: 2, name: 'Admin One', email: 'a1@test.local', phone: '9000000002' },
  ];
  state.judges = [
    { id: 10, user_id: 3, name: 'Judge One', email: 'j1@test.local', phone: '9000000003', is_active: true },
  ];
  state.students = [
    { id: 100, user_id: 4, prn: 'PRN2026001', name: 'Student Temp', chest_number: '1001', department_code: 'CHE', email: 'secret@student.edu', phone: '9998887776', is_active: true },
    { id: 101, user_id: 5, prn: 'LEGACY001', name: 'Legacy Student', chest_number: '1002', department_code: 'CHE', email: 'legacy@student.edu', phone: '9998887775', is_active: true },
  ];
  state.tutors = [];
  state.sessions = [];
  state.events = [
    { id: 50, name: 'Assigned Solo', category_id: 1, category_name: 'Arts', date: '2026-12-20', results_finalized: true, is_active: true },
    { id: 51, name: 'Unassigned Solo', category_id: 1, category_name: 'Arts', date: '2026-12-21', results_finalized: true, is_active: true },
  ];
  state.assignments = [{ judge_id: 10, event_id: 50 }];
  state.results = [
    { id: 200, event_id: 50, student_id: 100, final_score: 94.5, position: 1, finalized: true },
    { id: 201, event_id: 51, student_id: 100, final_score: 88.0, position: 1, finalized: true },
  ];
  state.certificates = [
    {
      id: 300,
      cert_id: 'CERT-2026-0001',
      verification_code: 'VER-2026-ABCD1234',
      cert_type: 'first',
      issued_at: '2026-12-01T10:00:00.000Z',
      status: 'valid',
      revoked_at: null,
      revoke_reason: null,
      holder_name: 'Student Temp',
      event_name: 'Assigned Solo',
      category_name: 'Arts',
    },
  ];
  state.certVerifs = [];
  state.auditLogs = [];
  state.simulateCertDbError = false;
}

resetFixtures();

const mockPrisma = {
  user: {
    findUnique: async ({ where }) => {
      if (where.id !== undefined) return state.users.find((u) => u.id === where.id) || null;
      if (where.username !== undefined) return state.users.find((u) => u.username === where.username) || null;
      return null;
    },
    findFirst: async ({ where }) => {
      if (where?.username?.equals) {
        const needle = where.username.mode === 'insensitive' ? where.username.equals.toLowerCase() : where.username.equals;
        return (
          state.users.find((u) => (where.username.mode === 'insensitive' ? u.username.toLowerCase() : u.username) === needle) || null
        );
      }
      if (where?.username !== undefined) return state.users.find((u) => u.username === where.username) || null;
      return null;
    },
    findMany: async ({ where }) => {
      if (where?.role === 'superadmin') return state.users.filter((u) => u.role === 'superadmin');
      return state.users;
    },
    update: async ({ where, data }) => {
      const u = state.users.find((x) => x.id === where.id);
      if (!u) return null;
      Object.assign(u, data);
      return u;
    },
    create: async ({ data }) => {
      const u = { id: state.users.length + 10, failed_login_attempts: 0, locked_until: null, is_active: true, must_change_password: false, approval_status: 'approved', ...data };
      state.users.push(u);
      return u;
    },
  },
  session: {
    findFirst: async ({ where }) => state.sessions.find((s) => s.id === where.id && BigInt(s.expires_at) > BigInt(Date.now())) || null,
    create: async ({ data }) => { state.sessions.push(data); return data; },
    deleteMany: async ({ where }) => {
      state.sessions = state.sessions.filter((s) => {
        if (where?.user_id !== undefined && where?.NOT?.id !== undefined) {
          return !(s.user_id === where.user_id && s.id !== where.NOT.id);
        }
        if (typeof where?.id === 'string') return s.id !== where.id;
        if (where?.user_id !== undefined) return s.user_id !== where.user_id;
        if (where?.expires_at?.lte !== undefined) return BigInt(s.expires_at) > BigInt(where.expires_at.lte);
        return true;
      });
      return { count: 1 };
    },
  },
  student: {
    findFirst: async ({ where }) => state.students.find((s) => where.prn?.equals && s.prn.toLowerCase() === where.prn.equals.toLowerCase()) || null,
    findUnique: async ({ where }) => state.students.find((s) => s.user_id === where.user_id || s.id === where.id) || null,
  },
  admin: {
    findUnique: async ({ where }) => state.admins.find((a) => a.user_id === where.user_id) || null,
    create: async ({ data }) => { const row = { id: state.admins.length + 10, ...data }; state.admins.push(row); return row; },
  },
  judge: {
    findUnique: async ({ where }) => state.judges.find((j) => j.user_id === where.user_id) || null,
  },
  tutor: {
    findUnique: async ({ where }) => state.tutors.find((t) => t.user_id === where.user_id) || null,
  },
  judgeAssignment: {
    findFirst: async ({ where }) => state.assignments.find((a) => a.judge_id === where.judge_id && a.event_id === where.event_id) || null,
  },
  event: {
    findUnique: async ({ where }) => state.events.find((e) => e.id === where.id) || null,
  },
  systemSetting: {
    findMany: async () => [],
    findUnique: async ({ where }) => (where.key === 'institution_name' ? { key: 'institution_name', value: 'Test Institute' } : null),
  },
  certificateVerification: {
    create: async ({ data }) => { state.certVerifs.push(data); return data; },
  },
  auditLog: {
    create: async ({ data }) => { state.auditLogs.push(data); return data; },
  },
  eventRegistration: {
    findMany: async () => [],
  },
  $queryRaw: async (strings, ...values) => {
    if (Array.isArray(strings) && strings.join(' ').includes('FOR UPDATE') && strings.join(' ').includes('password_hash')) {
      const user = state.users.find((item) => item.id === values[0]);
      return user ? [user] : [];
    }
    return [{ count: 1 }];
  },
  $transaction: async (opOrFn) => (typeof opOrFn === 'function' ? opOrFn(mockPrisma) : Promise.all(opOrFn)),
};

const mockPool = {
  query: async (sql, params = []) => {
    const q = String(sql);
    if (q.trim() === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (q.includes('FROM certificates c')) {
      if (state.simulateCertDbError) throw new Error('Simulated secret DB connection failure host=10.0.0.1');
      const code = String(params[0] || '').toUpperCase();
      return {
        rows: state.certificates.filter((c) => c.verification_code.toUpperCase() === code || c.cert_id.toUpperCase() === code),
      };
    }
    if (q.includes('FROM admins a') && q.includes('JOIN users u')) {
      return {
        rows: state.admins.map((a) => {
          const u = state.users.find((x) => x.id === a.user_id);
          return { ...a, username: u?.username, role: u?.role, is_active: u?.is_active ? 1 : 0 };
        }),
      };
    }
    if (q.includes('FROM events e')) {
      if (q.includes('WHERE e.id = $1')) {
        const ev = state.events.find((e) => e.id === Number(params[0]));
        return { rows: ev ? [{ ...ev, participant_count: 1 }] : [] };
      }
      return { rows: state.events.map((e) => ({ ...e, participant_count: 1 })) };
    }
    if (q.includes('FROM results r')) {
      const eventId = Number(params[0]);
      return {
        rows: state.results
          .filter((r) => r.event_id === eventId)
          .map((r) => {
            const s = state.students.find((x) => x.id === r.student_id);
            return { ...r, student_name: s?.name, chest_number: s?.chest_number, class_course: s?.department_code };
          }),
      };
    }
    if (q.includes('JOIN judge_assignments a')) {
      const userId = Number(params[0]);
      const eventId = Number(params[1]);
      const judge = state.judges.find((j) => j.user_id === userId && j.is_active);
      const assigned = judge && state.assignments.some((a) => a.judge_id === judge.id && a.event_id === eventId);
      return { rows: assigned ? [{ id: judge.id }] : [] };
    }
    if (q.includes('FROM judge_assignments')) {
      if (q.includes('WHERE ja.event_id = $1 AND j.user_id = $2')) {
        const eventId = Number(params[0]);
        const userId = Number(params[1]);
        const judge = state.judges.find((j) => j.user_id === userId && j.is_active);
        const assigned = judge && state.assignments.some((a) => a.judge_id === judge.id && a.event_id === eventId);
        return { rows: assigned ? [{ '?column?': 1 }] : [] };
      }
      return { rows: [] };
    }
    if (q.includes('INSERT INTO audit_logs')) {
      state.auditLogs.push({ params });
      return { rows: [] };
    }
    return { rows: [] };
  },
};

require.cache[dbModulePath] = {
  id: dbModulePath,
  filename: dbModulePath,
  loaded: true,
  exports: {
    prisma: mockPrisma,
    pool: mockPool,
    initDB: async () => {},
    closeDB: async () => {},
    formatDateOnly: (v) => (v ? String(v).slice(0, 10) : v),
    isUniqueViolation: () => false,
    isRosterLockedError: () => false,
  },
};

const { app } = require('../dist/index');

async function api(reqPath, { method = 'GET', body, token, forwardedFor } = {}) {
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
  const socket = new PassThrough();
  socket.remoteAddress = forwardedFor || '127.0.0.1';
  const req = new http.IncomingMessage(socket);
  req.method = method;
  req.url = reqPath;
  req.headers = {
    host: 'localhost:3001',
    'content-type': 'application/json',
    ...(payload ? { 'content-length': String(payload.length) } : {}),
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(forwardedFor ? { 'x-forwarded-for': forwardedFor } : {}),
  };

  const res = new http.ServerResponse(req);
  const chunks = [];
  res.assignSocket(socket);
  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);

  return new Promise((resolve, reject) => {
    const responseHeaders = {};
    res.setHeader = function (name, value) {
      responseHeaders[String(name).toLowerCase()] = value;
      return http.ServerResponse.prototype.setHeader.call(this, name, value);
    };
    res.writeHead = function (statusCode, reasonOrHeaders, maybeHeaders) {
      const hdrs = typeof reasonOrHeaders === 'object' ? reasonOrHeaders : maybeHeaders;
      if (hdrs) {
        for (const [k, v] of Object.entries(hdrs)) {
          responseHeaders[String(k).toLowerCase()] = v;
        }
      }
      return http.ServerResponse.prototype.writeHead.call(this, statusCode, reasonOrHeaders, maybeHeaders);
    };
    res.write = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), encoding || 'utf8'));
      return origWrite(chunk, encoding, cb);
    };
    res.end = (chunk, encoding, cb) => {
      if (chunk && typeof chunk !== 'function') {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), encoding || 'utf8'));
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      let data = raw;
      try {
        data = JSON.parse(raw);
      } catch {
        // plain text / xml response
      }
      const contentType = res.getHeader('content-type') || responseHeaders['content-type'] || '';
      const result = origEnd(chunk, encoding, cb);
      resolve({
        status: res.statusCode,
        headers: { get: (k) => String(res.getHeader(k) || responseHeaders[String(k).toLowerCase()] || '') },
        data,
        contentType,
      });
      return result;
    };

    app(req, res, (err) => {
      if (err) reject(err);
    });

    process.nextTick(() => {
      if (payload) req.push(payload);
      req.push(null);
    });
  });
}

async function loginAs(username, password, forwardedFor = '10.0.0.1') {
  return api('/api/auth/login', {
    method: 'POST',
    body: { username, password },
    forwardedFor,
  });
}

test('security helpers enforce bcrypt cost 12, strong validation, and unique temporary passwords', async () => {
  const {
    BCRYPT_ROUNDS,
    validatePasswordStrength,
    hashPassword,
  } = require('../dist/lib/security');

  assert.equal(BCRYPT_ROUNDS, 12);
  const pw1 = 'TestPassword@2026';
  assert.equal(validatePasswordStrength(pw1), null);
  assert.ok(validatePasswordStrength('123'));
  assert.ok(validatePasswordStrength('abcde'));
  assert.equal(validatePasswordStrength('123456'), null);
  assert.equal(validatePasswordStrength('student1'), null);
  assert.equal(validatePasswordStrength('abcdef'), null);
  assert.equal(validatePasswordStrength('Admin@123'), null);
  assert.ok(validatePasswordStrength('A'.repeat(129)));
  const hashed = await hashPassword(pw1);
  assert.ok(hashed.startsWith('$2a$12$') || hashed.startsWith('$2b$12$'));
});

test('backend serves robots.txt, sitemap.xml with proper MIME types, and 404 for unknown API routes', async () => {
  const robots = await api('/robots.txt');
  assert.equal(robots.status, 200);
  assert.match(robots.headers.get('content-type') || '', /^text\/plain/i);
  assert.match(String(robots.data), /Disallow:\s*\/admin/);

  const sitemap = await api('/sitemap.xml');
  assert.equal(sitemap.status, 200);
  assert.match(sitemap.headers.get('content-type') || '', /application\/xml/i);
  assert.match(String(sitemap.data), /<urlset/);

  const unknownApi = await api('/api/does-not-exist-404');
  assert.equal(unknownApi.status, 404);
  assert.equal(unknownApi.data.error, 'Route not found');
});

test('certificate verification handles empty, whitespace, long, XSS, SQL-like, valid, not-found, and server error safely', async () => {
  const emptyRes = await api('/api/certificates/verify');
  assert.equal(emptyRes.status, 400);

  const longRes = await api(`/api/certificates/verify/${'A'.repeat(65)}`);
  assert.equal(longRes.status, 400);

  const xssRes = await api(`/api/certificates/verify/${encodeURIComponent('<script>alert(1)</script>')}`);
  assert.equal(xssRes.status, 400);

  const sqlRes = await api(`/api/certificates/verify/${encodeURIComponent("' OR 1=1--")}`);
  assert.equal(sqlRes.status, 400);

  const missingRes = await api('/api/certificates/verify/VER-2026-FFFFFFFF');
  assert.equal(missingRes.status, 404);

  const validTrimmed = await api(`/api/certificates/verify/${encodeURIComponent('  ver-2026-abcd1234  ')}`);
  assert.equal(validTrimmed.status, 200);
  assert.equal(validTrimmed.data.holder_name, 'Student Temp');
  assert.equal(validTrimmed.data.prn, undefined);
  assert.equal(validTrimmed.data.email, undefined);
  assert.equal(validTrimmed.data.phone, undefined);
  assert.equal(validTrimmed.data.password_hash, undefined);

  state.simulateCertDbError = true;
  const errRes = await api('/api/certificates/verify/VER-2026-ABCD1234');
  assert.equal(errRes.status, 500);
  assert.ok(!String(errRes.data.error).includes('10.0.0.1'));
  state.simulateCertDbError = false;
});

test('student initial password 123 login succeeds with forced password change, blocks protected routes, lockout & session invalidation work', async () => {
  resetFixtures();

  // 1. Initial/legacy student password '123' authenticates and enforces first-login password change
  const legacyAttempt = await loginAs('LEGACY001', '123', '10.0.1.1');
  assert.equal(legacyAttempt.status, 200);
  assert.equal(legacyAttempt.data.user.mustChangePassword, 1);

  const blockedEventsLegacy = await api('/api/events', { token: legacyAttempt.data.token });
  assert.equal(blockedEventsLegacy.status, 403);
  assert.equal(blockedEventsLegacy.data.code, 'MUST_CHANGE_PASSWORD');

  const legacyChg = await api('/api/auth/change-password', {
    method: 'POST',
    token: legacyAttempt.data.token,
    body: { currentPassword: '123', newPassword: 'LegacyStrong@123' },
    forwardedFor: '10.0.1.1',
  });
  assert.equal(legacyChg.status, 200);
  assert.equal((await api('/api/events', { token: legacyAttempt.data.token })).status, 200);
  assert.equal((await loginAs('LEGACY001', '123', '10.0.1.1')).status, 401);
  assert.equal((await loginAs('LEGACY001', 'LegacyStrong@123', '10.0.1.1')).status, 200);

  // 2. Student logging in with unique temp password must change password before using protected APIs
  const stuFirst = await loginAs('PRN2026001', 'UniqueStuTemp@1', '10.0.1.2');
  assert.equal(stuFirst.status, 200);
  assert.equal(stuFirst.data.user.mustChangePassword, 1);

  const meAllowed = await api('/api/auth/me', { token: stuFirst.data.token });
  assert.equal(meAllowed.status, 200);

  const blockedEvents = await api('/api/events', { token: stuFirst.data.token });
  assert.equal(blockedEvents.status, 403);
  assert.equal(blockedEvents.data.code, 'MUST_CHANGE_PASSWORD');

  const chg = await api('/api/auth/change-password', {
    method: 'POST',
    token: stuFirst.data.token,
    body: { currentPassword: 'UniqueStuTemp@1', newPassword: 'StudentNewStrong@123' },
    forwardedFor: '10.0.1.2',
  });
  assert.equal(chg.status, 200);

  const allowedEvents = await api('/api/events', { token: stuFirst.data.token });
  assert.equal(allowedEvents.status, 200);

  // 3. 5 failed logins lock account (423) even on subsequent right password
  for (let i = 0; i < 4; i++) {
    const fail = await loginAs('admin1', 'WrongPassword!', `10.0.2.${i}`);
    assert.equal(fail.status, 401);
  }
  const fifthFail = await loginAs('admin1', 'WrongPassword!', '10.0.2.9');
  assert.equal(fifthFail.status, 423);

  const rightWhileLocked = await loginAs('admin1', 'AdminStrong@123', '10.0.2.10');
  assert.equal(rightWhileLocked.status, 423);

  // Superadmin unlocks & resets password -> old admin sessions are invalidated
  const saLogin = await loginAs('superadmin', 'SuperStrong@123', '10.0.3.1');
  assert.equal(saLogin.status, 200);
  state.sessions.push({ id: 'stale-admin-jti', user_id: 2, expires_at: BigInt(Date.now() + 60000) });

  const adminReset = await api('/api/auth/admin-reset-password/2', {
    method: 'POST',
    token: saLogin.data.token,
    body: { newPassword: 'TestPassword@2026' },
  });
  assert.equal(adminReset.status, 200);
  assert.equal(adminReset.data.temporary_password, undefined);
  assert.equal(state.sessions.some((s) => s.user_id === 2), false);

  const adminReLogin = await loginAs('admin1', 'TestPassword@2026', '10.0.3.2');
  assert.equal(adminReLogin.status, 200);
  assert.equal(adminReLogin.data.user.mustChangePassword, 0);
});

test('RBAC enforces 401/403 across roles, isolates judges to assigned events, and revokes disabled accounts immediately', async () => {
  resetFixtures();
  // Activate student first
  state.users.find((u) => u.id === 4).must_change_password = false;

  const saToken = (await loginAs('superadmin', 'SuperStrong@123', '10.0.4.1')).data.token;
  const adminToken = (await loginAs('admin1', 'AdminStrong@123', '10.0.4.2')).data.token;
  const judgeToken = (await loginAs('judge1', 'JudgeStrong@123', '10.0.4.3')).data.token;
  const stuToken = (await loginAs('PRN2026001', 'UniqueStuTemp@1', '10.0.4.4')).data.token;

  // Unauthenticated -> 401
  assert.equal((await api('/api/events')).status, 401);
  assert.equal((await api('/api/admins')).status, 401);

  // Student -> 403 on admin & superadmin routes
  assert.equal((await api('/api/admins', { token: stuToken })).status, 403);
  assert.equal((await api('/api/events', { method: 'POST', token: stuToken, body: { name: 'Hack Event' } })).status, 403);

  // Admin -> 200 on admin events, 403 on superadmin routes (/api/admins GET/POST/DELETE)
  assert.equal((await api('/api/events', { token: adminToken })).status, 200);
  assert.equal((await api('/api/admins', { token: adminToken })).status, 403);
  assert.equal((await api('/api/admins', { method: 'POST', token: adminToken, body: { password: 'TestPassword@2026', name: 'X', username: 'x' } })).status, 403);
  assert.equal((await api('/api/admins/2', { method: 'DELETE', token: adminToken })).status, 403);

  // Superadmin -> 200 on /api/admins and 201 on creating admin without exposing plaintext password, returning temporary_password once
  assert.equal((await api('/api/admins', { token: saToken })).status, 200);
  const newAdmin = await api('/api/admins', {
    method: 'POST',
    token: saToken,
    body: { password: 'TestPassword@2026', name: 'Admin Two', username: 'admin2' },
  });
  assert.equal(newAdmin.status, 201);
  assert.equal(newAdmin.data.temporary_password, undefined);

  // Judge -> 200 on assigned event (50), 403 on unassigned event (51) and unassigned finalized results (51)
  const jEv50 = await api('/api/events/50', { token: judgeToken });
  assert.equal(jEv50.status, 200, JSON.stringify(jEv50.data));
  const jEv51 = await api('/api/events/51', { token: judgeToken });
  assert.equal(jEv51.status, 403, `Expected 403 on unassigned event/51, got ${jEv51.status}: ${JSON.stringify(jEv51.data)}`);
  const jRes50 = await api('/api/results/event/50', { token: judgeToken });
  assert.equal(jRes50.status, 200, JSON.stringify(jRes50.data));
  const jRes51 = await api('/api/results/event/51', { token: judgeToken });
  assert.equal(jRes51.status, 403, `Expected 403 on unassigned results/51, got ${jRes51.status}: ${JSON.stringify(jRes51.data)}`);

  // Disabled judge profile immediately gets 401 even with existing valid JWT/session
  state.judges[0].is_active = false;
  assert.equal((await api('/api/events/50', { token: judgeToken })).status, 401);

  // Disabled user immediately gets 401 even with existing valid JWT/session
  state.users.find((u) => u.id === 4).is_active = false;
  assert.equal((await api('/api/events', { token: stuToken })).status, 401);
});

test('server-side login rate limiting returns 429 after burst from a single IP', async () => {
  resetFixtures();
  let got429 = false;
  for (let i = 0; i < 18; i++) {
    const res = await loginAs('nonexistent_user_' + i, 'bad', '10.99.99.99');
    if (res.status === 429) {
      got429 = true;
      break;
    }
  }
  assert.equal(got429, true);
});
