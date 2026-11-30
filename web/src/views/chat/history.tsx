import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Search } from 'lucide-react';

const KEY = 'fleet.prompts', MAX = 300, MAX_LEN = 4000;
type Stored = { t: string; c: string; a: number };
const read = (): Stored[] => { try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };

/** Prompts you sent, newest last, across all chats; the source for Ctrl+R and the older half of Up-arrow recall. */
export function recordPrompt(chatId: string, text: string) {
  const t = text.trim(); if (!t || t.length > MAX_LEN) return;
  try { localStorage.setItem(KEY, JSON.stringify([...read().filter(s => !(s.c === chatId && s.t === t)), { t, c: chatId, a: Date.now() }].slice(-MAX))); } catch { /* storage unavailable */ }
}
export const storedPrompts = (chatId?: string) => read().filter(s => !chatId || s.c === chatId).reverse().map(s => s.t);

const uniq = (xs: string[]) => [...new Set(xs)];
type Logged = { k: string; text?: string; origin?: unknown; cmd?: string };
/** This chat's earlier messages and `!` commands, newest first: what the log shows (so history reloaded from disk counts), then what was stored here before. */
export const chatHistory = (entries: Logged[], chatId: string) => uniq([
  ...[...entries].reverse().flatMap(e => e.k === 'user' && !e.origin && e.text ? [e.text] : e.k === 'shell' && e.cmd && e.cmd !== '(earlier command)' ? ['!' + e.cmd] : []),
  ...storedPrompts(chatId)]);

/** Up on the first line of an empty box (or while already recalling) steps back through `list`; Down on the last line steps forward and ends on an empty box.
 *  Editing the recalled text ends the walk (`reset`). Returns true when the key was used. */
export function usePromptHistory(list: string[]) {
  const idx = useRef(-1);
  const reset = () => { idx.current = -1; };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>, text: string, setText: (t: string) => void): boolean => {
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return false;
    const el = e.currentTarget;
    if (el.value !== text || el.selectionStart !== el.selectionEnd) return false; // inside a code block, or selecting
    const browsing = idx.current >= 0;
    let next: number;
    if (e.key === 'ArrowUp') {
      if (!(text === '' || browsing) || el.value.slice(0, el.selectionStart).includes('\n')) return false;
      if (idx.current + 1 >= list.length) { if (browsing) e.preventDefault(); return browsing; }
      next = idx.current + 1;
    } else {
      if (!browsing || el.value.slice(el.selectionEnd).includes('\n')) return false;
      next = idx.current - 1;
    }
    e.preventDefault(); idx.current = next;
    setText(next < 0 ? '' : list[next]);
    setTimeout(() => { const p = e.key === 'ArrowUp' ? 0 : el.value.length; try { el.setSelectionRange(p, p); } catch { /* element gone */ } }, 0);
    return true;
  };
  return { onKey, reset };
}

/** Ctrl+R: search earlier prompts from every chat, newest first. Enter or a click puts one in the box; Esc closes. */
export function PromptSearch({ chatId, recent, onPick, onClose }: { chatId: string; recent: string[]; onPick: (text: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const [all] = useState(() => uniq([...recent, ...storedPrompts()]));
  const list = useRef<HTMLDivElement>(null);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = all.filter(p => { const l = p.toLowerCase(); return words.every(w => l.includes(w)); }).slice(0, 50);
  const at = Math.min(i, hits.length - 1);
  useEffect(() => { list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [at]);
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); if (hits.length) setI((at + 1) % hits.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (hits.length) setI((at - 1 + hits.length) % hits.length); }
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); if (hits[at] != null) onPick(hits[at]); }
    else if (e.key === 'r' && e.ctrlKey) { e.preventDefault(); if (hits.length) setI((at + 1) % hits.length); } // Ctrl+R again steps to the next older match, as in a shell
  };
  return (
    <div className="panel menu-pop" role="dialog" aria-label="Search earlier prompts" data-chat={chatId}>
      <div className="flex items-center gap-2 px-2 pb-1.5 pt-0.5">
        <Search size={13} className="shrink-0 text-fg-faint" aria-hidden="true" />
        <input autoFocus className="input min-w-0 flex-1 text-[12px]" placeholder="Search earlier prompts…" value={q} onChange={e => { setQ(e.target.value); setI(0); }} onKeyDown={key} onBlur={onClose} />
      </div>
      <div ref={list} role="listbox" aria-label="Earlier prompts">
        {!hits.length && <div className="px-3 py-1.5 text-[12px] text-fg-faint">{all.length ? 'No match.' : 'Nothing sent yet.'}</div>}
        {hits.map((p, n) => (
          <div key={n} role="option" aria-selected={n === at} className={`cursor-pointer truncate rounded-lg px-3 py-1 text-[12px] ${n === at ? 'bg-selected' : 'hover:bg-hover'}`} title={p}
            onMouseEnter={() => setI(n)} onMouseDown={e => { e.preventDefault(); onPick(p); }}>{p.replace(/\s+/g, ' ')}</div>
        ))}
      </div>
    </div>
  );
}
