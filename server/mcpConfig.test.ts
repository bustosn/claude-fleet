import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listMcpConfig, putMcpConfig, removeMcpConfig } from './mcpConfig.js';

const setup = () => ({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-home-')), cwd: fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-proj-')) });
const key = (cwd: string) => cwd.replace(/\\/g, '/');

test('lists the three scopes and marks a shadowed name', () => {
  const { home, cwd } = setup();
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { a: { command: 'x' }, b: { type: 'http', url: 'https://b' } }, projects: { [key(cwd)]: { mcpServers: { a: { type: 'stdio', command: 'y', args: ['1'], env: {} } } } } }));
  fs.writeFileSync(path.join(cwd, '.mcp.json'), JSON.stringify({ mcpServers: { c: { type: 'sse', url: 'https://c' } } }));
  const l = listMcpConfig(cwd, home);
  assert.deepEqual(l.map(e => `${e.scope}:${e.name}:${e.type}`), ['local:a:stdio', 'project:c:sse', 'user:a:stdio', 'user:b:http']);
  assert.equal(l.find(e => e.scope === 'user' && e.name === 'a')!.shadowedBy, 'local');
});

test('add, edit and remove keep other keys and back the file up once', () => {
  const { home, cwd } = setup();
  const f = path.join(home, '.claude.json');
  fs.writeFileSync(f, JSON.stringify({ numStartups: 3, mcpServers: { a: { type: 'http', url: 'https://a', oauth: { clientId: 'q' } } }, projects: { other: { allowedTools: [] } } }, null, 2));
  putMcpConfig({ cwd, scope: 'user', name: 'a' }, { type: 'http', url: 'https://a2', headers: { X: '1' } }, { scope: 'user', name: 'a' }, home);
  putMcpConfig({ cwd, scope: 'local', name: 'l' }, { type: 'stdio', command: 'node', args: ['s.js'], env: { K: 'v' } }, undefined, home);
  putMcpConfig({ cwd, scope: 'project', name: 'p' }, { type: 'stdio', command: 'npx' }, undefined, home);
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.equal(j.numStartups, 3); assert.deepEqual(j.projects.other, { allowedTools: [] });
  assert.deepEqual(j.mcpServers.a, { type: 'http', url: 'https://a2', headers: { X: '1' }, oauth: { clientId: 'q' } });
  assert.deepEqual(j.projects[key(cwd)].mcpServers.l, { type: 'stdio', command: 'node', args: ['s.js'], env: { K: 'v' } });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(cwd, '.mcp.json'), 'utf8')), { mcpServers: { p: { type: 'stdio', command: 'npx', args: [], env: {} } } });
  assert.equal(fs.readdirSync(home).filter(n => n.includes('fleet-backup')).length, 1);
  removeMcpConfig({ cwd, scope: 'local', name: 'l' }, home);
  assert.ok(!listMcpConfig(cwd, home).some(e => e.name === 'l'));
});

test('refuses duplicates, bad input and unparseable files', () => {
  const { home, cwd } = setup();
  putMcpConfig({ cwd, scope: 'user', name: 'a' }, { type: 'stdio', command: 'x' }, undefined, home);
  assert.throws(() => putMcpConfig({ cwd, scope: 'user', name: 'a' }, { type: 'stdio', command: 'x' }, undefined, home), /already exists/);
  assert.throws(() => putMcpConfig({ cwd, scope: 'user', name: 'b c' }, { type: 'stdio', command: 'x' }, undefined, home), /name/);
  assert.throws(() => putMcpConfig({ cwd, scope: 'user', name: 'b' }, { type: 'http', url: 'ftp://x' }, undefined, home), /http/);
  fs.writeFileSync(path.join(cwd, '.mcp.json'), '{ nope');
  assert.throws(() => putMcpConfig({ cwd, scope: 'project', name: 'b' }, { type: 'stdio', command: 'x' }, undefined, home), /not valid JSON/);
  assert.equal(fs.readFileSync(path.join(cwd, '.mcp.json'), 'utf8'), '{ nope');
});
