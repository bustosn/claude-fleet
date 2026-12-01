import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, type Snapshot } from '../lib/api';
import { actions } from '../lib/store';
import type { View } from '../lib/store';

/** The saved-conversation id behind a view, which is what a rename is stored against. Null when the view is not a conversation or has no session yet. */
export function renameTarget(v: View, snap: Snapshot | null): string | null {
  if (v.kind === 'resume') return v.sessionId;
  if (v.kind === 'chat') return snap?.sessions.find(x => x.chatId === v.chatId)?.sessionId || snap?.chats.find(c => c.id === v.chatId)?.sessionId || null;
  if (v.kind === 'session') return snap?.sessions.find(x => x.id === v.id)?.sessionId || null;
  return null;
}

/** Saves a conversation's new name (Claude Code's own custom title, so it shows there too). */
export async function saveRename(sessionId: string | null | undefined, next: string, current: string) {
  const title = next.trim();
  if (!title || title === current) return;
  if (!sessionId) { actions.toast('Send a first message before renaming; the session id does not exist yet.', 'error'); return; }
  try { await api.rename(sessionId, title); actions.toast('Renamed'); } catch (err: any) { actions.toast(err.message, 'error'); }
}

/** A text field in place of a title: Enter or leaving it saves, Esc cancels. Keys stay inside it, so a row or tab around it does not act on them. */
export function InlineRename({ value, onSave, onCancel, className = '', label = 'Conversation name' }: { value: string; onSave: (v: string) => void; onCancel: () => void; className?: string; label?: string }) {
  const [text, setText] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const finish = (save: boolean) => { if (done.current) return; done.current = true; if (save) onSave(text); else onCancel(); };
  return (
    <input ref={ref} className={`input h-6 w-full min-w-0 flex-1 px-1.5 py-0 text-[12px] ${className}`} aria-label={label} value={text} maxLength={120}
      onChange={e => setText(e.target.value)} onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} onMouseDown={e => e.stopPropagation()} draggable={false}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      }}
      onBlur={() => finish(true)} />
  );
}

/** A title that turns into a text field on double-click (or F2 when focused). For a heading, like a chat's header:
 *  `<EditableTitle value={title} onSave={next => saveRename(sessionId, next, title)} className="text-[13px] font-semibold" />` */
export function EditableTitle({ value, onSave, className = '', disabled, children }: { value: string; onSave: (v: string) => void; className?: string; disabled?: boolean; children?: ReactNode }) {
  const [editing, setEditing] = useState(false);
  if (editing) return <InlineRename value={value} onSave={v => { setEditing(false); onSave(v); }} onCancel={() => setEditing(false)} className={className} />;
  return (
    <span className={`${className} ${disabled ? '' : 'cursor-text'}`} tabIndex={disabled ? undefined : 0} title={disabled ? undefined : 'Double-click to rename'}
      onDoubleClick={() => { if (!disabled) setEditing(true); }} onKeyDown={e => { if (e.key === 'F2' && !disabled) { e.preventDefault(); setEditing(true); } }}>
      {children ?? value}
    </span>
  );
}
