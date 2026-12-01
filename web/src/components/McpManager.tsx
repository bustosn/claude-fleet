import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type McpConfigEntry, type McpScope, type McpServerConfig } from '../lib/api';
import { actions } from '../lib/store';

const SCOPE_HINT: Record<McpScope, string> = {
  local: 'Local: only you, only in this folder (kept in ~/.claude.json)',
  project: 'Project: shared with the folder, saved as .mcp.json (commit it to share)',
  user: 'User: all your folders (~/.claude.json)',
};
const lines = (s: string) => s.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
const toPairs = (s: string, sep: RegExp) => Object.fromEntries(lines(s).map(l => { const m = sep.exec(l); return m ? [l.slice(0, m.index).trim(), l.slice(m.index + m[0].length)] : [l, '']; }));
const fromPairs = (o: Record<string, string> | undefined, sep: string) => Object.entries(o || {}).map(([k, v]) => `${k}${sep}${v}`).join('\n');
const summary = (e: McpConfigEntry) => e.type === 'stdio' ? [e.command, ...(e.args || [])].join(' ') : e.url;

interface Draft { name: string; scope: McpScope; type: McpServerConfig['type']; command: string; args: string; env: string; url: string; headers: string; from?: { scope: McpScope; name: string } }
const blank: Draft = { name: '', scope: 'local', type: 'stdio', command: '', args: '', env: '', url: '', headers: '' };
const draftOf = (e: McpConfigEntry): Draft => ({ name: e.name, scope: e.scope, type: e.type, command: e.command || '', args: (e.args || []).join('\n'), env: fromPairs(e.env, '='), url: e.url || '', headers: fromPairs(e.headers, ': '), from: { scope: e.scope, name: e.name } });

/** The MCP servers a chat's folder defines, from the files `claude mcp add` writes, with add, edit and remove. A change is also applied to the running chat when it can be.
 *  `onChanged` fires after any write so the caller can re-read the live status. */
