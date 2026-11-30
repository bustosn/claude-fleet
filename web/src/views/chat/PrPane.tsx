import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ExternalLink, GitMerge, GitPullRequest, RefreshCw, Wrench } from 'lucide-react';
import { api, type PrCheck, type PrInfo, type PrStatus } from '../../lib/api';
import { actions } from '../../lib/store';
import { registerPane, type PaneContext } from './Panes';

// The chat branch's pull request: a chip in the chat header (number, state, CI dot) and a pane with the checks, the review state,
// and buttons that hand the work to Claude (fix the checks, open the PR) or turn on auto-merge. Polled every minute while a chat shows it.

type Entry = { status: PrStatus | null; error: string | null; loading: boolean };
const cache = new Map<string, Entry>();
const watchers = new Map<string, { n: number; timer: ReturnType<typeof setInterval> }>();
let version = 0;
const listeners = new Set<() => void>();
const bump = () => { version++; for (const l of listeners) l(); };
const POLL_MS = 60000;

function load(chatId: string, force = false) {
  const cur = cache.get(chatId);
  if (cur?.loading) return;
  cache.set(chatId, { status: cur?.status || null, error: null, loading: true }); bump();
  api.pr(chatId, force).then(status => cache.set(chatId, { status, error: null, loading: false }), err => cache.set(chatId, { status: cur?.status || null, error: err.message, loading: false })).finally(bump);
}

/** The chat's PR, fetched now and every minute while some part of the page shows it and the window is visible. */
function usePr(chatId: string, idle: boolean): Entry & { refresh: () => void } {
  useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l); }, () => version);
  useEffect(() => {
    let w = watchers.get(chatId);
    if (!w) {
      const tick = () => { if (document.visibilityState === 'visible') load(chatId); };
      w = { n: 0, timer: setInterval(tick, POLL_MS) };
      watchers.set(chatId, w);
      const at = cache.get(chatId)?.status?.checkedAt || 0;
      if (Date.now() - at > POLL_MS - 5000) load(chatId);
    }
    w.n++;
    return () => { const x = watchers.get(chatId); if (x && --x.n <= 0) { clearInterval(x.timer); watchers.delete(chatId); } };
  }, [chatId]);
  // A turn may have pushed or opened the PR.
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } if (idle) load(chatId); }, [chatId, idle]);
  return { ...(cache.get(chatId) || { status: null, error: null, loading: true }), refresh: () => load(chatId, true) };
}

const ciLabel: Record<PrInfo['ci'], string> = { pass: 'checks passed', fail: 'checks failing', pending: 'checks running', none: 'no checks' };
const stateLabel = (pr: PrInfo) => pr.state === 'OPEN' ? (pr.isDraft ? 'draft' : 'open') : pr.state.toLowerCase();
const stateCls = (pr: PrInfo) => pr.state === 'MERGED' ? 'pr-merged' : pr.state === 'CLOSED' ? 'text-crit' : pr.isDraft ? 'text-fg-faint' : 'text-good';
const review: Record<string, { label: string; cls: string }> = {
  APPROVED: { label: 'Approved', cls: 'text-good' }, CHANGES_REQUESTED: { label: 'Changes requested', cls: 'text-crit' }, REVIEW_REQUIRED: { label: 'Review required', cls: 'text-warn' },
};
const ORDER: PrCheck['state'][] = ['fail', 'pending', 'pass', 'neutral', 'skipped'];

function CiDot({ ci }: { ci: PrInfo['ci'] | PrCheck['state'] }) {
  return <span className={`pr-dot ${ci}`} aria-hidden="true" />;
}

function PrChip({ ctx, open, toggle }: { ctx: PaneContext; open: boolean; toggle: () => void }) {
  const { status } = usePr(ctx.chatId, ctx.status !== 'running');
  const pr = status?.pr;
  if (!pr) return <button className={`iconbtn pane-btn ${open ? 'on' : ''}`} onClick={toggle} aria-pressed={open} title="Pull request (Alt+P)" aria-label="Pull request"><GitPullRequest size={15} aria-hidden="true" /></button>;
  return (
    <button className={`pr-chip ${open ? 'on' : ''}`} onClick={toggle} aria-pressed={open} title={`#${pr.number} ${pr.title}\n${stateLabel(pr)} · ${ciLabel[pr.ci]} (Alt+P)`}>
      <GitPullRequest size={13} className={stateCls(pr)} aria-hidden="true" />
      <span className="num">#{pr.number}</span>
      <span className={stateCls(pr)}>{stateLabel(pr)}</span>
      {pr.state === 'OPEN' && pr.ci !== 'none' && <CiDot ci={pr.ci} />}
    </button>
  );
}

