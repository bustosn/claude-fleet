import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { modKey } from '../../lib/platform';

const MAX_MATCHES = 2000;
const SKIP = '.msg-meta, .copy-btn, .code-lang';

/** Every case-insensitive occurrence of `q` in the text under `root`, in document order. Text inside folded tool groups counts too. */
function findRanges(root: HTMLElement | null, q: string): Range[] {
  const out: Range[] = [];
  if (!root || !q) return out;
  const needle = q.toLowerCase();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode() as Text | null; n && out.length < MAX_MATCHES; n = walker.nextNode() as Text | null) {
    if (n.parentElement?.closest(SKIP)) continue;
    const hay = n.data.toLowerCase();
    for (let i = hay.indexOf(needle); i >= 0 && out.length < MAX_MATCHES; i = hay.indexOf(needle, i + needle.length)) {
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + needle.length); out.push(r);
    }
  }
  return out;
}

/** Matches are painted with the CSS Custom Highlight API, so the transcript's own markup is never touched. */
function paint(ranges: Range[], current: number) {
  const reg = (CSS as any).highlights as Map<string, unknown> | undefined;
  if (!reg || typeof Highlight === 'undefined') return;
  reg.delete('find-match'); reg.delete('find-current');
  if (!ranges.length) return;
  reg.set('find-match', new Highlight(...ranges));
  if (current >= 0) { const h = new Highlight(ranges[current]); h.priority = 1; reg.set('find-current', h); }
}

/** Scrolls a match into view, opening any folded tool group or thinking block it sits in. */
function reveal(r: Range) {
  const el = r.startContainer.parentElement;
  for (let n = el; n; n = n.parentElement) if (n instanceof HTMLDetailsElement) n.open = true;
  el?.scrollIntoView({ block: 'center' });
}

export type Find = ReturnType<typeof useFind>;

/** Find in the transcript: Ctrl+F opens the bar, Enter / F3 step through matches, Esc closes. `rev` is whatever changes the transcript's text (new entries, a different view). */
export function useFind(log: RefObject<HTMLElement | null>, rev: unknown, rev2: unknown) {
  const [open, setOpen] = useState(false);
  const [query, setQueryState] = useState('');
  const [idx, setIdx] = useState(0);
  const [total, setTotal] = useState(0);
  const [focusTick, setFocusTick] = useState(0);
  const last = useRef('');

  useEffect(() => {
    const r = open && query ? findRanges(log.current, query) : [];
    setTotal(r.length);
    const i = Math.min(idx, Math.max(0, r.length - 1));
    if (i !== idx) setIdx(i);
    paint(r, r.length ? i : -1);
    // Only a new query or a step scrolls; text arriving under an open bar must not pull the view around.
    const key = `${open}\n${query}\n${i}`;
    if (r.length && key !== last.current) reveal(r[i]);
    last.current = key;
  }, [open, query, idx, rev, rev2, log]);
  useEffect(() => () => paint([], -1), []);

  const setQuery = (q: string) => { setQueryState(q); setIdx(0); };
  const step = useCallback((d: number) => setIdx(i => total ? (i + d + total) % total : 0), [total]);
  const show = () => {
    if (!open) { const sel = window.getSelection()?.toString().trim(); if (sel && sel.length < 100 && !sel.includes('\n')) setQuery(sel); }
    setOpen(true); setFocusTick(t => t + 1);
  };
  const close = () => setOpen(false);
  /** Ctrl+F and F3 / Shift+F3. */
  const onKey = (e: KeyboardEvent) => {
    if (modKey(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') { show(); return true; }
    if (e.key === 'F3' && !modKey(e) && !e.altKey && (open || query)) { if (!open) setOpen(true); step(e.shiftKey ? -1 : 1); return true; }
    return false;
  };
  return { open, query, setQuery, idx, total, step, close, focusTick, onKey };
}

export function FindBar({ find, onClose }: { find: Find; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, [find.focusTick]);
  return (
    <div className="find-bar" role="search">
      <input ref={input} className="input h-7 min-w-0 flex-1" value={find.query} placeholder="Find in this chat" aria-label="Find in this chat" onChange={e => find.setQuery(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); find.step(e.shiftKey ? -1 : 1); }
          else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
        }} />
      <span className="num w-16 shrink-0 text-center text-[11px] text-fg-muted" aria-live="polite">{find.query ? (find.total ? `${find.idx + 1} of ${find.total}` : 'No results') : ''}</span>
      <button className="btn sm ghost" disabled={!find.total} onClick={() => find.step(-1)} aria-label="Previous match" title="Previous (Shift+Enter, Shift+F3)"><ChevronUp size={14} aria-hidden="true" /></button>
      <button className="btn sm ghost" disabled={!find.total} onClick={() => find.step(1)} aria-label="Next match" title="Next (Enter, F3)"><ChevronDown size={14} aria-hidden="true" /></button>
      <button className="btn sm ghost" onClick={onClose} aria-label="Close find" title="Close (Esc)"><X size={14} aria-hidden="true" /></button>
    </div>
  );
}
