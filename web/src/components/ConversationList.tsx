import { useRef, useState, type MouseEvent as RMouseEvent } from 'react';
import { Archive, ArchiveRestore, Bell, BellOff, Columns2, MoreHorizontal, X, Check, CircleDot, ChevronDown, ChevronRight, Copy, Download, FolderInput, GitBranch, MessageSquare, Pencil, Pin, PinOff, Send, SquareTerminal, Trash2 } from 'lucide-react';
import { api, type Conversation } from '../lib/api';
import { age, shortPath } from '../lib/format';
import { actions, useStore } from '../lib/store';
import { openTerminal } from '../lib/terminal';
import { isMuted, setMuted, usePrefs } from '../lib/prefs';
import { useContextMenu, type MenuItem } from './ContextMenu';
import { BackgroundCount, UnreadDot } from './ui';
import { confirmDialog } from './Dialog';
import { InlineRename, saveRename } from './InlineRename';
import { promptDialog } from './Dialog';
import { isUnread, markRead, markUnread } from '../lib/unread';
import { exportConversation, forwardLastReply, openMove } from './SidebarDialogs';
import { SectionHeader, useSectionOpen } from './SectionHeader';
import { forkChat, forkConversation } from '../views/chat/Fork';

/** Saved conversations, pinned first then newest, that are not currently running anywhere. Running ones live under their worktree in the tree.
 *  Archived ones (by hand, or idle for two weeks) sit in a collapsed group at the bottom. Right-click a row for everything else. */
type Sort = 'active' | 'created' | 'title';
type Group = 'none' | 'repo' | 'status';
const SORTS: Record<Sort, string> = { active: 'Last active', created: 'Created', title: 'Title' };
const GROUPS: Record<Group, string> = { none: 'No grouping', repo: 'Group by repo', status: 'Group by status' };
const STATUS_ORDER = ['Needs you', 'Working', 'Open', 'Saved'];
const statusOf = (c: Conversation) => c.chat?.status === 'needs-you' ? 'Needs you' : c.chat?.status === 'running' || c.running?.state === 'working' || c.running?.state === 'busy' ? 'Working' : c.chat || c.running ? 'Open' : 'Saved';
const DAY = 86_400_000;

/** A choice kept in localStorage. */
function usePersisted<T extends string>(key: string, valid: Record<string, unknown>, fallback: T): [T, (v: T) => void] {
  const [v, set] = useState<T>(() => { try { const s = localStorage.getItem(key) as T | null; return s && s in valid ? s : fallback; } catch { return fallback; } });
  return [v, (n: T) => { set(n); try { localStorage.setItem(key, n); } catch {} }];
}

