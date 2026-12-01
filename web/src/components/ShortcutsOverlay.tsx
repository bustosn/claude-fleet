import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Search, X } from 'lucide-react';
import { comboOf, conflicts, effectiveKeys, isCustom, labelKeys, resetAllShortcuts, resetShortcut, setKeys, setRecording, useShortcutList, type Shortcut } from '../lib/shortcuts';

let open = false;
const listeners = new Set<() => void>();
export const toggleShortcuts = (on = !open) => { open = on; listeners.forEach(l => l()); };

const electron = /Electron/.test(navigator.userAgent);
const GROUPS = ['General', 'Tabs', 'Split view', 'Chats', 'Composer', 'Transcript', 'Lists and menus'];

/** Ctrl+/ : every shortcut by group, searchable. Click a combo to rebind it: press the new keys (Esc cancels). */
export function ShortcutsOverlay() {
  const on = useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l); }, () => open);
  if (!on) return null;
  return <Panel />;
}

function Panel() {
  const { shortcuts, locals } = useShortcutList();
  const [q, setQ] = useState('');
  const [rec, setRec] = useState<string | null>(null);
  const [clash, setClash] = useState<{ id: string; keys: string; with: Shortcut[] } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    if (!rec) return;
    setRecording(true);
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setRec(null); return; }
      const c = comboOf(e);
      if (!c) return;
      e.preventDefault(); e.stopPropagation();
      if (!/(^|\+)(Mod|Ctrl|Alt|Meta)\+/.test(c) && !/^F\d+$/.test(c)) return;
      const other = conflicts(rec, c);
      if (other.length) setClash({ id: rec, keys: c, with: other }); else setKeys(rec, c);
      setRec(null);
    };
    window.addEventListener('keydown', h, true);
    return () => { window.removeEventListener('keydown', h, true); setRecording(false); };
  }, [rec]);

  const t = q.trim().toLowerCase();
  const groups = useMemo(() => {
    const rows = [
      ...shortcuts.map(s => ({ id: s.id as string | null, label: s.label, group: s.group, s, local: '' })),
      ...locals.map(l => ({ id: null as string | null, label: l.label, group: l.group, s: null as Shortcut | null, local: l.keys })),
    ].filter(r => !t || `${r.label} ${r.group} ${labelKeys(r.id ? effectiveKeys(r.id) : r.local)}`.toLowerCase().includes(t));
    const names = [...new Set(rows.map(r => r.group))].sort((a, b) => (GROUPS.indexOf(a) + 1 || 99) - (GROUPS.indexOf(b) + 1 || 99));
    return names.map(g => ({ name: g, rows: rows.filter(r => r.group === g) }));
  }, [shortcuts, locals, t, rec, clash]);
  const close = () => toggleShortcuts(false);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-[8vh]" onPointerDown={e => { if (e.target === e.currentTarget) close(); }}>
      <div className="panel flex max-h-[80vh] w-[620px] max-w-[94vw] flex-col overflow-hidden shadow-[var(--shadow)]" role="dialog" aria-label="Keyboard shortcuts"
        onKeyDown={e => { if (e.key === 'Escape' && !rec) { e.stopPropagation(); close(); } }}>
        <div className="flex items-center gap-2 border-b border-line px-3">
          <Search size={14} className="text-fg-faint" aria-hidden="true" />
          <input ref={input} className="h-10 w-full bg-transparent text-[13px] outline-none" placeholder="Search keyboard shortcuts" aria-label="Search keyboard shortcuts" value={q} onChange={e => setQ(e.target.value)} />
          <button className="btn ghost sm" onClick={() => { resetAllShortcuts(); setClash(null); }}>Reset all</button>
          <button className="iconbtn" aria-label="Close" onClick={close}><X size={14} aria-hidden="true" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {!electron && <p className="mb-2 px-2 text-[11px] text-fg-faint">Chrome keeps the ones marked with * (Ctrl+Tab, Ctrl+W, Ctrl+N, Ctrl+Shift+T, Ctrl+1…9) for itself, so they only work in the Fleet desktop app. Rebind them to something Chrome leaves alone to use them in a browser tab.</p>}
          {clash && (
            <div role="alert" className="mb-2 flex items-center gap-2 rounded-md border border-warn bg-warn-soft px-3 py-2 text-[12px]">
              <span className="grow">{labelKeys(clash.keys)} is already {clash.with.map(w => `"${w.label}"`).join(', ')}.</span>
              <button className="btn sm" onClick={() => { for (const w of clash.with) setKeys(w.id, ''); setKeys(clash.id, clash.keys); setClash(null); }}>Replace</button>
              <button className="btn ghost sm" onClick={() => setClash(null)}>Cancel</button>
            </div>
          )}
          {groups.length === 0 && <div className="px-3 py-4 text-[12px] text-fg-faint">No shortcut matches.</div>}
          {groups.map(g => (
            <section key={g.name} className="mb-2">
              <h3 className="section-title">{g.name}</h3>
              {g.rows.map((r, i) => {
                const id = r.id;
                const keys = id ? effectiveKeys(id) : r.local;
                return (
                  <div key={`${id || 'local'}${i}`} className="row h-8">
                    <span className="grow">{r.label}{r.s?.browserReserved && !electron ? ' *' : ''}</span>
                    {id ? (
                      <>
                        {isCustom(id) && <button className="btn ghost sm" title="Back to the default" onClick={() => resetShortcut(id)}>Reset</button>}
                        {keys && <button className="btn ghost sm" title="Remove this binding" aria-label={`Clear ${r.label}`} onClick={() => setKeys(id, '')}><X size={12} aria-hidden="true" /></button>}
                        <button className={`btn sm min-w-[96px] ${rec === id ? 'primary' : ''}`} aria-label={`Rebind ${r.label}`} title="Click, then press the new keys" onClick={() => { setClash(null); setRec(rec === id ? null : id); }}>
                          {rec === id ? 'Press keys…' : keys ? labelKeys(keys) : 'Not set'}
                        </button>
                      </>
                    ) : <span className="kbd">{labelKeys(keys)}</span>}
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
