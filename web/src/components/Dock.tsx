import { BarChart3, Code2, Database, KanbanSquare, KeyRound, LayoutGrid, PictureInPicture2, Settings, type LucideIcon } from 'lucide-react';
import { actions, getState, useStore, type View } from '../lib/store';
import { popOut, poppedWindow } from '../lib/popout';
import { MOD } from '../lib/platform';
import { openIde } from '../ide/open';

// SQL is a page, not a tab, so it pops out from here. Already popped out: bring that window forward. Otherwise move it, and leave the page it was on.
function popOutSql() {
  const open = poppedWindow('sql');
  if (open) { open.focus(); return; }
  if (!popOut({ kind: 'sql' }, 'sql')) { actions.toast('The browser blocked the new window. Allow pop-ups for Fleet and try again.', 'error'); return; }
  if (getState().view.kind === 'sql') actions.go({ kind: 'overview' });
}

interface Item { kind: View['kind']; label: string; icon: LucideIcon; title: string; go: () => void; extra?: 'sql' }
const item = (kind: View['kind'], label: string, icon: LucideIcon, title: string, go?: () => void): Item => ({ kind, label, icon, title, go: go || (() => actions.go({ kind } as View)) });

// Groups are separated by a hairline: where things are, what you write, what you watch.
const GROUPS: Item[][] = [
  [item('overview', 'Overview', LayoutGrid, 'Every session and what it is waiting on'), item('jira', 'Jira', KanbanSquare, 'Tickets')],
  [item('ide', 'Code', Code2, 'Edit code: the folder you are looking at, or the one you used last', openIde), { ...item('sql', 'SQL', Database, 'SQL workbench'), extra: 'sql' }],
  [item('usage', 'Usage', BarChart3, 'Spend and limits'), item('hub', 'Hub', KeyRound, 'AWS, Teleport and the daily chores')],
  [item('settings', 'Settings', Settings, `Settings (${MOD},)`)],
];

/** The bottom dock: the app's places as glowing controls. The current one opens to show its name; hovering swells the one under the pointer and, less, its neighbours. */
export function Dock() {
  const kind = useStore(s => s.view.kind);
  const needs = useStore(s => s.snapshot?.sessions.filter(x => x.column === 'needs-you').length || 0);
  return (
    <div className="dock-row">
      <nav className="dock" aria-label="Places">
        {GROUPS.map((group, gi) => (
          <div className="dock-group" key={gi}>
            {gi > 0 && <i className="dock-sep" aria-hidden="true" />}
            {group.map(it => {
              const on = kind === it.kind;
              const Icon = it.icon;
              return (
                <span className="dock-slot" key={it.kind}>
                  <button className="dock-item" aria-current={on ? 'page' : undefined} title={it.title} onClick={it.go}>
                    <span className="dock-icon"><Icon size={18} strokeWidth={on ? 2.1 : 1.8} aria-hidden="true" /></span>
                    <span className="dock-label">{it.label}</span>
                    {it.kind === 'overview' && needs > 0 && <b className="dock-badge num" title={`${needs} need${needs === 1 ? 's' : ''} you`}>{needs}</b>}
                  </button>
                  {it.extra === 'sql' && <button className="dock-pop" aria-label="Pop out SQL" title="Pop out SQL into its own window" onClick={popOutSql}><PictureInPicture2 size={11} aria-hidden="true" /></button>}
                </span>
              );
            })}
          </div>
        ))}
      </nav>
    </div>
  );
}
