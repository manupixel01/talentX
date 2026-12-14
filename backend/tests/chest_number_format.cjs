const { test } = require('node:test');
const assert = require('node:assert/strict');
const { formatChestNumber } = require('../dist/lib/studentLogic');

test('chest number formatting removes exactly two leading padding zeros only on numeric labels', () => {
  assert.equal(formatChestNumber('00123'), '123');
  assert.equal(formatChestNumber('00045'), '045');
  assert.equal(formatChestNumber('00007'), '007');
  assert.equal(formatChestNumber('12345'), '12345');
  assert.equal(formatChestNumber('CHES10001'), 'CHES10001');
  assert.equal(formatChestNumber('00'), '00');
  assert.equal(formatChestNumber(null), '');
  assert.equal(formatChestNumber(undefined), '');
});
