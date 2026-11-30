import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { ALL_MODES } from '../views/chatParts';

/** Permission mode menu: every mode with a one-line description. Choosing Bypass first asks in a dialog; while it is active the button is red.
 *  `inline` sits in the chat header line; `field` fills a form row (new chat). `onPick` may be async; the menu is disabled while it runs. */
export function ModeMenu({ value, onPick, disabled, variant = 'inline' }: { value: string; onPick: (mode: string) => void | Promise<void>; disabled?: boolean; variant?: 'inline' | 'field' }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const cur = ALL_MODES.find(m => m.value === value);
  useEffect(() => {
    if (!open) return;
    const away = (e: globalThis.MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  const apply = async (mode: string) => { setBusy(true); try { await onPick(mode); } finally { setBusy(false); } };
  const choose = (mode: string) => {
    setOpen(false);
    if (mode === value) return;
    if (mode === 'bypassPermissions') setConfirm(true); else apply(mode);
  };
  const red = value === 'bypassPermissions';
  return (
    <span ref={box} className={`relative ${variant === 'field' ? 'flex' : 'inline-flex shrink-0'}`}>
      {variant === 'field'
        ? <button type="button" className={`input flex w-full items-center justify-between text-left ${red ? 'text-crit' : ''}`} disabled={disabled || busy} aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(o => !o)}>{cur?.label || value}<ChevronDown size={12} aria-hidden="true" /></button>
        : <button type="button" className={`inline-flex h-[22px] items-center gap-0.5 rounded-md border border-transparent px-1 hover:border-line-strong hover:bg-surface disabled:opacity-60 ${red ? 'font-semibold text-crit' : value === 'plan' ? 'font-semibold text-accent' : value === 'acceptEdits' ? 'text-good' : ''}`}
          disabled={disabled || busy} aria-expanded={open} aria-haspopup="menu" aria-label="Permission mode for this chat" title={`${cur?.hint || value}. Shift+Tab in the message box cycles Ask first, Auto-edit and Plan.`}
          onClick={() => setOpen(o => !o)}>{cur?.label || value}<ChevronDown size={10} aria-hidden="true" /></button>}
      {open && (
        <div role="menu" aria-label="Permission mode" className="panel absolute left-0 top-full z-30 mt-1 w-[320px] py-1 text-[12px] text-fg shadow-[var(--shadow)]">
          {ALL_MODES.map(m => (
            <button key={m.value} type="button" role="menuitemradio" aria-checked={m.value === value} className="flex w-full items-start gap-2 px-3 py-1.5 text-left hover:bg-hover" onClick={() => choose(m.value)}>
              <Check size={12} className={`mt-[3px] shrink-0 ${m.value === value ? '' : 'invisible'}`} aria-hidden="true" />
              <span className="min-w-0"><span className={`block font-semibold ${m.danger ? 'text-crit' : ''}`}>{m.label}</span><span className="block text-fg-muted">{m.hint}</span></span>
            </button>
          ))}
        </div>
      )}
      {confirm && <BypassDialog onCancel={() => setConfirm(false)} onConfirm={() => { setConfirm(false); apply('bypassPermissions'); }} />}
    </span>
  );
}

/** The in-app confirmation for Bypass. */
function BypassDialog({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} onClose={onCancel} onMouseDown={e => e.stopPropagation()}>
      <h2>Bypass all permission checks?</h2>
      <p className="mb-3 text-[12.5px] text-fg-muted">Claude will run every command and edit every file with no prompts and no checks, including deletes and anything that touches the network. Use it only in a sandbox or a folder you can afford to lose.</p>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn" autoFocus onClick={() => ref.current?.close()}>Cancel</button>
        <button type="button" className="btn danger" onClick={onConfirm}>Bypass permissions</button>
      </div>
    </dialog>
  );
}
