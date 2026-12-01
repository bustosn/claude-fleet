import { useEffect, useRef } from 'react';
import { actions, getState, useStore } from '../lib/store';
import { openHerdr } from '../lib/terminal';
import type { ChatStatus, ChatSummary, TaskStatus, TaskSummary } from '../lib/api';
import { playChime, shouldAlert, getPrefs, type NotifyKind } from '../lib/prefs';

const BASE_TITLE = 'Fleet';

/** Chats and board tasks waiting on you: the tab title's count, and what the taskbar badge shows. */
export function countWaiting(chats: ChatSummary[] | undefined, tasks: TaskSummary[] | undefined) {
  const taskChats = new Set((tasks || []).map(t => t.chatId));
  return (chats || []).filter(c => c.status === 'needs-you' && !taskChats.has(c.id)).length
    + (tasks || []).filter(t => t.status === 'review' || t.status === 'blocked' || t.status === 'failed').length;
}

/** One alert: honours the Settings (type on, chat not muted, quiet hours, only-when-unfocused), plays the chime, and shows the desktop notification once the browser allows it.
 *  Returns the notification so the caller can attach a click handler. */
function fire(kind: NotifyKind, mute: (string | null | undefined)[], title: string, opts: NotificationOptions): Notification | null {
  if (!shouldAlert(kind, ...mute)) return null;
  if (getPrefs().notify.sound) playChime();
  return typeof Notification !== 'undefined' && Notification.permission === 'granted' ? new Notification(title, opts) : null;
}

/** Tells you when a chat is waiting on you while you are somewhere else: a tab-title count always, and a desktop notification
 *  (once the browser allows it) when this window is hidden or the chat is not the one on screen. Renders nothing. */
export function Notifier() {
  const chats = useStore(s => s.snapshot?.chats);
  const tasks = useStore(s => s.snapshot?.tasks);
  const seen = useRef(new Map<string, ChatStatus>());
  const tasksSeen = useRef<Map<string, TaskStatus> | null>(null);

  // Browsers only grant notifications after a gesture, so ask on the first click anywhere.
  useEffect(() => {
    if (typeof Notification === 'undefined' || Notification.permission !== 'default') return;
    const ask = () => { Notification.requestPermission().catch(() => {}); };
    window.addEventListener('pointerdown', ask, { once: true });
    return () => window.removeEventListener('pointerdown', ask);
  }, []);

  // Board tasks: one notification when a card lands in Needs you. Their chats are left to this, not the per-chat one below.
  useEffect(() => {
    if (!tasks) return;
    const first = !tasksSeen.current;
    const before = tasksSeen.current || new Map<string, TaskStatus>();
    tasksSeen.current = new Map(tasks.map(t => [t.id, t.status]));
    if (first) return;
    for (const t of tasks) {
      const was = before.get(t.id);
      if (was === t.status || !(t.status === 'review' || t.status === 'blocked' || t.status === 'failed')) continue;
      const n = fire('task', [t.chatId], t.status === 'review' ? `Ready for review: ${t.title}` : t.status === 'blocked' ? `Blocked: ${t.title}` : `Failed: ${t.title}`, {
        body: (t.status === 'failed' ? t.error : t.summary)?.replace(/[#*`_>]/g, '').slice(0, 180) || '', tag: `fleet-task-${t.id}`,
      });
      if (n) n.onclick = () => { window.focus(); actions.go({ kind: 'overview' }); n.close(); };
    }
  }, [tasks]);

  // herdr agents: one notification when one becomes blocked (needs you) or finishes a turn, unless you are already looking at herdr.
  const agents = useStore(s => s.snapshot?.herdr.agents);
  const agentsSeen = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    if (!agents) return;
    const before = agentsSeen.current;
    agentsSeen.current = new Map(agents.map(a => [a.paneId, a.status]));
    if (!before) return;
    const { view, snapshot } = getState();
    const looking = !document.hidden && view.kind === 'terminal' && !!snapshot?.terminals.find(t => t.id === view.id)?.herdr;
    if (looking) return;
    for (const a of agents) {
      const was = before.get(a.paneId);
      if (!was || was === a.status || !(a.status === 'blocked' || a.status === 'done')) continue;
      const n = fire('herdr', [], a.status === 'blocked' ? `${a.agent} needs you` : `${a.agent} finished`, { body: `${a.title || a.workspace} · ${a.workspace}`, tag: `fleet-herdr-${a.paneId}` });
      if (n) n.onclick = () => { window.focus(); openHerdr(undefined, a.paneId); n.close(); };
    }
  }, [agents]);

  useEffect(() => {
    if (!chats) return;
    const waiting = countWaiting(chats, tasks);
    document.title = waiting ? `(${waiting}) ${BASE_TITLE}` : BASE_TITLE;

    const first = seen.current.size === 0;
    for (const c of chats) {
      if (c.taskId) { seen.current.set(c.id, c.status); continue; }
      const before = seen.current.get(c.id);
      seen.current.set(c.id, c.status);
      if (first || before === c.status) continue;
      const v = getState().view;
      const looking = !document.hidden && v.kind === 'chat' && v.chatId === c.id;
      if (looking) continue;
      const needs = c.status === 'needs-you';
      const finished = before === 'running' && c.status === 'idle' && document.hidden;
      if (!needs && !finished) continue;
      const first_ = c.pending[0];
      const asks = !!(first_?.questions?.length || first_?.plan);
      const n = fire(!needs ? 'finished' : asks ? 'question' : 'perm', [c.sessionId, c.id], needs ? `${c.title} needs you` : `${c.title} finished`, {
        body: needs ? (first_?.questions?.[0]?.question || (first_?.plan ? 'A plan is ready for review' : `${first_?.toolName || 'A tool'} is waiting for permission`)) : 'Ready for your next message',
        tag: `fleet-${c.id}`, silent: false,
      });
      if (n) n.onclick = () => { window.focus(); actions.go({ kind: 'chat', chatId: c.id }); n.close(); };
    }
  }, [chats, tasks]);

  return null;
}
