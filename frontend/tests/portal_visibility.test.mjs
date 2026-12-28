import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

function loadModule(relativePath) {
  const source = fs.readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(require, module, module.exports);
  return module.exports;
}

test('public staff options exclude the owner login', () => {
  const { STAFF_PORTALS, OWNER_LOGIN_CONFIG } = loadModule('../src/lib/portalRoles.ts');
  assert.deepEqual(STAFF_PORTALS.map(portal => portal.role), ['tutor', 'judge', 'admin', 'superadmin']);
  assert.equal(OWNER_LOGIN_CONFIG.title, 'Owner Login');
});

test('owner sign-in remains available directly and student sign-in rejects other roles', () => {
  const { getPortalLoginPath, getPortalRoleRejection } = loadModule('../src/lib/portalAuth.ts');
  assert.equal(getPortalLoginPath('owner'), '/owner/login');
  for (const role of ['owner', 'admin', 'superadmin', 'judge', 'tutor']) {
    assert.ok(getPortalRoleRejection('student', role));
  }
  assert.equal(getPortalRoleRejection('student', 'student'), null);
});
