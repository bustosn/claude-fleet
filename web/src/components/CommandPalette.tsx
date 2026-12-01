import { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Bot, Code2, Database, GitBranch, KanbanSquare, KeyRound, LayoutGrid, ListPlus, MessageSquare, Plus, Search, Settings, ShieldCheck, Terminal, Users } from 'lucide-react';
import { shortPath } from '../lib/format';
import { actions, useStore, type View } from '../lib/store';
import { openHerdr, openTerminal } from '../lib/terminal';
import { api, type SqlLookup } from '../lib/api';

/** An item either opens a view or runs an action. */
interface Item { id: string; label: string; hint: string; icon: typeof Search; view?: View; run?: () => void }

export function CommandPalette() {
  const open = useStore(s => s.paletteOpen);
  const startQuery = useStore(s => s.paletteQuery);
  const snap = useStore(s => s.snapshot);
  const [q, setQ] = useState('');
  const [cursor, setCursor] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { if (open) { setQ(startQuery); setCursor(0); setTimeout(() => input.current?.focus(), 0); } }, [open]);
  // The SQL view's lookups ("cb 123456"), read each time the palette opens so new ones show up.
  const [lookups, setLookups] = useState<SqlLookup[]>([]);
  useEffect(() => { if (open) api.sqlInfo().then(i => setLookups(i.lookups)).catch(() => {}); }, [open]);

  const items = useMemo<Item[]>(() => {
    if (!snap) return [];
    const out: Item[] = [
      { id: 'overview', label: 'Overview', hint: 'fleet board', icon: LayoutGrid, view: { kind: 'overview' } },
      { id: 'jira', label: 'Jira', hint: 'your tickets by status; move them or start a task', icon: KanbanSquare, view: { kind: 'jira' } },
      { id: 'jira-new', label: 'New Jira ticket', hint: 'create a ticket in Jira', icon: KanbanSquare, view: { kind: 'jira', create: true } },
      { id: 'usage', label: 'Usage', hint: 'your Claude token usage by day, model and project', icon: BarChart3, view: { kind: 'usage' } },
      { id: 'settings', label: 'Settings', hint: 'models, notifications, appearance, desktop app', icon: Settings, view: { kind: 'settings' } },
      { id: 'hub', label: 'Hub', hint: 'AWS credentials and chores', icon: KeyRound, view: { kind: 'hub' } },
      { id: 'sql', label: 'SQL', hint: 'queries over the Teleport tunnels: dev read-write, prod read-only', icon: Database, view: { kind: 'sql' } },
      { id: 'qa', label: 'QA runs', hint: 'review a branch with fresh lens chats, verify every finding, one report', icon: ShieldCheck, view: { kind: 'qa' } },
      { id: 'sql-new', label: 'New SQL tab', hint: 'a blank query tab', icon: Database, view: { kind: 'sql', lookup: { name: '', value: '', at: 0 } } },
      { id: 'new', label: 'New chat', hint: 'start a chat in a worktree', icon: Plus, view: { kind: 'new-chat' } },
      { id: 'new-task', label: 'New task', hint: 'queue work; a chat picks it up and reports back for review', icon: ListPlus, view: { kind: 'new-task' } },
      { id: 'terminal', label: 'New terminal', hint: 'open a shell in the folder you are looking at', icon: Terminal, run: () => openTerminal() },
      { id: 'herdr', label: 'herdr', hint: snap.herdr.installed ? `agent panes${snap.herdr.agents.length ? ` · ${snap.herdr.agents.length} agents` : ''}` : 'agent panes (not installed)', icon: Bot, run: () => openHerdr() },
      { id: 'new-dialogue', label: 'New dialogue', hint: 'two chats talk a topic through while you moderate', icon: Users, view: { kind: 'new-dialogue' } },
    ];
    for (const d of snap.dialogues) out.push({ id: `d:${d.id}`, label: d.topic, hint: `dialogue · ${d.participants.map(p => p.name).join(' and ')} · ${d.status}`, icon: Users, view: { kind: 'dialogue', id: d.id } });
    for (const a of snap.herdr.agents) out.push({ id: `ha:${a.paneId}`, label: `${a.agent}: ${a.title || a.workspace}`, hint: `herdr · ${a.workspace} · ${a.status}`, icon: Bot, run: () => openHerdr(undefined, a.paneId) });
    for (const t of snap.terminals) out.push({ id: `t:${t.id}`, label: t.title, hint: `terminal · ${shortPath(t.cwd)}${t.exitCode != null ? ' · exited' : ''}`, icon: Terminal, view: { kind: 'terminal', id: t.id } });
    for (const s of snap.sessions) out.push({ id: `s:${s.id}`, label: s.title || s.name, hint: `${s.kind === 'dashboard' ? 'chat' : s.kind} · ${s.repo ? `${s.repo} / ${s.branch || ''}` : shortPath(s.cwd)} · ${s.state}`, icon: s.kind === 'dashboard' ? MessageSquare : Terminal,
      view: s.kind === 'dashboard' && s.chatId ? { kind: 'chat', chatId: s.chatId, title: s.title } : { kind: 'session', id: s.id } });
    for (const r of snap.repos) for (const w of r.worktrees) out.push({ id: `w:${w.path}`, label: `${r.name} / ${w.branch || shortPath(w.path)}`, hint: shortPath(w.path), icon: GitBranch, view: { kind: 'worktree', path: w.path } });
    for (const r of snap.repos) for (const w of r.worktrees) out.push({ id: `ide:${w.path}`, label: `Code: ${r.name} / ${w.branch || shortPath(w.path)}`, hint: `edit files · ${shortPath(w.path)}`, icon: Code2, view: { kind: 'ide', root: w.path } });
    if (snap.herdr.installed) for (const r of snap.repos) for (const w of r.worktrees) out.push({ id: `wh:${w.path}`, label: `herdr: ${r.name} / ${w.branch || shortPath(w.path)}`, hint: 'open this folder in herdr', icon: Bot, run: () => openHerdr(w.path) });
    for (const c of snap.conversations) if (!c.running && !c.chat) out.push({ id: `c:${c.sessionId}`, label: c.title, hint: `saved · ${c.repo || shortPath(c.cwd)}`, icon: MessageSquare, view: { kind: 'resume', sessionId: c.sessionId, cwd: c.cwd, title: c.title } });
    return out;
  }, [snap]);

  const hits = useMemo(() => {
    const t = q.trim().toLowerCase();
    // "cb 123456", "case ABC-1": a lookup that opens a SQL tab already run. Typing just the name lists it with what to type next.
    const m = /^(\S+)\s+(\S+)$/.exec(q.trim());
    const look: Item[] = lookups.flatMap((l): Item[] => {
      if (m && m[1].toLowerCase() === l.name && new RegExp(l.pattern).test(m[2]))
        return [{ id: `l:${l.name}`, label: `${l.label}: ${m[2]}`, hint: `SQL · ${l.alias}`, icon: Database, view: { kind: 'sql' as const, lookup: { name: l.name, value: m[2], at: Date.now() } } }];
      if (t && !m && l.name.startsWith(t)) return [{ id: `lh:${l.name}`, label: `${l.name} <value>`, hint: `SQL lookup · ${l.label.toLowerCase()}`, icon: Database, run: () => { setQ(`${l.name} `); setCursor(0); input.current?.focus(); } }];
      return [];
    });
    if (!t) return items.slice(0, 14);
    return [...look, ...items.filter(i => `${i.label} ${i.hint}`.toLowerCase().includes(t))].slice(0, 14);
  }, [items, q, lookups]);

  if (!open) return null;
  const pick = (i: Item) => {
    if (i.id.startsWith('lh:')) i.run!();
    else if (i.run) { actions.setPalette(false); i.run(); }
    else if (i.view) actions.go(i.view.kind === 'sql' && i.view.lookup ? { ...i.view, lookup: { ...i.view.lookup, at: Date.now() } } : i.view);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-[12vh]" onPointerDown={e => { if (e.target === e.currentTarget) actions.setPalette(false); }}>
      <div className="panel w-[560px] max-w-[94vw] overflow-hidden shadow-[var(--shadow)]" role="dialog" aria-label="Jump to">
        <div className="flex items-center gap-2 border-b border-line px-3">
          <Search size={14} className="text-fg-faint" aria-hidden="true" />
          <input ref={input} className="h-10 w-full bg-transparent text-[13px] outline-none" placeholder="Jump to a conversation, worktree, or action" value={q}
            onChange={e => { setQ(e.target.value); setCursor(0); }}
            onKeyDown={e => {
              if (e.key === 'Escape') actions.setPalette(false);
              if (e.key === 'ArrowDown') { e.preventDefault(); setCursor(c => Math.min(hits.length - 1, c + 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setCursor(c => Math.max(0, c - 1)); }
              if (e.key === 'Enter' && hits[cursor]) pick(hits[cursor]);
            }} />
        </div>
        <div className="max-h-[60vh] overflow-y-auto p-1">
          {hits.length === 0 && <div className="px-3 py-4 text-[12px] text-fg-faint">Nothing matches. Try a ticket key, a branch, or a repo name.</div>}
          {hits.map((i, idx) => (
            <button key={i.id} className="row h-9" aria-current={idx === cursor ? 'true' : undefined} onMouseEnter={() => setCursor(idx)} onClick={() => pick(i)}>
              <i.icon size={14} className="text-fg-faint" aria-hidden="true" />
              <span className="grow">{i.label}</span>
              <span className="truncate text-[11px] text-fg-faint max-w-[50%]">{i.hint}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
