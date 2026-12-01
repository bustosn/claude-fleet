import { useSyncExternalStore } from 'react';
import { actions, getState, isPage, subscribeStore, tabKey, type View } from './store';
import { POPOUT } from './popout';
import { isMac } from './platform';
import { effectiveKeys, registerShortcut } from './shortcuts';

// Where you have been: recently used views (for Ctrl+Tab), closed tabs (for reopening), and a back/forward history.
// Fed by watching the store, so every way of changing the view is covered.

const keyOf = (v: View) => v.kind === 'overview' ? 'overview' : tabKey(v);
const shown = (v: View) => v.kind === 'overview' || isPage(v) || getState().tabs.some(t => t.key === tabKey(v));

let mru: View[] = [getState().view];
let closed: View[] = [];
let hist: View[] = [getState().view];
let at = 0;
let moving = false;
let lastKey = keyOf(getState().view);
let lastTabs = getState().tabs;

export type Switcher = { items: View[]; index: number } | null;
let switcher: Switcher = null;
const listeners = new Set<() => void>();
const setSwitcher = (s: Switcher) => { switcher = s; listeners.forEach(l => l()); };
export const useSwitcher = () => useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l); }, () => switcher);

function track() {
  const s = getState();
  // Tabs that went away, for Ctrl+Shift+T.
  if (s.tabs !== lastTabs) {
    const now = new Set(s.tabs.map(t => t.key));
    for (const t of lastTabs) if (!now.has(t.key)) { closed = [t.view, ...closed.filter(v => tabKey(v) !== t.key)].slice(0, 20); }
    for (const k of now) closed = closed.filter(v => tabKey(v) !== k);
    lastTabs = s.tabs;
  }
  const k = keyOf(s.view);
  if (k === lastKey) return;
  lastKey = k;
  mru = [s.view, ...mru.filter(v => keyOf(v) !== k)].slice(0, 30);
  if (!moving) { hist = [...hist.slice(0, at + 1), s.view].slice(-60); at = hist.length - 1; }
}
if (!POPOUT) subscribeStore(track);

const live = () => mru.filter(shown);

/** Recently used views, most recent first, that are still open. */
export const recentViews = live;

function step(dir: 1 | -1) {
  const items = live();
  if (items.length < 2) return;
  const holds = /(^|\+)(Mod|Ctrl)\+/.test(effectiveKeys('nav.next-tab'));
  if (!holds) { actions.go(items[dir === 1 ? 1 : items.length - 1]); return; }
  const index = switcher ? (switcher.index + dir + switcher.items.length) % switcher.items.length : dir === 1 ? 1 : items.length - 1;
  setSwitcher({ items: switcher?.items || items, index });
}
const commit = () => { const s = switcher; setSwitcher(null); if (s) actions.go(s.items[s.index]); };

function travel(delta: number) {
  // Skip entries whose tab has since been closed.
  let i = at + delta;
  while (i >= 0 && i < hist.length && !shown(hist[i])) i += delta;
  if (i < 0 || i >= hist.length) return;
  at = i; moving = true;
  try { actions.go(hist[i]); } finally { moving = false; }
}

const tabAt = (n: number) => { const t = getState().tabs; const tab = n === 9 ? t[t.length - 1] : t[n - 1]; if (tab) actions.go(tab.view); };
const current = () => { const s = getState(); return s.view.kind !== 'overview' && !isPage(s.view) ? tabKey(s.view) : null; };
// Ctrl on a Mac too: Cmd+Tab is the system's.
const CT = isMac ? 'Ctrl' : 'Mod';

/** Registers the tab and history shortcuts. In a browser, Chrome keeps Ctrl+Tab, Ctrl+W, Ctrl+N and Ctrl+Shift+T for itself; the desktop app delivers them. */
export function registerNavShortcuts() {
  if (POPOUT) return;
  window.addEventListener('keyup', e => { if (switcher && e.key === 'Control') commit(); });
  window.addEventListener('keydown', e => { if (switcher && e.key === 'Escape') { e.stopPropagation(); setSwitcher(null); } }, true);
  window.addEventListener('blur', () => { if (switcher) setSwitcher(null); });
  registerShortcut({ id: 'nav.next-tab', label: 'Next recently used tab', group: 'Tabs', keys: `${CT}+Tab`, handler: () => step(1), browserReserved: true });
  registerShortcut({ id: 'nav.prev-tab', label: 'Previous recently used tab', group: 'Tabs', keys: `${CT}+Shift+Tab`, handler: () => step(-1), browserReserved: true });
  for (let n = 1; n <= 9; n++) registerShortcut({ id: `nav.tab-${n}`, label: n === 9 ? 'Jump to the last tab' : `Jump to tab ${n}`, group: 'Tabs', keys: `Mod+${n}`, handler: () => tabAt(n), browserReserved: true });
  registerShortcut({ id: 'nav.new-chat', label: 'New chat', group: 'Tabs', keys: 'Mod+N', handler: () => actions.go({ kind: 'new-chat' }), browserReserved: true });
  registerShortcut({ id: 'nav.close-tab', label: 'Close the current tab', group: 'Tabs', keys: 'Mod+W', handler: () => { const k = current(); if (k) actions.closeTab(k); }, when: () => !!current(), browserReserved: true });
  registerShortcut({ id: 'nav.reopen-tab', label: 'Reopen the last closed tab', group: 'Tabs', keys: 'Mod+Shift+T', handler: () => { const v = closed[0]; if (v) { closed = closed.slice(1); actions.go(v); } }, when: () => closed.length > 0, browserReserved: true });
  registerShortcut({ id: 'nav.back', label: 'Back', group: 'Tabs', keys: 'Alt+Left', handler: () => travel(-1) });
  registerShortcut({ id: 'nav.forward', label: 'Forward', group: 'Tabs', keys: 'Alt+Right', handler: () => travel(1) });
  registerShortcut({ id: 'split.close', label: 'Close the split', group: 'Split view', keys: 'Mod+Alt+W', handler: () => actions.closeSplit(), when: () => !!getState().other });
  registerShortcut({ id: 'split.prev', label: 'Focus the left pane', group: 'Split view', keys: 'Mod+[', handler: () => actions.focusPane(0), when: () => !!getState().other });
  registerShortcut({ id: 'split.next', label: 'Focus the right pane', group: 'Split view', keys: 'Mod+]', handler: () => actions.focusPane(1), when: () => !!getState().other });
}
