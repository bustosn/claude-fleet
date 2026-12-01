import { useEffect, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import { Check, CircleDot, Columns2, Pencil, BarChart3, Bot, Code2, Database, FolderGit2, PictureInPicture2, GitBranch, KanbanSquare, KeyRound, ListPlus, MessageSquare, Plus, Settings, ShieldCheck, Terminal, Users, X } from 'lucide-react';
import { dialogueDot } from '../views/DialogueView';
import type { Snapshot } from '../lib/api';
import { shortPath } from '../lib/format';
import { BackgroundCount, UnreadDot } from './ui';
import { InlineRename, renameTarget, saveRename } from './InlineRename';
import { useContextMenu, type MenuItem } from './ContextMenu';
import { isUnread, markRead, markUnread, useUnread } from '../lib/unread';
import { actions, tabKey, useStore, type Tab, type View } from '../lib/store';
import { openTerminal } from '../lib/terminal';
import { POPOUT, popOut } from '../lib/popout';

/** Open views as editor-style tabs. Middle-click closes; the active tab carries the accent line. */
export function TabStrip() {
  const tabs = useStore(s => s.tabs);
  const view = useStore(s => s.view);
  const snap = useStore(s => s.snapshot);
  const active = view.kind === 'overview' ? null : tabKey(view);
  const strip = useRef<HTMLDivElement>(null);
  const [menu, openMenu] = useContextMenu();
  // The tab being dragged, and where it would land: before or after the tab under the pointer.
  const [drag, setDrag] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ key: string; after: boolean } | null>(null);
  const endDrag = () => { setDrag(null); setDrop(null); };

  useEffect(() => { strip.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [active]);

  if (tabs.length === 0 || POPOUT) return null;
  return (
    <div ref={strip} role="tablist" aria-label="Open views" className="tabstrip shrink-0">
      {tabs.map(t => (
        <TabButton key={t.key} tab={t} active={t.key === active} label={tabLabel(t.view, snap)} onMenu={e => openMenu(e, tabItems(t, tabLabel(t.view, snap).text, snap))}
          dragging={drag === t.key} dropAt={drop?.key === t.key && drag !== t.key ? (drop.after ? 'after' : 'before') : undefined}
          onDragStart={() => setDrag(t.key)} onDragEnd={endDrag}
          onDragOver={e => {
            if (!drag) return;
            e.preventDefault(); e.dataTransfer.dropEffect = 'move';
            const box = e.currentTarget.getBoundingClientRect();
            const after = e.clientX > box.left + box.width / 2;
            setDrop(d => d?.key === t.key && d.after === after ? d : { key: t.key, after });
          }}
          onDrop={e => { e.preventDefault(); if (drag && drop) actions.moveTab(drag, drop.key, drop.after); endDrag(); }} />
      ))}
      <button className="iconbtn my-auto ml-1 shrink-0" style={{ width: 26, height: 26 }} title="New chat" aria-label="New chat" onClick={() => actions.go({ kind: 'new-chat' })}><Plus size={14} aria-hidden="true" /></button>
      <button className="iconbtn my-auto shrink-0" style={{ width: 26, height: 26 }} title="New terminal (in the current worktree or chat's folder)" aria-label="New terminal" onClick={() => openTerminal()}><Terminal size={14} aria-hidden="true" /></button>
      {menu}
    </div>
  );
}

/** Right-click on a tab. */
function tabItems(t: Tab, text: string, snap: Snapshot | null): MenuItem[] {
  const sessionId = renameTarget(t.view, snap), chatId = t.view.kind === 'chat' ? t.view.chatId : null;
  return [
    ...(sessionId ? [{ label: 'Rename', icon: Pencil, onSelect: () => window.dispatchEvent(new CustomEvent('fleet:rename-tab', { detail: t.key })) }] : []),
    ...(chatId ? [isUnread(chatId) ? { label: 'Mark as read', icon: Check, onSelect: () => markRead(chatId) } : { label: 'Mark as unread', icon: CircleDot, onSelect: () => markUnread(chatId) }] : []),
    ...(!POPOUT ? [{ label: 'Open in split view', icon: Columns2, onSelect: () => actions.openSplit(t.view) }] : []),
    ...(sessionId || chatId || !POPOUT ? ['separator' as const] : []),
    { label: 'Pop out into its own window', icon: PictureInPicture2, onSelect: () => { if (popOut(t.view, t.key)) actions.closeTab(t.key); else actions.toast('The browser blocked the new window. Allow pop-ups for Fleet and try again.', 'error'); } },
    { label: `Close ${text}`, icon: X, onSelect: () => actions.closeTab(t.key) },
    { label: 'Close other tabs', onSelect: () => actions.closeOtherTabs(t.key) },
  ];
}

interface TabDrag { onMenu: (e: MouseEvent) => void; dragging: boolean; dropAt?: 'before' | 'after'; onDragStart: () => void; onDragEnd: () => void; onDragOver: (e: DragEvent<HTMLDivElement>) => void; onDrop: (e: DragEvent<HTMLDivElement>) => void }

function TabButton({ tab, active, label, onMenu, dragging, dropAt, onDragStart, onDragEnd, onDragOver, onDrop }: { tab: Tab; active: boolean; label: { text: string; hint: string; state?: string; bg?: number } } & TabDrag) {
  const Icon = iconFor(tab.view, label.state);
  const unread = useUnread(tab.view.kind === 'chat' ? tab.view.chatId : null);
  const snap = useStore(s => s.snapshot);
  const [renaming, setRenaming] = useState(false);
  const sessionId = renameTarget(tab.view, snap);
  useEffect(() => { const h = (e: Event) => { if ((e as CustomEvent).detail === tab.key) setRenaming(true); }; window.addEventListener('fleet:rename-tab', h); return () => window.removeEventListener('fleet:rename-tab', h); }, [tab.key]);
  const close = (e: MouseEvent) => { e.stopPropagation(); actions.closeTab(tab.key); };
  // Moves the tab into its own window; it comes back with Pop back in there.
  const pop = (e: MouseEvent) => {
    e.stopPropagation();
    if (popOut(tab.view, tab.key)) actions.closeTab(tab.key);
    else actions.toast('The browser blocked the new window. Allow pop-ups for Fleet and try again.', 'error');
  };
  const onAux = (e: MouseEvent) => { if (e.button === 1) { e.preventDefault(); actions.closeTab(tab.key); } };
  // Middle mousedown would start the browser's autoscroll on an overflowing strip; cancel it so auxclick can close.
  const onDown = (e: MouseEvent) => { if (e.button === 1) e.preventDefault(); };
  return (
    <div
      role="tab" aria-selected={active} tabIndex={0} title={label.hint}
      className="group tab" data-unread={unread || undefined} data-dragging={dragging || undefined} data-drop={dropAt}
      draggable onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/x-fleet-tab', tab.key); onDragStart(); }}
      onDragEnd={onDragEnd} onDragOver={onDragOver} onDrop={onDrop}
      onClick={e => e.altKey ? actions.openSplit(tab.view) : actions.go(tab.view)} onMouseDown={onDown} onAuxClick={onAux} onContextMenu={onMenu}
      onKeyDown={e => { if (e.key === 'F2' && sessionId) { e.preventDefault(); setRenaming(true); } if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); actions.go(tab.view); } if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); actions.closeTab(tab.key); } }}
    >
      {label.state ? <span className="dot shrink-0" data-s={label.state} aria-hidden="true" /> : <Icon size={13} className="shrink-0 text-fg-faint" aria-hidden="true" />}
      {renaming ? <InlineRename value={label.text} onCancel={() => setRenaming(false)} onSave={v => { setRenaming(false); saveRename(sessionId, v, label.text); }} />
        : <span className={`min-w-0 flex-1 truncate ${unread ? 'font-semibold text-fg' : ''}`} onDoubleClick={sessionId ? () => setRenaming(true) : undefined}>{label.text}</span>}
      {unread && <UnreadDot />}
      <BackgroundCount n={label.bg || 0} />
      <button className="iconbtn shrink-0 opacity-0 group-hover:opacity-100 focus:opacity-100" style={{ width: 20, height: 20 }} aria-label={`Pop out ${label.text}`} title="Pop out into its own window" onClick={pop}>
        <PictureInPicture2 size={12} aria-hidden="true" />
      </button>
      <button className={`iconbtn shrink-0 ${active ? '' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'}`} style={{ width: 20, height: 20 }} aria-label={`Close ${label.text}`} title="Close" onClick={close}>
        <X size={12} aria-hidden="true" />
      </button>
    </div>
  );
}

