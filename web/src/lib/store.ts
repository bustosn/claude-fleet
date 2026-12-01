import { useSyncExternalStore } from 'react';
import type { Snapshot } from './api';
import { POPOUT, poppedWindow, post } from './popout';

export type View =
  | { kind: 'overview' }
  | { kind: 'chat'; chatId: string; title?: string }
  | { kind: 'resume'; sessionId: string; cwd: string; title: string }
  | { kind: 'new-chat'; cwd?: string }
  | { kind: 'worktree'; path: string }
  | { kind: 'session'; id: string }
  | { kind: 'terminal'; id: string }
  | { kind: 'dialogue'; id: string }
  | { kind: 'new-dialogue' }
  | { kind: 'new-task'; cwd?: string; ticket?: string }
  | { kind: 'jira'; create?: boolean }
  /** The SQL workbench. `lookup` opens a new query tab already run, like "cb 123456" from the palette; `at` makes each one distinct. */
  | { kind: 'sql'; lookup?: { name: string; value: string; at: number }; open?: { saved: string; at: number } }
  /** The IDE for one folder. `open` shows a file, at a line when given; `at` makes each request distinct. */
  | { kind: 'ide'; root: string; open?: { path: string; line?: number; at: number } }
  | { kind: 'hub' }
  /** QA runs: the list and New run form, or one run with `id`. */
  | { kind: 'qa'; id?: string }
  | { kind: 'usage' }
  /** Settings: `section` opens one of its sections (see views/settings/sections.tsx). */
  | { kind: 'settings'; section?: string };

/** Open views, like editor tabs. Overview and the pages (see `isPage`) are never tabs. */
export interface Tab { key: string; view: View }

/** The views behind the title bar buttons. They open in place of the current view without adding a tab. */
const PAGES = ['jira', 'sql', 'hub', 'usage', 'settings'] as const;
export const isPage = (v: View) => (PAGES as readonly string[]).includes(v.kind);

export type Theme = 'system' | 'light' | 'dark';

interface State {
  snapshot: Snapshot | null; live: boolean; view: View; tabs: Tab[]; theme: Theme;
  /** Split view: `view` is the focused pane, `other` the one beside it (null when not split), `focus` which side the focused one is on (0 left, 1 right), `splitRatio` the left pane's share. */
  other: View | null; focus: 0 | 1; splitRatio: number;
  sidebarWidth: number; sidebarCollapsed: boolean; paletteOpen: boolean; paletteQuery: string;
  openRepos: Record<string, boolean>; openSections: Record<string, boolean>; convoFilter: string; toast: { id: number; text: string; level: 'info' | 'error' } | null;
}

const read = <T,>(k: string, fallback: T): T => { try { const v = localStorage.getItem(k); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

export function tabKey(v: View): string {
  switch (v.kind) {
    case 'overview': return 'overview';
    case 'chat': return `chat:${v.chatId}`;
    case 'resume': return `resume:${v.sessionId}`;
    case 'new-chat': return 'new-chat';
    case 'worktree': return `wt:${v.path.toLowerCase()}`;
    case 'session': return `session:${v.id}`;
    case 'terminal': return `terminal:${v.id}`;
    case 'dialogue': return `dialogue:${v.id}`;
    case 'new-dialogue': return 'new-dialogue';
    case 'new-task': return 'new-task';
    case 'hub': return 'hub';
    case 'jira': return 'jira';
    case 'sql': return 'sql';
    case 'qa': return v.id ? `qa:${v.id}` : 'qa';
    case 'ide': return `ide:${v.root.toLowerCase()}`;
    case 'usage': return 'usage';
    case 'settings': return 'settings';
  }
}

// A popped-out window holds its one view and leaves the main window's saved tabs alone.
// Pages that older versions saved as tabs are dropped.
const savedTabs = POPOUT ? [{ key: tabKey(POPOUT), view: POPOUT }] : read<Tab[]>('fleet.tabs', []).filter(t => t && t.view && t.key === tabKey(t.view) && !isPage(t.view));
const savedActive = read<string | null>('fleet.tabs.active', null);
const savedPage = (PAGES as readonly string[]).includes(savedActive || '') ? { kind: savedActive } as View : null;

const savedSplit = POPOUT ? null : read<{ other: View; focus: 0 | 1; ratio: number } | null>('fleet.split', null);
const splitOk = !!savedSplit?.other && savedTabs.some(t => t.key === tabKey(savedSplit.other)) && !!(savedPage || savedTabs.some(t => t.key === savedActive));

let state: State = {
  snapshot: null, live: false,
  other: splitOk ? savedSplit!.other : null, focus: splitOk && savedSplit!.focus === 1 ? 1 : 0, splitRatio: splitOk ? Math.min(0.8, Math.max(0.2, Number(savedSplit!.ratio) || 0.5)) : 0.5,
  tabs: savedTabs, view: POPOUT || savedPage || savedTabs.find(t => t.key === savedActive)?.view || { kind: 'overview' },
  theme: read<Theme>('fleet.theme.mode', 'system'),
  sidebarWidth: read('fleet.sidebar.width', 300), sidebarCollapsed: read('fleet.sidebar.collapsed', false), paletteOpen: false, paletteQuery: '',
  // Repos and sidebar sections start collapsed; only what you open stays open.
  openRepos: read('fleet.repos.open', {}), openSections: read('fleet.sections.open', {}), convoFilter: '', toast: null,
};
const listeners = new Set<() => void>();
function set(patch: Partial<State> | ((s: State) => Partial<State>)) {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  for (const l of listeners) l();
}
export const useStore = <T,>(sel: (s: State) => T): T => useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l); }, () => sel(state), () => sel(state));
export const getState = () => state;
export const subscribeStore = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

