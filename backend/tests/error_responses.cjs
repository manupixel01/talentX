const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { protectErrorResponses } = require('../dist/middleware/errorResponses');
const { validateTestDatabaseTarget } = require('./helpers/pg_setup.cjs');

test('API errors do not expose internal database details', async () => {
  const app = express();
  app.use(protectErrorResponses);
  app.get('/failure', (_req, res) => res.status(500).json({ error: 'internal database detail' }));
  app.get('/locked', (_req, res) => res.status(409).json({ error: 'roster is locked: internal database detail' }));
  app.get('/validation', (_req, res) => res.status(400).json({ error: 'Invalid input' }));
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    assert.deepEqual(await (await fetch(base + '/failure')).json(), { error: 'Internal server error' });
    assert.deepEqual(await (await fetch(base + '/locked')).json(), { error: 'Event roster is locked' });
    assert.deepEqual(await (await fetch(base + '/validation')).json(), { error: 'Invalid input' });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('test database targets cannot silently use a remote application database', () => {
  assert.throws(() => validateTestDatabaseTarget('postgresql://db.example/app', false, 'sports_arts_test_suite'));
  assert.throws(() => validateTestDatabaseTarget('postgresql://db.example/app', true, 'sports_arts_test_suite'));
  assert.throws(() => validateTestDatabaseTarget('postgresql://localhost/sports_arts_test_suite', false, 'sports_arts_test_suite'));
  assert.doesNotThrow(() => validateTestDatabaseTarget('postgresql://db.example/sports_arts_test_base', true, 'sports_arts_test_suite'));
  assert.doesNotThrow(() => validateTestDatabaseTarget('postgresql://localhost/postgres', false, 'sports_arts_test_suite'));
});
