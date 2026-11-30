import { useEffect, useState, type ReactNode } from 'react';
import { settingsApi, type SettingsInfo } from '../../lib/api';
import { actions } from '../../lib/store';

/** The server's editable config (fleet.config.json), loaded once for the page. `save` sends a PATCH and shows the server's refusal as a toast. */
export function useServerSettings() {
  const [info, setInfo] = useState<SettingsInfo | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { settingsApi.get().then(setInfo).catch(e => setError(e.message)); }, []);
  const save = async (patch: object) => {
    try { setInfo(await settingsApi.patch(patch)); return true; } catch (e: any) { actions.toast(e.message, 'error'); setInfo(i => i && { ...i }); return false; }
  };
  return { info, error, save };
}

/** One setting: its name and a line of help on the left, the control on the right. */
export function Row({ label, help, children }: { label: string; help?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-6 border-b border-line py-3 last:border-0">
      <div className="min-w-0">
        <div className="text-[13px] text-fg">{label}</div>
        {help && <div className="mt-0.5 max-w-[46ch] text-[12px] leading-snug text-fg-faint">{help}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-2 pt-0.5">{children}</div>
    </div>
  );
}

export function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className={`relative h-5 w-9 rounded-full border transition-colors disabled:opacity-40 ${on ? 'border-accent bg-accent' : 'border-line-strong bg-raised'}`}>
      <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-[var(--surface)] shadow transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
    </button>
  );
}

/** A text or number box that keeps what you type until you leave it or press Enter, then hands it over. A refused value snaps back. */
export function DraftInput({ value, onCommit, type = 'text', width = 160, ...rest }: { value: string | number; onCommit: (v: string) => void; type?: 'text' | 'number' | 'time'; width?: number; min?: number; max?: number; placeholder?: string; list?: string }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => { if (draft !== String(value)) onCommit(draft); };
  return <input {...rest} className="input" style={{ width }} type={type} value={draft} spellCheck={false} onChange={e => setDraft(e.target.value)} onBlur={commit}
    onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setDraft(String(value)); }} />;
}

export function Select<T extends string | number>({ value, options, onChange, label }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return <select className="input" aria-label={label} value={value} onChange={e => onChange((typeof value === 'number' ? Number(e.target.value) : e.target.value) as T)}>{options.map(o => <option key={String(o.v)} value={o.v}>{o.label}</option>)}</select>;
}