function persistTabs(tabs: Tab[], view: View) { if (POPOUT) return; write('fleet.tabs', tabs); write('fleet.tabs.active', view.kind === 'overview' ? null : tabKey(view)); }
const persistSplit = (p: { other: View | null; focus: 0 | 1; splitRatio: number }) => { if (!POPOUT) write('fleet.split', p.other ? { other: p.other, focus: p.focus, ratio: p.splitRatio } : null); };
/** Where the split stands after `view` becomes the focused pane: a view already shown in the other pane just takes focus there. */
function splitAfter(s: State, view: View): Pick<State, 'other' | 'focus'> {
  if (!s.other) return { other: null, focus: 0 };
  if (tabKey(view) === tabKey(s.other)) return { other: s.view, focus: s.focus === 0 ? 1 : 0 };
  return { other: s.other, focus: s.focus };
}

export const actions = {
  setSnapshot: (snapshot: Snapshot) => set({ snapshot }),
  setLive: (live: boolean) => set({ live }),
  /** Opens a view in its tab, creating the tab if needed. `replace` swaps an existing tab in place (resume → chat). */
  go: (view: View, opts: { replace?: string } = {}) => set(s => {
    // In a popped-out window, any other view opens in the main window.
    if (POPOUT && (view.kind === 'overview' || tabKey(view) !== tabKey(POPOUT))) { post({ t: 'go', view }); return { paletteOpen: false }; }
    const key = tabKey(view);
    // A view that lives in a popped-out window goes there (a SQL lookup runs in the popped-out SQL view), and that window comes to the front.
    const popped = POPOUT || view.kind === 'overview' ? null : poppedWindow(key);
    if (popped) { post({ t: 'go', view, to: key }); popped.focus(); return { paletteOpen: false }; }
    if (view.kind === 'overview' || isPage(view)) { persistTabs(s.tabs, view); const sp = splitAfter(s, view); persistSplit({ ...sp, splitRatio: s.splitRatio }); return { view, ...sp, paletteOpen: false }; }
    let tabs = s.tabs;
    const at = tabs.findIndex(t => t.key === key);
    const replaceAt = opts.replace ? tabs.findIndex(t => t.key === opts.replace) : -1;
    if (at >= 0) { tabs = tabs.map((t, i) => i === at ? { key, view } : t); if (replaceAt >= 0 && replaceAt !== at) tabs = tabs.filter((_, i) => i !== replaceAt); }
    else if (replaceAt >= 0) tabs = tabs.map((t, i) => i === replaceAt ? { key, view } : t);
    else tabs = [...tabs, { key, view }];
    persistTabs(tabs, view);
    let sp = splitAfter(s, view);
    // A tab replaced in place (resume → chat) that sat in the other pane stays there under its new view.
    if (sp.other && replaceAt >= 0 && opts.replace === tabKey(s.other!)) sp = { other: view, focus: s.focus };
    persistSplit({ ...sp, splitRatio: s.splitRatio });
    return { view, tabs, ...sp, paletteOpen: false };
  }),
  /** Opens a view in a split pane beside the current one (it becomes the focused pane). */
  openSplit: (view: View) => set(s => {
    if (POPOUT || view.kind === 'overview' || isPage(view)) return {};
    const key = tabKey(view);
    if (tabKey(s.view) === key) return {};
    const tabs = s.tabs.some(t => t.key === key) ? s.tabs : [...s.tabs, { key, view }];
    const sp = { other: s.view, focus: 1 as const };
    persistTabs(tabs, view); persistSplit({ ...sp, splitRatio: s.splitRatio });
    return { view, tabs, ...sp, paletteOpen: false };
  }),
  /** Closes the split, keeping the focused pane. */
  closeSplit: () => set(s => { if (!s.other) return {}; persistSplit({ other: null, focus: 0, splitRatio: s.splitRatio }); return { other: null, focus: 0 }; }),
  /** Moves focus to the other pane. */
  focusPane: (i?: 0 | 1) => set(s => {
    if (!s.other || (i != null && i === s.focus)) return {};
    const sp = { other: s.view, focus: (s.focus === 0 ? 1 : 0) as 0 | 1 };
    persistTabs(s.tabs, s.other); persistSplit({ ...sp, splitRatio: s.splitRatio });
    return { view: s.other, ...sp };
  }),
  setSplitRatio: (r: number) => set(s => { const splitRatio = Math.min(0.8, Math.max(0.2, r)); persistSplit({ other: s.other, focus: s.focus, splitRatio }); return { splitRatio }; }),
  closeTab: (key: string) => set(s => {
    const i = s.tabs.findIndex(t => t.key === key);
    if (i < 0) return {};
    const tabs = s.tabs.filter(t => t.key !== key);
    let view = s.view, other = s.other, focus = s.focus;
    if (s.view.kind !== 'overview' && tabKey(s.view) === key) {
      // With a split, the other pane takes over; without, the neighbouring tab does.
      if (other) { view = other; other = null; focus = 0; } else view = (tabs[i] || tabs[i - 1])?.view || { kind: 'overview' };
    } else if (other && tabKey(other) === key) { other = null; focus = 0; }
    persistTabs(tabs, view); persistSplit({ other, focus, splitRatio: s.splitRatio });
    return { tabs, view, other, focus };
  }),
  /** Drags a tab to just before or after another. */
  moveTab: (key: string, target: string, after: boolean) => set(s => {
    const from = s.tabs.findIndex(t => t.key === key);
    if (from < 0 || key === target) return {};
    const moving = s.tabs[from], rest = s.tabs.filter(t => t.key !== key);
    const at = rest.findIndex(t => t.key === target);
    if (at < 0) return {};
    const tabs = [...rest.slice(0, at + (after ? 1 : 0)), moving, ...rest.slice(at + (after ? 1 : 0))];
    if (tabs.every((t, i) => t === s.tabs[i])) return {};
    persistTabs(tabs, s.view);
    return { tabs };
  }),
  closeOtherTabs: (key: string) => set(s => { const tabs = s.tabs.filter(t => t.key === key); const view = tabs[0]?.view || { kind: 'overview' as const }; persistTabs(tabs, view); persistSplit({ other: null, focus: 0, splitRatio: s.splitRatio }); return { tabs, view, other: null, focus: 0 }; }),
  setTheme: (theme: Theme) => {
    write('fleet.theme.mode', theme);
    if (theme === 'system') { delete document.documentElement.dataset.theme; try { localStorage.removeItem('fleet.theme'); } catch {} }
    else { document.documentElement.dataset.theme = theme; try { localStorage.setItem('fleet.theme', theme); } catch {} }
    set({ theme });
  },
  setSidebarWidth: (w: number) => { const width = Math.min(480, Math.max(220, Math.round(w))); write('fleet.sidebar.width', width); set({ sidebarWidth: width }); },
  toggleSidebar: () => set(s => { write('fleet.sidebar.collapsed', !s.sidebarCollapsed); return { sidebarCollapsed: !s.sidebarCollapsed }; }),
  /** `query` is what the palette starts with, so a button can open it already narrowed. */
  setPalette: (paletteOpen: boolean, query = '') => set({ paletteOpen, paletteQuery: query }),
  toggleRepo: (name: string) => set(s => { const openRepos = { ...s.openRepos, [name]: !s.openRepos[name] }; write('fleet.repos.open', openRepos); return { openRepos }; }),
  toggleSection: (name: string) => set(s => { const openSections = { ...s.openSections, [name]: !s.openSections[name] }; write('fleet.sections.open', openSections); return { openSections }; }),
  setConvoFilter: (convoFilter: string) => set({ convoFilter }),
  toast: (text: string, level: 'info' | 'error' = 'info') => {
    const id = Date.now();
    set({ toast: { id, text, level } });
    setTimeout(() => set(s => (s.toast?.id === id ? { toast: null } : {})), level === 'error' ? 8000 : 4000);
  },
};
