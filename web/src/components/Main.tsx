import { lazy, Suspense, useEffect, useRef, type PointerEvent } from 'react';
import { actions, tabKey, useStore, type View } from '../lib/store';
import { OverviewView } from '../views/OverviewView';
import { ChatView } from '../views/ChatView';
import { ResumeView, NewChatView } from '../views/StartChat';
import { WorktreeView } from '../views/WorktreeView';
import { SessionView } from '../views/SessionView';
import { HubView } from '../views/HubView';
import { TerminalView } from '../views/TerminalView';
import { DialogueView } from '../views/DialogueView';
import { NewDialogueView } from '../views/NewDialogue';
import { NewTaskView } from '../views/NewTask';
import { JiraView } from '../views/JiraView';
import { QaView } from '../views/QaView';
import { UsageView } from '../views/UsageView';
import { SettingsView } from '../views/settings/SettingsView';
import { TabStrip } from './TabStrip';

// The SQL view brings CodeMirror and its grid; loaded the first time it is opened.
const SqlView = lazy(() => import('../views/SqlView').then(m => ({ default: m.SqlView })));
const IdeView = lazy(() => import('../ide/IdeView').then(m => ({ default: m.IdeView })));

export function Main() {
  const view = useStore(s => s.view), other = useStore(s => s.other), focus = useStore(s => s.focus), ratio = useStore(s => s.splitRatio);
  const row = useRef<HTMLDivElement>(null);
  // A short rise-and-fade when you move to another place. Done on the element, not by remounting, so no view loses its state.
  const main = useRef<HTMLElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    main.current?.animate([{ opacity: 0.35, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' });
  }, [view.kind]);
  if (!other) return <main ref={main} className="flex min-h-0 min-w-0 flex-col"><TabStrip /><ViewBody view={view} /></main>;
  // Split: the focused view and the one beside it, each keyed by its tab so swapping focus keeps both mounted.
  const left = focus === 0 ? view : other, right = focus === 0 ? other : view;
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    const box = row.current?.getBoundingClientRect(); if (!box) return;
    const el = e.currentTarget; el.setPointerCapture(e.pointerId);
    const move = (m: globalThis.PointerEvent) => actions.setSplitRatio((m.clientX - box.left) / box.width);
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
  };
  const pane = (v: View, side: 0 | 1) => (
    <div key={tabKey(v)} className={`flex min-h-0 min-w-0 flex-col ${side === focus ? '' : 'opacity-90'}`} style={{ order: side * 2, flexBasis: `${(side === 0 ? ratio : 1 - ratio) * 100}%` }}
      onPointerDownCapture={() => { if (side !== focus) actions.focusPane(side); }}>
      <ViewBody view={v} />
    </div>
  );
  return (
    <main ref={main} className="flex min-h-0 min-w-0 flex-col">
      <TabStrip />
      <div ref={row} className="flex min-h-0 flex-1">
        {pane(left, 0)}
        <div role="separator" aria-orientation="vertical" title="Drag to resize; double-click to even out" className="order-1 w-1 shrink-0 cursor-col-resize bg-line hover:bg-accent"
          onPointerDown={drag} onDoubleClick={() => actions.setSplitRatio(0.5)} />
        {pane(right, 1)}
      </div>
    </main>
  );
}

function ViewBody({ view }: { view: View }) {
  return <>
      {view.kind === 'overview' && <OverviewView />}
      {view.kind === 'chat' && <ChatView key={view.chatId} chatId={view.chatId} />}
      {view.kind === 'resume' && <ResumeView key={view.sessionId} sessionId={view.sessionId} cwd={view.cwd} title={view.title} />}
      {view.kind === 'new-chat' && <NewChatView key={view.cwd || ''} cwd={view.cwd} />}
      {view.kind === 'worktree' && <WorktreeView path={view.path} />}
      {view.kind === 'session' && <SessionView id={view.id} />}
      {view.kind === 'terminal' && <TerminalView key={view.id} id={view.id} />}
      {view.kind === 'dialogue' && <DialogueView key={view.id} id={view.id} />}
      {view.kind === 'new-dialogue' && <NewDialogueView />}
      {view.kind === 'new-task' && <NewTaskView key={`${view.cwd || ''}|${view.ticket || ''}`} cwd={view.cwd} ticket={view.ticket} />}
      {view.kind === 'hub' && <HubView />}
      {view.kind === 'usage' && <UsageView />}
      {view.kind === 'settings' && <SettingsView section={view.section} />}
      {view.kind === 'jira' && <JiraView create={!!view.create} />}
      {view.kind === 'qa' && <QaView key={view.id || ''} id={view.id} />}
      {view.kind === 'sql' && <Suspense fallback={<div className="m-auto text-[12px] text-fg-faint">Loading…</div>}><SqlView lookup={view.lookup} open={view.open} /></Suspense>}
      {view.kind === 'ide' && <Suspense fallback={<div className="m-auto text-[12px] text-fg-faint">Loading…</div>}><IdeView key={view.root} root={view.root} open={view.open} /></Suspense>}
  </>;
}
