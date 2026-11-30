import { useEffect, useSyncExternalStore } from 'react';
import { isMac } from './platform';

// The app's keyboard shortcuts in one place. Each has an id, a label, a group for the overlay (Ctrl+/), default keys and a handler;
// the person can rebind any of them in the overlay (kept in localStorage). Register from any module:
//   registerShortcut({ id: 'chat.focus', label: 'Focus the composer', group: 'Chats', keys: 'Mod+Shift+L', handler: () => focusComposer() });
// or from a component, for as long as it is mounted: useShortcut({ ...same, handler }).
// Keys read "Mod+Shift+T": Mod is Cmd on a Mac and Ctrl elsewhere (Ctrl there is written "Ctrl"), then Alt, Shift, and one key
// (a letter, digit, F1..F12, or Tab, Enter, Escape, Left, Right, Up, Down, [, ], /, ...). A shortcut needs Mod, Ctrl or Alt unless `bare` is set.

export interface Shortcut {
  id: string; label: string; group: string;
  /** Default keys; '' for none until the person binds one. */
  keys: string;
  handler: (e: KeyboardEvent) => void;
  /** Skipped while this returns false. */
  when?: () => boolean;
  /** Runs while a text field has focus even with no modifier. Default: only combos with Mod, Ctrl or Alt fire from a field. */
  bare?: boolean;
  /** The browser (not the Electron app) keeps this one for itself. Shown in the overlay. */
  browserReserved?: boolean;
}
/** A shortcut handled where the key is pressed (the composer, a grid). Listed in the overlay, not rebindable. */
export interface LocalShortcut { label: string; group: string; keys: string }

const defs = new Map<string, Shortcut>();
const locals: LocalShortcut[] = [];
let overrides: Record<string, string> = (() => { try { return JSON.parse(localStorage.getItem('fleet.shortcuts') || '{}') || {}; } catch { return {}; } })();
let version = 0;
const listeners = new Set<() => void>();
const bump = () => { version++; listeners.forEach(l => l()); };
const saveOverrides = () => { try { localStorage.setItem('fleet.shortcuts', JSON.stringify(overrides)); } catch {} bump(); };

export function registerShortcut(s: Shortcut): () => void {
  defs.set(s.id, s); bump();
  return () => { if (defs.get(s.id) === s) { defs.delete(s.id); bump(); } };
}
export function registerLocalShortcut(s: LocalShortcut) { if (!locals.some(l => l.label === s.label && l.group === s.group)) { locals.push(s); bump(); } }

/** Registers for the lifetime of the calling component; the latest handler always runs. */
export function useShortcut(s: Shortcut) {
  // Set during render on purpose: the handler and `when` are replaced each render so they never see stale state.
  const fresh = !defs.has(s.id);
  defs.set(s.id, s);
  useEffect(() => { if (fresh) bump(); return () => { defs.delete(s.id); bump(); }; }, [s.id]);
}

export const effectiveKeys = (id: string) => { const s = defs.get(id); return s ? (id in overrides ? overrides[id] : s.keys) : ''; };
export const isCustom = (id: string) => id in overrides;
export const setKeys = (id: string, keys: string) => { const s = defs.get(id); if (!s) return; if (keys === s.keys) delete overrides[id]; else overrides[id] = keys; saveOverrides(); };
export const resetShortcut = (id: string) => { delete overrides[id]; saveOverrides(); };
export const resetAllShortcuts = () => { overrides = {}; saveOverrides(); };
/** Other shortcuts already bound to these keys. */
export const conflicts = (id: string, keys: string) => keys ? [...defs.values()].filter(s => s.id !== id && effectiveKeys(s.id) === keys) : [];

export function useShortcutList() {
  useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l); }, () => version);
  return { shortcuts: [...defs.values()], locals };
}