export function ConversationList() {
  const snap = useStore(s => s.snapshot);
  const filter = useStore(s => s.convoFilter);
  const view = useStore(s => s.view);
  const open = useSectionOpen('convos');
  const [archivedOpen, setArchivedOpen] = useState(false);
  // The row being renamed in place (double-click, F2, or Rename in the menu).
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, openMenu] = useContextMenu();
  const [sort, setSort] = usePersisted<Sort>('fleet.convos.sort', SORTS, 'active');
  const [group, setGroup] = usePersisted<Group>('fleet.convos.group', GROUPS, 'none');
  // Rows ticked for a bulk action (Ctrl or Shift+click, or the checkbox), and the one a Shift+click extends from.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  usePrefs(p => p.muted);
  if (!snap) return null;
  const q = filter.toLowerCase();
  // Running ones live under their worktree in the tree; a running one with no repo (a one-off) is listed here instead.
  const all = snap.conversations.filter(c => !(c.running || c.chat) || !c.worktree).filter(c => !q || `${c.title} ${c.repo || ''} ${c.branch || ''} ${c.cwd}`.toLowerCase().includes(q));
  const by = (a: Conversation, b: Conversation) => Number(b.pinned) - Number(a.pinned)
    || (sort === 'title' ? a.title.localeCompare(b.title) : sort === 'created' ? (b.createdAt || 0) - (a.createdAt || 0) : (b.lastModified || 0) - (a.lastModified || 0));
  const saved = all.filter(c => !c.archived).sort(by), archived = all.filter(c => c.archived).sort(by);
  const shown = saved.slice(0, 80);
  const groups: { name: string | null; rows: Conversation[] }[] = group === 'none' ? [{ name: null, rows: shown }] : (() => {
    const key = (c: Conversation) => group === 'repo' ? c.repo || 'No repo' : statusOf(c);
    const names = [...new Set(shown.map(key))].sort((a, b) => group === 'status' ? STATUS_ORDER.indexOf(a) - STATUS_ORDER.indexOf(b) : a === 'No repo' ? 1 : b === 'No repo' ? -1 : a.localeCompare(b));
    return names.map(name => ({ name, rows: shown.filter(c => key(c) === name) }));
  })();
  // The order on screen, for Shift+click ranges.
  const order = [...groups.flatMap(g => g.rows), ...(archivedOpen ? archived.slice(0, 80) : [])];
  const chosen = [...saved, ...archived].filter(c => picked.has(c.sessionId));

  const toggle = (id: string) => setPicked(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const onRowClick = (e: RMouseEvent, c: Conversation) => {
    if (e.shiftKey && anchor.current) {
      const a = order.findIndex(x => x.sessionId === anchor.current), b = order.findIndex(x => x.sessionId === c.sessionId);
      if (a >= 0 && b >= 0) { const [lo, hi] = a < b ? [a, b] : [b, a]; setPicked(p => new Set([...p, ...order.slice(lo, hi + 1).map(x => x.sessionId)])); return; }
    }
    if (e.ctrlKey || e.metaKey) { toggle(c.sessionId); anchor.current = c.sessionId; return; }
    if (picked.size) setPicked(new Set());
    anchor.current = c.sessionId;
    if (e.altKey) openSplit(c); else resume(c);
  };
  // One call per conversation; what the server refuses (deleting a running one) is counted, not fatal.
  const bulk = async (verb: string, fn: (c: Conversation) => Promise<unknown>) => {
    const rs = await Promise.allSettled(chosen.map(fn));
    const failed = rs.filter(r => r.status === 'rejected').length;
    actions.toast(failed ? `${verb} ${rs.length - failed} of ${rs.length}; ${failed} could not be changed` : `${verb} ${rs.length}`, failed ? 'error' : 'info');
    setPicked(new Set());
  };
  const bulkDelete = async () => {
    if (!await confirmDialog({ title: `Delete ${chosen.length} conversation${chosen.length === 1 ? '' : 's'}?`, message: 'The transcripts are removed from disk, so they can no longer be resumed here or in Claude Code. Running ones are skipped. Archive them instead to keep them out of the way.', confirmLabel: 'Delete', danger: true })) return;
    await bulk('Deleted', async c => { await api.deleteConversation(c.sessionId); actions.closeTab(`resume:${c.sessionId}`); });
  };
  const allPinned = chosen.length > 0 && chosen.every(c => c.pinned), allArchived = chosen.length > 0 && chosen.every(c => c.archived);
  const bulkItems: MenuItem[] = [
    { label: allPinned ? 'Unpin selected' : 'Pin selected', icon: Pin, onSelect: () => bulk(allPinned ? 'Unpinned' : 'Pinned', c => api.pin(c.sessionId, !allPinned)) },
    { label: allArchived ? 'Restore selected' : 'Archive selected', icon: Archive, onSelect: () => bulk(allArchived ? 'Restored' : 'Archived', c => api.archive(c.sessionId, !allArchived)) },
    { label: 'Mark selected as read', icon: Check, onSelect: () => { markRead(...chosen.map(c => c.chat?.id)); setPicked(new Set()); } },
    'separator',
    { label: 'Delete selected…', icon: Trash2, danger: true, onSelect: bulkDelete },
  ];
  const archiveInactive = async () => {
    const v = await promptDialog({ title: 'Archive inactive conversations', label: 'Archive every unpinned conversation idle for more than this many days', value: '14', confirmLabel: 'Archive', validate: v => Number(v) >= 1 ? null : 'Enter a number of days, 1 or more' });
    if (!v) return;
    const cutoff = Date.now() - Number(v) * DAY;
    const old = saved.filter(c => !c.pinned && !c.running && !c.chat && (c.lastModified || 0) < cutoff);
    if (!old.length) { actions.toast(`Nothing has been idle for more than ${v} days`); return; }
    if (!await confirmDialog({ title: `Archive ${old.length} conversation${old.length === 1 ? '' : 's'}?`, message: 'They move to Archived and can be restored from there.', confirmLabel: 'Archive' })) return;
    const rs = await Promise.allSettled(old.map(c => api.archive(c.sessionId, true)));
    actions.toast(`Archived ${rs.filter(r => r.status === 'fulfilled').length}`);
  };


  const pin = (c: Conversation, on: boolean) => api.pin(c.sessionId, on).catch(err => actions.toast(err.message, 'error'));
  const archive = (c: Conversation, on: boolean) => api.archive(c.sessionId, on).then(() => actions.toast(on ? `Archived "${c.title}"` : `Restored "${c.title}"`)).catch(err => actions.toast(err.message, 'error'));
  const remove = async (c: Conversation) => {
    if (!await confirmDialog({ title: `Delete "${c.title}"?`, message: 'The transcript is removed from disk, so it can no longer be resumed here or in Claude Code. Archive it instead to keep it out of the way.', confirmLabel: 'Delete', danger: true })) return;
    try { await api.deleteConversation(c.sessionId); actions.closeTab(`resume:${c.sessionId}`); actions.toast(`Deleted "${c.title}"`); }
    catch (err: any) { actions.toast(err.message, 'error'); }
  };
  const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => actions.toast(`Copied ${what}`), () => actions.toast('The browser blocked clipboard access', 'error'));
  // A live one opens where it is running: its chat, or its session. The rest resume from the transcript.
  const resume = (c: Conversation) => c.chat ? actions.go({ kind: 'chat', chatId: c.chat.id, title: c.title })
    : c.running ? actions.go({ kind: 'session', id: c.running.id })
    : actions.go({ kind: 'resume', sessionId: c.sessionId, cwd: c.cwd, title: c.title });
  const openSplit = (c: Conversation) => c.chat ? actions.openSplit({ kind: 'chat', chatId: c.chat.id, title: c.title })
    : c.running ? actions.openSplit({ kind: 'session', id: c.running.id })
    : actions.openSplit({ kind: 'resume', sessionId: c.sessionId, cwd: c.cwd, title: c.title });
  const items = (c: Conversation): MenuItem[] => [
    { label: 'Open', icon: MessageSquare, onSelect: () => resume(c) },
    { label: 'Open in split view', icon: Columns2, onSelect: () => openSplit(c) },
    ...(c.chat ? [isUnread(c.chat.id) ? { label: 'Mark as read', icon: Check, onSelect: () => markRead(c.chat!.id) } : { label: 'Mark as unread', icon: CircleDot, onSelect: () => markUnread(c.chat!.id) }] : []),
    { label: 'Rename', icon: Pencil, onSelect: () => setRenaming(c.sessionId) },
    { label: 'Fork chat', icon: GitBranch, onSelect: () => c.chat ? forkChat(c.chat.id) : forkConversation(c.sessionId) },
    c.pinned ? { label: 'Unpin', icon: PinOff, onSelect: () => pin(c, false) } : { label: 'Pin to top', icon: Pin, onSelect: () => pin(c, true) },
    c.archived ? { label: 'Restore from archive', icon: ArchiveRestore, onSelect: () => archive(c, false) } : { label: 'Archive', icon: Archive, onSelect: () => archive(c, true) },
    isMuted(c.sessionId, c.chat?.id) ? { label: 'Unmute notifications', icon: Bell, onSelect: () => setMuted(false, c.sessionId, c.chat?.id) } : { label: 'Mute notifications', icon: BellOff, onSelect: () => setMuted(true, c.sessionId, c.chat?.id) },
    { label: 'Move to project…', icon: FolderInput, onSelect: () => openMove(c.sessionId, c.title, c.locatedBy === 'pinned' ? c.worktree : null) },
    'separator',
    { label: 'Send last reply to a chat…', icon: Send, onSelect: () => forwardLastReply(c.sessionId, { title: c.title }) },
    { label: 'Export as markdown', icon: Download, onSelect: () => exportConversation(c.sessionId) },
    { label: 'Open a terminal here', icon: SquareTerminal, onSelect: () => openTerminal(c.cwd), disabled: !c.cwd },
    { label: 'Copy resume command', icon: Copy, onSelect: () => copy(`cd "${c.cwd}"; claude --resume ${c.sessionId}`, 'the resume command') },
    'separator',
    { label: 'Delete…', icon: Trash2, danger: true, onSelect: () => remove(c) },
  ];

  const row = (c: Conversation) => {
    const selected = (view.kind === 'resume' && view.sessionId === c.sessionId) || (view.kind === 'chat' && view.chatId === c.chat?.id) || (view.kind === 'session' && view.id === c.running?.id);
    const live = c.chat?.status || c.running?.state;
    const unread = isUnread(c.chat?.id);
    if (renaming === c.sessionId) return (
      <div key={c.sessionId} className="row"><InlineRename value={c.title} onCancel={() => setRenaming(null)} onSave={v => { setRenaming(null); saveRename(c.sessionId, v, c.title); }} /></div>
    );
    return (
      <div key={c.sessionId} className="group relative flex items-center" onContextMenu={e => openMenu(e, picked.size > 1 && picked.has(c.sessionId) ? bulkItems : items(c))}>
        <input type="checkbox" className={`absolute left-1.5 z-10 h-3.5 w-3.5 cursor-pointer accent-[var(--accent)] ${picked.size ? '' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'}`} checked={picked.has(c.sessionId)} aria-label={`Select ${c.title}`} onChange={() => { toggle(c.sessionId); anchor.current = c.sessionId; }} onClick={e => e.stopPropagation()} />
        <button className="row" style={picked.has(c.sessionId) ? { background: 'var(--selected)' } : undefined} aria-current={selected ? 'true' : undefined} data-unread={unread || undefined} title={`${c.firstPrompt}\n${c.repo ? `${c.repo}${c.branch ? ' / ' + c.branch : ''}` : shortPath(c.cwd)}${c.locatedBy && c.locatedBy !== 'cwd' ? `\n(placed by ${c.locatedBy})` : ''}${c.autoArchived ? '\n(archived after two weeks idle)' : ''}`} onClick={e => onRowClick(e, c)} onDoubleClick={() => setRenaming(c.sessionId)} onKeyDown={e => { if (e.key === 'F2') { e.preventDefault(); setRenaming(c.sessionId); } }}>
          {live && <span className="dot" data-s={live} aria-label={live} />}
          {c.pinned && <Pin size={11} className="shrink-0 text-fg-faint" aria-label="Pinned" />}
          <span className={`grow ${c.archived ? 'text-fg-muted' : ''}`}>{c.title}</span>
          {unread && <UnreadDot />}
          <BackgroundCount n={c.chat?.background || 0} />
          <span className="num text-[10px] text-fg-faint">{age(c.lastModified)}</span>
        </button>
      </div>
    );
  };

  return (
    <div className="mb-3">
      <SectionHeader name="convos" label="Recent conversations" count={saved.length} />
      {open && (
        <>
          <input className="input mb-1 w-full" type="search" placeholder="Filter by title, repo, or branch" value={filter} onChange={e => actions.setConvoFilter(e.target.value)} />
          <div className="mb-1 flex items-center gap-1">
            <select className="input h-6 min-w-0 flex-1 py-0 text-[11px]" value={sort} onChange={e => setSort(e.target.value as Sort)} aria-label="Sort conversations">
              {(Object.keys(SORTS) as Sort[]).map(k => <option key={k} value={k}>{SORTS[k]}</option>)}
            </select>
            <select className="input h-6 min-w-0 flex-1 py-0 text-[11px]" value={group} onChange={e => setGroup(e.target.value as Group)} aria-label="Group conversations">
              {(Object.keys(GROUPS) as Group[]).map(k => <option key={k} value={k}>{GROUPS[k]}</option>)}
            </select>
            <button className="iconbtn shrink-0" style={{ width: 24, height: 24 }} aria-label="More actions" aria-haspopup="menu" title="More actions" onClick={e => openMenu(e, [{ label: 'Archive all inactive…', icon: Archive, onSelect: archiveInactive }])}><MoreHorizontal size={14} aria-hidden="true" /></button>
          </div>
          {chosen.length > 0 && (
            <div className="mb-1 flex flex-wrap items-center gap-1 rounded-md border border-line bg-surface px-1.5 py-1 text-[11px]" role="toolbar" aria-label="Selected conversations">
              <span className="num mr-auto text-fg-muted">{chosen.length} selected</span>
              <button className="btn sm ghost" onClick={() => bulk(allPinned ? 'Unpinned' : 'Pinned', c => api.pin(c.sessionId, !allPinned))}>{allPinned ? 'Unpin' : 'Pin'}</button>
              <button className="btn sm ghost" onClick={() => bulk(allArchived ? 'Restored' : 'Archived', c => api.archive(c.sessionId, !allArchived))}>{allArchived ? 'Restore' : 'Archive'}</button>
              <button className="btn sm ghost" onClick={() => { markRead(...chosen.map(c => c.chat?.id)); setPicked(new Set()); }}>Mark read</button>
              <button className="btn sm ghost danger" onClick={bulkDelete}>Delete</button>
              <button className="iconbtn" style={{ width: 22, height: 22 }} aria-label="Clear selection" onClick={() => setPicked(new Set())}><X size={12} aria-hidden="true" /></button>
            </div>
          )}
          {groups.map(g => (
            <div key={g.name ?? 'all'}>
              {g.name && <div className="px-2 pb-0.5 pt-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-fg-faint">{g.name} <span className="num font-normal">{g.rows.length}</span></div>}
              {g.rows.map(row)}
            </div>
          ))}
          {saved.length > 80 && <div className="px-2 py-1 text-[11px] text-fg-faint">{saved.length - 80} more. Narrow the filter to see them.</div>}
          {archived.length > 0 && (
            <>
              <button className="section-title mt-1 w-full" onClick={() => setArchivedOpen(o => !o)} aria-expanded={archivedOpen}>
                {archivedOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                <Archive size={13} aria-hidden="true" /> Archived
                <span className="count num">{archived.length}</span>
              </button>
              {archivedOpen && archived.slice(0, 80).map(row)}
            </>
          )}
        </>
      )}
      {menu}
    </div>
  );
}
