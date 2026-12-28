const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;
let storage;
let uploadCount = 0;
let holdConcurrentUploads = false;
let waitingConcurrentUploads = 0;
let concurrentUploadGate = Promise.resolve();
let signalConcurrentUploadsReady;
const deletedPhotos = [];

before(async () => {
  await prepareTestDatabase('student_photos');
  const { app, dbReady } = require('../dist/index');
  const db = require('../dist/db/database');
  closeDB = db.closeDB;
  storage = require('../dist/lib/studentPhoto');
  storage.storeStudentPhoto = async (studentId) => {
    if (holdConcurrentUploads) {
      waitingConcurrentUploads += 1;
      if (waitingConcurrentUploads === 2) signalConcurrentUploadsReady();
      await concurrentUploadGate;
    }
    return `vercel-blob:student-photos/${studentId}/test-${++uploadCount}.png`;
  };
  storage.loadStudentPhoto = async () => ({
    statusCode: 200,
    blob: { contentType: 'image/png', size: 8 },
    stream: new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])]).stream(),
  });
  storage.deleteStudentPhoto = async (reference) => { deletedPhotos.push(reference); };
  await dbReady;
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
});

after(async () => {
  if (server) server.close();
  if (closeDB) await closeDB();
});

async function request(urlPath, { method = 'GET', token, body, headers = {} } = {}) {
  const isBuffer = Buffer.isBuffer(body);
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api${urlPath}`, {
    method,
    headers: {
      ...(isBuffer ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : isBuffer ? body : JSON.stringify(body),
  });
  const text = await response.text();
  let data = text;
  try { data = JSON.parse(text); } catch {}
  return { status: response.status, data, headers: response.headers };
}

async function login(username, password) {
  const response = await request('/auth/login', { method: 'POST', body: { username, password } });
  assert.equal(response.status, 200, `Login failed for ${username}: ${JSON.stringify(response.data)}`);
  return response.data;
}

async function createStudent(adminToken, prn, department) {
  const result = await request('/students', {
    method: 'POST', token: adminToken,
    body: { password: 'TestPassword@2026', name: `Photo ${prn}`, prn, class_course: department, semester: 1, gender: 'female' },
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

async function studentToken(student) {
  const loginResult = await login(student.username, 'TestPassword@2026');
  const changed = await request('/auth/change-password', {
    method: 'POST', token: loginResult.token,
    body: { currentPassword: 'TestPassword@2026', newPassword: 'Photo-Test@12345' },
  });
  assert.equal(changed.status, 200);
  return (await login(student.username, 'Photo-Test@12345')).token;
}

function imageRequestHeaders(name = 'avatar.png', type = 'image/png') {
  return { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(name), 'X-File-Type': type };
}

const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

test('student photo uploads validate bytes, permissions, replacement, removal, and concurrency', async () => {
  const admin = await login('admin1', 'Admin@123');
  const student = await createStudent(admin.token, 'PHOTO-CHE-001', 'CHE');
  const otherStudent = await createStudent(admin.token, 'PHOTO-CE-001', 'CE');
  const studentAuth = await studentToken(student);
  const otherAuth = await studentToken(otherStudent);

  const mismatchedBytes = await request('/students/me/photo', {
    method: 'PUT', token: studentAuth, body: validPng,
    headers: imageRequestHeaders('portrait.jpg', 'image/jpeg'),
  });
  assert.equal(mismatchedBytes.status, 400);
  assert.equal(uploadCount, 0);

  const unauthorizedRead = await request(`/students/${otherStudent.id}/photo`, { token: studentAuth });
  assert.equal(unauthorizedRead.status, 403);
  const unauthorizedWrite = await request(`/students/${otherStudent.id}/photo`, {
    method: 'PUT', token: studentAuth, body: validPng, headers: imageRequestHeaders(),
  });
  assert.equal(unauthorizedWrite.status, 403);

  const tooLarge = await request('/students/me/photo', {
    method: 'PUT', token: studentAuth, body: Buffer.alloc(5 * 1024 * 1024 + 1),
    headers: imageRequestHeaders(),
  });
  assert.equal(tooLarge.status, 413);

  const uploaded = await request('/students/me/photo', {
    method: 'PUT', token: studentAuth, body: validPng, headers: imageRequestHeaders(),
  });
  assert.equal(uploaded.status, 200, JSON.stringify(uploaded.data));
  assert.match(uploaded.data.photo_url, new RegExp(`/students/${student.id}/photo\\?v=\\d+`));
  assert.equal(String(uploaded.data).includes('vercel-blob:'), false);

  const row = await request(`/students/${student.id}`, { token: studentAuth });
  assert.equal(row.status, 200);
  assert.match(row.data.photo_url, new RegExp(`/students/${student.id}/photo\\?v=`));
  assert.equal(row.data.photo, undefined, 'storage references are not returned to clients');

  const fetchedPhoto = await request(`/students/${student.id}/photo`, { token: studentAuth });
  assert.equal(fetchedPhoto.status, 200);
  assert.equal(fetchedPhoto.headers.get('content-type'), 'image/png');
  assert.equal(fetchedPhoto.headers.get('cache-control'), 'private, no-store');

  const loadPhoto = storage.loadStudentPhoto;
  try {
    storage.loadStudentPhoto = async () => ({
      statusCode: 200,
      blob: { contentType: 'image/png', size: 8 },
      stream: new ReadableStream({ start(controller) { controller.error(new Error('Storage interrupted')); } }),
    });
    await assert.rejects(async () => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/students/${student.id}/photo`, {
        headers: { Authorization: `Bearer ${studentAuth}` },
      });
      await response.arrayBuffer();
    });
  } finally {
    storage.loadStudentPhoto = loadPhoto;
  }
  assert.equal((await request(`/students/${student.id}/photo`, { token: studentAuth })).status, 200);

  const tutorCreate = await request('/tutors', {
    method: 'POST', token: admin.token,
    body: { password: 'TestPassword@2026', name: 'Photo CHE Tutor', username: 'photo_tutor_che', department_code: 'CHE' },
  });
  assert.equal(tutorCreate.status, 201);
  const tutorLogin = await login('photo_tutor_che', 'TestPassword@2026');
  const tutorChanged = await request('/auth/change-password', {
    method: 'POST', token: tutorLogin.token,
    body: { currentPassword: 'TestPassword@2026', newPassword: 'Tutor-Photo@12345' },
  });
  assert.equal(tutorChanged.status, 200);
  const tutorAuth = (await login('photo_tutor_che', 'Tutor-Photo@12345')).token;
  const tutorCanReadOwnDepartment = await request(`/students/${student.id}/photo`, { token: tutorAuth });
  assert.equal(tutorCanReadOwnDepartment.status, 200);
  const tutorCannotReadOtherDepartment = await request(`/students/${otherStudent.id}/photo`, { token: tutorAuth });
  assert.equal(tutorCannotReadOtherDepartment.status, 403);

  holdConcurrentUploads = true;
  waitingConcurrentUploads = 0;
  let releaseGate;
  concurrentUploadGate = new Promise((resolve) => { releaseGate = resolve; });
  const uploadsReady = new Promise((resolve) => { signalConcurrentUploadsReady = resolve; });
  const concurrentPromise = Promise.all([
    request('/students/me/photo', { method: 'PUT', token: studentAuth, body: validPng, headers: imageRequestHeaders('first.png') }),
    request('/students/me/photo', { method: 'PUT', token: studentAuth, body: validPng, headers: imageRequestHeaders('second.png') }),
  ]);
  await uploadsReady;
  holdConcurrentUploads = false;
  releaseGate();
  const concurrent = await concurrentPromise;
  assert.deepEqual(concurrent.map(result => result.status).sort(), [200, 409]);

  const removed = await request('/students/me/photo', { method: 'DELETE', token: studentAuth });
  assert.equal(removed.status, 200);
  assert.equal(removed.data.photo_url, null);
  assert.ok(deletedPhotos.length >= 2, 'replaced and removed private blobs are cleaned up');
});
