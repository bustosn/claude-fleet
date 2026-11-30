import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { changes, fileDiff, parseDiff, parseStatusPaths, repoPath, validRef } from './chatGit.js';

test('parseDiff merges numstat and name-status, renames by their new path', () => {
  const numstat = '3\t1\tsrc/a.ts\0-\t-\timg.png\0' + '2\t0\t\0old/name.ts\0new/name.ts\0' + '0\t5\tgone.txt\0';
  const names = 'M\0src/a.ts\0A\0img.png\0R087\0old/name.ts\0new/name.ts\0D\0gone.txt\0';
  const files = parseDiff(numstat, names);
  assert.deepEqual(files.map(f => [f.path, f.status, f.add, f.del, f.binary, f.oldPath]), [
    ['src/a.ts', 'M', 3, 1, false, undefined], ['img.png', 'A', 0, 0, true, undefined], ['new/name.ts', 'R', 2, 0, false, 'old/name.ts'], ['gone.txt', 'D', 0, 5, false, undefined],
  ]);
});

test('parseStatusPaths names renamed files by their new path', () => {
  assert.deepEqual([...parseStatusPaths(' M a.ts\0R  new.ts\0old.ts\0?? x\0')], ['a.ts', 'new.ts', 'x']);
});

test('validRef refuses options and ranges', () => {
  assert.ok(validRef('origin/main')); assert.ok(validRef('fleet/feature-1'));
  assert.ok(!validRef('--output=x')); assert.ok(!validRef('a..b')); assert.ok(!validRef('a b'));
});

test('repoPath keeps paths inside the repo', () => {
  const top = path.resolve(os.tmpdir(), 'repo');
  assert.equal(repoPath(top, 'src/a.ts'), 'src/a.ts');
  assert.equal(repoPath(top, path.join(top, 'src', 'a.ts')), 'src/a.ts');
  assert.throws(() => repoPath(top, '../other/x'));
});

test('changes lists committed, uncommitted and untracked work against the recorded base', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-chatgit-'));
  const g = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', windowsHide: true });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'core.autocrlf', 'false');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\nthree\n');
  fs.writeFileSync(path.join(dir, 'b.txt'), 'keep\n');
  g('add', '.'); g('commit', '-qm', 'base');
  g('checkout', '-qb', 'fleet/x'); g('config', 'branch.fleet/x.fleetBase', 'main');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\nTWO\nthree\nfour\n');
  g('commit', '-qam', 'work');
  // Main moves on after the branch left it; that must not show as a change of the branch.
  g('checkout', '-q', 'main'); fs.writeFileSync(path.join(dir, 'm.txt'), 'main only\n'); g('add', '.'); g('commit', '-qm', 'main'); g('checkout', '-q', 'fleet/x');
  fs.writeFileSync(path.join(dir, 'b.txt'), 'keep\nmore\n');
  fs.writeFileSync(path.join(dir, 'new.txt'), 'x\ny\n');
  try {
    const c = await changes(dir);
    assert.equal(c.base, 'main'); assert.equal(c.branch, 'fleet/x');
    assert.deepEqual(c.files.map(f => [f.path, f.status, f.add, f.del, f.uncommitted]), [['a.txt', 'M', 2, 1, false], ['b.txt', 'M', 1, 0, true], ['new.txt', '?', 2, 0, true]]);
    const d = await fileDiff(dir, null, 'a.txt');
    assert.equal(d.oldText, 'one\ntwo\nthree\n'); assert.equal(d.newText, 'one\nTWO\nthree\nfour\n');
    const n = await fileDiff(dir, null, path.join(dir, 'new.txt'));
    assert.equal(n.status, '?'); assert.equal(n.oldText, '');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
