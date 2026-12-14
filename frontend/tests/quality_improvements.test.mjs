import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('../node_modules/typescript');

function loadTypeScriptExports(relativePath) {
  const filePath = path.resolve(path.dirname(new URL(import.meta.url).pathname), relativePath);
  const source = fs.readFileSync(filePath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', compiled)(require, mod, mod.exports);
  return mod.exports;
}

test('frontend chest formatter preserves assigned identifiers and strips exactly two numeric padding zeros', () => {
  const { formatChestNumber } = loadTypeScriptExports('../src/lib/utils.ts');
  assert.equal(formatChestNumber('00123'), '123');
  assert.equal(formatChestNumber('00045'), '045');
  assert.equal(formatChestNumber('00007'), '007');
  assert.equal(formatChestNumber('12345'), '12345');
  assert.equal(formatChestNumber('CHES10001'), 'CHES10001');
  assert.equal(formatChestNumber('00'), '00');
  assert.equal(formatChestNumber(undefined), '');
});

test('profile photo validation checks file size, MIME type, and matching extension', () => {
  const { validateProfilePhotoFile, PROFILE_PHOTO_MAX_BYTES } = loadTypeScriptExports('../src/lib/studentPhotoValidation.ts');
  const file = (name, type, size) => ({ name, type, size });
  assert.equal(validateProfilePhotoFile(file('portrait.jpg', 'image/jpeg', 1024)), null);
  assert.equal(validateProfilePhotoFile(file('portrait.webp', 'image/webp', 1024)), null);
  assert.match(validateProfilePhotoFile(file('portrait.png', 'image/png', PROFILE_PHOTO_MAX_BYTES + 1)), /5 MB/);
  assert.match(validateProfilePhotoFile(file('portrait.jpg', 'image/png', 1024)), /matching/);
  assert.match(validateProfilePhotoFile(file('portrait.gif', 'image/gif', 1024)), /matching/);
});

test('calendar keeps compact responsive month cells and a complete selected-date event list', () => {
  const source = fs.readFileSync(path.resolve(path.dirname(new URL(import.meta.url).pathname), '../src/pages/EventCalendarPage.tsx'), 'utf8');
  assert.match(source, /grid-cols-7/);
  assert.match(source, /h-\[66px\] sm:h-\[96px\] lg:h-\[112px\]/);
  assert.match(source, /selectedDayEvents\.map/);
  assert.match(source, /type="month"/);
  assert.match(source, /Previous period/);
  assert.match(source, /Next period/);
  assert.doesNotMatch(source, /min-w-\[680px\]/);
  assert.doesNotMatch(source, /overflow-x-auto/);
});

test('certificate preview and batch renderer include each holder photo and wait for image loading', () => {
  const source = fs.readFileSync(path.resolve(path.dirname(new URL(import.meta.url).pathname), '../src/components/CertificatePreview.tsx'), 'utf8');
  assert.match(source, /cert\.student_photo_url/);
  assert.match(source, /photo-placeholder/);
  assert.match(source, /waitForImages/);
  assert.match(source, /export async function downloadCertificateBatch/);
  assert.match(source, /for \(const cert of certificates\)/);
});
