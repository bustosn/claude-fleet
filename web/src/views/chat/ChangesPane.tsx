import { lazy, Suspense, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronUp, GitCompare, MessageSquarePlus, RefreshCw, Send, Trash2 } from 'lucide-react';
import { api, type ChangeDiff, type ChangedFile } from '../../lib/api';
import { actions } from '../../lib/store';
import type { UnifiedDiffHandle } from '../../ide/DiffView';
import { registerPane, usePaneArg, type PaneContext } from './Panes';
import { baseFor, commentsMessage, refreshChanges, setBase, setComments, useChanges, useComments } from './changesData';

// CodeMirror comes with the diff; loaded the first time a file is shown.
const UnifiedDiff = lazy(() => import('../../ide/DiffView').then(m => ({ default: m.UnifiedDiff })));

const STATUS: Record<string, { label: string; cls: string }> = {
  A: { label: 'added', cls: 'text-good' }, '?': { label: 'new, untracked', cls: 'text-good' }, D: { label: 'deleted', cls: 'text-crit' },
  R: { label: 'renamed', cls: 'text-info' }, C: { label: 'copied', cls: 'text-info' }, U: { label: 'conflict', cls: 'text-crit' },
};
const statusOf = (s: string) => STATUS[s] || { label: 'modified', cls: 'text-warn' };
const split = (p: string) => { const i = p.lastIndexOf('/'); return { dir: i >= 0 ? p.slice(0, i + 1) : '', name: p.slice(i + 1) }; };
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** A path a tool call named, made relative to the repo top when it lies inside it. */
const relTo = (top: string | null, p: string) => {
  const n = p.replace(/\\/g, '/');
  if (top && n.toLowerCase().startsWith(top.toLowerCase() + '/')) return n.slice(top.length + 1);
  return n.replace(/^\.\//, '');
};

function ChangesPane({ ctx }: { ctx: PaneContext }) {
  const { data, error, loading } = useChanges(ctx);
  const comments = useComments(ctx.chatId);
  const [sel, setSel] = useState<string | null>(null);
  const [diff, setDiff] = useState<ChangeDiff | null>(null);
  const [diffErr, setDiffErr] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ line: number; quote: string; text: string } | null>(null);
  const [sending, setSending] = useState(false);
  const ed = useRef<UnifiedDiffHandle>(null);
  const list = useRef<HTMLDivElement>(null);
  const files = data?.files || [];
  const req = usePaneArg<{ path: string }>(ctx.chatId, 'changes');

  // A file opened from the transcript is selected once the list knows the repo top; otherwise the first file, when nothing is picked.
  const handled = useRef(0);
  useEffect(() => {
    if (!data) return;
    if (req && req.at !== handled.current) { handled.current = req.at; setSel(relTo(data.top, req.arg.path)); }
    else if (!sel) setSel(files[0]?.path || null);
  }, [req, data]); // eslint-disable-line react-hooks/exhaustive-deps

  // The diff is fetched again whenever the list is, so it follows edits.
  useEffect(() => {
    if (!sel) { setDiff(null); return; }
    let live = true;
    setDiffErr(null);
    api.changeDiff(ctx.chatId, sel, baseFor(ctx.chatId)).then(d => { if (live) setDiff(d); }).catch(e => { if (live) { setDiff(null); setDiffErr(e.message); } });
    return () => { live = false; };
  }, [ctx.chatId, sel, data]);
  useEffect(() => { setDraft(null); }, [sel]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [sel]);

  const idx = files.findIndex(f => f.path === sel);
  const step = (d: number) => { if (files.length) setSel(files[(Math.max(idx, d > 0 ? -1 : 0) + d + files.length) % files.length].path); };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('textarea, input, select')) return;
    const k = e.key;
    if (k === 'F7' || k === 'n' || k === 'j') { e.preventDefault(); (e.shiftKey && k === 'F7' ? ed.current?.prev : ed.current?.next)?.(); }
    else if (k === 'p' || k === 'k') { e.preventDefault(); ed.current?.prev(); }
    else if (k === ']' || (k === 'ArrowDown' && e.target === list.current)) { e.preventDefault(); step(1); }
    else if (k === '[' || (k === 'ArrowUp' && e.target === list.current)) { e.preventDefault(); step(-1); }
  };

  const add = files.reduce((n, f) => n + f.add, 0), del = files.reduce((n, f) => n + f.del, 0);
  const addComment = () => {
    if (!draft?.text.trim() || !diff) return;
    setComments(ctx.chatId, [...comments, { id: Date.now(), path: diff.path, line: draft.line, quote: draft.quote, text: draft.text.trim() }]);
    setDraft(null);
  };
  const sendAll = async () => {
    setSending(true);
    try { await api.send(ctx.chatId, commentsMessage(comments)); setComments(ctx.chatId, []); actions.toast(`Sent ${plural(comments.length, 'comment')} to Claude`); }
    catch (e: any) { actions.toast(e.message, 'error'); } finally { setSending(false); }
  };
  const base = data?.base || '';
  const options = [...new Set([base, ...(data?.branches || [])].filter(Boolean))];
  const same = diff && !diff.binary && !diff.tooLarge && diff.oldText === diff.newText;

  return (
    <div className="flex min-h-0 flex-1 flex-col text-[12px]" onKeyDown={onKey}>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <label className="flex min-w-0 items-center gap-1.5 text-fg-muted">Compare against
          <select className="inline-select mono max-w-[180px]" value={base} onChange={e => setBase(ctx.chatId, e.target.value)} aria-label="Compare against">
            {options.map(b => <option key={b} value={b}>{b}</option>)}
          </select>
        </label>
        {baseFor(ctx.chatId) && <button className="text-[11px] text-fg-faint hover:text-fg" onClick={() => setBase(ctx.chatId, null)} title="Go back to the branch's own base">reset</button>}
        <span className="ml-auto num text-fg-faint">{plural(files.length, 'file')} <span className="text-good">+{add}</span> <span className="text-crit">−{del}</span></span>
        <button className="iconbtn h-6 w-6" onClick={() => refreshChanges(ctx.chatId)} title="Refresh" aria-label="Refresh"><RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" /></button>
      </div>
      {(error || data?.error) && <div className="shrink-0 border-b border-line px-3 py-1.5 text-[11px] text-warn">{error || data?.error}</div>}
      <div ref={list} role="listbox" aria-label="Changed files" tabIndex={0} className="max-h-[38%] shrink-0 overflow-y-auto border-b border-line py-1 outline-none">
        {!data && loading && <div className="px-3 py-2 text-fg-faint">Loading…</div>}
        {data && !files.length && <div className="px-3 py-2 text-fg-faint">No changes{data.base ? ` against ${data.base}` : ''}.</div>}
        {files.map(f => <FileRow key={f.path} f={f} on={f.path === sel} comments={comments.filter(c => c.path === f.path).length} onPick={() => setSel(f.path)} />)}
      </div>
      {sel && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center gap-1 border-b border-line px-3 py-1">
            <span className="mono min-w-0 flex-1 truncate text-[11.5px]" title={sel}>{diff?.oldPath ? `${diff.oldPath} → ` : ''}{sel}</span>
            <button className="iconbtn h-6 w-6" title="Previous change (p, Shift+F7)" aria-label="Previous change" onClick={() => ed.current?.prev()}><ChevronUp size={14} aria-hidden="true" /></button>
            <button className="iconbtn h-6 w-6" title="Next change (n, F7). [ and ] move between files." aria-label="Next change" onClick={() => ed.current?.next()}><ChevronDown size={14} aria-hidden="true" /></button>
          </div>
          {draft && (
            <div className="shrink-0 border-b border-line bg-raised px-3 py-2">
              <div className="mb-1 flex items-baseline gap-2 text-[11px] text-fg-muted"><span className="mono shrink-0">line {draft.line}</span><span className="mono min-w-0 truncate text-fg-faint">{draft.quote.trim()}</span></div>
              <textarea className="input w-full" rows={3} autoFocus value={draft.text} placeholder="What should Claude change here?" onChange={e => setDraft({ ...draft, text: e.target.value })}
                onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addComment(); } if (e.key === 'Escape') setDraft(null); }} />
              <div className="mt-1.5 flex justify-end gap-2">
                <button className="btn sm ghost" onClick={() => setDraft(null)}>Cancel</button>
                <button className="btn sm primary" disabled={!draft.text.trim()} onClick={addComment} title="Ctrl+Enter">Add comment</button>
              </div>
            </div>
          )}
          {diffErr ? <div className="p-3 text-crit">{diffErr}</div>
            : !diff ? <div className="p-3 text-fg-faint">Loading…</div>
            : diff.binary ? <div className="p-3 text-fg-muted">Binary file; no diff.</div>
            : diff.tooLarge ? <div className="p-3 text-fg-muted">Too large to show here.</div>
            : same ? <div className="p-3 text-fg-muted">No changes in this file against {diff.base || 'HEAD'}.</div>
            : <Suspense fallback={<div className="p-3 text-fg-faint">Loading…</div>}>
                <UnifiedDiff ref={ed} key={`${diff.path}`} path={diff.path} oldText={diff.oldText} newText={diff.newText} onLine={(line, quote) => setDraft({ line, quote, text: '' })} />
              </Suspense>}
        </div>
      )}
      {!sel && <div className="flex-1" />}
      <div className="shrink-0 border-t border-line px-3 py-2">
        {comments.length > 0 ? <>
          <ul className="mb-2 grid max-h-40 gap-1 overflow-y-auto">
            {comments.map(c => (
              <li key={c.id} className="group flex items-start gap-2 rounded px-1 py-0.5 hover:bg-hover">
                <button className="min-w-0 flex-1 text-left" onClick={() => setSel(c.path)} title="Show this file">
                  <div className="mono truncate text-[11px] text-fg-faint">{c.path}:{c.line}</div>
                  <div className="line-clamp-2 text-fg">{c.text}</div>
                </button>
                <button className="iconbtn h-6 w-6 opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => setComments(ctx.chatId, comments.filter(x => x.id !== c.id))} title="Remove" aria-label="Remove the comment"><Trash2 size={12} aria-hidden="true" /></button>
              </li>))}
          </ul>
          <div className="flex gap-2">
            <button className="btn sm primary flex-1" disabled={sending || ctx.status === 'ended'} onClick={sendAll}><Send size={12} aria-hidden="true" /> Send {plural(comments.length, 'comment')} to Claude</button>
            <button className="btn sm ghost" onClick={() => setComments(ctx.chatId, [])}>Clear</button>
          </div>
        </> : <div className="flex items-center gap-1.5 text-[11px] text-fg-faint"><MessageSquarePlus size={12} aria-hidden="true" /> Click a line number to comment; comments go to Claude together.</div>}
      </div>
    </div>
  );
}

