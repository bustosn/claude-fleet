import { useEffect, useRef, useSyncExternalStore, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { X, type LucideIcon } from 'lucide-react';
import type { ChatStatus, ChatSummary, TodoItem } from '../../lib/api';
import type { ArtifactLink } from '../../lib/artifacts';

// Panes on the right of a chat (Changes, PR, Details, and whatever else registers): a button each in the chat header, one open at a time,
// the width dragged from the pane's left edge. Which pane is open and how wide is remembered per chat.

/** What a pane gets from the chat it sits beside. `edits` counts finished file edits, so a pane can refresh when files change. */
export interface PaneContext {
  chatId: string; summary: ChatSummary | null; status: ChatStatus; todos: TodoItem[]; edits: number;
  /** What this chat has published as artifacts, oldest first. */
  artifacts: ArtifactLink[];
  /** Opens another pane of this chat (with an argument for it, see usePaneArg), or closes the open one. */
  open: (id: string, arg?: unknown) => void; close: () => void;
}
export interface PaneDef {
  id: string; label: string; icon: LucideIcon;
  /** Like "Alt+G": Alt, Shift, and Mod (Ctrl, or Cmd on a Mac), then a letter or digit. Toggles the pane. */
  shortcut?: string;
  /** Lower comes first in the header. */
  order?: number;
  render: (ctx: PaneContext) => ReactNode;
  /** Replaces the plain icon button in the header, e.g. with a status chip. `toggle` opens or closes the pane. */
  button?: (ctx: PaneContext, s: { open: boolean; toggle: () => void }) => ReactNode;
}

type Saved = Record<string, { open: string | null; width: number }>;
const KEY = 'fleet.chat.panes';
const read = (): Saved => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; } };
let saved: Saved = read();
const panes = new Map<string, PaneDef>();
const args = new Map<string, { arg: unknown; at: number }>();
let version = 0;
const listeners = new Set<() => void>();
const bump = () => { version++; for (const l of listeners) l(); };
const useVersion = () => useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l); }, () => version);
const persist = () => {
  // Chats come and go; keep the 200 most recently touched.
  const keys = Object.keys(saved); if (keys.length > 200) for (const k of keys.slice(0, keys.length - 200)) delete saved[k];
  try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch {}
};
const DEFAULT_WIDTH = 460, MIN_WIDTH = 300;

export function registerPane(def: PaneDef) { panes.set(def.id, def); bump(); }
const sorted = () => [...panes.values()].sort((a, b) => (a.order ?? 50) - (b.order ?? 50));
const stateOf = (chatId: string) => saved[chatId] || { open: null, width: DEFAULT_WIDTH };
const setState = (chatId: string, patch: Partial<Saved[string]>) => { const cur = stateOf(chatId); delete saved[chatId]; saved[chatId] = { ...cur, ...patch }; persist(); bump(); };

/** Opens a pane beside a chat, from anywhere (a link in the transcript, another pane). `arg` reaches the pane through usePaneArg. */
export function openPane(chatId: string, id: string, arg?: unknown) {
  if (arg !== undefined) args.set(`${chatId}\n${id}`, { arg, at: Date.now() });
  setState(chatId, { open: id });
}
export function closePane(chatId: string) { setState(chatId, { open: null }); }
export function togglePane(chatId: string, id: string) { setState(chatId, { open: stateOf(chatId).open === id ? null : id }); }
/** The latest argument openPane passed to this pane, with when (so the same argument twice is two requests). */
export function usePaneArg<T>(chatId: string, id: string): { arg: T; at: number } | null {
  useVersion();
  return (args.get(`${chatId}\n${id}`) as { arg: T; at: number } | undefined) || null;
}
export function usePaneOpen(chatId: string): string | null { useVersion(); return stateOf(chatId).open; }

const matches = (shortcut: string, e: KeyboardEvent) => {
  const parts = shortcut.split('+'), k = parts.pop()!.toLowerCase();
  const want = (m: string) => parts.some(p => p.toLowerCase() === m);
  if (want('alt') !== e.altKey || want('shift') !== e.shiftKey || want('mod') !== (e.ctrlKey || e.metaKey)) return false;
  return e.code === (/^\d$/.test(k) ? `Digit${k}` : `Key${k.toUpperCase()}`);
};

/** The header buttons, one per registered pane, and their shortcuts. */
export function PaneButtons({ ctx }: { ctx: PaneContext }) {
  useVersion();
  const open = stateOf(ctx.chatId).open;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const p = sorted().find(p => p.shortcut && matches(p.shortcut, e));
      if (p) { e.preventDefault(); togglePane(ctx.chatId, p.id); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [ctx.chatId]);
  return <>{sorted().map(p => {
    const toggle = () => togglePane(ctx.chatId, p.id);
    if (p.button) return <span key={p.id} className="inline-flex">{p.button(ctx, { open: open === p.id, toggle })}</span>;
    const Icon = p.icon;
    return <button key={p.id} className={`iconbtn pane-btn ${open === p.id ? 'on' : ''}`} onClick={toggle} aria-pressed={open === p.id}
      title={`${p.label}${p.shortcut ? ` (${p.shortcut})` : ''}`} aria-label={p.label}><Icon size={15} aria-hidden="true" /></button>;
  })}</>;
}

/** The open pane, if any, at its width, with a drag handle on its left edge. */
export function PaneHost({ ctx }: { ctx: PaneContext }) {
  useVersion();
  const { open, width } = stateOf(ctx.chatId);
  const box = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; w: number } | null>(null);
  const p = open ? panes.get(open) : undefined;
  if (!p) return null;
  const max = () => Math.max(MIN_WIDTH, Math.round(innerWidth * 0.7));
  const onDown = (e: RPointerEvent<HTMLDivElement>) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, w: box.current?.offsetWidth || width }; };
  const onMove = (e: RPointerEvent<HTMLDivElement>) => {
    if (!drag.current || !box.current) return;
    box.current.style.width = `${Math.min(max(), Math.max(MIN_WIDTH, drag.current.w + drag.current.x - e.clientX))}px`;
  };
  const onUp = () => { if (!drag.current) return; drag.current = null; if (box.current) setState(ctx.chatId, { width: box.current.offsetWidth }); };
  const Icon = p.icon;
  return (
    <aside ref={box} className="chat-pane" style={{ width: Math.min(width, max()) }} aria-label={p.label}>
      <div className="chat-pane-resize" role="separator" aria-orientation="vertical" aria-label="Resize the pane" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        onDoubleClick={() => setState(ctx.chatId, { width: DEFAULT_WIDTH })} />
      <div className="chat-pane-head">
        <Icon size={14} className="shrink-0 text-fg-faint" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate font-semibold">{p.label}</span>
        <button className="iconbtn h-6 w-6" onClick={() => closePane(ctx.chatId)} title={`Close${p.shortcut ? ` (${p.shortcut})` : ''}`} aria-label="Close the pane"><X size={14} aria-hidden="true" /></button>
      </div>
      <div className="chat-pane-body">{p.render(ctx)}</div>
    </aside>
  );
}
