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
const { rankScores, rankByPoints, normalizeCompetitionTieRule } = require('../dist/lib/competition');

test('leaderboard tie policies rank scores and point standings consistently', () => {
  const scores = [
    { student_id: 1, avg_score: 95 },
    { student_id: 2, avg_score: 95 },
    { student_id: 3, avg_score: 90 },
  ];
  assert.deepEqual(rankScores(scores).map((row) => row.position), [1, 1, 3]);
  assert.deepEqual(rankScores(scores, 'dense').map((row) => row.position), [1, 1, 2]);
  assert.deepEqual(rankScores(scores, 'ordinal').map((row) => row.position), [1, 2, 3]);
  assert.equal(normalizeCompetitionTieRule('invalid'), 'competition');
  assert.deepEqual(rankByPoints([{ total_points: 20 }, { total_points: 20 }, { total_points: 10 }], 'dense').map((row) => row.rank), [1, 1, 2]);
});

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
    `${transpiled}; return exports.evaluateAdminPassword;`
  )(exportsObj);

  assert.equal(evaluateAdminPassword('').valid, false);
  assert.equal(evaluateAdminPassword('short').valid, false);
  assert.equal(evaluateAdminPassword('123456').valid, true);
  assert.equal(evaluateAdminPassword('student1').valid, true);
  assert.equal(evaluateAdminPassword('abcdef').valid, true);
  assert.equal(evaluateAdminPassword('Admin@123').valid, true);
  const strong = evaluateAdminPassword('StrongAdminPass#2026');
  assert.equal(strong.valid, true);
  assert.equal(strong.label, 'Strong');
});

test('Student Login accepts backend Owner identity without exposing an Owner portal', () => {
  const loginSrc = fs.readFileSync(path.join(__dirname, '../../frontend/src/pages/Login.tsx'), 'utf8');
  const staffPortalSrc = fs.readFileSync(path.join(__dirname, '../../frontend/src/pages/StaffPortalPage.tsx'), 'utf8');
  const roleLoginSrc = fs.readFileSync(path.join(__dirname, '../../frontend/src/pages/RoleLoginPage.tsx'), 'utf8');
  const portalAuthSrc = fs.readFileSync(path.join(__dirname, '../../frontend/src/lib/portalAuth.ts'), 'utf8');
  assert.match(loginSrc, /Student Login/);
  assert.match(loginSrc, /Student Registration/);
  assert.match(loginSrc, /role="student"/);
  assert.match(loginSrc, /to="\/staff"/);
  assert.match(loginSrc, /to="\/verify-certificate"/);
  assert.doesNotMatch(loginSrc, /Staff &amp; Management Login|Owner Login|role="(?:tutor|judge|admin|superadmin|owner)"/);
  assert.doesNotMatch(staffPortalSrc, /Owner Login|owner\/login/i);
  assert.match(roleLoginSrc, /<PortalLoginForm/);
  assert.match(roleLoginSrc, /role=\{role\}/);
  assert.match(roleLoginSrc, /This page only accepts/);
  const appSrc = fs.readFileSync(path.join(__dirname, '../../frontend/src/App.tsx'), 'utf8');
  for (const route of ['/staff', '/tutor/login', '/judge/login', '/admin/login', '/superadmin/login']) {
    assert.ok(appSrc.includes(`path="${route}"`), `Expected a route for ${route}`);
  }
  assert.match(appSrc, /path="\/owner\/login" element=\{<Navigate to="\/login"/);
  assert.equal(loginSrc.toLowerCase().includes('amanpixel01'), false);

  const ts = require('typescript');
  const transpiled = ts.transpileModule(portalAuthSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exportsObj = {};
  const portalAuth = new Function('exports', `${transpiled}; return exports;`)(exportsObj);
  for (const role of ['student', 'tutor', 'judge', 'admin', 'superadmin', 'owner']) {
    assert.equal(portalAuth.getPortalRoleRejection(role, role), null, `Expected ${role} login to accept its own role`);
    assert.equal(portalAuth.getPortalHomePath(role), `/${role}`);
    assert.equal(portalAuth.getPortalLoginPath(role), role === 'student' || role === 'owner' ? '/login' : `/${role}/login`);
    for (const otherRole of ['student', 'tutor', 'judge', 'admin', 'superadmin', 'owner']) {
      const accepted = otherRole === role || (role === 'student' && otherRole === 'owner');
      assert.equal(
        portalAuth.getPortalRoleRejection(role, otherRole) === null,
        accepted,
        `Unexpected ${role} login result for ${otherRole}`
      );
    }
  }
  assert.equal(portalAuth.getPortalHomePath('owner'), '/owner');
  assert.equal(portalAuth.getPortalHomePath('toString'), '/login');
  assert.equal(portalAuth.getPortalLoginPath('toString'), '/login');
});

test('student registration requires and validates every visible field and shows the first-login password tip', () => {
  const loginSrc = fs.readFileSync(path.join(__dirname, '../../frontend/src/pages/Login.tsx'), 'utf8');
  const registerFormSrc = loginSrc.slice(loginSrc.indexOf('function RegisterForm'), loginSrc.indexOf('/* ─── Main Login page'));
  for (const [field, label] of [
    ['name', 'Full Name *'],
    ['prn', 'PRN (Permanent Register Number) *'],
    ['class_course', 'Department / Course *'],
    ['semester', 'Semester *'],
    ['gender', 'Gender *'],
    ['date_of_birth', 'Date of Birth *'],
    ['phone', 'Phone *'],
    ['email', 'Email *'],
  ]) {
    const inputId = field === 'class_course' ? 'reg-dept' : field === 'date_of_birth' ? 'reg-dob' : `reg-${field}`;
    assert.ok(registerFormSrc.includes(`id="${inputId}"`), `Missing registration field ${field}`);
    assert.ok(registerFormSrc.includes(label), `Missing required label for ${field}`);
    assert.ok(registerFormSrc.includes(`fieldErrors.${field}`), `Missing field-specific validation for ${field}`);
  }
  assert.match(registerFormSrc, /focusFirstInvalidField/);
  assert.ok(loginSrc.includes('On your first sign-in, you will be asked to set a personal password.'));
  assert.doesNotMatch(loginSrc, /default password is\s+123/i);
});
