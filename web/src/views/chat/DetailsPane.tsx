import { useEffect, useState, type ReactNode } from 'react';
import { Check, ChevronRight, CircleDashed, Copy, Info, Loader2 } from 'lucide-react';
import { api, type ContextUsage } from '../../lib/api';
import { fmtTokens, shortPath } from '../../lib/format';
import { actions } from '../../lib/store';
import { MODES } from '../chatParts';
import { registerPane, type PaneContext } from './Panes';
import { openInChanges, useChanges } from './changesData';

// The chat at a glance: where it runs, what it changed, what is still going on, and how full its context is. Cards fold, and stay folded.

const KEY = 'fleet.details.closed';
const readClosed = (): Record<string, boolean> => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; } };

function Card({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  const [closed, setClosed] = useState(() => !!readClosed()[id]);
  const toggle = () => { const next = !closed; setClosed(next); try { localStorage.setItem(KEY, JSON.stringify({ ...readClosed(), [id]: next })); } catch {} };
  return (
    <section className="details-card">
      <button className="details-card-head" onClick={toggle} aria-expanded={!closed}>
        <ChevronRight size={13} className={`shrink-0 transition-transform ${closed ? '' : 'rotate-90'}`} aria-hidden="true" />
        <span className="font-semibold">{title}</span>
        {aside && <span className="ml-auto min-w-0 truncate text-fg-faint">{aside}</span>}
      </button>
      {!closed && <div className="details-card-body">{children}</div>}
    </section>
  );
}

const Row = ({ k, children, title }: { k: string; children: ReactNode; title?: string }) => (
  <div className="grid grid-cols-[92px_1fr] items-baseline gap-2 py-0.5"><span className="text-fg-faint">{k}</span><span className="min-w-0 truncate" title={title}>{children}</span></div>
);

function copy(text: string, what: string) {
  navigator.clipboard.writeText(text).then(() => actions.toast(`Copied the ${what}`), () => actions.toast('The browser blocked clipboard access.', 'error'));
}

function DetailsPane({ ctx }: { ctx: PaneContext }) {
  const s = ctx.summary;
  const { data } = useChanges(ctx);
  const [usage, setUsage] = useState<ContextUsage | null>(null);
  const live = ctx.status !== 'ended' && ctx.status !== 'starting';
  // The breakdown needs the chat's process; asked again after each turn.
  useEffect(() => { if (live && ctx.status !== 'running') api.context(ctx.chatId).then(setUsage).catch(() => {}); }, [ctx.chatId, live, ctx.status]);
  if (!s) return <div className="p-3 text-[12px] text-fg-faint">Loading…</div>;
  const files = data?.files || [];
  const add = files.reduce((n, f) => n + f.add, 0), del = files.reduce((n, f) => n + f.del, 0);
  const done = ctx.todos.filter(t => t.status === 'completed').length;
  const ctxTokens = usage?.total ?? s.tokens?.context ?? null, ctxMax = usage?.max ?? s.tokens?.contextWindow ?? null;
  const pct = ctxTokens != null && ctxMax ? Math.round((ctxTokens / ctxMax) * 100) : null;
  const used = usage?.categories.filter(c => c.kind === 'used' && c.tokens > 0).sort((a, b) => b.tokens - a.tokens) || [];

  return (
    <div className="grid content-start gap-2 p-3 text-[12px]">
      <Card id="env" title="Environment">
        <Row k="Folder" title={s.cwd}><span className="mono">{shortPath(s.cwd)}</span></Row>
        <Row k="Repo">{s.repo || data?.top?.split('/').pop() || <span className="text-fg-faint">none</span>}</Row>
        <Row k="Branch"><span className="mono">{data?.branch || s.branch || <span className="text-fg-faint">none</span>}</span></Row>
        <Row k="Model"><span className="mono">{s.model}</span>{s.effort ? <span className="text-fg-faint"> · effort {s.effort}</span> : null}</Row>
        <Row k="Permissions">{MODES.find(m => m.value === s.permissionMode)?.label || s.permissionMode}</Row>
        <Row k="Session" title={s.sessionId || ''}>{s.sessionId
          ? <button className="mono inline-flex max-w-full items-center gap-1 hover:text-accent" onClick={() => copy(s.sessionId!, 'session id')} title="Copy the session id"><span className="truncate">{s.sessionId}</span><Copy size={11} className="shrink-0" aria-hidden="true" /></button>
          : <span className="text-fg-faint">not started yet</span>}</Row>
      </Card>
      <Card id="changes" title="Changes" aside={data ? <span className="num">{files.length} · <span className="text-good">+{add}</span> <span className="text-crit">−{del}</span></span> : null}>
        {!data ? <div className="text-fg-faint">Loading…</div> : !files.length ? <div className="text-fg-faint">No changes{data.base ? ` against ${data.base}` : ''}.</div> : <>
          <div className="mb-1 text-fg-faint">Against <span className="mono">{data.base || 'HEAD'}</span>{files.some(f => f.uncommitted) ? `, ${files.filter(f => f.uncommitted).length} not committed` : ''}</div>
          {files.slice(0, 8).map(f => (
            <button key={f.path} className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-hover" onClick={() => openInChanges(ctx.chatId, f.path)}>
              <span className="mono min-w-0 flex-1 truncate">{f.path}</span>
              <span className="num shrink-0 text-[11px]"><span className="text-good">+{f.add}</span> <span className="text-crit">−{f.del}</span></span>
            </button>))}
          <button className="mt-1 text-[11px] text-accent hover:underline" onClick={() => openInChanges(ctx.chatId)}>{files.length > 8 ? `All ${files.length} files` : 'Open the Changes pane'}</button>
        </>}
      </Card>
      <Card id="tasks" title="Running tasks" aside={ctx.todos.length || s.background.length ? `${ctx.todos.length ? `${done}/${ctx.todos.length}` : ''}${s.background.length ? `${ctx.todos.length ? ' · ' : ''}${s.background.length} in background` : ''}` : null}>
        {!ctx.todos.length && !s.background.length && <div className="text-fg-faint">Nothing running.</div>}
        {s.background.map(t => (
          <div key={t.taskId} className="flex items-center gap-2 py-0.5">
            <Loader2 size={12} className="shrink-0 animate-spin text-accent" aria-hidden="true" />
            <span className="chip">{t.kind.replace(/^local_/, '')}</span>
            <span className="min-w-0 flex-1 truncate" title={t.description}>{t.description || 'working'}</span>
          </div>))}
        {ctx.todos.map((t, i) => (
          <div key={i} className={`flex items-start gap-2 py-0.5 ${t.status === 'completed' ? 'text-fg-faint line-through' : ''}`}>
            {t.status === 'completed' ? <Check size={12} className="mt-0.5 shrink-0" aria-hidden="true" /> : t.status === 'in_progress' ? <Loader2 size={12} className="mt-0.5 shrink-0 animate-spin text-accent" aria-hidden="true" /> : <CircleDashed size={12} className="mt-0.5 shrink-0" aria-hidden="true" />}
            <span className="min-w-0">{t.status === 'in_progress' ? t.activeForm : t.content}</span>
          </div>))}
      </Card>
      <Card id="context" title="Context" aside={pct != null ? `${pct}%` : null}>
        {ctxTokens == null ? <div className="text-fg-faint">Known after the first turn.</div> : <>
          <div className="mb-1 num text-fg-muted">{fmtTokens(ctxTokens)}{ctxMax ? ` of ${fmtTokens(ctxMax)}` : ''}</div>
          {ctxMax ? <div className="ctx-bar" role="img" aria-label={`${pct}% used`}>
            {used.length ? used.map(c => <i key={c.name} style={{ width: `${(c.tokens / ctxMax) * 100}%`, background: c.color || 'var(--accent)' }} title={`${c.name}: ${fmtTokens(c.tokens)}`} />)
              : <i style={{ width: `${pct}%`, background: 'var(--accent)' }} />}
          </div> : null}
          {used.length > 0 && <div className="mt-2 grid gap-0.5">{used.map(c => (
            <div key={c.name} className="flex items-center gap-2"><i className="ctx-swatch" style={{ background: c.color || 'var(--accent)' }} /><span className="min-w-0 flex-1 truncate">{c.name}</span><span className="num text-fg-muted">{fmtTokens(c.tokens)}</span></div>))}</div>}
          {s.tokens && <div className="mt-2 text-[11px] text-fg-faint">Session: {fmtTokens(s.tokens.total.input + s.tokens.total.cacheRead + s.tokens.total.cacheWrite)} in, {fmtTokens(s.tokens.total.output)} out</div>}
        </>}
      </Card>
    </div>
  );
}

registerPane({ id: 'details', label: 'Details', icon: Info, shortcut: 'Alt+I', order: 90, render: ctx => <DetailsPane ctx={ctx} /> });
