import { useEffect, useRef, useState } from 'react';
import { GitBranch, History, Pencil, Undo2 } from 'lucide-react';
import { api, type RewindPreview } from '../../lib/api';
import { actions } from '../../lib/store';
import { forkChat } from './Fork';

/** A prompt you sent that the chat can go back to. */
export interface Prompt { uuid: string; text: string }

/** Edit your last message: the conversation goes back to before it (files stay) and its text returns to the composer.
 *  Anything can ask for it, e.g. Up on an empty composer: `editLast(chatId)`, or dispatch `new CustomEvent('fleet:edit-last', { detail: { chatId } })` on window. */
export const EDIT_LAST = 'fleet:edit-last';
export const editLast = (chatId: string) => window.dispatchEvent(new CustomEvent(EDIT_LAST, { detail: { chatId } }));
const rewindTo = (chatId: string, p: Prompt) => api.rewindConversation(chatId, p.uuid, false, p.text).catch(e => actions.toast(e.message, 'error'));

/** Answers `editLast` for the chat on screen. */
export function useEditLast(chatId: string, prompts: Prompt[], idle: boolean) {
  const last = prompts[prompts.length - 1];
  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent<{ chatId?: string }>).detail?.chatId !== chatId) return;
      if (!last) actions.toast('No message to edit yet', 'error');
      else if (!idle) actions.toast('Wait for the turn to finish, or stop it, to edit your message', 'error');
      else rewindTo(chatId, last);
    };
    window.addEventListener(EDIT_LAST, on);
    return () => window.removeEventListener(EDIT_LAST, on);
  }, [chatId, last?.uuid, idle]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Desktop's Rewind: put files back, take the conversation back to just before the message (its text returns to the composer), or both.
 *  Files are previewed with a dry run first. A conversation rewind reloads the view through the chat's `rewound` event. */
