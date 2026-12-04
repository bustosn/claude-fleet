import { useEffect, useRef } from 'react';
import { ClipboardCopy, Code2, Lock, Pencil, Save, Undo2 } from 'lucide-react';
import { actions } from '../lib/store';
import { copy } from './copy';

/** One statement the server built from an edit: what it runs, how many rows it is for, how many its keys matched (the server insists they
 *  agree), and how it went. */
export interface EditItem { sql: string; rows: number; matches: number | null; status: 'preview' | 'running' | 'done' | 'failed'; error?: string }

/** Shown above an editable result: how many changes are waiting, and the buttons that act on them. On a read-only (prod) connection the
 *  edits are only drafts: the button shows the statements that would make them, and nothing is saved. */
export function EditBar({ count, table, readOnly, onSave, onDiscard }: { count: number; table: string; readOnly: boolean; onSave: () => void; onDiscard: () => void }) {
  if (!count) return readOnly
    ? <span className="chip crit" title="This connection is read-only. Double-click a cell, or F2, to edit it anyway: Fleet shows the UPDATE that would make the change, for someone with write access to run."><Lock size={10} aria-hidden="true" /> read-only · edits show the SQL</span>
    : <span className="chip" title={`Double-click a cell, or F2, to edit it. Changes are previewed before they are saved.`}><Pencil size={10} aria-hidden="true" /> editable · {table}</span>;
  return (
    <>
      <span className={`chip ${readOnly ? 'crit' : 'warn'}`}>{count} {readOnly ? 'draft' : 'unsaved'} change{count === 1 ? '' : 's'}</span>
      {readOnly
        ? <button className="btn sm" onClick={onSave} title="Show the UPDATE statements that would make these changes (Alt+S). Nothing runs."><Code2 size={12} aria-hidden="true" /> Show SQL</button>
        : <button className="btn sm primary" onClick={onSave} title="Show the UPDATE statements, then save (Alt+S)"><Save size={12} aria-hidden="true" /> Preview and save</button>}
      <button className="btn sm ghost" onClick={onDiscard}><Undo2 size={12} aria-hidden="true" /> Discard</button>
    </>
  );
}

/** The statements an edit or a delete will run, built by the server from the table's key, before anything is written.
 *  Cancel is the default; running takes a click or Ctrl+Enter. Each statement is one row, committed as it runs.
 *  Read-only: the statements are shown in red, as what would have to run, with a Copy button and no way to run them. */
export function EditPreview({ alias, title, verb, readOnly, items, loading, error, onConfirm, onClose }: {
  alias: string; title: string; verb: string; readOnly: boolean; items: EditItem[]; loading: boolean; error: string | null; onConfirm: () => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null), copyBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  // Copy is disabled while the statements load, so the dialog opens with focus elsewhere; it moves to Copy once there is something to copy.
  useEffect(() => { if (readOnly && !loading && items.length) copyBtn.current?.focus(); }, [readOnly, loading, items.length]);
  const running = items.some(i => i.status === 'running'), done = items.length > 0 && items.every(i => i.status === 'done');
  const odd = items.some(i => i.matches !== i.rows);
  const can = !readOnly && !loading && !running && !done && !odd && !!items.length;
  const copyAll = async () => {
    const ok = await copy(items.map(i => `${i.sql};`).join('\n'));
    actions.toast(ok ? `Copied ${items.length} statement${items.length === 1 ? '' : 's'}` : 'The clipboard is not available here', ok ? 'info' : 'error');
  };
  return (
    <dialog ref={ref} className="w-[min(680px,94vw)]" onClose={onClose}
      onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && can) { e.preventDefault(); onConfirm(); } }}>
      <h2>{readOnly ? `${title}: SQL only` : title}</h2>
      <p className="mb-3 text-[12.5px] text-fg">
        {readOnly ? <><b>{alias}</b> is read-only, so nothing was run. This is what would make the change; hand it to someone with write access.</>
          : done ? 'Saved.' : <>Run on <b>{alias}</b>. Each statement changes one row and commits as soon as it runs; there is no undo.</>}
      </p>
      {loading && <div className="mb-3 text-[12px] text-fg-faint">Asking the server to build the statements…</div>}
      <div className="mb-3 grid max-h-[300px] gap-2 overflow-auto">
        {items.map((it, i) => (
          <div key={i} className={`rounded-lg border bg-raised ${readOnly ? 'border-crit' : 'border-line'}`}>
            <pre className={`sql-pre !py-2 text-[11.5px] ${readOnly ? 'text-crit' : ''}`}>{it.sql}</pre>
            <div className="flex items-center gap-2 border-t border-line px-3 py-1 text-[11px]">
              {it.matches === it.rows ? <span className="text-fg-muted">{it.rows === 1 ? 'the key matches 1 row' : `the keys match all ${it.rows} rows`}</span>
                : <span className="text-crit">{it.rows === 1 ? 'the key matches' : `the ${it.rows} keys match`} {it.matches ?? '?'} rows; {readOnly ? 'run the query again before handing this over' : 'nothing will run'}</span>}
              <span className="grow" />
              {it.status === 'running' && <span className="text-fg-muted">running…</span>}
              {it.status === 'done' && <span className="text-good">saved</span>}
              {it.status === 'failed' && <span className="text-crit">{it.error}</span>}
            </div>
          </div>
        ))}
      </div>
      {error && <div className="mb-3 rounded-md border border-crit bg-crit-soft p-2 text-[12px]">{error}</div>}
      <div className="flex justify-end gap-2">
        {readOnly
          ? <>
              <button className="btn" onClick={() => ref.current?.close()}>Close</button>
              <button ref={copyBtn} className="btn primary" disabled={loading || !items.length} onClick={copyAll}><ClipboardCopy size={13} aria-hidden="true" /> Copy SQL</button>
            </>
          : <>
              <button className="btn" autoFocus onClick={() => ref.current?.close()}>{done ? 'Close' : 'Cancel'}</button>
              {!done && <button className="btn danger" disabled={!can} onClick={onConfirm}>{running ? 'Saving…' : verb}</button>}
            </>}
      </div>
    </dialog>
  );
}
