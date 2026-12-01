import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { McpConfigEntry, McpScope, McpServerConfig } from '../shared/types.js';

// The files `claude mcp add` writes: user scope is `mcpServers` in ~/.claude.json, local scope is `projects[<folder>].mcpServers` in the same file,
// project scope is `mcpServers` in <folder>/.mcp.json. Everything else in those files is kept as it is.

export const SCOPES: McpScope[] = ['user', 'project', 'local'];
const RANK: Record<McpScope, number> = { user: 0, project: 1, local: 2 };
const NAME = /^[\w.-]{1,64}$/;
const backedUp = new Set<string>();

type Json = Record<string, any>;
interface Doc { file: string; data: Json; text: string; exists: boolean }

const norm = (p: string) => path.resolve(p).replace(/\\/g, '/').replace(/\/+$/, '');
const same = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
const fileFor = (scope: McpScope, cwd: string, home: string) => scope === 'project' ? path.join(cwd, '.mcp.json') : path.join(home, '.claude.json');

function readDoc(file: string): Doc {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch (e: any) { if (e.code !== 'ENOENT') throw e; return { file, data: {}, text: '', exists: false }; }
  if (!text.trim()) return { file, data: {}, text, exists: true };
  let data: unknown;
  try { data = JSON.parse(text.replace(/^﻿/, '')); } catch (e) { throw new Error(`${file} is not valid JSON, so Fleet will not change it: ${(e as Error).message}`); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${file} does not hold a JSON object`);
  return { file, data: data as Json, text, exists: true };
}

/** The server table for a scope inside a parsed file, or null when there is none. `create` makes it (and the local scope's project entry). */
function table(doc: Doc, scope: McpScope, cwd: string, create: boolean): Json | null {
  let holder = doc.data;
  if (scope === 'local') {
    if (!holder.projects || typeof holder.projects !== 'object') { if (!create) return null; holder.projects = {}; }
    const want = norm(cwd);
    let key = Object.keys(holder.projects).find(k => same(norm(k), want));
    if (!key) { if (!create) return null; key = want; holder.projects[key] = {}; }
    holder = holder.projects[key];
    if (!holder || typeof holder !== 'object') return null;
  }
  if (!holder.mcpServers || typeof holder.mcpServers !== 'object' || Array.isArray(holder.mcpServers)) { if (!create) return null; holder.mcpServers = {}; }
  return holder.mcpServers;
}

function toEntry(name: string, scope: McpScope, file: string, raw: any): McpConfigEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const type = raw.type === 'http' || raw.type === 'sse' ? raw.type : raw.url && !raw.command ? 'http' : 'stdio';
  const strs = (o: any) => o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)])) : undefined;
  return {
    name, scope, file, type, shadowedBy: null,
    ...(type === 'stdio' ? { command: String(raw.command || ''), args: Array.isArray(raw.args) ? raw.args.map(String) : [], env: strs(raw.env) || {} } : { url: String(raw.url || ''), headers: strs(raw.headers) || {} }),
  };
}

/** Every server the three scopes define for a folder, each with where it came from. */
export function listMcpConfig(cwd: string, home = os.homedir()): McpConfigEntry[] {
  const out: McpConfigEntry[] = [];
  const docs = new Map<string, Doc>();
  for (const scope of SCOPES) {
    const file = fileFor(scope, cwd, home);
    let doc = docs.get(file);
    if (!doc) { try { doc = readDoc(file); } catch { doc = { file, data: {}, text: '', exists: false }; } docs.set(file, doc); }
    for (const [name, raw] of Object.entries(table(doc, scope, cwd, false) || {})) { const e = toEntry(name, scope, file, raw); if (e) out.push(e); }
  }
  for (const e of out) e.shadowedBy = out.filter(o => o.name === e.name && RANK[o.scope] > RANK[e.scope]).sort((a, b) => RANK[b.scope] - RANK[a.scope])[0]?.scope ?? null;
  return out.sort((a, b) => RANK[b.scope] - RANK[a.scope] || a.name.localeCompare(b.name));
}

/** Checks a form's server and returns it in the shape `claude mcp add` writes. Throws a readable message. */
export function cleanConfig(c: any): McpServerConfig {
  const type = c?.type;
  if (type !== 'stdio' && type !== 'http' && type !== 'sse') throw new Error('type must be stdio, http or sse');
  const pairs = (o: any, what: string) => {
    const r: Record<string, string> = {};
    for (const [k, v] of Object.entries(o && typeof o === 'object' ? o : {})) {
      const key = k.trim(); if (!key) continue;
      if (/[\r\n]/.test(key) || (what === 'env' && key.includes('='))) throw new Error(`bad ${what} name: ${key}`);
      r[key] = String(v ?? '');
    }
    return r;
  };
  if (type === 'stdio') {
    const command = String(c.command || '').trim();
    if (!command) throw new Error('a stdio server needs a command');
    return { type, command, args: (Array.isArray(c.args) ? c.args : []).map(String), env: pairs(c.env, 'env') };
  }
  const url = String(c.url || '').trim();
  let u: URL; try { u = new URL(url); } catch { throw new Error('url is not a valid URL'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('url must start with http:// or https://');
  const headers = pairs(c.headers, 'header');
  return { type, url, ...(Object.keys(headers).length ? { headers } : {}) };
}

/** Writes through a temp file so a crash cannot leave half a ~/.claude.json, after copying the original aside once per run. */
function save(doc: Doc) {
  if (doc.exists && !backedUp.has(doc.file)) {
    fs.copyFileSync(doc.file, `${doc.file}.fleet-backup-${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}`);
    backedUp.add(doc.file);
  }
  const body = JSON.stringify(doc.data, null, 2) + (!doc.exists || /\n$/.test(doc.text) ? '\n' : '');
  const tmp = `${doc.file}.fleet-${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, body); fs.renameSync(tmp, doc.file); }
  catch { try { fs.rmSync(tmp, { force: true }); } catch {} fs.writeFileSync(doc.file, body); }
}