export function RewindDialog({ chatId, prompt, onClose }: { chatId: string; prompt: Prompt; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<RewindPreview | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    ref.current?.showModal();
    api.rewind(chatId, prompt.uuid, true).then(setPreview).catch(e => setPreview({ canRewind: false, error: e.message, files: [], insertions: 0, deletions: 0 }));
  }, [chatId, prompt.uuid]);
  const files = !!preview?.canRewind && preview.files.length > 0;
  const go = async (code: boolean, conversation: boolean) => {
    setBusy(true);
    try {
      const n = preview?.files.length ?? 0, restored = `Restored ${n} file${n === 1 ? '' : 's'}`;
      if (conversation) { await api.rewindConversation(chatId, prompt.uuid, code, prompt.text); actions.toast(code ? `${restored}; conversation rewound` : 'Conversation rewound'); }
      else { const r = await api.rewind(chatId, prompt.uuid, false); actions.toast(r.canRewind ? restored : r.error || 'Nothing was restored', r.canRewind ? 'info' : 'error'); }
      ref.current?.close();
    } catch (e: any) { actions.toast(e.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <dialog ref={ref} onClose={onClose} onClick={e => { if (e.target === ref.current) ref.current.close(); }}>
      <h2>Rewind to before this message?</h2>
      <div className="mb-3 line-clamp-3 whitespace-pre-wrap rounded border border-line bg-raised px-2 py-1.5 text-[12px] text-fg-muted">{prompt.text || '(attachments only)'}</div>
      {!preview ? <div className="text-[12px] text-fg-muted">Checking which files would change…</div>
        : !files ? <div className="text-[12px] text-fg-muted">{preview.canRewind || !preview.error ? 'No files changed since this message.' : `Files cannot be restored: ${preview.error}`}</div>
        : <>
          <div className="mb-2 text-[12px] text-fg-muted">{preview.files.length} file{preview.files.length === 1 ? '' : 's'} would change <span className="text-good">+{preview.insertions}</span> <span className="text-crit">−{preview.deletions}</span></div>
          <ul className="max-h-40 overflow-auto rounded border border-line bg-raised p-2 text-[11px] mono">{preview.files.map(f => <li key={f} className="truncate" title={f}>{f}</li>)}</ul>
        </>}
      <p className="mt-3 text-[11px] text-fg-faint">Rewinding the conversation drops this message and everything after it, and puts the message back in the box to edit and resend. The uncut conversation is archived.</p>
      <div className="mt-4 grid gap-2">
        <button className="btn primary justify-start" disabled={busy || !files} onClick={() => go(true, true)}>Restore code and conversation</button>
        <button className="btn justify-start" disabled={busy || !preview} onClick={() => go(false, true)}>Restore conversation only</button>
        <button className="btn justify-start" disabled={busy || !files} onClick={() => go(true, false)}>Restore code only</button>
        <button className="btn ghost" onClick={() => ref.current?.close()}>Cancel</button>
      </div>
    </dialog>
  );
}

/** Esc Esc on an empty composer: the earlier prompts, newest first, to pick one to rewind to. Arrows move, Enter picks, Esc closes. */
export function RewindPicker({ chatId, prompts, onClose }: { chatId: string; prompts: Prompt[]; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const list = [...prompts].reverse();
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<Prompt | null>(null);
  const picking = useRef(false); // the close event comes after the pick; it must not end the picker then
  useEffect(() => { if (!picked) ref.current?.showModal(); }, [picked]);
  useEffect(() => { ref.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [index]);
  if (picked) return <RewindDialog chatId={chatId} prompt={picked} onClose={onClose} />;
  const pick = (p: Prompt) => { picking.current = true; ref.current?.close(); setPicked(p); };
  return (
    <dialog ref={ref} onClose={() => { if (!picking.current) onClose(); }} onClick={e => { if (e.target === ref.current) ref.current.close(); }}
      onKeyDown={e => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setIndex(i => Math.min(i + 1, list.length - 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setIndex(i => Math.max(i - 1, 0)); }
        else if (e.key === 'Enter' && list[index]) { e.preventDefault(); pick(list[index]); }
      }}>
      <h2><History size={15} className="mr-1.5 inline align-[-2px]" aria-hidden="true" />Rewind to before…</h2>
      {!list.length ? <div className="text-[12px] text-fg-muted">No messages to rewind to yet.</div> : (
        <div role="listbox" aria-label="Earlier messages" className="max-h-[50vh] overflow-auto" tabIndex={0} autoFocus>
          {list.map((p, i) => (
            <div key={p.uuid} role="option" aria-selected={i === index} className={`menu-opt ${i === index ? 'on' : ''}`} onMouseEnter={() => setIndex(i)} onClick={() => pick(p)}>
              <span className="min-w-0 truncate">{p.text || '(attachments only)'}</span>
            </div>
          ))}
        </div>
      )}
      <div className="mt-3 text-[11px] text-fg-faint"><span className="kbd">↑</span> <span className="kbd">↓</span> move · <span className="kbd">Enter</span> choose · <span className="kbd">Esc</span> close</div>
    </dialog>
  );
}

/** The actions under one of your messages: rewind (files, conversation, or both) and edit on the last one, only while the chat is idle; fork any time. */
export function MessageActions({ chatId, prompt, idle, last }: { chatId: string; prompt: Prompt; idle: boolean; last: boolean }) {
  const [rewinding, setRewinding] = useState(false);
  return (
    <span className="msg-actions">
      {last && <button className="rewind-btn" disabled={!idle} onClick={() => rewindTo(chatId, prompt)} title="Edit this message: the conversation goes back to before it and the text returns to the message box"><Pencil size={12} aria-hidden="true" /> Edit</button>}
      <button className="rewind-btn" onClick={() => forkChat(chatId, prompt.uuid)} title="Fork from here: a new chat with the conversation up to this message and its reply"><GitBranch size={12} aria-hidden="true" /> Fork</button>
      <button className="rewind-btn" disabled={!idle} onClick={() => setRewinding(true)} title="Restore files, the conversation, or both to before this message"><Undo2 size={12} aria-hidden="true" /> Rewind</button>
      {rewinding && <RewindDialog chatId={chatId} prompt={prompt} onClose={() => setRewinding(false)} />}
    </span>
  );
}