const fixPrompt = (pr: PrInfo) => `The pull request for this branch (#${pr.number}, ${pr.url}) has failing checks:\n${pr.checks.filter(c => c.state === 'fail').map(c => `- ${c.workflow ? `${c.workflow} / ` : ''}${c.name}${c.url ? `: ${c.url}` : ''}`).join('\n')}\n\n` +
  `Find out why each one fails (\`gh pr checks ${pr.number}\`, \`gh run view <run id> --log-failed\`), fix the causes here, run the relevant tests, then commit and push the fixes to this branch.`;
const createPrompt = (branch: string | null) => `Open a pull request for this branch${branch ? ` (\`${branch}\`)` : ''}. Follow this repo's conventions: its PR template if there is one ` +
  '(.github/pull_request_template.md or .github/PULL_REQUEST_TEMPLATE/), the title and description style of recently merged PRs (`gh pr list --state merged --limit 5`), ' +
  'and CLAUDE.md or contributing notes for the base branch to target. Commit anything that belongs in it and is not committed yet, push the branch, create the PR with gh, and give me its link.';

function PrPane({ ctx }: { ctx: PaneContext }) {
  const { status, error, loading, refresh } = usePr(ctx.chatId, ctx.status !== 'running');
  const dlg = useRef<HTMLDialogElement>(null);
  const [method, setMethod] = useState<'merge' | 'squash' | 'rebase'>('merge');
  const [busy, setBusy] = useState(false);
  const ended = ctx.status === 'ended';
  const send = async (text: string, what: string) => {
    try { await api.send(ctx.chatId, text); actions.toast(`Asked Claude to ${what}`); } catch (e: any) { actions.toast(e.message, 'error'); }
  };
  const merge = async () => {
    setBusy(true);
    try { await api.prMerge(ctx.chatId, method); dlg.current?.close(); actions.toast('Auto-merge is on; GitHub merges once checks and reviews pass'); refresh(); }
    catch (e: any) { actions.toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const head = (
    <div className="flex items-center gap-2 border-b border-line px-3 py-1.5 text-[11px] text-fg-faint">
      <span className="min-w-0 flex-1 truncate">{status?.branch ? <>Branch <span className="mono">{status.branch}</span></> : ''}{status ? ` · checked ${new Date(status.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</span>
      <button className="iconbtn h-6 w-6" onClick={refresh} title="Check again" aria-label="Check again"><RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" /></button>
    </div>
  );
  if (!status) return <>{head}<div className="p-3 text-[12px] text-fg-faint">{error || 'Asking GitHub…'}</div></>;
  if (!status.available) return <>{head}<div className="p-3 text-[12px] text-fg-muted">{status.reason}</div></>;
  const pr = status.pr;
  if (!pr) return (
    <>{head}
      <div className="grid gap-3 p-3 text-[12px]">
        <div className="text-fg-muted">No pull request for {status.branch ? <span className="mono">{status.branch}</span> : 'this branch'} yet.</div>
        <button className="btn sm primary justify-self-start" disabled={ended || ctx.status === 'running'} onClick={() => send(createPrompt(status.branch), 'open a pull request')}
          title="Claude pushes the branch and opens the PR, following the repo's template and conventions"><GitPullRequest size={13} aria-hidden="true" /> Create PR</button>
      </div>
    </>
  );
  const checks = [...pr.checks].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.name.localeCompare(b.name));
  const failing = checks.filter(c => c.state === 'fail').length;
  const rv = pr.reviewDecision ? review[pr.reviewDecision] : null;
  return (
    <>{head}
      <div className="grid content-start gap-3 p-3 text-[12px]">
        <div>
          <a className="font-semibold hover:underline" href={pr.url} target="_blank" rel="noreferrer">{pr.title}</a>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-fg-muted">
            <span className="num">#{pr.number}</span><span className={`font-semibold ${stateCls(pr)}`}>{stateLabel(pr)}</span>
            <span className="mono truncate">{pr.baseRefName} ← {pr.headRefName}</span>
          </div>
        </div>
        <div className="grid grid-cols-[110px_1fr] gap-y-1">
          <span className="text-fg-faint">Review</span><span className={rv?.cls || 'text-fg-muted'}>{rv?.label || 'No review needed'}</span>
          <span className="text-fg-faint">Open comments</span><span>{pr.unresolved == null ? <span className="text-fg-faint">unknown</span> : pr.unresolved ? <span className="text-warn">{pr.unresolved} unresolved</span> : 'none unresolved'}</span>
          {pr.state === 'OPEN' && <><span className="text-fg-faint">Merge</span><span className="text-fg-muted">{pr.autoMerge ? 'auto-merge is on' : (pr.mergeStateStatus || 'unknown').toLowerCase().replace(/_/g, ' ')}</span></>}
        </div>
        <div>
          <div className="mb-1 flex items-center gap-2 font-semibold"><CiDot ci={pr.ci} /> {ciLabel[pr.ci]}{checks.length ? <span className="font-normal text-fg-faint">{failing ? `${failing} of ${checks.length} failing` : `${checks.length}`}</span> : null}</div>
          {checks.length > 0 && <ul className="grid gap-0.5">{checks.map((c, i) => (
            <li key={i} className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-hover">
              <CiDot ci={c.state} />
              <span className="min-w-0 flex-1 truncate" title={`${c.workflow ? `${c.workflow} / ` : ''}${c.name}: ${c.state}`}>{c.workflow && <span className="text-fg-faint">{c.workflow} / </span>}{c.name}</span>
              {c.url && <a className="iconbtn h-5 w-5" href={c.url} target="_blank" rel="noreferrer" aria-label={`Open ${c.name}`}><ExternalLink size={11} aria-hidden="true" /></a>}
            </li>))}</ul>}
        </div>
        <div className="flex flex-wrap gap-2">
          <a className="btn sm" href={pr.url} target="_blank" rel="noreferrer"><ExternalLink size={12} aria-hidden="true" /> Open in browser</a>
          {pr.state === 'OPEN' && <button className="btn sm" disabled={!failing || ended || ctx.status === 'running'} onClick={() => send(fixPrompt(pr), 'fix the failing checks')} title={failing ? 'Send Claude the failing checks to fix' : 'No failing checks'}><Wrench size={12} aria-hidden="true" /> Fix failing checks</button>}
          {pr.state === 'OPEN' && !pr.autoMerge && <button className="btn sm" onClick={() => dlg.current?.showModal()} title="gh pr merge --auto"><GitMerge size={12} aria-hidden="true" /> Merge when ready</button>}
        </div>
      </div>
      <dialog ref={dlg} onClick={e => { if (e.target === dlg.current) dlg.current.close(); }}>
        <h2>Merge #{pr.number} when it is ready?</h2>
        <div className="mb-3 text-fg-muted">GitHub merges <b>{pr.headRefName}</b> into <b>{pr.baseRefName}</b> on its own once the required checks and reviews pass. You can turn auto-merge off on GitHub.</div>
        <label className="grid gap-1 text-[12px] text-fg-muted">Merge method
          <select className="input" value={method} onChange={e => setMethod(e.target.value as typeof method)}>
            <option value="merge">Merge commit</option><option value="squash">Squash and merge</option><option value="rebase">Rebase and merge</option>
          </select>
        </label>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn" onClick={() => dlg.current?.close()}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={merge}>{busy ? 'Turning on…' : 'Turn on auto-merge'}</button>
        </div>
      </dialog>
    </>
  );
}

registerPane({ id: 'pr', label: 'Pull request', icon: GitPullRequest, shortcut: 'Alt+P', order: 20, render: ctx => <PrPane ctx={ctx} />,
  button: (ctx, s) => <PrChip ctx={ctx} open={s.open} toggle={s.toggle} /> });
