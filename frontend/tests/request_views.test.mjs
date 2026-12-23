import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../package.json', import.meta.url));
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const source = readFileSync(new URL('../src/components/admin/RequestStatusTabs.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
} }).outputText;
const mod = { exports: {} };
new Function('require', 'module', 'exports', compiled)(require, mod, mod.exports);
const { RequestStatusTabs } = mod.exports;

test('request summary renders independent counts and selected status accessibly', () => {
  const html = renderToStaticMarkup(React.createElement(RequestStatusTabs, {
    value: 'rejected', onChange() {}, counts: { total: 9, pending: 2, approved: 4, rejected: 3 },
  }));
  assert.match(html, /Request summary/);
  assert.match(html, /Total|total/);
  for (const count of [9, 2, 4, 3]) assert.match(html, new RegExp('>' + count + '<'));
  assert.match(html, /aria-pressed="true"[^>]*><span[^>]*>rejected/);
});

test('unavailable counts are not shown as zero and tabs change status', () => {
  let changed;
  const tree = RequestStatusTabs({ value: 'pending', onChange: value => { changed = value; } });
  const buttons = tree.props.children[1].props.children;
  buttons[1].props.onClick();
  assert.equal(changed, 'approved');
  assert.equal(buttons[0].props['aria-pressed'], true);
  const html = renderToStaticMarkup(tree);
  assert.equal((html.match(/>—</g) || []).length, 4);
});
