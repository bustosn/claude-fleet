import { useEffect, useState } from 'react';
import { Moon, PanelLeft, PanelLeftClose, Search, Sun, SunMoon } from 'lucide-react';
import { actions, useStore } from '../lib/store';
import { Kbd } from './ui';
import { MOD, isMac } from '../lib/platform';
import { FleetLogo, type MarkState } from './FleetMark';

export function TitleBar() {
  const collapsed = useStore(s => s.sidebarCollapsed);
  const theme = useStore(s => s.theme);
  const live = useStore(s => s.live);
  const needs = useStore(s => s.snapshot?.sessions.some(x => x.column === 'needs-you') || false);
  const working = useStore(s => s.snapshot?.sessions.some(x => x.column === 'working') || false);
  // Which instance this page talks to. The daily one is 7777; anything else is a dev copy and says so.
  const [port, setPort] = useState<number | null>(null);
  useEffect(() => { fetch('/api/config').then(r => r.json()).then(c => { setPort(c.port); if (c.port !== 7777) document.title = `Fleet dev ${c.port}`; }).catch(() => {}); }, []);
  const SidebarIcon = collapsed ? PanelLeft : PanelLeftClose;
  const ThemeIcon = theme === 'light' ? Sun : theme === 'dark' ? Moon : SunMoon;
  const nextTheme = theme === 'system' ? 'dark' : theme === 'dark' ? 'light' : 'system';
  const mark: MarkState = !live ? 'offline' : needs ? 'attention' : working ? 'working' : 'idle';
  const markText = { offline: 'reconnecting', attention: 'a session needs you', working: 'working', idle: 'connected' }[mark];

  return (
    <header className="titlebar">
      <button className="logo-btn" onClick={() => actions.go({ kind: 'overview' })} title={`Overview · ${markText}`}>
        <FleetLogo state={mark} />
      </button>
      {port != null && port !== 7777 && <span className="chip warn num" title={`This page talks to the dev API on port ${port}, not the daily instance on 7777`}>dev {port}</span>}
      <button className="iconbtn" aria-label={collapsed ? 'Show sidebar' : 'Hide sidebar'} title={`${MOD}B`} onClick={actions.toggleSidebar}>
        <SidebarIcon size={16} aria-hidden="true" />
      </button>

      <button className="search-pill" onClick={() => actions.setPalette(true)}>
        <Search size={13} aria-hidden="true" />
        <span className="flex-1 truncate text-left">Jump to a conversation, worktree, or action</span>
        <Kbd>{isMac ? '⌘' : 'Ctrl'}</Kbd><Kbd>K</Kbd>
      </button>

      <button className="iconbtn" aria-label={`Theme: ${theme}. Switch to ${nextTheme}`} title={`Theme: ${theme}`} onClick={() => actions.setTheme(nextTheme)}>
        <ThemeIcon size={16} aria-hidden="true" />
      </button>
    </header>
  );
}