export function McpManager({ chatId, onClose, onChanged }: { chatId: string; onClose: () => void; onChanged: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [entries, setEntries] = useState<McpConfigEntry[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<McpConfigEntry | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { ref.current?.showModal(); api.mcpConfig(chatId).then(setEntries).catch(e => { setEntries([]); setError(e.message); }); }, [chatId]);
  const done = (r: { entries: McpConfigEntry[]; apply: { applied: boolean; note: string } }) => { setEntries(r.entries); actions.toast(r.apply.note, r.apply.applied ? undefined : 'error'); onChanged(); };

  const save = async (e: FormEvent) => {
    e.preventDefault(); if (!draft) return;
    const d = draft;
    const config: McpServerConfig = d.type === 'stdio'
      ? { type: 'stdio', command: d.command.trim(), args: lines(d.args), env: toPairs(d.env, /=/) }
      : { type: d.type, url: d.url.trim(), headers: toPairs(d.headers, /:\s*/) };
    setBusy(true); setError('');
    try { done(await api.mcpSave(chatId, { scope: d.scope, name: d.name.trim(), config, from: d.from })); setDraft(null); }
    catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  const remove = async (entry: McpConfigEntry) => {
    setBusy(true); setError('');
    try { done(await api.mcpRemove(chatId, entry.scope, entry.name)); setRemoving(null); }
    catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  const set = (patch: Partial<Draft>) => setDraft(d => d && { ...d, ...patch });

  return (
    <dialog ref={ref} onClose={onClose} style={{ width: 'min(640px, 94vw)' }}>
      <h2>MCP servers</h2>
      {error && <p className="mb-2 break-words text-[12px] text-crit">{error}</p>}
      {draft ? (
        <form onSubmit={save}>
          <div className="mb-1 text-[13px] font-semibold">{draft.from ? `Edit ${draft.from.name}` : 'Add a server'}</div>
          <label>Name<input className="input" value={draft.name} onChange={e => set({ name: e.target.value })} placeholder="github" spellCheck={false} autoFocus required /></label>
          <label>Where to save it
            <select className="input" value={draft.scope} onChange={e => set({ scope: e.target.value as McpScope })}>{(['local', 'project', 'user'] as McpScope[]).map(s => <option key={s} value={s}>{SCOPE_HINT[s]}</option>)}</select>
          </label>
          <label>Type
            <select className="input" value={draft.type} onChange={e => set({ type: e.target.value as Draft['type'] })}>
              <option value="stdio">stdio: a command Claude starts</option><option value="http">http: a remote server (streamable HTTP)</option><option value="sse">sse: a remote server (server-sent events)</option>
            </select>
          </label>
          {draft.type === 'stdio' ? <>
            <label>Command<input className="input mono" value={draft.command} onChange={e => set({ command: e.target.value })} placeholder="npx" spellCheck={false} required /></label>
            <label>Arguments, one per line<textarea className="input mono" rows={3} value={draft.args} onChange={e => set({ args: e.target.value })} placeholder={'-y\n@modelcontextprotocol/server-filesystem'} spellCheck={false} /></label>
            <label>Environment, KEY=value per line<textarea className="input mono" rows={2} value={draft.env} onChange={e => set({ env: e.target.value })} spellCheck={false} /></label>
          </> : <>
            <label>URL<input className="input mono" value={draft.url} onChange={e => set({ url: e.target.value })} placeholder="https://example.com/mcp" spellCheck={false} required /></label>
            <label>Headers, Name: value per line<textarea className="input mono" rows={3} value={draft.headers} onChange={e => set({ headers: e.target.value })} placeholder="Authorization: Bearer …" spellCheck={false} /></label>
          </>}
          <p className="mb-3 text-[11px] text-fg-faint">Writes the same file <span className="mono">claude mcp add</span> would; the file is copied aside before Fleet changes it the first time. Secrets typed here are stored in that file as plain text.</p>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn" onClick={() => { setDraft(null); setError(''); }}>Back</button>
            <button type="submit" className="btn primary" disabled={busy || !draft.name.trim()}>{busy ? 'Saving' : 'Save'}</button>
          </div>
        </form>
      ) : (
        <>
          <div className="mb-3 max-h-[52vh] overflow-auto">
            {entries === null && <div className="py-2 text-[12px] text-fg-muted">Loading…</div>}
            {entries && !entries.length && <div className="py-2 text-[12px] text-fg-muted">No MCP servers are configured for this folder. Add one below.</div>}
            {entries?.map(e => (
              <div key={`${e.scope}:${e.name}`} className="border-b border-line py-2 text-[12px] last:border-0">
                <div className="flex items-center gap-2">
                  <span className="font-semibold">{e.name}</span>
                  <span className="chip">{e.scope}</span><span className="chip">{e.type}</span>
                  {e.shadowedBy && <span className="chip warn" title={`${e.shadowedBy} scope defines the same name and wins`}>overridden by {e.shadowedBy}</span>}
                  <span className="ml-auto flex gap-1">
                    {removing === e
                      ? <><span className="self-center text-crit">Remove from {e.scope}?</span><button className="btn sm danger" disabled={busy} onClick={() => remove(e)}>Remove</button><button className="btn sm ghost" onClick={() => setRemoving(null)}>Keep</button></>
                      : <><button className="btn sm ghost" onClick={() => { setError(''); setDraft(draftOf(e)); }}>Edit</button><button className="btn sm ghost" onClick={() => setRemoving(e)}>Remove</button></>}
                  </span>
                </div>
                <div className="mono mt-0.5 truncate text-fg-muted" title={summary(e)}>{summary(e)}</div>
                <div className="truncate text-[11px] text-fg-faint" title={e.file}>{e.file}</div>
              </div>
            ))}
          </div>
          <div className="flex justify-between gap-2">
            <button type="button" className="btn primary" onClick={() => { setError(''); setDraft(blank); }}>Add server</button>
            <button type="button" className="btn" onClick={() => ref.current?.close()}>Close</button>
          </div>
        </>
      )}
    </dialog>
  );
}