function FileRow({ f, on, comments, onPick }: { f: ChangedFile; on: boolean; comments: number; onPick: () => void }) {
  const { dir, name } = split(f.path), st = statusOf(f.status);
  return (
    <div role="option" aria-selected={on} className={`flex cursor-pointer items-center gap-2 px-3 py-[3px] ${on ? 'bg-selected' : 'hover:bg-hover'}`} onClick={onPick} title={`${f.path}\n${st.label}${f.uncommitted ? ', not committed' : ''}`}>
      <span className={`mono w-3 shrink-0 text-center text-[11px] font-semibold ${st.cls}`}>{f.status === '?' ? 'U' : f.status}</span>
      <span className="mono min-w-0 flex-1 truncate text-[11.5px]"><span className="text-fg">{name}</span> <span className="text-fg-faint">{dir}</span></span>
      {comments > 0 && <span className="chip h-4 px-1.5 text-[10px]">{comments}</span>}
      {f.uncommitted && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" aria-label="not committed" />}
      <span className="num shrink-0 text-[11px]">{f.binary ? <span className="text-fg-faint">bin</span> : <><span className="text-good">+{f.add}</span> <span className="text-crit">−{f.del}</span></>}</span>
    </div>
  );
}

registerPane({ id: 'changes', label: 'Changes', icon: GitCompare, shortcut: 'Alt+G', order: 10, render: ctx => <ChangesPane ctx={ctx} /> });
