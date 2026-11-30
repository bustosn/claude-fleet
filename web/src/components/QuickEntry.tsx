import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type Snapshot } from '../lib/api';
import { desktop } from '../lib/desktop';
import { shortPath } from '../lib/format';

const MODELS = ['fable', 'opus', 'sonnet', 'haiku'];
const saved = (k: string) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const remember = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch {} };

/** The page behind the desktop app's Quick Entry window (`/?quick`): a prompt, a folder and a model. Enter starts a chat and the main window opens it. Esc hides. */
export function QuickEntry() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [dir, setDir] = useState(saved('fleet.quick.dir'));
  const [model, setModel] = useState(saved('fleet.quick.model'));
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);

  // Each time the window is shown: a fresh box, an up-to-date folder list, focus in the prompt.
  const refresh = () => { setText(''); setError(''); setBusy(false); api.snapshot().then(setSnap).catch(e => setError(e.message)); setTimeout(() => box.current?.focus(), 30); };
  useEffect(() => { refresh(); return desktop?.onQuickShow(refresh); }, []);
  useEffect(() => { document.title = 'Fleet Quick Entry'; document.documentElement.dataset.quick = ''; }, []);

  const dirs = [...new Set([...(snap?.repos || []).flatMap(r => r.worktrees.map(w => w.path)), ...(snap?.sessions.map(s => s.cwd) || [])].filter(Boolean))];
  const cwd = dirs.includes(dir) ? dir : dirs[0] || '';
  const useModel = model || snap?.dispatch.defaultModel || 'fable';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const prompt = text.trim();
    if (!prompt || !cwd || busy) return;
    setBusy(true); setError('');
    try {
      const c = await api.openChat({ cwd, model: useModel, permissionMode: snap?.dispatch.permissionMode });
      await api.send(c.id, prompt);
      remember('fleet.quick.dir', cwd); remember('fleet.quick.model', model);
      if (desktop) desktop.quickDone(c.id, prompt.slice(0, 60)); else location.assign('/');
    } catch (err: any) { setError(err.message); setBusy(false); }
  };

  return (
    <form className="flex h-full flex-col gap-2 bg-bg p-3 text-fg" onSubmit={submit} onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); desktop?.quickHide(); } }}>
      <div className="flex items-center gap-2" style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}>
        <span className="text-[12px] font-semibold">Quick Entry</span>
        <span className="text-[11px] text-fg-faint">Enter starts a chat, Shift+Enter adds a line, Esc hides</span>
      </div>
      <textarea ref={box} className="input min-h-0 flex-1 resize-none py-2" style={{ height: 'auto' }} value={text} onChange={e => setText(e.target.value)} placeholder="What should Claude work on?" spellCheck={false}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
      <div className="flex items-center gap-2">
        <select className="input min-w-0 flex-1" aria-label="Working directory" value={cwd} onChange={e => { setDir(e.target.value); remember('fleet.quick.dir', e.target.value); }}>
          {dirs.map(d => <option key={d} value={d}>{shortPath(d)}</option>)}
        </select>
        <select className="input" aria-label="Model" value={useModel} onChange={e => setModel(e.target.value)}>
          {[...new Set([...MODELS, useModel])].map(m => <option key={m} value={m}>{m}</option>)}
        </select>
        <button type="submit" className="btn primary" disabled={busy || !text.trim() || !cwd}>{busy ? 'Starting' : 'Start chat'}</button>
      </div>
      {error && <p className="m-0 text-[12px] text-serious">{error}</p>}
    </form>
  );
}
