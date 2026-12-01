import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { actions } from '../../lib/store';

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const full = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'medium' });

/** Time and a copy button, floated over the top edge of a message on hover. Copy puts the message's markdown source on the clipboard. */
export function MsgMeta({ at, text }: { at?: number; text: string }) {
  const [done, setDone] = useState(false);
  const copy = () => navigator.clipboard.writeText(text).then(
    () => { setDone(true); setTimeout(() => setDone(false), 1500); },
    () => actions.toast('The browser blocked clipboard access.', 'error'));
  return (
    <span className="msg-meta">
      {at ? <time dateTime={new Date(at).toISOString()} title={full(at)}>{time(at)}</time> : null}
      {text && <button type="button" onClick={copy} aria-label="Copy message" title="Copy the message as markdown">{done ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}</button>}
    </span>
  );
}
