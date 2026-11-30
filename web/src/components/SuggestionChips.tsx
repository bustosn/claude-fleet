import { useState } from 'react';
import { Lightbulb, X } from 'lucide-react';
import { api, type ChatSummary } from '../lib/api';
import { actions } from '../lib/store';
import { insertIntoComposer } from '../lib/composerInsert';

/** Claude's guess at what to do next, offered under the last reply once a turn is over. Click the text to edit it in the message box,
 *  "Do it here" sends it to this chat, "New chat" starts one in the same folder with it. Gone as soon as anything is sent, or dismissed. */
export function SuggestionChips({ chat }: { chat: ChatSummary }) {
  const [busy, setBusy] = useState(false);
  const list = chat.suggestions || [];
  if (!list.length || chat.status !== 'idle') return null;
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); } catch (e: any) { actions.toast(e.message, 'error'); } finally { setBusy(false); } };
  const dismiss = () => run(() => api.dismissSuggestions(chat.id));
  return (
    <div className="mx-4 mb-2 flex flex-col gap-1" role="group" aria-label="Suggested next steps">
      {list.slice(0, 3).map(t => (
        <div key={t} className="flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2 py-1 text-[12px]">
          <Lightbulb size={12} className="shrink-0 text-fg-faint" aria-hidden="true" />
          <button type="button" className="min-w-0 flex-1 truncate text-left hover:text-accent" title={`${t}\n\nClick to edit in the message box`} onClick={() => { insertIntoComposer({ chatId: chat.id, text: t }); dismiss(); }}>{t}</button>
          <button type="button" className="btn sm" disabled={busy} onClick={() => run(() => api.send(chat.id, t))}>Do it here</button>
          <button type="button" className="btn sm ghost" disabled={busy}
            onClick={() => run(async () => { const c = await api.openChat({ cwd: chat.cwd, model: chat.model, permissionMode: chat.permissionMode }); await api.send(c.id, t); actions.go({ kind: 'chat', chatId: c.id, title: t.slice(0, 60) }); })}>New chat</button>
          <button type="button" className="iconbtn !h-6 !w-6" disabled={busy} aria-label="Dismiss suggestion" title="Dismiss" onClick={dismiss}><X size={12} aria-hidden="true" /></button>
        </div>
      ))}
    </div>
  );
}
