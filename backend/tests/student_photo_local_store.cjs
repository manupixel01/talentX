const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('photos are stored, read and deleted on disk when STUDENT_PHOTO_DIR is set', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'talentx-photos-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  process.env.STUDENT_PHOTO_DIR = dir;
  const store = require('../dist/lib/studentPhoto');
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const reference = await store.storeStudentPhoto(7, png, 'image/png');
  assert.equal(store.isManagedStudentPhoto(reference), true);
  const loaded = await store.loadStudentPhoto(reference);
  assert.equal(loaded.blob.contentType, 'image/png');
  assert.deepEqual(Buffer.from(await new Response(loaded.stream).arrayBuffer()), png);

  await store.deleteStudentPhoto(reference);
  assert.equal(await store.loadStudentPhoto(reference), null);
  await store.deleteStudentPhoto(reference);
  assert.equal(await store.loadStudentPhoto('vercel-blob:student-photos/7/../../secret.png'), null);
});
