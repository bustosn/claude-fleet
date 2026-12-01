import { useEffect, useRef, useState } from 'react';
import { Terminal as TerminalIcon } from 'lucide-react';
import { api } from '../../../lib/api';
import { useStore } from '../../../lib/store';
import { TerminalView } from '../../TerminalView';
import type { PaneChat } from './paneTypes';
import { registerPane } from '../Panes';

// One shell per chat, started the first time the pane opens. The id is kept here, outside React, so closing and reopening the pane
// finds the same shell again (the server keeps it running and replays its scrollback when the view attaches).
const shells = new Map<string, string>();
const starting = new Map<string, Promise<string>>();

function shellFor(chat: PaneChat): Promise<string> {
  const existing = starting.get(chat.id);
  if (existing) return existing;
  const p = api.openTerminal(chat.cwd).then(t => { shells.set(chat.id, t.id); return t.id; }).finally(() => starting.delete(chat.id));
  starting.set(chat.id, p);
  return p;
}

/** A terminal in the chat's folder. Props: `chat` = { id, cwd }. Select output and press "Send selection to Claude" to put it in the message box as a code block. */
export function TerminalPane({ chat }: { chat: PaneChat }) {
  const live = useStore(s => s.snapshot?.terminals);
  const known = shells.get(chat.id);
  const [id, setId] = useState<string | null>(known ?? null);
  const [error, setError] = useState('');
  // A shell that was killed or exited (from the sidebar, say) is replaced with a fresh one. A new shell is not in the snapshot yet, so absence only counts once it has been seen.
  const seen = useRef<string | null>(null);
  const row = id ? live?.find(t => t.id === id) : undefined;
  if (row && id) seen.current = id;
  const alive = !!id && !(row ? row.exitCode != null : seen.current === id && !!live);
  useEffect(() => {
    if (alive) return;
    let cancelled = false;
    shells.delete(chat.id);
    shellFor(chat).then(t => { if (!cancelled) { setId(t); setError(''); } }).catch(e => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [chat.id, chat.cwd, alive]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <div className="p-4 text-[12px] text-crit">Could not start a terminal: {error}</div>;
  if (!id || !alive) return <div className="p-4 text-[12px] text-fg-muted">Starting a shell…</div>;
  return <TerminalView id={id} pane={{ chatId: chat.id }} />;
}

registerPane({ id: 'terminal', label: 'Terminal', icon: TerminalIcon, shortcut: 'Alt+T', order: 30, render: ctx => ctx.summary?.cwd ? <TerminalPane chat={{ id: ctx.chatId, cwd: ctx.summary.cwd }} /> : null });
