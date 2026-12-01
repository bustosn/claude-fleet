import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PAGE_CSP, previewAsset } from './files.js';

test('previewAsset serves pages and their assets, and nothing else', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'page-'));
  for (const f of ['a.html', 'b.svg', 'c.css', 'secret.env', 'key.pem', 'x.py']) fs.writeFileSync(path.join(dir, f), 'x');
  assert.equal(previewAsset(dir, 'a.html').type, 'text/html; charset=utf-8');
  assert.equal(previewAsset('/nowhere', path.join(dir, 'b.svg')).type, 'image/svg+xml');
  assert.equal(previewAsset(dir, 'c.css').type, 'text/css; charset=utf-8');
  for (const f of ['secret.env', 'key.pem', 'x.py', 'missing.html']) assert.throws(() => previewAsset(dir, f));
});

test('the page CSP allows no network and keeps the sandbox', () => {
  assert.match(PAGE_CSP, /connect-src 'none'/);
  assert.match(PAGE_CSP, /sandbox allow-scripts$/);
  assert.doesNotMatch(PAGE_CSP, /allow-same-origin/);
});
