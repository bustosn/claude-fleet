import { listSessions, getSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import type { ChatEvent, ContentBlock, EditPreview, TodoItem } from '../../shared/types.js';

export const cut = (s: unknown, n = 4000) => { const t = typeof s === 'string' ? s : ''; return t.length > n ? t.slice(0, n) + '\n… (cut)' : t; };
/** What a file edit changes, for a diff in the log and on the permission card. Null for anything that is not an edit. */
export function editPreview(name: string, input: any): EditPreview | null {
  if (!input || typeof input.file_path !== 'string') return null;
  if (name === 'Edit') return { path: input.file_path, write: false, hunks: [{ old: cut(input.old_string), new: cut(input.new_string) }] };
  if (name === 'MultiEdit' && Array.isArray(input.edits)) return { path: input.file_path, write: false, hunks: input.edits.slice(0, 20).map((e: any) => ({ old: cut(e?.old_string), new: cut(e?.new_string) })) };
  if (name === 'Write') return { path: input.file_path, write: true, hunks: [{ old: '', new: cut(input.content) }] };
  return null;
}
export const todoList = (name: string, input: any): TodoItem[] | undefined => name === 'TodoWrite' && Array.isArray(input?.todos)
  ? input.todos.map((t: any) => ({ content: String(t?.content ?? ''), status: t?.status === 'completed' || t?.status === 'in_progress' ? t.status : 'pending', activeForm: String(t?.activeForm ?? t?.content ?? '') })) : undefined;


export interface SavedConversation {
  sessionId: string; title: string; firstPrompt: string; cwd: string; gitBranch: string | null;
  createdAt: number | null; lastModified: number | null; fileSize: number | null;
}

// Saved conversations across every project dir, newest first. ~150ms for 75 sessions.
export async function listConversations(limit = 200): Promise<SavedConversation[]> {
  const rows = await listSessions({ limit });
  return rows.filter(r => r.sessionId).sort((a, b) => (b.lastModified || 0) - (a.lastModified || 0)).map(r => ({
    sessionId: r.sessionId, title: r.customTitle || r.summary || r.firstPrompt || r.sessionId.slice(0, 8),
    firstPrompt: r.firstPrompt || '', cwd: (r.cwd || '').replace(/\\/g, '/'), gitBranch: r.gitBranch || null,
    createdAt: r.createdAt || null, lastModified: r.lastModified || null, fileSize: r.fileSize || null,
  }));
}

export type HistoryEvent = Extract<ChatEvent, { t: 'user' | 'assistant' | 'tool_result' }>;

/** The transcript records a slash command as tagged XML and follows it with a caveat and the command's local output; neither is
 *  something the person typed. The command comes back as typed ("/model opus"); the rest is dropped. Null means skip the message. */
function userText(raw: string): string | null {
  const cmd = /<command-name>([^<]*)<\/command-name>[\s\S]*?<command-args>([^<]*)<\/command-args>/.exec(raw);
  if (cmd) { const args = cmd[2].trim(); return `${cmd[1].trim()}${args ? ' ' + args : ''}`; }
  if (/^\s*<local-command-(caveat|stdout|stderr)>/.test(raw)) return null;
  const text = raw.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
  return text || null;
}

// Transcript trimmed to what a chat view needs: text, tool names, short tool results. Subagent traffic excluded.
export async function conversationHistory(sessionId: string, keep = 300): Promise<HistoryEvent[]> {
  const msgs = await getSessionMessages(sessionId);
  const out: HistoryEvent[] = [];
  for (const m of msgs as any[]) {
    if (m.parent_tool_use_id) continue;
    const c = m.message?.content;
    const at = Date.parse(m.timestamp) || 0; // the transcript stamps every message; the chat view shows it on hover
    if (m.type === 'user') {
      // The message's id rides on its first event, so an earlier prompt can be rewound to or forked from.
      let uuid: string | undefined = typeof m.uuid === 'string' ? m.uuid : undefined;
      const id = () => { const u = uuid; uuid = undefined; return u ? { uuid: u } : {}; };
      if (typeof c === 'string') { const text = userText(c); if (text) out.push({ t: 'user', text, origin: null, ...id(), at }); }
      else if (Array.isArray(c)) {
        // Pasted images sit before the text block; they ride on the message they came with.
        const images = c.filter((b: any) => b.type === 'image').length;
        let attachments: string[] | undefined = images ? Array.from({ length: images }, (_, i) => `image ${i + 1}`) : undefined;
        if (attachments && !c.some((b: any) => b.type === 'text' && userText(b.text))) { out.push({ t: 'user', text: '', origin: null, attachments, ...id(), at }); attachments = undefined; }
        for (const b of c) {
          if (b.type === 'text') { const text = userText(b.text); if (text) { out.push({ t: 'user', text, origin: null, ...(attachments ? { attachments } : {}), ...id(), at }); attachments = undefined; } }
          else if (b.type === 'tool_result') {
            const text = typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.filter((x: any) => x.type === 'text').map((x: any) => x.text).join('\n') : '';
            out.push({ t: 'tool_result', toolUseId: b.tool_use_id, isError: !!b.is_error, text: text.slice(0, 4000), length: text.length, at });
          }
        }
      }
    } else if (m.type === 'assistant' && Array.isArray(c)) {
      const blocks: ContentBlock[] = c.map((b: any) => b.type === 'text' ? { type: 'text', text: b.text }
        : b.type === 'tool_use' ? { type: 'tool_use', id: b.id, name: b.name, input: summarizeInput(b.input), description: typeof b.input?.description === 'string' ? b.input.description : undefined,
          edit: editPreview(b.name, b.input) || undefined }
        : { type: b.type }).filter((b: ContentBlock) => b.type !== 'thinking');
      if (blocks.length) out.push({ t: 'assistant', uuid: m.uuid, blocks, at });
    }
  }
  return out.slice(-keep);
}

export function summarizeInput(input: unknown, max = 400): string {
  if (!input || typeof input !== 'object') return '';
  const i = input as Record<string, unknown>;
  const pick = i.command || i.file_path || i.pattern || i.url || i.query || i.question || i.message || i.answer || i.prompt || i.description;
  const s = typeof pick === 'string' ? pick : JSON.stringify(input);
  return s.length > max ? s.slice(0, max) + '…' : s;
}

/** The transcript as a markdown document: what was said, with each tool call as one line under the reply that made it. Tool output is left out. */
export async function exportMarkdown(sessionId: string, meta: { title: string; cwd: string | null; branch: string | null; createdAt: number | null; lastModified: number | null }): Promise<string> {
  const history = await conversationHistory(sessionId, Infinity);
  const date = (ms: number | null) => ms ? new Date(ms).toISOString().replace('T', ' ').slice(0, 16) : null;
  const facts = [meta.cwd && `Folder: \`${meta.cwd}\``, meta.branch && `Branch: \`${meta.branch}\``, date(meta.createdAt) && `Started: ${date(meta.createdAt)}`,
    date(meta.lastModified) && `Last message: ${date(meta.lastModified)}`, `Session: \`${sessionId}\``].filter(Boolean);
  const out = [`# ${meta.title}`, '', facts.join('  \n'), ''];
  let last: 'user' | 'assistant' | null = null;
  for (const e of history) {
    if (e.t === 'user') {
      out.push('## You', '', e.text || '', ...(e.attachments?.length ? ['', `_Attached: ${e.attachments.join(', ')}_`] : []), '');
      last = 'user';
    } else if (e.t === 'assistant') {
      if (last !== 'assistant') out.push('## Claude', '');
      for (const b of e.blocks) {
        // The open `{ type: string }` member keeps `type` from narrowing the union; `in` does.
        if ('text' in b && b.text?.trim()) out.push(b.text.trim(), '');
        else if ('name' in b) out.push(`> **${b.name}**${b.input ? ` \`${b.input.replace(/`/g, "'").replace(/\s+/g, ' ')}\`` : ''}`, '');
      }
      last = 'assistant';
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}
