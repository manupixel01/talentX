const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  getCached,
  setCached,
  invalidateCachePrefix,
  clearCache,
  getCacheStats,
} = require('../dist/lib/cache');

test('in-memory TTL cache enforces eviction, expiration, and prefix invalidation', async () => {
  clearCache();
  setCached('points:dept:all', [{ code: 'CHE', points: 10 }], 5000);
  setCached('points:leaderboard', [{ id: 1 }], 5000);
  setCached('categories:active', [{ id: 1, name: 'Arts' }], 5000);

  assert.equal(getCacheStats().size, 3);
  assert.deepEqual(getCached('points:dept:all'), [{ code: 'CHE', points: 10 }]);

  invalidateCachePrefix('points:');
  assert.equal(getCached('points:dept:all'), undefined);
  assert.equal(getCached('points:leaderboard'), undefined);
  assert.deepEqual(getCached('categories:active'), [{ id: 1, name: 'Arts' }]);

  setCached('short:ttl', { ok: true }, 1);
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(getCached('short:ttl'), undefined);

  clearCache();
  for (let i = 0; i < 510; i++) {
    setCached(`k:${i}`, i, 60_000);
  }
  assert.equal(getCacheStats().size, 500);
  assert.equal(getCached('k:0'), undefined);
  assert.equal(getCached('k:509'), 509);
  clearCache();
});

