import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseThemePreference, resolveTheme } from '../src/theme/theme.ts';

test('theme preferences validate stored values and follow the system by default', () => {
  assert.equal(parseThemePreference('light'), 'light');
  assert.equal(parseThemePreference('dark'), 'dark');
  for (const value of [null, undefined, '', 'system', 'invalid']) {
    assert.equal(parseThemePreference(value), 'system');
  }
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');
});

test('explicit preferences override the system theme', () => {
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('dark', false), 'dark');
});
