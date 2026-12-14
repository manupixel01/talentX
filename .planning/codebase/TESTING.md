# Testing Patterns

**Analysis Date:** 2026-12-14

## Test Framework

**Runner:**
- Node.js built-in test runner (`node --test`) (`package.json:13-14`)
- Config: None (invoked directly via `node --test backend/tests/*.cjs` and `node --test frontend/tests/*.mjs`)

**Assertion Library:**
- `node:assert/strict`

**Run Commands:**
```bash
npm test                 # Build backend (prisma generate && tsc) and run all 24 backend suites
npm run test:pdf         # Run frontend PDF export suite (node --test frontend/tests/*.mjs)
node --test backend/tests/unit_logic.cjs   # Run a single suite (after backend build)
```

## Test File Organization

**Location:**
- Separate `tests/` directories at `backend/tests/` (24 `.cjs` suites + `helpers/pg_setup.cjs`) and `frontend/tests/` (1 `.mjs` suite)

**Naming:**
- Backend: `<domain_or_milestone>.cjs` (e.g., `integration.cjs`, `athletics_relay_rules.cjs`, `security_routing_verification.cjs`)
- Frontend: `<feature>.test.mjs` (`pdf_export.test.mjs`)

**Structure:**
```text
backend/tests/
├── helpers/
│   └── pg_setup.cjs               # Creates isolated per-suite sports_arts_test_* DB and runs SQL migrations
├── integration.cjs                # Full HTTP workflow test against ephemeral Express + PostgreSQL
├── unit_logic.cjs                 # Pure unit tests + TypeScript source checks
└── *.cjs                          # Feature, security, performance, and regression suites
frontend/tests/
└── pdf_export.test.mjs            # Direct TypeScript import (Node 24 type stripping) for jsPDF exports
```

## Test Structure

**Suite Organization:**
```javascript
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { prepareTestDatabase } = require('./helpers/pg_setup.cjs');

let server;
let closeDB;

after(async () => {
  if (server) server.close();
  if (closeDB) await closeDB();
});

test('security and complete competition workflow', async () => {
  await prepareTestDatabase('integration');
  const { app, dbReady } = require('../dist/index');
  const { pool, closeDB: close } = require('../dist/db/database');
  closeDB = close;

  await dbReady;
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  // Native fetch() against http://127.0.0.1:${server.address().port}/api/...
});
```

**Patterns:**
- **Setup pattern:** `await prepareTestDatabase('<suite>')` drops/recreates `sports_arts_test_<suite>` in PostgreSQL, sets `process.env.DATABASE_URL` and fallback `process.env.JWT_SECRET`, and runs every SQL file under `backend/prisma/migrations/` in lexical order before requiring `../dist/index`
- **Teardown pattern:** `after()` hooks close the ephemeral HTTP `server` (`app.listen(0, '127.0.0.1')`) and call `closeDB()` to drain Prisma and `pg.Pool`
- **Assertion pattern:** Native `fetch()` requests verify HTTP status codes and JSON payloads alongside direct `pool.query(...)` assertions against PostgreSQL state and triggers

## Mocking

**Framework:**
- None (no Jest/Vitest/Sinon mocking library)

**Patterns:**
- Backend tests run against real PostgreSQL databases and compiled `backend/dist/` Express apps with native `fetch`
- `backend/tests/unit_logic.cjs:41-100` uses `typescript` (`ts.transpileModule`) or `new Function(...)` to evaluate isolated frontend TS helpers in Node without DOM dependencies
- `frontend/tests/pdf_export.test.mjs:1-29` imports `../src/lib/exportUtils.ts` directly in Node 24 and parses raw jsPDF page operator streams (`(...) Tj`) to assert PDF content

**What to Mock:**
- Avoid mocking PostgreSQL or Express routes; spin up an ephemeral per-suite DB via `prepareTestDatabase(suiteName)`

**What NOT to Mock:**
- Database constraints, `prevent_locked_roster_change()` triggers, JWT/session middleware, and transaction locking

## Fixtures and Factories

**Test Data:**
- Seeded automatically on first `initDB()` / `dbReady` via `backend/src/db/seed.ts` when `users` count is 0 (`admin1`, `superadmin`, `judge1`, `judge2`, `student001`..`student015`, events, categories, departments)
- Suite-specific records are inserted via API endpoints or `pool.query(...)` inside each test

**Location:**
- `backend/src/db/seed.ts` (shared initial seed dataset) and inline object literals in test files (`frontend/tests/pdf_export.test.mjs:32-99`)

## Coverage

**Requirements:** None enforced

**View Coverage:**
- Not configured (can run `node --experimental-test-coverage --test ...` manually if desired)

## Test Types

**Unit Tests:**
- `backend/tests/unit_logic.cjs` (cache eviction/TTL, virtual window math, page titles, API URL resolution) and `frontend/tests/pdf_export.test.mjs` (jsPDF roster and summary PDF text generation)

**Integration Tests:**
- 23 suites in `backend/tests/*.cjs` testing end-to-end API behavior, RBAC (`security_routing_verification.cjs`, `owner_role.cjs`), participation/relay rules (`participation_limits.cjs`, `athletics_relay_rules.cjs`, `sports_divisions_rules.cjs`), backups/migrations (`postgres_migration.cjs`), serverless cold-start (`vercel_serverless.cjs`), and performance (`performance.cjs`)

**E2E Tests:**
- Not used (no Playwright or Cypress browser E2E suite configured)

## Common Patterns

**Async Testing:**
```javascript
await prepareTestDatabase('suite_name');
const { app, dbReady } = require('../dist/index');
await dbReady;
const response = await fetch(`http://127.0.0.1:${port}/api/...`, { method: 'POST', ... });
```

**Error Testing:**
```javascript
assert.equal((await request('/scores/event/1/student/1', 'PUT', { score: 101 }, judge)).status, 400);
await assert.rejects(
  () => pool.query('DELETE FROM judge_assignments WHERE event_id = 1'),
  /roster is locked/
);
```

---

*Testing analysis: 2026-12-14*
