import fs from 'node:fs';
import path from 'node:path';
import { ConfigError, configFile, parseConfig, root, type FleetConfig } from './config.js';

/** The keys the Settings screen may change in fleet.config.json (dotted paths), each with its check. Anything else is refused,
 *  so a typo or a stray request cannot touch secrets (jira.apiToken, sql.credentials) or structure (roles, tunnels). */
const int = (min: number, max: number) => (v: unknown) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw new ConfigError(`must be a whole number from ${min} to ${max}`); return n; };
const bool = (v: unknown) => { if (typeof v !== 'boolean') throw new ConfigError('must be true or false'); return v; };
const pick = (...ok: string[]) => (v: unknown) => { if (typeof v !== 'string' || !ok.includes(v)) throw new ConfigError(`must be one of ${ok.join(', ')}`); return v; };
const text = (re: RegExp, what: string) => (v: unknown) => { const s = typeof v === 'string' ? v.trim() : ''; if (!re.test(s)) throw new ConfigError(what); return s; };

export const EDITABLE: Record<string, (v: unknown) => unknown> = {
  'dispatch.defaultModel': text(/^[\w.:\-[\]]{1,80}$/, 'must be a model alias or id, like opus or claude-opus-5-5'),
  'dispatch.permissionMode': pick('auto', 'default', 'acceptEdits', 'plan'),
  'dispatch.maxConcurrent': int(1, 32),
  'claudeInChrome': bool,
  'conversations.archiveAfterDays': int(0, 3650),
  'worktrees.branchPrefix': text(/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/, 'must be a branch name prefix like fleet or team/nikolas'),
  'worktrees.reapAfterHours': int(0, 8760),
  'prs.autoArchiveOnClose': bool,
};

export interface SettingsInfo { file: string; reposRoot: string; values: Record<string, unknown> }

const get = (o: any, dotted: string) => dotted.split('.').reduce((a, k) => a?.[k], o);

export const settingsOf = (config: FleetConfig): SettingsInfo => ({ file: configFile(), reposRoot: config.reposRoot, values: Object.fromEntries(Object.keys(EDITABLE).map(k => [k, get(config, k)])) });

/** Flattens {dispatch:{maxConcurrent:3}} into {'dispatch.maxConcurrent':3}. Only the keys in EDITABLE are leaves. */
function flatten(patch: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const walk = (o: any, prefix: string) => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw new ConfigError(`${prefix || 'body'} must be an object`);
    for (const [k, v] of Object.entries(o)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (key in EDITABLE) out[key] = v;
      else if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(EDITABLE).some(e => e.startsWith(`${key}.`))) walk(v, key);
      else throw new ConfigError(`${key} is not a setting that can be changed here`);
    }
  };
  walk(patch, '');
  return out;
}

/** Validates the patch, writes it into the config file (temp file then rename, so a crash never leaves half a file; keys it does not know stay as they were)
 *  and updates the running config in place for what is read at use time. Throws ConfigError with a readable message. */
export function patchSettings(config: FleetConfig, patch: unknown): SettingsInfo {
  const flat = flatten(patch);
  const file = configFile();
  let raw: any;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { throw new ConfigError(`${file} could not be read: ${(err as Error).message}`); }
  for (const [key, v] of Object.entries(flat)) {
    let value: unknown;
    try { value = EDITABLE[key](v); } catch (err) { throw new ConfigError(`${key} ${(err as Error).message}`); }
    const parts = key.split('.');
    let at = raw;
    for (const p of parts.slice(0, -1)) { if (!at[p] || typeof at[p] !== 'object') at[p] = {}; at = at[p]; }
    at[parts[parts.length - 1]] = value;
  }
  // The loader is the judge: the merged file must still build a config.
  const next = parseConfig(JSON.parse(JSON.stringify(raw)), file);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(raw, null, 2) + '\n');
  try { fs.renameSync(tmp, file); } catch (err) { try { fs.unlinkSync(tmp); } catch {} throw err; }
  Object.assign(config.dispatch, next.dispatch); Object.assign(config.conversations, next.conversations);
  Object.assign(config.worktrees, next.worktrees); Object.assign(config.prs, next.prs); config.claudeInChrome = next.claudeInChrome;
  return settingsOf(config);
}

/** What the page loaded from and what is on disk now, so it can offer a reload after `npm run ship`, and the shell's version to compare. */
export function buildInfo(startedAt: number) {
  const mtime = (f: string) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
  const version = (f: string) => { try { return String(JSON.parse(fs.readFileSync(f, 'utf8')).version || ''); } catch { return ''; } };
  const appVersion = version(path.join(root, 'package.json'));
  const webBuilt = mtime(path.join(root, 'dist', 'web', 'index.html'));
  return { id: `${appVersion}:${Math.round(webBuilt)}`, version: appVersion, webBuilt, startedAt, desktopVersion: version(path.join(root, 'desktop', 'package.json')) };
}
