const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeSeasonYear, prepareSeasonCreation, planSeasonSwitch,
} = require('../dist/lib/seasonLifecycle');

const seasons = [
  { id: 'old', academicYear: '2024-2025', status: 'archived' },
  { id: 'current', academicYear: '2025-2026', status: 'active' },
  { id: 'next', academicYear: '2026-2027', status: 'draft' },
];

test('season years normalize and duplicates are rejected', () => {
  assert.equal(normalizeSeasonYear(' 2026 - 2027 '), '2026-2027');
  assert.throws(() => normalizeSeasonYear('2026-2028'));
  assert.throws(() => prepareSeasonCreation(seasons, '2025 - 2026'), /already exists/);
  assert.equal(prepareSeasonCreation(seasons, '2027-2028'), '2027-2028');
});

test('starting and restoring produce a switch plan without changing records', () => {
  const before = structuredClone(seasons);
  assert.deepEqual(planSeasonSwitch(seasons, 'next', 'current', true), { archiveId: 'current', activateId: 'next' });
  assert.deepEqual(planSeasonSwitch(seasons, 'old', 'current', true), { archiveId: 'current', activateId: 'old' });
  assert.deepEqual(seasons, before);
});

test('switch rejects missing confirmation, stale state and multiple active seasons', () => {
  assert.throws(() => planSeasonSwitch(seasons, 'next', 'current', false), /confirmation/);
  assert.throws(() => planSeasonSwitch(seasons, 'next', null, true), /changed/);
  assert.throws(() => planSeasonSwitch(seasons, 'missing', 'current', true), /not found/);
  assert.throws(() => planSeasonSwitch([...seasons, { id: 'other', academicYear: '2023-2024', status: 'active' }], 'next', 'current', true), /Multiple active/);
  assert.deepEqual(planSeasonSwitch([seasons[2]], 'next', null, true), { archiveId: null, activateId: 'next' });
});
