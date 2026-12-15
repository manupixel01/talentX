const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;

after(async () => {
  if (server) server.close();
  if (closeDB) await closeDB();
});

test('student creation & import set hashed initial password 123, enforce first-login change, block dashboard prior, and succeed afterward', async () => {
  await prepareTestDatabase('student_initial_password');
  const { app, dbReady } = require('../dist/index');
  const { pool, initDB, closeDB: close } = require('../dist/db/database');
  closeDB = close;

  await dbReady;
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });

  async function request(urlPath, method = 'GET', body, token) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${urlPath}`, {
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
    const res = await request('/auth/login', 'POST', { username, password });
    return res;
  }

  // Admin and Tutor login (non-student workflows remain unchanged)
  const adminLogin = await login('admin1', 'Admin@123');
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.data.token;

  const tutorCreate = await request('/tutors', 'POST', {
    name: 'Initial Pw Tutor',
    username: 'initpw_tutor_che',
    department_code: 'CHE',
  }, adminToken);
  assert.equal(tutorCreate.status, 201);
  assert.ok(tutorCreate.data.temporary_password, 'Tutor creation must keep existing temporary password workflow');

  const tutorTemp = await login('initpw_tutor_che', tutorCreate.data.temporary_password);
  assert.equal(tutorTemp.status, 200);
  assert.equal(
    (await request('/auth/change-password', 'POST', {
      currentPassword: tutorCreate.data.temporary_password,
      newPassword: 'abcdef',
    }, tutorTemp.data.token)).status,
    200
  );
  const tutorToken = (await login('initpw_tutor_che', 'abcdef')).data.token;

  // 1. Admin creates a student — no temporary_password returned, custom password payload ignored, DB stores hashed '123'
  const adminStuRes = await request('/students', 'POST', {
    name: 'Admin Created Student',
    prn: 'INITPW-ADM1',
    class_course: 'CHE',
    semester: 1,
    gender: 'female',
    password: 'IgnoredCustom@Password1',
    temporary_password: 'IgnoredTemp@Password1',
  }, adminToken);
  assert.equal(adminStuRes.status, 201, JSON.stringify(adminStuRes.data));
  assert.equal(adminStuRes.data.temporary_password, undefined);
  assert.equal(adminStuRes.data.password, undefined);

  const adminStuUser = (await pool.query("SELECT id, password_hash, must_change_password FROM users WHERE username = $1", [adminStuRes.data.username])).rows[0];
  assert.ok(adminStuUser);
  assert.notEqual(adminStuUser.password_hash, '123');
  assert.equal(await bcrypt.compare('123', adminStuUser.password_hash), true);
  assert.equal(await bcrypt.compare('IgnoredCustom@Password1', adminStuUser.password_hash), false);
  assert.equal(adminStuUser.must_change_password, true);

  // 2. Tutor creates a student in own department — same initial password '123' & forced change
  const tutorStuRes = await request('/students', 'POST', {
    name: 'Tutor Created Student',
    prn: 'INITPW-TUT1',
    class_course: 'CHE',
    semester: 2,
    gender: 'male',
  }, tutorToken);
  assert.equal(tutorStuRes.status, 201, JSON.stringify(tutorStuRes.data));
  assert.equal(tutorStuRes.data.temporary_password, undefined);
  const tutorStuUser = (await pool.query("SELECT password_hash, must_change_password FROM users WHERE username = $1", [tutorStuRes.data.username])).rows[0];
  assert.equal(await bcrypt.compare('123', tutorStuUser.password_hash), true);
  assert.equal(tutorStuUser.must_change_password, true);

  // 3. Bulk import creates students with hashed '123' & no temporary_password exposed
  const importRes = await request('/students/import', 'POST', {
    students: [{ name: 'Imported Init Student', prn: 'INITPW-IMP1', department_code: 'CHE', semester: 1, gender: 'female' }],
  }, tutorToken);
  assert.equal(importRes.status, 200, JSON.stringify(importRes.data));
  assert.equal(importRes.data.created, 1);
  assert.equal(importRes.data.generatedCredentials, undefined);
  assert.equal(importRes.data.createdStudents?.length, 1);
  assert.equal(importRes.data.createdStudents[0].temporary_password, undefined);
  const impUser = (await pool.query("SELECT password_hash, must_change_password FROM users WHERE username = $1", [importRes.data.createdStudents[0].username])).rows[0];
  assert.equal(await bcrypt.compare('123', impUser.password_hash), true);
  assert.equal(impUser.must_change_password, true);

  // 4. First login with initial password '123' succeeds & flags mustChangePassword = 1
  const firstLogin = await login('INITPW-ADM1', '123');
  assert.equal(firstLogin.status, 200);
  assert.equal(firstLogin.data.user.role, 'student');
  assert.equal(firstLogin.data.user.mustChangePassword, 1);
  const firstToken = firstLogin.data.token;

  // 5. Protected dashboard/student APIs reject access with 403 MUST_CHANGE_PASSWORD until changed
  for (const blockedPath of ['/dashboard', '/students/me', '/events', '/registrations/me']) {
    const blocked = await request(blockedPath, 'GET', undefined, firstToken);
    assert.equal(blocked.status, 403, `Expected 403 before password change for ${blockedPath}, got ${blocked.status}`);
    assert.equal(blocked.data.code, 'MUST_CHANGE_PASSWORD');
  }
  assert.equal((await request('/auth/me', 'GET', undefined, firstToken)).status, 200);

  // 6. Changing password clears must_change_password, rejects '123' thereafter, and unlocks dashboard
  const newPassword = 'StudentUpdated#2026';
  const chg = await request('/auth/change-password', 'POST', {
    currentPassword: '123',
    newPassword,
  }, firstToken);
  assert.equal(chg.status, 200, JSON.stringify(chg.data));

  const updatedRow = (await pool.query("SELECT must_change_password FROM users WHERE id = $1", [adminStuUser.id])).rows[0];
  assert.equal(updatedRow.must_change_password, false);

  assert.equal((await request('/dashboard', 'GET', undefined, firstToken)).status, 200);
  assert.equal((await request('/students/me', 'GET', undefined, firstToken)).status, 200);

  // Old initial password no longer works
  assert.equal((await login('INITPW-ADM1', '123')).status, 401);

  // Login with new password succeeds normally without forced password change
  const secondLogin = await login('INITPW-ADM1', newPassword);
  assert.equal(secondLogin.status, 200);
  assert.equal(secondLogin.data.user.mustChangePassword, 0);
  assert.equal((await request('/dashboard', 'GET', undefined, secondLogin.data.token)).status, 200);

  const resetPath = `/students/${adminStuRes.data.id}/reset-password`;
  assert.equal((await request(resetPath, 'POST')).status, 401);
  const studentResetAttempt = await request(resetPath, 'POST', {}, secondLogin.data.token);
  assert.equal(studentResetAttempt.status, 403);

  const resetResponse = await request(resetPath, 'POST', {}, adminToken);
  assert.equal(resetResponse.status, 200);
  assert.deepEqual(resetResponse.data, { success: true });
  assert.equal(JSON.stringify(resetResponse.data).includes('temporary_password'), false);
  assert.equal(JSON.stringify(resetResponse.data).includes('123'), false);

  const resetUser = (await pool.query('SELECT password_hash, must_change_password FROM users WHERE id = $1', [adminStuUser.id])).rows[0];
  assert.notEqual(resetUser.password_hash, '123');
  assert.equal(await bcrypt.compare('123', resetUser.password_hash), true);
  assert.equal(resetUser.must_change_password, true);
  assert.equal((await request('/auth/me', 'GET', undefined, secondLogin.data.token)).status, 401);
  assert.equal((await login('INITPW-ADM1', newPassword)).status, 401);

  const resetLogin = await login('INITPW-ADM1', '123');
  assert.equal(resetLogin.status, 200);
  assert.equal(resetLogin.data.user.mustChangePassword, 1);
  assert.equal((await request('/events', 'GET', undefined, resetLogin.data.token)).status, 403);
  assert.equal((await request('/auth/change-password', 'POST', {
    currentPassword: '123',
    newPassword: 'StudentAfterReset@1234',
  }, resetLogin.data.token)).status, 200);

  // 7. Re-running initDB() must not overwrite existing student password
  await initDB();
  assert.equal((await login('INITPW-ADM1', 'StudentAfterReset@1234')).status, 200);
  assert.equal((await login('INITPW-ADM1', '123')).status, 401);

  // 8. Frontend StudentsPage & Login RegisterForm have no temporary-password display UI during creation or self-registration
  const studentsPageSrc = fs.readFileSync(path.join(__dirname, '../../frontend/src/pages/admin/StudentsPage.tsx'), 'utf8');
  assert.equal(studentsPageSrc.includes('Student Created — Temporary Credentials'), false);
  assert.equal(studentsPageSrc.includes('student_temporary_passwords'), false);
  assert.match(studentsPageSrc, /Password reset successfully\. Default password: 123/);
  assert.equal(studentsPageSrc.includes('temporary_password'), false);

  const loginPageSrc = fs.readFileSync(path.join(__dirname, '../../frontend/src/pages/Login.tsx'), 'utf8');
  assert.equal(loginPageSrc.includes('Copy Credentials'), false);
  assert.equal(loginPageSrc.includes('temporaryPassword'), false);
  assert.equal(loginPageSrc.includes('temporary_password'), false);

  // 9. Public student self-registration (/api/auth/register) sets hashed '123', must_change_password=true, and exposes no password
  const validSelfRegistration = {
    name: 'Public Reg Student',
    prn: 'PUBREG-2026',
    class_course: 'CHE',
    semester: 1,
    gender: 'male',
    date_of_birth: '2005-04-12',
    phone: '+1 (555) 123-4567',
    email: 'public.reg.student@example.test',
  };
  const requiredFields = ['name', 'prn', 'class_course', 'semester', 'gender', 'date_of_birth', 'phone', 'email'];
  for (const field of requiredFields) {
    const missing = { ...validSelfRegistration };
    delete missing[field];
    const rejected = await request('/auth/register', 'POST', missing);
    assert.equal(rejected.status, 400, `Expected missing ${field} to be rejected`);
    assert.ok(rejected.data.fieldErrors?.[field], `Expected field-specific error for ${field}`);
  }
  for (const [field, value] of Object.entries({ name: '   ', prn: '   ', class_course: '  ', semester: '  ', gender: '  ', date_of_birth: '  ', phone: '  ', email: '  ' })) {
    const rejected = await request('/auth/register', 'POST', { ...validSelfRegistration, [field]: value });
    assert.equal(rejected.status, 400, `Expected whitespace-only ${field} to be rejected`);
  }
  for (const [field, value] of Object.entries({
    prn: 'invalid prn',
    email: 'not-an-email',
    phone: '1234',
    date_of_birth: '2035-01-01',
  })) {
    const rejected = await request('/auth/register', 'POST', { ...validSelfRegistration, [field]: value });
    assert.equal(rejected.status, 400, `Expected invalid ${field} to be rejected`);
    assert.ok(rejected.data.fieldErrors?.[field], `Expected field-specific error for invalid ${field}`);
  }

  const selfReg = await request('/auth/register', 'POST', validSelfRegistration);
  assert.equal(selfReg.status, 201, JSON.stringify(selfReg.data));
  assert.equal(selfReg.data.temporary_password, undefined);
  assert.equal(selfReg.data.password, undefined);
  const selfRegSerialized = JSON.stringify(selfReg.data);
  assert.equal(selfRegSerialized.includes('temporary_password'), false);
  assert.equal(selfRegSerialized.includes('"123"'), false);

  // Duplicate PRN check remains preserved on self-registration
  const dupSelfReg = await request('/auth/register', 'POST', {
    ...validSelfRegistration,
    name: 'Public Reg Student Dup',
    prn: 'PUBREG-2026',
  });
  assert.equal(dupSelfReg.status, 409);

  const dupEmailReg = await request('/auth/register', 'POST', {
    ...validSelfRegistration,
    name: 'Public Reg Student Email Duplicate',
    prn: 'PUBREG-EMAIL-DUP',
    email: validSelfRegistration.email.toUpperCase(),
  });
  assert.equal(dupEmailReg.status, 409);
  assert.ok(dupEmailReg.data.fieldErrors?.email);

  const selfUser = (
    await pool.query("SELECT id, password_hash, must_change_password, approval_status, is_active FROM users WHERE username = $1", [
      selfReg.data.username,
    ])
  ).rows[0];
  assert.ok(selfUser);
  assert.notEqual(selfUser.password_hash, '123');
  assert.equal(await bcrypt.compare('123', selfUser.password_hash), true);
  assert.equal(selfUser.must_change_password, true);
  assert.equal(selfUser.approval_status, 'pending');
  assert.equal(selfUser.is_active, false);

  // Approval check remains intact prior to admin approval
  assert.equal((await login('PUBREG-2026', '123')).status, 403);

  // Approve and sign in with initial password '123' -> forced change blocks dashboard until updated
  assert.equal((await request(`/auth/student-approval-requests/${selfUser.id}`, 'PUT', { status: 'approved' }, adminToken)).status, 200);
  const selfFirstLogin = await login('PUBREG-2026', '123');
  assert.equal(selfFirstLogin.status, 200);
  assert.equal(selfFirstLogin.data.user.mustChangePassword, 1);

  for (const blockedPath of ['/dashboard', '/students/me', '/events', '/registrations/me']) {
    const blocked = await request(blockedPath, 'GET', undefined, selfFirstLogin.data.token);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.data.code, 'MUST_CHANGE_PASSWORD');
  }

  assert.equal(
    (await request('/auth/change-password', 'POST', { currentPassword: '123', newPassword: 'abcde' }, selfFirstLogin.data.token)).status,
    400,
    'Passwords shorter than 6 characters must be rejected'
  );
  const selfNewPw = 'student1';
  assert.equal(
    (await request('/auth/change-password', 'POST', { currentPassword: '123', newPassword: selfNewPw }, selfFirstLogin.data.token)).status,
    200
  );
  assert.equal((await login('PUBREG-2026', '123')).status, 401);

  const selfSecondLogin = await login('PUBREG-2026', selfNewPw);
  assert.equal(selfSecondLogin.status, 200);
  assert.equal(selfSecondLogin.data.user.mustChangePassword, 0);
  assert.equal((await request('/dashboard', 'GET', undefined, selfSecondLogin.data.token)).status, 200);
});
