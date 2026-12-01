import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import type { PrCheck, PrInfo, PrStatus } from '../shared/types.js';
import { normPath } from './util.js';

// The GitHub pull request for a chat's branch, through the gh CLI run in the chat's folder. Answers are kept a minute per folder,
// so the header chip of every open chat polling does not turn into a gh call each. No gh, or gh not signed in, is an answer too.

const FIELDS = 'number,url,title,state,isDraft,statusCheckRollup,reviewDecision,mergeStateStatus,headRefName,baseRefName,autoMergeRequest';
const FRESH_MS = 60000;

type Out = { code: number; out: string; err: string; missing: boolean };
const gh = (cwd: string, args: string[], timeout = 30000) => new Promise<Out>(resolve => {
  execFile('gh', args, { cwd, encoding: 'utf8', windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1' } },
    (e, out, err) => resolve({ code: e ? (typeof (e as any).code === 'number' ? (e as any).code : 1) : 0, out: String(out || ''), err: String(err || ''), missing: (e as any)?.code === 'ENOENT' }));
});

/** One entry of statusCheckRollup (a CheckRun or a commit StatusContext) as pass, fail, pending, skipped or neutral. */
export function checkOf(c: any): PrCheck {
  if (c?.__typename === 'StatusContext' || ('context' in (c || {}) && !('conclusion' in (c || {})))) {
    const s = String(c.state || '').toUpperCase();
    return { name: String(c.context || 'status'), state: s === 'SUCCESS' ? 'pass' : s === 'FAILURE' || s === 'ERROR' ? 'fail' : 'pending', url: c.targetUrl || null };
  }
  const status = String(c?.status || '').toUpperCase(), con = String(c?.conclusion || '').toUpperCase();
  const state: PrCheck['state'] = status && status !== 'COMPLETED' ? 'pending'
    : con === 'SUCCESS' ? 'pass' : con === 'SKIPPED' ? 'skipped' : con === 'NEUTRAL' ? 'neutral'
    : ['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE'].includes(con) ? 'fail' : 'pending';
  return { name: String(c?.name || 'check'), workflow: c?.workflowName || undefined, state, url: c?.detailsUrl || null };
}

/** The overall CI state: any failure fails, else anything still running is pending, else pass (none without checks). */
export function rollup(checks: PrCheck[]): PrInfo['ci'] {
  if (!checks.length) return 'none';
  if (checks.some(c => c.state === 'fail')) return 'fail';
  if (checks.some(c => c.state === 'pending')) return 'pending';
  return 'pass';
}

export function parsePr(json: string): PrInfo {
  const r = JSON.parse(json);
  const checks = (Array.isArray(r.statusCheckRollup) ? r.statusCheckRollup : []).map(checkOf);
  return {
    number: Number(r.number), url: String(r.url || ''), title: String(r.title || ''), state: r.state === 'MERGED' || r.state === 'CLOSED' ? r.state : 'OPEN',
    isDraft: !!r.isDraft, reviewDecision: r.reviewDecision || null, mergeStateStatus: r.mergeStateStatus || null, autoMerge: !!r.autoMergeRequest,
    headRefName: String(r.headRefName || ''), baseRefName: String(r.baseRefName || ''), checks, ci: rollup(checks), unresolved: null,
  };
}

/** Why gh could not answer, in a line the pane can show; null when the answer is just "no PR for this branch". */
export function ghProblem(err: string): string | null {
  if (/no (open )?pull requests? found|could not determine current branch|not on any branch/i.test(err)) return null;
  if (/gh auth login|not logged in|authentication|HTTP 401/i.test(err)) return 'gh is not signed in. Run `gh auth login` in a terminal.';
  if (/not a git repository/i.test(err)) return 'Not a git checkout.';
  if (/none of the git remotes|no git remotes|not a github/i.test(err)) return 'This repo has no GitHub remote.';
  return err.trim().split('\n').pop()?.slice(0, 200) || 'gh failed.';
}

const UNRESOLVED = 'query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){reviewThreads(first:100){nodes{isResolved}}}}}';

/** Conversations in `cwd` that auto-archive may archive now: not archived, not pinned, and not running a turn or background work. */
export function archivable(conversations: { sessionId: string; cwd: string | null; archived: boolean; pinned: boolean; running: unknown; chat: { status: string; background: number } | null }[], cwd: string): string[] {
  const k = normPath(cwd);
  return conversations.filter(c => c.sessionId && c.cwd && normPath(c.cwd) === k && !c.archived && !c.pinned && !c.running && !(c.chat && (c.chat.status === 'running' || c.chat.status === 'needs-you' || c.chat.background > 0))).map(c => c.sessionId);
}

/** Emits `closed` (cwd, pr) when a folder's PR, last seen open, is seen merged or closed. The last state seen per folder is kept on disk, so a restart in between still counts. */
export class PrWatcher extends EventEmitter {
  private cache = new Map<string, { at: number; status: PrStatus }>();
  private flights = new Map<string, Promise<PrStatus>>();
  private seen: Record<string, { number: number; state: PrInfo['state'] }> = {};
  private file: string | null = null;

  persistTo(file: string) {
    this.file = file;
    try { this.seen = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch {}
  }
  private observe(cwd: string, status: PrStatus) {
    const pr = status.pr; if (!pr) return;
    const k = normPath(cwd), prev = this.seen[k];
    if (prev?.number === pr.number && prev.state === pr.state) return;
    this.seen[k] = { number: pr.number, state: pr.state };
    if (this.file) try { fs.writeFileSync(this.file, JSON.stringify(this.seen, null, 1)); } catch {}
    if (prev?.number === pr.number && prev.state === 'OPEN' && pr.state !== 'OPEN') this.emit('closed', cwd, pr);
  }

  /** The PR for the folder's current branch; cached for a minute unless `force`. */
  get(cwd: string, force = false): Promise<PrStatus> {
    const k = normPath(cwd), hit = this.cache.get(k);
    if (!force && hit && Date.now() - hit.at < FRESH_MS) return Promise.resolve(hit.status);
    const busy = this.flights.get(k); if (busy) return busy;
    const p = this.fetch(cwd).then(status => { this.cache.set(k, { at: Date.now(), status }); this.observe(cwd, status); this.emit('status', cwd, status); return status; }).finally(() => this.flights.delete(k));
    this.flights.set(k, p);
    return p;
  }

  private async fetch(cwd: string): Promise<PrStatus> {
    const now = Date.now();
    const branchOut = await new Promise<string>(res => execFile('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd, windowsHide: true, encoding: 'utf8' }, (_e, out) => res(String(out || '').trim())));
    const r = await gh(cwd, ['pr', 'view', '--json', FIELDS]);
    if (r.missing) return { available: false, reason: 'The GitHub CLI (gh) is not installed.', branch: branchOut || null, pr: null, checkedAt: now };
    if (r.code !== 0) {
      const problem = ghProblem(r.err || r.out);
      return { available: !problem, ...(problem ? { reason: problem } : {}), branch: branchOut || null, pr: null, checkedAt: now };
    }
    let pr: PrInfo;
    try { pr = parsePr(r.out); } catch { return { available: false, reason: 'gh gave an answer Fleet could not read.', branch: branchOut || null, pr: null, checkedAt: now }; }
    // An old PR of a branch name reused for new work is not this branch's PR.
    if (pr.state !== 'OPEN' && branchOut && pr.headRefName && pr.headRefName !== branchOut) return { available: true, branch: branchOut, pr: null, checkedAt: now };
    if (pr.state === 'OPEN') pr.unresolved = await this.unresolved(cwd, pr.url);
    return { available: true, branch: branchOut || pr.headRefName || null, pr, checkedAt: now };
  }

  /** Review threads nobody resolved yet; null when GitHub would not say. */
  private async unresolved(cwd: string, url: string): Promise<number | null> {
    const m = /^https?:\/\/([^/]+)\/([^/]+)\/([^/]+)\/pull\/(\d+)/.exec(url); if (!m) return null;
    const args = ['api', 'graphql', ...(m[1] !== 'github.com' ? ['--hostname', m[1]] : []), '-f', `query=${UNRESOLVED}`, '-F', `o=${m[2]}`, '-F', `r=${m[3]}`, '-F', `n=${m[4]}`];
    const r = await gh(cwd, args);
    if (r.code !== 0) return null;
    try { const nodes = JSON.parse(r.out).data.repository.pullRequest.reviewThreads.nodes as { isResolved: boolean }[]; return nodes.filter(n => !n.isResolved).length; } catch { return null; }
  }

  /** `gh pr merge --auto`: GitHub merges once the required checks and reviews pass. */
  async mergeWhenReady(cwd: string, method: 'merge' | 'squash' | 'rebase'): Promise<PrStatus> {
    const cur = await this.get(cwd, true);
    if (!cur.pr || cur.pr.state !== 'OPEN') throw new Error('This branch has no open pull request.');
    const r = await gh(cwd, ['pr', 'merge', String(cur.pr.number), '--auto', `--${method}`], 60000);
    if (r.missing) throw new Error('The GitHub CLI (gh) is not installed.');
    if (r.code !== 0) throw new Error((r.err || r.out).trim().split('\n').pop() || 'gh pr merge failed.');
    return this.get(cwd, true);
  }
}