const NAMED: Record<string, string> = { Tab: 'Tab', Enter: 'Enter', Escape: 'Escape', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Backspace: 'Backspace', Delete: 'Delete', Space: 'Space', Slash: '/', BracketLeft: '[', BracketRight: ']', Comma: ',', Period: '.', Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`', Semicolon: ';', Quote: "'", Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', F2: 'F2' };

/** "Mod+Shift+T" for a key event, or null while only modifiers are down. Uses the physical key, so Shift+1 stays "1". */
export function comboOf(e: KeyboardEvent): string | null {
  let key = NAMED[e.code];
  if (!key) key = /^Key([A-Z])$/.test(e.code) ? e.code.slice(3) : /^Digit(\d)$/.test(e.code) ? e.code.slice(5) : /^F\d{1,2}$/.test(e.code) ? e.code : /^Numpad(\d)$/.test(e.code) ? e.code.slice(6) : '';
  if (!key) return null;
  const parts: string[] = [];
  if (isMac ? e.metaKey : e.ctrlKey) parts.push('Mod');
  if (isMac && e.ctrlKey) parts.push('Ctrl');
  if (!isMac && e.metaKey) parts.push('Meta');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  return [...parts, key].join('+');
}

/** How a combo reads on this machine: Mod+Shift+T is "Ctrl+Shift+T" or "⌘⇧T". */
export function labelKeys(keys: string): string {
  if (!keys) return '';
  const p = keys.split('+');
  if (!isMac) return p.map(x => x === 'Mod' ? 'Ctrl' : x).join('+');
  return p.map(x => x === 'Mod' ? '⌘' : x === 'Ctrl' ? '⌃' : x === 'Alt' ? '⌥' : x === 'Shift' ? '⇧' : x).join('');
}

const inField = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
let recording = 0;
/** The overlay holds this while it records a new binding, so the keys it captures do not also fire their shortcut. */
export const setRecording = (on: boolean) => { recording += on ? 1 : -1; };

let installed = false;
/** Starts the one window key listener. Call once from the app root. */
export function installShortcuts() {
  if (installed) return; installed = true;
  window.addEventListener('keydown', e => {
    // A key a terminal or editor already handled (Cmd+K clears the terminal) is left alone.
    if (e.defaultPrevented || recording || e.isComposing) return;
    const combo = comboOf(e);
    if (!combo) return;
    const hasMod = /(^|\+)(Mod|Ctrl|Alt|Meta)\+/.test(combo);
    for (const s of defs.values()) {
      if (effectiveKeys(s.id) !== combo) continue;
      if (!hasMod && !s.bare && inField(e.target)) continue;
      if (s.when && !s.when()) continue;
      e.preventDefault();
      s.handler(e);
      return;
    }
  });
}

// The shortcuts handled where the key is pressed. Listed so the overlay is the whole story.
for (const l of [
  { group: 'Composer', label: 'Send the message', keys: 'Enter' },
  { group: 'Composer', label: 'New line', keys: 'Shift+Enter' },
  { group: 'Composer', label: 'Cycle permission mode', keys: 'Shift+Tab' },
  { group: 'Composer', label: 'Paste an image from the clipboard', keys: 'Alt+V' },
  { group: 'Composer', label: 'Pick the highlighted file or command', keys: 'Tab' },
  { group: 'Composer', label: 'Reference a file', keys: '@' },
  { group: 'Composer', label: 'Slash commands', keys: '/' },
  { group: 'Lists and menus', label: 'Rename the focused sidebar row', keys: 'F2' },
  { group: 'Lists and menus', label: 'Open the row menu', keys: 'Shift+F10' },
  { group: 'Lists and menus', label: 'Close the focused tab', keys: 'Delete' },
  { group: 'Lists and menus', label: 'Move in a menu or list', keys: 'Up' },
  { group: 'Lists and menus', label: 'Close the palette, a menu or a dialog', keys: 'Escape' },
] as LocalShortcut[]) locals.push(l);
