import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { contrastingInk } from '../src/lib/contrast.ts';

const require = createRequire(import.meta.url);
const colors = require('tailwindcss/colors');
const css = readFileSync(new URL('../src/theme-tokens.css', import.meta.url), 'utf8');
const [light, dark] = css.split('[data-theme="dark"]');
const accents = ['indigo', 'blue', 'sky', 'cyan', 'teal', 'emerald', 'green', 'violet', 'purple', 'pink', 'rose', 'red', 'amber', 'orange'];

function channels(block, key) {
  const match = block.match(new RegExp(`--tx-${key}:\\s*(\\d+)\\s+(\\d+)\\s+(\\d+)`));
  assert.ok(match, `Missing token ${key}`);
  return match.slice(1).map(Number);
}
function hex(value) { return value.slice(1).match(/../g).map(n => parseInt(n, 16)); }
function luminance(rgb) {
  const [r, g, b] = rgb.map(v => { const c = v / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
  return .2126 * r + .7152 * g + .0722 * b;
}
function contrast(a, b) {
  const values = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (values[1] + .05) / (values[0] + .05);
}

test('shared text and control borders meet contrast targets on theme surfaces', () => {
  for (const [theme, block] of [['light', light], ['dark', dark]]) {
    for (const surface of ['surface', 'gray-50', 'gray-100']) {
      for (const ink of ['muted-ink', 'gray-500', 'gray-600', 'gray-700', 'gray-900']) {
        assert.ok(contrast(channels(block, ink), channels(block, surface)) >= 4.5, `${theme}: ${ink} on ${surface}`);
      }
      assert.ok(contrast(channels(block, 'control-border'), channels(block, surface)) >= 3, `${theme}: control border on ${surface}`);
    }
  }
});

test('accent badges and solid buttons have readable text', () => {
  for (const name of accents) {
    assert.ok(contrast(hex(colors[name][700]), hex(colors[name][100])) >= 4.5, `${name} badge`);
    assert.ok(contrast([255, 255, 255], channels(light, `${name}-solid-600`)) >= 4.5, `${name} button`);
    assert.ok(contrast([255, 255, 255], channels(dark, `${name}-solid-600`)) >= 4.5, `${name} dark button`);
    assert.ok(contrast(channels(dark, `${name}-ink-600`), channels(dark, `${name}-bg-100`)) >= 4.5, `${name} dark badge`);
  }
});

test('custom category colors choose readable icon ink', () => {
  assert.equal(contrastingInk('#f59e0b'), '#000000');
  assert.equal(contrastingInk('#111827'), '#ffffff');
  assert.equal(contrastingInk('#fff'), '#000000');
});
