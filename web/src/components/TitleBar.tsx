import { useEffect, useState } from 'react';
import { Anchor, BarChart3, Code2, Database, KanbanSquare, KeyRound, LayoutGrid, Moon, PanelLeft, PanelLeftClose, PictureInPicture2, Search, Settings, Sun, SunMoon } from 'lucide-react';
import { actions, getState, useStore } from '../lib/store';
import { popOut, poppedWindow } from '../lib/popout';
import { Kbd } from './ui';
import { MOD, isMac } from '../lib/platform';
import { openIde } from '../ide/open';

// SQL is a page, not a tab, so it pops out from here. Already popped out: bring that window forward. Otherwise move it, and leave the page it was on.
function popOutSql() {
  const open = poppedWindow('sql');
  if (open) { open.focus(); return; }
  if (!popOut({ kind: 'sql' }, 'sql')) { actions.toast('The browser blocked the new window. Allow pop-ups for Fleet and try again.', 'error'); return; }
  if (getState().view.kind === 'sql') actions.go({ kind: 'overview' });
}

export function TitleBar() {
  const collapsed = useStore(s => s.sidebarCollapsed);
  const theme = useStore(s => s.theme);
  const view = useStore(s => s.view);
  const live = useStore(s => s.live);
  // Which instance this page talks to. The daily one is 7777; anything else is a dev copy and says so.
  const [port, setPort] = useState<number | null>(null);
  useEffect(() => { fetch('/api/config').then(r => r.json()).then(c => { setPort(c.port); if (c.port !== 7777) document.title = `Fleet dev ${c.port}`; }).catch(() => {}); }, []);
  const SidebarIcon = collapsed ? PanelLeft : PanelLeftClose;
  const ThemeIcon = theme === 'light' ? Sun : theme === 'dark' ? Moon : SunMoon;
  const nextTheme = theme === 'system' ? 'dark' : theme === 'dark' ? 'light' : 'system';

  return (
    <header className="titlebar">
      <button className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-hover" onClick={() => actions.go({ kind: 'overview' })} title="Overview">
        <span className="logo-mark"><Anchor size={14} aria-hidden="true" /></span>
        <span className="brand">Fleet</span>
        <span className={`dot ${live ? '' : ''}`} data-s={live ? 'done' : 'failed'} title={live ? 'connected' : 'reconnecting'} />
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

      <nav className="flex items-center gap-1">
        <button className={`btn sm ghost ${view.kind === 'overview' ? 'text-fg' : ''}`} onClick={() => actions.go({ kind: 'overview' })}><LayoutGrid size={14} aria-hidden="true" /> Overview</button>
        <button className={`btn sm ghost ${view.kind === 'jira' ? 'text-fg' : ''}`} onClick={() => actions.go({ kind: 'jira' })}><KanbanSquare size={14} aria-hidden="true" /> Jira</button>
        <button className={`btn sm ghost ${view.kind === 'ide' ? 'text-fg' : ''}`} onClick={openIde} title="Edit code: the folder you are looking at, or the one you used last"><Code2 size={14} aria-hidden="true" /> Code</button>
        <button className={`btn sm ghost ${view.kind === 'sql' ? 'text-fg' : ''}`} onClick={() => actions.go({ kind: 'sql' })}><Database size={14} aria-hidden="true" /> SQL</button>
        <button className="iconbtn" style={{ width: 24, height: 24 }} aria-label="Pop out SQL" title="Pop out SQL into its own window" onClick={popOutSql}><PictureInPicture2 size={13} aria-hidden="true" /></button>
        <button className={`btn sm ghost ${view.kind === 'usage' ? 'text-fg' : ''}`} onClick={() => actions.go({ kind: 'usage' })}><BarChart3 size={14} aria-hidden="true" /> Usage</button>
        <button className={`btn sm ghost ${view.kind === 'hub' ? 'text-fg' : ''}`} onClick={() => actions.go({ kind: 'hub' })}><KeyRound size={14} aria-hidden="true" /> Hub</button>
        <button className={`iconbtn ${view.kind === 'settings' ? 'text-fg' : ''}`} aria-label="Settings" title={`Settings (${MOD},)`} onClick={() => actions.go({ kind: 'settings' })}><Settings size={16} aria-hidden="true" /></button>
        <button className="iconbtn" aria-label={`Theme: ${theme}. Switch to ${nextTheme}`} title={`Theme: ${theme}`} onClick={() => actions.setTheme(nextTheme)}>
          <ThemeIcon size={16} aria-hidden="true" />
        </button>
      </nav>
    </header>
  );
}
