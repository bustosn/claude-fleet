import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseConfig } from './config.js';
import { patchSettings, settingsOf } from './settings.js';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-settings-'));
  const file = path.join(dir, 'fleet.config.json');
  fs.writeFileSync(file, JSON.stringify({ reposRoot: dir, secret: { keep: 1 }, dispatch: { maxConcurrent: 2 } }, null, 2));
  process.env.FLEET_CONFIG = file;
  return { dir, file, config: parseConfig(JSON.parse(fs.readFileSync(file, 'utf8')), file) };
}

test('patch writes the file, keeps unknown keys and updates the live config', () => {
  const { file, config } = setup();
  const out = patchSettings(config, { dispatch: { maxConcurrent: 5 }, worktrees: { branchPrefix: 'team/nik' }, prs: { autoArchiveOnClose: true } });
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.dispatch.maxConcurrent, 5);
  assert.deepEqual(saved.secret, { keep: 1 });
  assert.equal(saved.worktrees.branchPrefix, 'team/nik');
  assert.equal(config.dispatch.maxConcurrent, 5);
  assert.equal(out.values['prs.autoArchiveOnClose'], true);
  assert.equal(fs.readdirSync(path.dirname(file)).some(f => f.endsWith('.tmp')), false);
});

test('patch refuses unknown keys and bad values without touching the file', () => {
  const { file, config } = setup();
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => patchSettings(config, { jira: { apiToken: 'x' } }), /not a setting/);
  assert.throws(() => patchSettings(config, { dispatch: { maxConcurrent: 0 } }), /maxConcurrent/);
  assert.throws(() => patchSettings(config, { dispatch: { permissionMode: 'yolo' } }), /one of/);
  assert.throws(() => patchSettings(config, { worktrees: { branchPrefix: 'a b' } }), /prefix/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal(settingsOf(config).values['dispatch.maxConcurrent'], 2);
});
