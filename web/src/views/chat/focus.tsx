import type { Entry, ToolEntry } from '../ChatView';
import { diffLines } from '../chatParts';

export type FocusItem = Entry | { k: 'focus'; id: number; tools: ToolEntry[] };

/** Focus view of a transcript: your prompts, anything waiting on you, errors, the last reply of each turn (and only if no tool call follows it,
 *  so narration between calls drops out), and every run of tool calls folded into one line placed above the reply it led to. */
export function focusItems(entries: Entry[]): FocusItem[] {
  const final = new Set<number>();
  let later = false;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.k === 'user') later = false;
    else if (e.k === 'assistant') { if (!later) final.add(e.id); later = true; }
    else if (e.k === 'tool') later = true;
  }
  const out: FocusItem[] = [];
  let tools: ToolEntry[] = [];
  const flush = () => { if (tools.length) out.push({ k: 'focus', id: tools[0].id, tools }); tools = []; };
  for (const e of entries) {
    if (e.k === 'tool') tools.push(e);
    else if (e.k === 'user' || e.k === 'perm' || e.k === 'shell' || (e.k === 'sys' && e.err) || (e.k === 'assistant' && final.has(e.id))) { flush(); out.push(e); }
  }
  flush();
  return out;
}

/** One line for a run of tool calls: how many and which, and for edits the files touched with lines added and removed. */
export function FocusLine({ tools }: { tools: ToolEntry[] }) {
  const counts = new Map<string, number>();
  const files = new Set<string>();
  let adds = 0, dels = 0;
  for (const t of tools) {
    const n = t.name.replace(/^mcp__fleet__/, 'fleet: ');
    counts.set(n, (counts.get(n) || 0) + 1);
    if (t.edit) {
      files.add(t.edit.path);
      for (const h of t.edit.hunks) for (const r of diffLines(h.old, h.new)) { if (r.k === '+') adds++; else if (r.k === '-') dels++; }
    }
  }
  const errors = tools.filter(t => t.result?.isError).length, running = tools.filter(t => !t.result).length;
  return (
    <div className="msg tool">
      <span className="font-semibold text-info">{tools.length} tool call{tools.length > 1 ? 's' : ''}</span>
      <span className="text-fg-faint"> · {[...counts].map(([n, c]) => c > 1 ? `${n} ×${c}` : n).join(', ')}</span>
      {files.size > 0 && <span className="text-fg-muted"> · {files.size} file{files.size > 1 ? 's' : ''} <span className="text-good">+{adds}</span> <span className="text-crit">−{dels}</span></span>}
      {errors > 0 && <span className="text-crit"> · {errors} error{errors > 1 ? 's' : ''}</span>}
      {running > 0 && <span className="text-fg-faint"> · {running} running</span>}
    </div>
  );
}