test('frontend virtual window logic handles empty, initial, scrolled, and 1000+ row bounds', () => {
  const srcPath = path.join(__dirname, '../../frontend/src/lib/virtualWindow.ts');
  const raw = fs.readFileSync(srcPath, 'utf8')
    .replace(/export interface WindowRange \{[\s\S]*?\}\s*/m, '')
    .replace(/export function computeWindowRange\(([\s\S]*?)\): WindowRange \{/m, (_, args) => {
      const cleanedArgs = args
        .replace(/:\s*number/g, '')
        .replace(/\n\s*/g, ' ');
      return `function computeWindowRange(${cleanedArgs}) {`;
    });

  const computeWindowRange = new Function(`${raw}; return computeWindowRange;`)();

  assert.deepEqual(computeWindowRange(0, 800, 0, 52, 10), {
    start: 0,
    end: 0,
    topPadding: 0,
    bottomPadding: 0,
  });

  const initial = computeWindowRange(0, 800, 1200, 52, 12);
  assert.equal(initial.start, 0);
  assert.equal(initial.topPadding, 0);
  assert.ok(initial.end > 0 && initial.end < 50);
  assert.equal(initial.bottomPadding, (1200 - initial.end) * 52);

  const mid = computeWindowRange(-5200, 800, 1200, 52, 12);
  assert.equal(mid.start, 88);
  assert.ok(mid.end <= 130);
  assert.equal(mid.topPadding, 88 * 52);
  assert.equal(mid.bottomPadding, (1200 - mid.end) * 52);
});

test('frontend pageTitles maps root path and account routes accurately and department names have no typos', () => {
  const pageTitlesSrc = fs.readFileSync(path.join(__dirname, '../../frontend/src/lib/pageTitles.ts'), 'utf8');
  assert.match(pageTitlesSrc, /const APP_NAME = 'TalentX'/);
  assert.match(pageTitlesSrc, /'\/':\s*'Login'/);
  assert.match(pageTitlesSrc, /account:\s*'My Account'/);

  const feConstants = fs.readFileSync(path.join(__dirname, '../../frontend/src/lib/constants.ts'), 'utf8');
  assert.ok(feConstants.includes('COMPUTER HARDWARE ENGINEERING'));
  assert.ok(!feConstants.includes('ENGEENING'));
});

test('frontend API base URL resolves backend domain without duplicate /api or silent prod fallback', () => {
  const apiSrc = fs.readFileSync(path.join(__dirname, '../../frontend/src/lib/api.ts'), 'utf8');
  assert.ok(apiSrc.includes("DEFAULT_PRODUCTION_API_URL = 'https://talent-x-backend.vercel.app'"));

  const ts = require('typescript');
  const fnMatch = apiSrc.match(/export function resolveApiBaseUrl\([\s\S]*?\n\}/);
  assert.ok(fnMatch, 'resolveApiBaseUrl must be defined in frontend/src/lib/api.ts');
  const transpiled = ts.transpileModule(
    fnMatch[0].replace(/\(import\.meta as any\)/g, '({})'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }
  ).outputText;
  const exportsObj = {};
  const resolveApiBaseUrl = new Function(
    'exports',
    `const DEFAULT_PRODUCTION_API_URL = 'https://talent-x-backend.vercel.app'; ${transpiled}; return exports.resolveApiBaseUrl;`
  )(exportsObj);

  assert.equal(
    resolveApiBaseUrl('https://talent-x-backend.vercel.app', true),
    'https://talent-x-backend.vercel.app/api'
  );
  assert.equal(
    resolveApiBaseUrl('https://talent-x-backend.vercel.app/', true),
    'https://talent-x-backend.vercel.app/api'
  );
  assert.equal(
    resolveApiBaseUrl('https://talent-x-backend.vercel.app/api', true),
    'https://talent-x-backend.vercel.app/api'
  );
  assert.equal(
    resolveApiBaseUrl('', true),
    'https://talent-x-backend.vercel.app/api'
  );
  assert.equal(resolveApiBaseUrl('', false), '/api');
});

test('frontend evaluateAdminPassword enforces password strength rules accurately', () => {
  const ts = require('typescript');
  const adminsSrc = fs.readFileSync(path.join(__dirname, '../../frontend/src/pages/admin/AdminsPage.tsx'), 'utf8');
  const startIdx = adminsSrc.indexOf('export function evaluateAdminPassword');
  const endIdx = adminsSrc.indexOf('function generateStrongPassword');
  assert.ok(startIdx !== -1 && endIdx > startIdx, 'evaluateAdminPassword must be exported in AdminsPage.tsx');
  const transpiled = ts.transpileModule(adminsSrc.slice(startIdx, endIdx), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exportsObj = {};
  const evaluateAdminPassword = new Function(
    'exports',
    `const LEGACY_SHARED_PASSWORDS = new Set(['123','admin@123','judge@123','tutor@123','password','password123','123456789012']); ${transpiled}; return exports.evaluateAdminPassword;`
  )(exportsObj);

  assert.equal(evaluateAdminPassword('').valid, false);
  assert.equal(evaluateAdminPassword('Short1A').valid, false);
  assert.equal(evaluateAdminPassword('nouppercase1234').valid, false);
  assert.equal(evaluateAdminPassword('NOLOWERCASE1234').valid, false);
  assert.equal(evaluateAdminPassword('NoDigitsHereAtAll').valid, false);
  assert.equal(evaluateAdminPassword('Admin@123').valid, false);
  const strong = evaluateAdminPassword('StrongAdminPass#2026');
  assert.equal(strong.valid, true);
  assert.equal(strong.label, 'Strong');
});

test('frontend Login has Student Login + unified sliding Staff & Management Login without duplicates', () => {
  const loginSrc = fs.readFileSync(path.join(__dirname, '../../frontend/src/pages/Login.tsx'), 'utf8');
  assert.match(loginSrc, /Student Login/);
  assert.match(loginSrc, /Student Registration/);
  assert.match(loginSrc, /Staff &amp; Management Login/);
  assert.match(loginSrc, /to="\/verify-certificate"/);
  assert.match(loginSrc, /id="sliding-staff-login"/);
  assert.match(loginSrc, /idPrefix="staff"/);
  assert.equal(loginSrc.includes('sliding-admin-login'), false);
  assert.equal(loginSrc.includes('sliding-tutor-login'), false);
  assert.equal(loginSrc.includes('Staff &amp; Judge Portal'), false);
  assert.equal(loginSrc.toLowerCase().includes('amanpixel01'), false);
  for (const role of ['owner', 'superadmin', 'admin', 'judge', 'tutor', 'student']) {
    assert.match(loginSrc, new RegExp(`${role}:\\s*'\\/${role}'`));
  }

  const ts = require('typescript');
  const startIdx = loginSrc.indexOf('export const STAFF_LOGIN_ROLES');
  const endIdx = loginSrc.indexOf('/* ─── Reusable login form');
  assert.ok(startIdx !== -1 && endIdx > startIdx);
  const transpiled = ts.transpileModule(loginSrc.slice(startIdx, endIdx), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exportsObj = {};
  const { getStaffPortalRejection } = new Function('exports', `${transpiled}; return exports;`)(exportsObj);
  for (const staffRole of ['owner', 'superadmin', 'admin', 'tutor', 'judge']) {
    assert.equal(getStaffPortalRejection(staffRole), null, `Expected staff portal to accept ${staffRole}`);
  }
  const stuMsg = getStaffPortalRejection('student');
  assert.ok(stuMsg && /Student Login/i.test(stuMsg));
  assert.ok(getStaffPortalRejection('unknown'));
});
