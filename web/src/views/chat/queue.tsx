import { useEffect, useState } from 'react';
import { Paperclip, X } from 'lucide-react';
import type { ChatStatus } from '../../lib/api';
import type { Pending } from '../../components/Attachments';

export type Queued = { id: number; text: string; attachments: Pending[] };
/** Kept outside the component so a tab switch does not lose messages waiting for the turn to end. */
const queues = new Map<string, Queued[]>();
let seq = 0;

/** Messages typed while Claude is working. Fleet holds them here, not in the process's input stream, so each can be taken back with ×
 *  and Stop returns them to the box. When the turn ends (the chat goes idle) they are sent together as one message. */
export function useSendQueue(chatId: string, status: ChatStatus | undefined, deliver: (text: string, attachments: Pending[]) => void) {
  const [items, setItems] = useState<Queued[]>(() => queues.get(chatId) || []);
  const update = (fn: (q: Queued[]) => Queued[]) => setItems(prev => { const n = fn(prev); if (n.length) queues.set(chatId, n); else queues.delete(chatId); return n; });
  useEffect(() => setItems(queues.get(chatId) || []), [chatId]);
  useEffect(() => {
    if (!items.length) return;
    if (status === 'ended') { update(() => []); return; }
    if (status !== 'idle') return;
    const batch = items; update(() => []);
    deliver(batch.map(b => b.text).filter(Boolean).join('\n\n'), batch.flatMap(b => b.attachments));
  }, [status, items]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    items,
    add: (text: string, attachments: Pending[]) => update(q => [...q, { id: ++seq, text, attachments }]),
    /** Takes one back out (the chip's ×). */
    pull: (id: number) => { const q = items.find(i => i.id === id); if (q) update(l => l.filter(i => i.id !== id)); return q; },
    /** Takes everything back out, oldest first (Stop). */
    takeAll: () => { const all = items; if (all.length) update(() => []); return all; },
  };
}

export function QueuedChips({ items, onPull }: { items: Queued[]; onPull: (id: number) => void }) {
  if (!items.length) return null;
  return (
    <div className="grid gap-1 px-3 pt-3" aria-label="Queued messages">
      {items.map(q => (
        <div key={q.id} className="flex min-w-0 items-center gap-2 rounded border border-line bg-raised py-0.5 pl-2 pr-0.5 text-[11px]">
          <span className="shrink-0 font-semibold text-fg-faint">Queued</span>
          <span className="min-w-0 flex-1 truncate" title={q.text}>{q.text || q.attachments.map(a => a.name).join(', ')}</span>
          {q.attachments.length > 0 && q.text && <span className="inline-flex shrink-0 items-center gap-0.5 text-fg-faint"><Paperclip size={11} aria-hidden="true" />{q.attachments.length}</span>}
          <button type="button" className="btn sm ghost h-5 px-1" onClick={() => onPull(q.id)} aria-label="Take back into the message box" title="Take back into the message box"><X size={11} aria-hidden="true" /></button>
        </div>
      ))}
    </div>
  );
}