export function iconFor(v: View, state?: string) {
  if (v.kind === 'worktree') return GitBranch;
  if (v.kind === 'hub') return KeyRound;
  if (v.kind === 'jira') return KanbanSquare;
  if (v.kind === 'sql') return Database;
  if (v.kind === 'qa') return ShieldCheck;
  if (v.kind === 'ide') return Code2;
  if (v.kind === 'usage') return BarChart3;
  if (v.kind === 'settings') return Settings;
  if (v.kind === 'session') return state ? Terminal : Bot;
  if (v.kind === 'terminal') return Terminal;
  if (v.kind === 'dialogue' || v.kind === 'new-dialogue') return Users;
  if (v.kind === 'overview') return FolderGit2;
  if (v.kind === 'new-task') return ListPlus;
  return MessageSquare;
}

/** Live titles: a renamed chat or a session's current state show up in its tab without reopening it. */
export function tabLabel(v: View, snap: Snapshot | null): { text: string; hint: string; state?: string; bg?: number } {
  switch (v.kind) {
    case 'overview': return { text: 'Overview', hint: 'Overview' };
    case 'hub': return { text: 'Hub', hint: 'AWS credentials and other chores' };
    case 'jira': return { text: 'Jira', hint: 'Your Jira tickets by status' };
    case 'qa': return v.id ? { text: `QA ${v.id}`, hint: `QA run ${v.id}` } : { text: 'QA', hint: 'QA runs: fresh reviewers, verified findings, one report' };
    case 'sql': return { text: 'SQL', hint: 'SQL over the Teleport tunnels: dev read-write, prod read-only' };
    case 'ide': return { text: `${shortPath(v.root).split('/').pop() || v.root} · code`, hint: `Files in ${v.root}` };
    case 'usage': return { text: 'Usage', hint: 'Your Claude usage' };
    case 'settings': return { text: 'Settings', hint: 'Settings' };
    case 'new-chat': return { text: 'New chat', hint: v.cwd ? `New chat in ${shortPath(v.cwd)}` : 'New chat' };
    case 'resume': return { text: v.title, hint: `Opening ${v.title}` };
    case 'chat': {
      const s = snap?.sessions.find(x => x.chatId === v.chatId);
      const c = snap?.chats.find(x => x.id === v.chatId);
      const text = s?.title || c?.title || v.title || 'Chat';
      const bg = c?.background.length || 0;
      return { text, hint: `${text}${c?.repo ? `
${c.repo} / ${c.branch || ''}` : ''}${bg ? `
${bg} running in the background` : ''}`, state: s?.state || c?.status, bg };
    }
    case 'session': {
      const s = snap?.sessions.find(x => x.id === v.id);
      const text = s?.title || s?.name || v.id;
      return { text, hint: `${text}\n${s?.kind === 'background' ? 'background session' : 'terminal session'}`, state: s?.state };
    }
    case 'worktree': {
      for (const r of snap?.repos || []) for (const w of r.worktrees) if (w.path.toLowerCase() === v.path.toLowerCase()) return { text: w.isMain ? r.name : `${r.name} / ${w.branch || shortPath(w.path)}`, hint: `${w.path}\n${w.branch || ''}` };
      return { text: shortPath(v.path).split('/').pop() || v.path, hint: v.path };
    }
    case 'new-dialogue': return { text: 'New dialogue', hint: 'Two chats talk a topic through' };
    case 'new-task': return { text: 'New task', hint: 'Queue work for the board' };
    case 'dialogue': {
      const d = snap?.dialogues.find(x => x.id === v.id);
      if (!d) return { text: 'Dialogue', hint: 'Dialogue (no longer known)', state: 'ended' };
      return { text: d.topic, hint: `${d.topic}\n${d.participants.map(p => p.name).join(' and ')} · ${d.turns}/${d.rounds * 2} messages`, state: dialogueDot[d.status] };
    }
    case 'terminal': {
      const t = snap?.terminals.find(x => x.id === v.id);
      if (!t) return { text: 'Terminal', hint: 'Terminal (no longer running)', state: 'ended' };
      const agents = t.herdr ? snap?.herdr.agents || [] : [];
      const blocked = agents.filter(a => a.status === 'blocked').length, working = agents.filter(a => a.status === 'working').length;
      const tally = agents.length ? `\n${agents.length} agents${blocked ? `, ${blocked} blocked` : ''}${working ? `, ${working} working` : ''}` : '';
      return { text: t.herdr ? 'herdr' : t.title, hint: `${t.shell}\n${t.cwd}${tally}`, state: t.exitCode != null ? 'ended' : blocked ? 'blocked' : working ? 'working' : undefined };
    }
  }
}