export interface McpTarget { cwd: string; scope: McpScope; name: string }

/** Adds a server, or with `from` replaces that one (a rename or a move to another scope removes the old entry). Keys the form does not know (oauth, headersHelper) survive an edit. */
export function putMcpConfig(t: McpTarget, config: unknown, from?: { scope: McpScope; name: string }, home = os.homedir()): McpConfigEntry[] {
  if (!NAME.test(t.name)) throw new Error('name may use letters, digits, dot, dash and underscore (up to 64)');
  if (!SCOPES.includes(t.scope)) throw new Error(`unknown scope: ${t.scope}`);
  const clean = cleanConfig(config);
  const docs = new Map<string, Doc>();
  const doc = (scope: McpScope) => { const f = fileFor(scope, t.cwd, home); let d = docs.get(f); if (!d) { d = readDoc(f); docs.set(f, d); } return d; };
  const tab = table(doc(t.scope), t.scope, t.cwd, true)!;
  const moved = !from || from.scope !== t.scope || from.name !== t.name;
  if (moved && tab[t.name]) throw new Error(`${t.name} already exists in ${t.scope} scope`);
  const oldTab = from ? table(doc(from.scope), from.scope, t.cwd, false) : null;
  const old = from ? oldTab?.[from.name] : undefined;
  if (from && !old) throw new Error(`${from.name} is not in ${from.scope} scope any more`);
  const keep = old && typeof old === 'object' ? Object.fromEntries(Object.entries(old).filter(([k]) => !['type', 'command', 'args', 'env', 'url', 'headers'].includes(k))) : {};
  if (from && moved) delete oldTab![from.name];
  tab[t.name] = { ...clean, ...keep };
  for (const d of docs.values()) save(d);
  return listMcpConfig(t.cwd, home);
}

export function removeMcpConfig(t: McpTarget, home = os.homedir()): McpConfigEntry[] {
  const d = readDoc(fileFor(t.scope, t.cwd, home)), tab = table(d, t.scope, t.cwd, false);
  if (!tab || !(t.name in tab)) throw new Error(`${t.name} is not in ${t.scope} scope`);
  delete tab[t.name];
  save(d);
  return listMcpConfig(t.cwd, home);
}

/** The shape the SDK's setMcpServers takes. */
export const sdkConfig = (c: McpServerConfig) => c.type === 'stdio' ? { type: 'stdio' as const, command: c.command!, args: c.args, env: c.env } : { type: c.type, url: c.url!, headers: c.headers };
