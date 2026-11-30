import { useSyncExternalStore } from 'react';
import { getState, subscribeStore } from './store';
import { POPOUT } from './popout';
import type { ChatStatus } from './api';

// Chats that produced output (finished a turn, or need you) while you were not looking at them stay marked until you open them.
// Keyed by chat id; kept in localStorage so a reload does not forget.

let marked: Record<string, number> = (() => { try { return JSON.parse(localStorage.getItem('fleet.unread') || '{}') || {}; } catch { return {}; } })();
const listeners = new Set<() => void>();
const save = () => { try { localStorage.setItem('fleet.unread', JSON.stringify(marked)); } catch {} listeners.forEach(l => l()); };

export const isUnread = (key?: string | null) => !!key && key in marked;
export const useUnread = (key?: string | null) => useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l); }, () => !!key && key in marked);
export const markUnread = (key: string) => { if (!(key in marked)) { marked = { ...marked, [key]: Date.now() }; save(); } };
export const markRead = (...keys: (string | null | undefined)[]) => {
  const hit = keys.filter((k): k is string => !!k && k in marked);
  if (!hit.length) return;
  marked = { ...marked }; for (const k of hit) delete marked[k];
  save();
};

/** Chat ids shown on screen right now: the focused pane's, and the other pane's. */
function visibleChats(): string[] {
  if (document.hidden) return [];
  const { view, other } = getState();
  return [view, other].flatMap(v => v?.kind === 'chat' ? [v.chatId] : []);
}

let started = false;
/** Watches chat status changes and the view. Call once from the app root. */
export function startUnreadTracker() {
  if (started || POPOUT) return; started = true;
  const seen = new Map<string, ChatStatus>();
  let first = true;
  const sync = () => {
    const chats = getState().snapshot?.chats;
    if (!chats) return;
    const looking = visibleChats();
    for (const c of chats) {
      const before = seen.get(c.id);
      seen.set(c.id, c.status);
      if (first || before == null || before === c.status || looking.includes(c.id)) continue;
      if (c.status === 'needs-you' || (before === 'running' && c.status === 'idle')) markUnread(c.id);
    }
    first = false;
    // Chats that no longer exist cannot be opened, so they are not unread any more.
    const gone = Object.keys(marked).filter(k => !seen.has(k) && !chats.some(c => c.id === k));
    if (gone.length) markRead(...gone);
    markRead(...looking);
  };
  subscribeStore(sync);
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('focus', sync);
  sync();
}
