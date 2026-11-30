import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type { ChangedFile, ChatChanges, ChangeDiff } from '../shared/types.js';

// What a chat changed: every file that differs between its checkout (uncommitted work included) and the point where its branch
// left the base branch. The base is the one Fleet recorded when it made the worktree, else the remote's default branch.

const git = (cwd: string, args: string[], opts: { maxBuffer?: number; timeout?: number } = {}) => new Promise<{ code: number; out: string; err: string }>(resolve => {
  execFile('git', ['-c', 'core.quotepath=off', ...args], { cwd, encoding: 'utf8', windowsHide: true, timeout: opts.timeout || 20000, maxBuffer: opts.maxBuffer || 32 * 1024 * 1024 },
    (e, out, err) => resolve({ code: e ? (typeof (e as any).code === 'number' ? (e as any).code : 1) : 0, out: String(out || ''), err: String(err || '') }));
});
const ok = async (cwd: string, args: string[]) => { const r = await git(cwd, args); return r.code === 0 ? r.out.trim() : null; };

/** A ref the person may pick to compare against. Anything else could be read by git as an option. */
export const validRef = (ref: string) => /^[\w./@^~-]{1,200}$/.test(ref) && !ref.startsWith('-') && !ref.includes('..');

/** The base Fleet recorded for a branch it made (`git config branch.<b>.fleetBase`), else origin's default branch, else main/master. */
export async function defaultBase(top: string, branch: string | null): Promise<string | null> {
  if (branch) { const own = await ok(top, ['config', '--get', `branch.${branch}.fleetBase`]); if (own) return own; }
  const head = await ok(top, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  if (head) return head;
  for (const r of ['origin/main', 'origin/master', 'main', 'master']) if (await ok(top, ['rev-parse', '--verify', '--quiet', `${r}^{commit}`])) return r;
  return null;
}

/** `git diff --numstat -z` and `--name-status -z` merged into one list. Renames carry the old path. */
export function parseDiff(numstat: string, nameStatus: string): ChangedFile[] {
  const files = new Map<string, ChangedFile>();
  const ns = nameStatus.split('\0');
  for (let i = 0; i < ns.length; i++) {
    const code = ns[i]; if (!code) continue;
    const kind = code[0];
    if (kind === 'R' || kind === 'C') { const oldPath = ns[++i], p = ns[++i]; if (p) files.set(p, { path: p, oldPath, status: kind, add: 0, del: 0, binary: false, uncommitted: false }); }
    else { const p = ns[++i]; if (p) files.set(p, { path: p, status: kind as ChangedFile['status'], add: 0, del: 0, binary: false, uncommitted: false }); }
  }
  // numstat -z: "add\tdel\tpath\0", or for a rename "add\tdel\t\0old\0new\0".
  const nt = numstat.split('\0');
  for (let i = 0; i < nt.length; i++) {
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(nt[i]); if (!m) continue;
    let p = m[3];
    if (!p) { i++; p = nt[++i]; }
    const f = files.get(p); if (!f) continue;
    f.binary = m[1] === '-'; f.add = f.binary ? 0 : Number(m[1]); f.del = f.binary ? 0 : Number(m[2]);
  }
  return [...files.values()];
}

/** Paths in `git status --porcelain -z` output, renames by their new name. */
export function parseStatusPaths(out: string): Set<string> {
  const set = new Set<string>(), t = out.split('\0');
  for (let i = 0; i < t.length; i++) {
    if (t[i].length < 4) continue;
    set.add(t[i].slice(3));
    if (t[i][0] === 'R' || t[i][0] === 'C') i++;
  }
  return set;
}

const countLines = (abs: string) => {
  try {
    const st = fs.statSync(abs); if (!st.isFile() || st.size > 4 * 1024 * 1024) return { lines: 0, binary: true };
    const buf = fs.readFileSync(abs);
    if (buf.subarray(0, 8000).includes(0)) return { lines: 0, binary: true };
    const s = buf.toString('utf8');
    return { lines: s ? s.split('\n').length - (s.endsWith('\n') ? 1 : 0) : 0, binary: false };
  } catch { return { lines: 0, binary: true }; }
};

/** The repo's branches to offer under "Compare against": remote ones first, newest first. */
async function branches(top: string): Promise<string[]> {
  const out = await ok(top, ['for-each-ref', '--sort=-committerdate', '--count=60', '--format=%(refname:short)', 'refs/remotes', 'refs/heads']);
  return (out || '').split('\n').map(s => s.trim()).filter(s => s && !/\/HEAD$/.test(s) && s !== 'origin');
}

export async function changes(cwd: string, against?: string | null): Promise<ChatChanges> {
  const top = await ok(cwd, ['rev-parse', '--show-toplevel']);
  if (!top) return { top: null, branch: null, base: null, mergeBase: null, branches: [], files: [], error: 'Not a git checkout.' };
  const branch = await ok(top, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  const base = against && validRef(against) ? against : await defaultBase(top, branch);
  const list = await branches(top);
  // No base at all (a repo without a remote or main): uncommitted changes only.
  const mergeBase = base ? await ok(top, ['merge-base', base, 'HEAD']) : null;
  const from = mergeBase || (await ok(top, ['rev-parse', '--verify', '--quiet', 'HEAD'])) || null;
  const error = base && !mergeBase ? `${base} has nothing in common with this branch; showing uncommitted changes only.` : undefined;
  let files: ChangedFile[] = [];
  if (from) {
    const [num, names] = await Promise.all([git(top, ['diff', '--numstat', '-z', '-M', from]), git(top, ['diff', '--name-status', '-z', '-M', from])]);
    files = parseDiff(num.out, names.out);
  }
  const [status, untracked] = await Promise.all([git(top, ['status', '--porcelain=v1', '-z', '--untracked-files=no']), git(top, ['ls-files', '--others', '--exclude-standard', '-z'])]);
  const dirty = parseStatusPaths(status.out);
  for (const f of files) f.uncommitted = dirty.has(f.path);
  for (const p of untracked.out.split('\0').filter(Boolean).slice(0, 500)) {
    const c = countLines(path.join(top, p));
    files.push({ path: p, status: '?', add: c.lines, del: 0, binary: c.binary, uncommitted: true });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { top: top.replace(/\\/g, '/'), branch, base, mergeBase, branches: list, files, ...(error ? { error } : {}) };
}

const MAX_TEXT = 2 * 1024 * 1024;

/** Both sides of one file: as it was at the merge base (or HEAD), and as it is on disk now. */
export async function fileDiff(cwd: string, against: string | null, rel: string): Promise<ChangeDiff> {
  const top = await ok(cwd, ['rev-parse', '--show-toplevel']);
  if (!top) throw new Error('Not a git checkout.');
  const p = repoPath(top, rel);
  const all = await changes(cwd, against);
  const f = all.files.find(x => x.path === p);
  const from = all.mergeBase || 'HEAD';
  const oldPath = f?.oldPath || p;
  const old = f?.status === 'A' || f?.status === '?' ? null : await git(top, ['show', `${from}:${oldPath}`], { maxBuffer: MAX_TEXT * 2 });
  const abs = path.join(top, p);
  let newText = '', tooLarge = false, binary = !!f?.binary;
  if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
    if (fs.statSync(abs).size > MAX_TEXT) tooLarge = true;
    else { const buf = fs.readFileSync(abs); if (buf.subarray(0, 8000).includes(0)) binary = true; else newText = buf.toString('utf8'); }
  }
  const oldText = old && old.code === 0 ? old.out : '';
  if (oldText.length > MAX_TEXT) tooLarge = true;
  return { path: p, oldPath: f?.oldPath, status: f?.status || null, base: all.base, oldText: binary || tooLarge ? '' : oldText.replace(/\r\n/g, '\n'), newText: binary || tooLarge ? '' : newText.replace(/\r\n/g, '\n'), binary, tooLarge };
}

/** A path as the list or a tool call named it (relative to the repo top, or absolute) made relative to the top. Refuses anything outside the repo. */
export function repoPath(top: string, rel: string): string {
  const abs = real(path.resolve(top, rel));
  const r = path.relative(real(top), abs).replace(/\\/g, '/');
  if (!r || r.startsWith('../') || r === '..' || path.isAbsolute(r)) throw new Error('That file is outside this repo.');
  return r;
}

/** The path with short (8.3) names and symlinks resolved, so it compares with what git prints. A file that is gone resolves through its folder. */
function real(p: string): string {
  try { return fs.realpathSync.native(p); } catch {}
  const up = path.dirname(p);
  return up === p ? p : path.join(real(up), path.basename(p));
}
