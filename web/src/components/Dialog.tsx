import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';

// In-app replacements for window.confirm and window.prompt. Await them from any handler:
//   if (!await confirmDialog({ title: 'Delete it?', message: '…', confirmLabel: 'Delete', danger: true })) return;
//   const name = await promptDialog({ title: 'Rename', value: current });   // null when cancelled
// One host (mounted in App) shows them, one at a time.

interface Base { title: string; message?: string; confirmLabel?: string; danger?: boolean }
export interface ConfirmOptions extends Base {}
export interface PromptOptions extends Base { label?: string; value?: string; placeholder?: string; multiline?: boolean; /** Returns an error text to keep the dialog open. */ validate?: (v: string) => string | null }
type Item = { id: number } & ({ kind: 'confirm'; o: ConfirmOptions; done: (v: boolean) => void } | { kind: 'prompt'; o: PromptOptions; done: (v: string | null) => void });

let queue: Item[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());
const push = (i: Item) => { queue = [...queue, i]; emit(); };
const shift = () => { queue = queue.slice(1); emit(); };

export const confirmDialog = (o: ConfirmOptions) => new Promise<boolean>(done => push({ id: nextId++, kind: 'confirm', o, done }));
export const promptDialog = (o: PromptOptions) => new Promise<string | null>(done => push({ id: nextId++, kind: 'prompt', o, done }));

export function DialogHost() {
  const head = useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l); }, () => queue[0]);
  if (!head) return null;
  return <DialogBox key={head.id} item={head} />;
}

function DialogBox({ item }: { item: Item }) {
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const [text, setText] = useState(item.kind === 'prompt' ? item.o.value ?? '' : '');
  const [error, setError] = useState<string | null>(null);
  const settled = useRef(false);
  const o = item.o;
  useEffect(() => { ref.current?.showModal(); input.current?.select(); }, []);
  const finish = (v: boolean | string | null) => {
    if (settled.current) return;
    settled.current = true;
    (item.done as (v: boolean | string | null) => void)(v);
    ref.current?.close(); shift();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (item.kind === 'confirm') return finish(true);
    const v = text.trim();
    const bad = item.o.validate?.(v);
    if (bad) return setError(bad);
    finish(v);
  };
  return (
    <dialog ref={ref} onCancel={e => { e.preventDefault(); finish(item.kind === 'confirm' ? false : null); }} onClose={() => finish(item.kind === 'confirm' ? false : null)} aria-labelledby={`dlg-${item.id}`}>
      <form onSubmit={submit}>
        <h2 id={`dlg-${item.id}`}>{o.title}</h2>
        {o.message && <p className="mb-3 whitespace-pre-line text-[12px] text-fg-muted">{o.message}</p>}
        {item.kind === 'prompt' && (
          <label>{item.o.label || ''}
            {item.o.multiline
              ? <textarea ref={input} className="input" rows={5} value={text} placeholder={item.o.placeholder} onChange={e => { setText(e.target.value); setError(null); }} />
              : <input ref={input} className="input" value={text} placeholder={item.o.placeholder} onChange={e => { setText(e.target.value); setError(null); }} />}
          </label>
        )}
        {error && <p role="alert" className="mb-2 text-[12px] text-crit">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={() => finish(item.kind === 'confirm' ? false : null)}>Cancel</button>
          <button type="submit" className={`btn ${o.danger ? 'danger' : 'primary'}`} autoFocus={item.kind === 'confirm'}>{o.confirmLabel || (item.kind === 'confirm' ? 'OK' : 'Save')}</button>
        </div>
      </form>
    </dialog>
  );
}
