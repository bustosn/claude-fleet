import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { Eye, List, ListChecks, ListOrdered, Pencil, StickyNote, Table, type LucideIcon } from 'lucide-react';
import { api } from '../../lib/api';
import { applyEdit, continueList, shiftLines, taskBoxes, toggleList, toggleNthTask, toggleTask, type ListEdit, type ListKind } from '../../lib/noteList';
import { csvToMarkdownTable, md } from '../../lib/markdown';
import { registerPane, type PaneContext } from './Panes';

// A notepad for this chat, for the person at the keyboard (Claude never sees it). Saved on the server as you type, so it is there whenever the chat is.
// The text is markdown: Edit is the plain box (with list helpers), View draws it (tables, lists, headings, code) and lets you tick tasks by clicking.

type Save = 'loading' | 'saved' | 'saving' | 'error';

function NotesPane({ ctx }: { ctx: PaneContext }) {
  const id = ctx.chatId;
  const [text, setText] = useState('');
  const [state, setState] = useState<Save>('loading');
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState('');
  const [mode, setMode] = useState<'edit' | 'view'>('edit');
  const view = useRef<HTMLDivElement>(null);
  const dirty = useRef<string | null>(null); // text typed but not yet saved
  const timer = useRef<number>();
  const box = useRef<HTMLTextAreaElement>(null);

  const flush = (chat: string) => {
    window.clearTimeout(timer.current);
    const t = dirty.current; if (t === null) return;
    dirty.current = null; setState('saving');
    api.saveNotes(chat, t).then(() => { if (dirty.current === null) setState('saved'); }, e => { dirty.current = t; setErr(e.message); setState('error'); });
  };

  // Load this chat's note. Nothing is saved until it has loaded, so a failed load can never overwrite a note with an empty box.
  useEffect(() => {
    let live = true; setState('loading'); setLoaded(false); setErr(''); dirty.current = null;
    api.notes(id).then(n => { if (live) { setText(n.text); setMode(n.text.trim() ? 'view' : 'edit'); setLoaded(true); setState('saved'); } }, e => { if (live) { setErr(e.message); setState('error'); } });
    return () => { live = false; if (dirty.current !== null) api.saveNotes(id, dirty.current).catch(() => {}); window.clearTimeout(timer.current); };
  }, [id]);

  const onChange = (v: string) => {
    setText(v); dirty.current = v; setState('saving');
    window.clearTimeout(timer.current); timer.current = window.setTimeout(() => flush(id), 600);
  };

  // Edits go through the browser's own insertion so Ctrl+Z undoes them; setRangeText is the fallback where that is unavailable.
  const apply = (e: ListEdit) => {
    const ta = box.current; if (!ta) return;
    ta.focus(); ta.setSelectionRange(e.from, e.to);
    if (ta.value.slice(e.from, e.to) !== e.insert && !document.execCommand(e.insert ? 'insertText' : 'delete', false, e.insert)) {
      ta.setRangeText(e.insert, e.from, e.to, 'end'); onChange(ta.value);
    }
    ta.setSelectionRange(e.selStart, e.selEnd);
  };
  const onKey = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    const { selectionStart: s, selectionEnd: en, value } = e.currentTarget;
    const edit = e.key === 'Enter' && (e.ctrlKey || e.metaKey) ? toggleTask(value, s, en)
      : e.key === 'Enter' && !e.shiftKey && !e.altKey ? continueList(value, s, en)
      : e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey ? shiftLines(value, s, en, e.shiftKey) : null;
    if (edit) { e.preventDefault(); apply(edit); }
  };
  useEffect(() => { if (mode === 'edit' && loaded) box.current?.focus(); }, [mode, loaded]);
  const show = (m: 'edit' | 'view') => { flush(id); setMode(m); };
  const insertTable = () => {
    const ta = box.current; if (!ta) return;
    const lead = ta.selectionStart > 0 && ta.value[ta.selectionStart - 1] !== '\n' ? '\n\n' : '', at = ta.selectionStart + lead.length;
    apply({ from: ta.selectionStart, to: ta.selectionEnd, insert: `${lead}| Column | Column |\n| --- | --- |\n|  |  |\n`, selStart: at + 2, selEnd: at + 8 });
  };
  // Ticking a task in the view changes its line in the text. If the view and the text disagree about which boxes exist, nothing is touched.
  const onViewClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement;
    const copy = el.closest<HTMLElement>('button.copy-btn');
    if (copy) { const code = copy.parentElement?.querySelector('code')?.textContent; if (code) navigator.clipboard?.writeText(code).catch(() => {}); return; }
    const li = el.closest<HTMLElement>('li.task'); if (!li || el.closest('a')) return;
    const items = [...(view.current?.querySelectorAll('li.task') ?? [])];
    if (items.length !== taskBoxes(text).length) return;
    const edit = toggleNthTask(text, items.indexOf(li)); if (edit) onChange(applyEdit(text, edit));
  };
  const list = (kind: ListKind) => { const ta = box.current; if (ta) apply(toggleList(ta.value, ta.selectionStart, ta.selectionEnd, kind)); };
  const tools: { kind: ListKind; label: string; Icon: LucideIcon }[] = [{ kind: 'bullet', label: 'Bulleted list (Enter continues it, Tab indents)', Icon: List }, { kind: 'number', label: 'Numbered list', Icon: ListOrdered }, { kind: 'check', label: 'Task list (Ctrl+Enter ticks a task)', Icon: ListChecks }];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-0.5 border-b border-line px-2 py-1">
        {mode === 'edit' ? <>
          {tools.map(({ kind, label, Icon }) => (
            <button key={kind} type="button" className="iconbtn h-6 w-6" disabled={!loaded} onMouseDown={e => e.preventDefault()} onClick={() => list(kind)} title={label} aria-label={label}><Icon size={14} aria-hidden="true" /></button>))}
          <button type="button" className="iconbtn h-6 w-6" disabled={!loaded} onMouseDown={e => e.preventDefault()} onClick={insertTable} title="Insert a table (pasting a spreadsheet range makes one too)" aria-label="Insert a table"><Table size={14} aria-hidden="true" /></button>
        </> : <span className="ml-1 truncate text-[11px] text-fg-faint">Click a task to tick it</span>}
        <div className="ml-auto flex shrink-0 items-center gap-0.5" role="group" aria-label="Notes mode">
          <button type="button" className={`btn sm ghost ${mode === 'edit' ? 'on' : ''}`} aria-pressed={mode === 'edit'} disabled={!loaded} onClick={() => show('edit')}><Pencil size={12} aria-hidden="true" /> Edit</button>
          <button type="button" className={`btn sm ghost ${mode === 'view' ? 'on' : ''}`} aria-pressed={mode === 'view'} disabled={!loaded} onClick={() => show('view')}><Eye size={12} aria-hidden="true" /> View</button>
        </div>
      </div>
      {mode === 'edit'
        ? <textarea ref={box} className="input min-h-0 flex-1 resize-none rounded-none border-0 p-3 text-[13px] leading-5" value={text} onChange={e => onChange(e.target.value)} onKeyDown={onKey} onBlur={() => flush(id)}
            onPaste={e => {
              // A spreadsheet range or CSV pasted here becomes a markdown table, as in the message box. Ctrl+Z gives the raw paste back.
              const table = csvToMarkdownTable(e.clipboardData.getData('text/plain'));
              if (table) { e.preventDefault(); document.execCommand('insertText', false, table + '\n'); }
            }}
            disabled={!loaded} spellCheck placeholder={'Jot anything down for this chat: ids, queries, to-dos.\nMarkdown works: - bullets, 1. numbers, - [ ] tasks, | tables |, # headings, **bold**. It stays here and Claude does not see it.'} aria-label="Notes for this chat" />
        : <div ref={view} className="notes-view msg assistant-md min-h-0 flex-1 overflow-auto p-3" onClick={onViewClick}>
            {text.trim() ? <div className="contents" dangerouslySetInnerHTML={{ __html: md(text) }} /> : <div className="text-[12px] text-fg-faint">Nothing here yet. Switch to Edit to start a note.</div>}
          </div>}
      <div className="flex items-center border-t border-line px-3 py-1 text-[11px] text-fg-faint" role="status">
        {state === 'loading' ? 'Loading…' : state === 'saving' ? 'Saving…' : state === 'error' ? <span className="text-crit">Not saved: {err} <button className="underline" onClick={() => flush(id)}>Retry</button></span> : text ? 'Saved' : 'Empty'}
        <span className="ml-auto num">{text.length ? `${text.length.toLocaleString('en-US')} characters` : ''}</span>
      </div>
    </div>
  );
}

registerPane({ id: 'notes', label: 'Notes', icon: StickyNote, shortcut: 'Alt+N', order: 35, render: ctx => <NotesPane key={ctx.chatId} ctx={ctx} /> });
