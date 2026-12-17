import type { Attachment, ContextUsage, PermissionChoice, RewindPreview, AwsRun, AwsStatus, TeleportRun, TeleportSetupInfo, TeleportStatus, TeleportTunnel, TunnelSpec, ChatEvent, ChatSummary, DialogueSummary, FilePreview, FileRef, IdeEntry, IdeFile, IdeBlame, IdeHunk, IdeLogEntry, IdeGitStatus, McpApplyResult, McpConfigEntry, McpServerConfig, McpScope, McpServerView, ModelOption, SlashCommandView, Snapshot, TaskSummary, TerminalSummary, JiraIssuePreview, JiraStatus, JiraBoard, JiraTransition, JiraCreateInfo, JiraCreated, SqlInfo, SqlSchema, SqlColumnInfo, SqlIndexInfo, SqlTab, SqlHistoryEntry, SqlCredential, SqlLookup, SqlProcess, SqlTableMeta, SqlReference, SqlColumnHit, SqlSaved, SqlSnippet, SqlValue, UsageReport, SqlTx, QaRunSummary, ChangeDiff, ChatChanges, PrStatus, QaRunDetail } from '../../../shared/types';

export interface DialogueSpec { topic: string; rounds: number; maxWords: number; cwd?: string; permissionMode?: string; participants: { name: string; persona: string; model?: string; chatId?: string }[] }
export type * from '../../../shared/types';
export interface QaStart { targets: { repo: string; head?: string; base?: string; pr?: number; prTitle?: string; prBody?: string }[]; jiraKey?: string; ticketText?: string; profile?: string; title?: string }

async function j<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || body?.error) throw new Error(body?.error || `${r.status} ${r.statusText}`);
  return body as T;
}
const post = <T,>(url: string, data?: unknown) => j<T>(url, { method: 'POST', body: data ? JSON.stringify(data) : undefined });

export const api = {
  snapshot: () => j<Snapshot>('/api/snapshot'),
  history: (sessionId: string) => j<{ history: ChatEvent[] }>(`/api/conversations/${sessionId}/history`).then(r => r.history),
  setHome: (sessionId: string, worktree: string | null) => post<{ ok: true }>(`/api/conversations/${sessionId}/home`, { worktree }),
  rename: (sessionId: string, title: string) => post<{ ok: true; title: string }>(`/api/conversations/${sessionId}/rename`, { title }),
  /** A new chat on a copy of a saved conversation. */
  forkConversation: (sessionId: string) => post<ChatSummary>(`/api/conversations/${sessionId}/fork`),
  pin: (sessionId: string, pinned: boolean) => post<{ ok: true }>(`/api/conversations/${sessionId}/pin`, { pinned }),
  openWorktree: (path: string, how: 'editor' | 'folder') => post<{ ok: true }>('/api/worktrees/open', { path, how }),
  ideList: (root: string, dir: string) => j<IdeEntry[]>(`/api/ide/list?root=${encodeURIComponent(root)}&dir=${encodeURIComponent(dir)}`),
  ideFile: (root: string, path: string) => j<IdeFile>(`/api/ide/file?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`),
  ideSave: (body: { root: string; path: string; text: string; expect?: number; eol: 'lf' | 'crlf'; bom: boolean; force?: boolean }) => j<{ mtime: number }>('/api/ide/file', { method: 'PUT', body: JSON.stringify(body) }),
  ideFind: (root: string, q: string, limit = 50) => j<string[]>(`/api/ide/find?root=${encodeURIComponent(root)}&q=${encodeURIComponent(q)}&limit=${limit}`),
  ideGrep: (root: string, o: { q: string; regex: boolean; caseSensitive: boolean; word: boolean; glob: string }, signal?: AbortSignal) => j<{ hits: { path: string; line: number; col: number; text: string }[]; truncated: boolean; error?: string }>(`/api/ide/grep?root=${encodeURIComponent(root)}&q=${encodeURIComponent(o.q)}&regex=${+o.regex}&case=${+o.caseSensitive}&word=${+o.word}&glob=${encodeURIComponent(o.glob)}`, { signal }),
  ideGitStatus: (root: string) => j<IdeGitStatus | null>(`/api/ide/git/status?root=${encodeURIComponent(root)}`),
  ideGitChanges: (root: string, path: string) => j<{ tracked: boolean; hunks: IdeHunk[] }>(`/api/ide/git/changes?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`),
  ideGitBlame: (root: string, path: string) => j<IdeBlame | null>(`/api/ide/git/blame?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`),
  ideGitLog: (root: string, path: string) => j<IdeLogEntry[]>(`/api/ide/git/log?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`),
  ideGitShow: (root: string, rev: string, path: string) => j<{ text: string; exists: boolean }>(`/api/ide/git/show?root=${encodeURIComponent(root)}&rev=${encodeURIComponent(rev)}&path=${encodeURIComponent(path)}`),
  ideLines: (root: string, items: { path: string; line: number }[]) => post<string[]>('/api/ide/lines', { root, items }),
  ideStale: (root: string, files: { path: string; mtime: number }[]) => post<{ stale: string[] }>('/api/ide/stale', { root, files }).then(r => r.stale),
  archive: (sessionId: string, archived: boolean) => post<{ ok: true }>(`/api/conversations/${sessionId}/archive`, { archived }),
  deleteConversation: (sessionId: string) => j<{ ok: true }>(`/api/conversations/${sessionId}`, { method: 'DELETE' }),
  logs: (bgId: string) => j<{ logs: string }>(`/api/sessions/${encodeURIComponent(bgId)}/logs`).then(r => r.logs),
  removeSession: (bgId: string) => post<{ ok: true }>(`/api/sessions/${encodeURIComponent(bgId)}/remove`),
  openChat: (opts: { sessionId?: string; cwd: string; model?: string; permissionMode?: string }) => post<ChatSummary>('/api/chats', opts),
  chat: (id: string) => j<ChatSummary>(`/api/chats/${id}`),
  commands: (id: string) => j<SlashCommandView[]>(`/api/chats/${id}/commands`),
  resolveFiles: (id: string, paths: string[]) => post<FileRef[]>(`/api/chats/${id}/files/resolve`, { paths }),
  notes: (id: string) => j<{ text: string; updated: number | null }>(`/api/chats/${id}/notes`),
  saveNotes: (id: string, text: string) => j<{ text: string; updated: number | null }>(`/api/chats/${id}/notes`, { method: 'PUT', body: JSON.stringify({ text }) }),
  file: (id: string, path: string) => j<FilePreview>(`/api/chats/${id}/file?path=${encodeURIComponent(path)}`),
  /** The HTML/SVG preview frame's address. The file's absolute path is in the URL so relative links in the page resolve to its neighbors. */
  filePageUrl: (id: string, abs: string, nonce = 0, artifact = false) => `/api/chats/${id}/page/${abs.replace(/\\/g, '/').replace(/^\//, '').split('/').map(encodeURIComponent).join('/')}${artifact || nonce ? `?${[artifact && 'artifact=1', nonce && `r=${nonce}`].filter(Boolean).join('&')}` : ''}`,
  fileRawUrl: (id: string, path: string) => `/api/chats/${id}/file/raw?path=${encodeURIComponent(path)}`,
  openFile: (id: string, path: string, how: 'editor' | 'default' | 'reveal', line?: number) => post<{ ok: true }>(`/api/chats/${id}/file/open`, { path, how, line }),
  models: (id: string) => j<ModelOption[]>(`/api/chats/${id}/models`),
  setModel: (id: string, model: string) => post<ChatSummary>(`/api/chats/${id}/model`, { model }),
  mcp: (id: string) => j<McpServerView[]>(`/api/chats/${id}/mcp`),
  mcpAction: (id: string, name: string, action: 'reconnect' | 'enable' | 'disable') => post<McpServerView[]>(`/api/chats/${id}/mcp/${encodeURIComponent(name)}/${action}`),
  dismissSuggestions: (id: string) => post<ChatSummary>(`/api/chats/${id}/suggestions/dismiss`),
  mcpConfig: (id: string) => j<McpConfigEntry[]>(`/api/chats/${id}/mcp-config`),
  mcpSave: (id: string, body: { scope: McpScope; name: string; config: McpServerConfig; from?: { scope: McpScope; name: string } }) => j<{ entries: McpConfigEntry[]; apply: McpApplyResult }>(`/api/chats/${id}/mcp-config`, { method: 'PUT', body: JSON.stringify(body) }),
  mcpRemove: (id: string, scope: McpScope, name: string) => post<{ entries: McpConfigEntry[]; apply: McpApplyResult }>(`/api/chats/${id}/mcp-config/remove`, { scope, name }),
  mcpLogin: (id: string) => post<TerminalSummary>(`/api/chats/${id}/mcp/login`),
  claudeLogin: (id: string) => post<TerminalSummary>(`/api/chats/${id}/claude-login`),
  send: (id: string, text: string, fromChatId?: string, attachments?: Attachment[]) => post<{ ok: true }>(`/api/chats/${id}/send`, { text, fromChatId, attachments }),
  /** Forwarded text: from a live chat (`chatId`), or from a saved conversation, which only has a title. */
  forward: (id: string, text: string, from: { chatId?: string; title?: string }) => post<{ ok: true }>(`/api/chats/${id}/send`, { text, fromChatId: from.chatId, fromTitle: from.title }),
  permission: (id: string, permId: string, choice: PermissionChoice) => post<{ ok: boolean }>(`/api/chats/${id}/permission`, { id: permId, ...choice }),
  setMode: (id: string, mode: string) => post<ChatSummary>(`/api/chats/${id}/mode`, { mode }),
  setFast: (id: string, on: boolean) => post<ChatSummary>(`/api/chats/${id}/fast`, { on }),
  setEffort: (id: string, effort: string | null) => post<ChatSummary>(`/api/chats/${id}/effort`, { effort }),
  context: (id: string) => j<ContextUsage>(`/api/chats/${id}/context`),
  /** A new chat branched from this one: all of it, or through the turn of message `uuid`. */
  forkChat: (id: string, uuid?: string) => post<ChatSummary>(`/api/chats/${id}/fork`, { uuid }),
  rewind: (id: string, uuid: string, dryRun: boolean) => post<RewindPreview>(`/api/chats/${id}/rewind`, { uuid, dryRun }),
  /** The chat goes on from before message `uuid`; `files` restores files first. `text` comes back on the chat's `rewound` event for the composer. */
  rewindConversation: (id: string, uuid: string, files: boolean, text: string) => post<{ ok: true; files: RewindPreview | null }>(`/api/chats/${id}/rewind-conversation`, { uuid, files, text }),
  stopTask: (id: string, taskId: string) => post<{ ok: true }>(`/api/chats/${id}/tasks/${encodeURIComponent(taskId)}/stop`),
  changes: (id: string, base?: string | null) => j<ChatChanges>(`/api/chats/${id}/changes${base ? `?base=${encodeURIComponent(base)}` : ''}`),
  changeDiff: (id: string, path: string, base?: string | null) => j<ChangeDiff>(`/api/chats/${id}/changes/file?path=${encodeURIComponent(path)}${base ? `&base=${encodeURIComponent(base)}` : ''}`),
  pr: (id: string, force = false) => j<PrStatus>(`/api/chats/${id}/pr${force ? '?force=1' : ''}`),
  prMerge: (id: string, method: 'merge' | 'squash' | 'rebase') => post<PrStatus>(`/api/chats/${id}/pr/merge`, { method }),
  suggestFiles: (id: string, q: string) => j<string[]>(`/api/chats/${id}/files/suggest?q=${encodeURIComponent(q)}`),
  answerQuestions: (id: string, permId: string, answers: Record<string, string>) => post<{ ok: boolean }>(`/api/chats/${id}/permission`, { id: permId, behavior: 'allow', answers }),
  interrupt: (id: string) => post<{ ok: true }>(`/api/chats/${id}/interrupt`),
  shell: (id: string, cmd: string) => post<{ id: string; terminalId: string }>(`/api/chats/${id}/shell`, { cmd }),
  shellInterrupt: (id: string) => post<{ ok: boolean }>(`/api/chats/${id}/shell/interrupt`),
  shellSend: (id: string, runId: string) => post<{ ok: true }>(`/api/chats/${id}/shell/${runId}/send`),
  endChat: (id: string) => j<{ ok: true }>(`/api/chats/${id}`, { method: 'DELETE' }),
  awsStatus: (force = false) => j<AwsStatus>(`/api/aws/status${force ? '?force=1' : ''}`),
  awsRefresh: (forceLogin = false) => post<AwsRun>('/api/aws/refresh', { forceLogin }),
  awsReset: () => post<{ ok: true }>('/api/aws/reset'),
  awsProfiles: () => j<{ profiles: string[] }>('/api/aws/profiles').then(r => r.profiles),
  awsSwitchUser: () => post<AwsRun>('/api/aws/switch-user'),
  awsSetup: (profile: string) => post<{ ok: true }>('/api/aws/setup', { profile }),
  awsCancel: () => post<{ ok: true }>('/api/aws/cancel'),
  teleportStatus: (force = false) => j<TeleportStatus>(`/api/teleport/status${force ? '?force=1' : ''}`),
  teleportSetupInfo: () => j<TeleportSetupInfo>('/api/teleport/setup'),
  teleportSetup: (body: { proxy: string; user?: string; tunnels: TunnelSpec[] }) => post<{ ok: true }>('/api/teleport/setup', body),
  teleportLogin: (force = false) => post<TeleportRun>('/api/teleport/login', { force }),
  teleportCancel: () => post<{ ok: true }>('/api/teleport/cancel'),
  tunnelStart: (alias: string) => post<TeleportTunnel>(`/api/teleport/tunnels/${encodeURIComponent(alias)}/start`),
  tunnelStop: (alias: string) => post<TeleportTunnel>(`/api/teleport/tunnels/${encodeURIComponent(alias)}/stop`),
  tunnelStartAll: (includeProd = false) => post<{ alias: string; ok: boolean; detail: string }[]>('/api/teleport/tunnels/start-all', { includeProd }),
  tunnelProbe: (alias?: string) => post<TeleportTunnel[]>('/api/teleport/probe', alias ? { alias } : {}),
  terminals: () => j<TerminalSummary[]>('/api/terminals'),
  openTerminal: (cwd?: string) => post<TerminalSummary>('/api/terminals', { cwd }),
  openHerdr: (cwd?: string) => post<{ terminal: TerminalSummary; hop: { workspaceId: string; opened: boolean } | null; note?: string }>('/api/herdr/open', { cwd }),
  focusHerdrAgent: (paneId: string) => post<{ ok: true }>('/api/herdr/focus', { paneId }),
  closeTerminal: (id: string) => j<{ ok: true }>(`/api/terminals/${id}`, { method: 'DELETE' }),
  dialogue: (id: string) => j<DialogueSummary>(`/api/dialogues/${id}`),
  startDialogue: (spec: DialogueSpec) => post<DialogueSummary>('/api/dialogues', spec),
  dialogueAction: (id: string, action: 'pause' | 'resume' | 'stop') => post<DialogueSummary>(`/api/dialogues/${id}/${action}`),
  steerDialogue: (id: string, text: string) => post<DialogueSummary>(`/api/dialogues/${id}/steer`, { text }),
  extendDialogue: (id: string, rounds: number) => post<DialogueSummary>(`/api/dialogues/${id}/extend`, { rounds }),
  removeDialogue: (id: string) => j<{ ok: true }>(`/api/dialogues/${id}`, { method: 'DELETE' }),
  qaRuns: () => j<QaRunSummary[]>('/api/qa'),
  qaRun: (id: string) => j<QaRunDetail>(`/api/qa/${id}`),
  startQa: (spec: QaStart) => post<QaRunSummary>('/api/qa', spec),
  qaAction: (id: string, action: 'stop' | 'resume') => post<QaRunSummary>(`/api/qa/${id}/${action}`),
  removeQa: (id: string) => j<{ ok: true }>(`/api/qa/${id}`, { method: 'DELETE' }),
  qaReport: (id: string) => fetch(`/api/qa/${id}/report.md`).then(r => r.text()),
  addTask: (spec: { title?: string; prompt: string; cwd: string; model?: string; permissionMode?: string; isolate?: boolean; ticket?: string }) => post<TaskSummary>('/api/tasks', spec),
  jiraIssue: (key: string) => j<JiraIssuePreview>(`/api/jira/issue/${encodeURIComponent(key)}`),
  jiraPoll: () => post<JiraStatus>('/api/jira/poll'),
  jiraBoard: (project?: string) => j<JiraBoard>(`/api/jira/board${project ? `?project=${encodeURIComponent(project)}` : ''}`),
  jiraTransitions: (key: string) => j<JiraTransition[]>(`/api/jira/issue/${encodeURIComponent(key)}/transitions`),
  jiraMove: (key: string, by: { id?: string; to?: string }) => post<{ ok: true }>(`/api/jira/issue/${encodeURIComponent(key)}/transition`, by),
  jiraCreateInfo: () => j<JiraCreateInfo>('/api/jira/create'),
  jiraIssueTypes: (project: string) => j<{ id: string; name: string }[]>(`/api/jira/projects/${encodeURIComponent(project)}/types`),
  jiraCreate: (spec: { project: string; issueType: string; summary: string; description: string; assignToMe: boolean }) => post<JiraCreated>('/api/jira/issues', spec),
  taskAction: (id: string, action: 'approve' | 'retry' | 'start') => post<TaskSummary>(`/api/tasks/${id}/${action}`),
  sendBackTask: (id: string, text: string) => post<TaskSummary>(`/api/tasks/${id}/send-back`, { text }),
  removeTask: (id: string) => j<{ ok: true }>(`/api/tasks/${id}`, { method: 'DELETE' }),
  clearDoneTasks: () => post<{ ok: true }>('/api/tasks/clear-done'),
  sqlInfo: () => j<SqlInfo>('/api/sql/info'),
  sqlSchema: (alias: string, refresh = false) => j<SqlSchema>(`/api/sql/schema/${encodeURIComponent(alias)}${refresh ? '?refresh=1' : ''}`),
  sqlColumns: (alias: string, db: string) => j<Record<string, SqlColumnInfo[]>>(`/api/sql/schema/${encodeURIComponent(alias)}/${encodeURIComponent(db)}/columns`),
  sqlTableColumns: (alias: string, db: string, table: string) => j<SqlColumnInfo[]>(`/api/sql/schema/${encodeURIComponent(alias)}/${encodeURIComponent(db)}/${encodeURIComponent(table)}/columns`),
  sqlIndexes: (alias: string, db: string, table: string) => j<SqlIndexInfo[]>(`/api/sql/schema/${encodeURIComponent(alias)}/${encodeURIComponent(db)}/${encodeURIComponent(table)}/indexes`),
  sqlTableMeta: (alias: string, db: string, table: string) => j<SqlTableMeta>(`/api/sql/schema/${encodeURIComponent(alias)}/${encodeURIComponent(db)}/${encodeURIComponent(table)}/meta`),
  sqlReferencedBy: (alias: string, db: string, table: string, all = false) => j<SqlReference[]>(`/api/sql/schema/${encodeURIComponent(alias)}/${encodeURIComponent(db)}/${encodeURIComponent(table)}/referenced-by${all ? '?all=1' : ''}`),
  sqlFindColumns: (alias: string, q: string, db?: string | null) => j<SqlColumnHit[]>(`/api/sql/find-columns/${encodeURIComponent(alias)}?q=${encodeURIComponent(q)}${db ? `&db=${encodeURIComponent(db)}` : ''}`),
  sqlSaved: (jira?: string) => j<SqlSaved[]>(`/api/sql/saved${jira ? `?jira=${encodeURIComponent(jira)}` : ''}`),
  sqlSaveQuery: (id: string, v: Partial<SqlSaved>) => j<SqlSaved[]>(`/api/sql/saved/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(v) }),
  sqlDeleteSaved: (id: string) => j<SqlSaved[]>(`/api/sql/saved/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  sqlSnippets: () => j<SqlSnippet[]>('/api/sql/snippets'),
  sqlSaveSnippet: (name: string, v: Partial<SqlSnippet> & { rename?: string }) => j<SqlSnippet[]>(`/api/sql/snippets/${encodeURIComponent(name)}`, { method: 'PUT', body: JSON.stringify(v) }),
  sqlDeleteSnippet: (name: string) => j<SqlSnippet[]>(`/api/sql/snippets/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  sqlEdit: (body: { alias: string; op: 'update' | 'delete'; db: string; table: string; pk: Record<string, SqlValue> | Record<string, SqlValue>[]; set?: Record<string, SqlValue>; dryRun: boolean }) =>
    post<{ sql: string; rows: number; matches: number | null; affected: number | null; readOnly: boolean }>('/api/sql/edit', body),
  sqlTabs: () => j<SqlTab[]>('/api/sql/tabs'),
  sqlSaveTabs: (tabs: SqlTab[]) => j<{ ok: true }>('/api/sql/tabs', { method: 'PUT', body: JSON.stringify({ tabs }) }),
  sqlHistory: () => j<SqlHistoryEntry[]>('/api/sql/history'),
  sqlLookup: (name: string, value: string) => post<{ alias: string; sql: string; view: 'record' | 'grid'; title: string }>('/api/sql/lookup', { name, value }),
  sqlCredentials: () => j<SqlCredential[]>('/api/sql/credentials'),
  sqlSetCredentials: (alias: string, user: string, password?: string) => j<SqlCredential[]>(`/api/sql/credentials/${encodeURIComponent(alias)}`, { method: 'PUT', body: JSON.stringify({ user, password }) }),
  sqlForgetCredentials: (alias: string) => j<SqlCredential[]>(`/api/sql/credentials/${encodeURIComponent(alias)}`, { method: 'DELETE' }),
  sqlSaveLookup: (name: string, l: Partial<SqlLookup> & { rename?: string }) => j<SqlLookup[]>(`/api/sql/lookups/${encodeURIComponent(name)}`, { method: 'PUT', body: JSON.stringify(l) }),
  sqlDeleteLookup: (name: string) => j<SqlLookup[]>(`/api/sql/lookups/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  sqlProcesses: (alias: string) => j<SqlProcess[]>(`/api/sql/processes/${encodeURIComponent(alias)}`),
  sqlKill: (alias: string, id: number, mode: 'query' | 'connection') => post<{ ok: true; via: string }>(`/api/sql/processes/${encodeURIComponent(alias)}/${id}/kill`, { mode }),
  usage: (days: number) => j<UsageReport>(`/api/usage?days=${days}`),
  sqlTxState: (session: string) => j<{ txs: SqlTx[]; notes: string[] }>(`/api/sql/tx/${encodeURIComponent(session)}`),
  sqlTxEnd: (session: string, alias: string, action: 'commit' | 'rollback') => post<{ ok: true; note: string }>(`/api/sql/tx/${encodeURIComponent(session)}/${encodeURIComponent(alias)}/${action}`),
  sqlCancel: (id: string) => j<{ ok: boolean }>(`/api/sql/runs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};

/** Server-sent events with a typed handler. Reconnects on its own; the browser handles that. */
export function subscribe<T>(url: string, onMessage: (data: T, event: string) => void, onState?: (live: boolean) => void): () => void {
  const es = new EventSource(url);
  es.onmessage = e => onMessage(JSON.parse(e.data), 'message');
  for (const name of ['chat', 'dialogue', 'detail']) es.addEventListener(name, e => onMessage(JSON.parse((e as MessageEvent).data), name));
  es.onopen = () => onState?.(true);
  es.onerror = () => onState?.(false);
  return () => es.close();
}

/** Settings screen: the editable slice of fleet.config.json, keyed by dotted path. PATCH takes the same keys, nested or dotted-by-object. */
export interface SettingsInfo { file: string; reposRoot: string; values: Record<string, any> }
export interface BuildInfo { id: string; version: string; webBuilt: number; startedAt: number; desktopVersion: string }
export const settingsApi = {
  get: () => j<SettingsInfo>('/api/settings'),
  patch: (patch: object) => j<SettingsInfo>('/api/settings', { method: 'PATCH', body: JSON.stringify(patch) }),
  build: () => j<BuildInfo>('/api/build', { cache: 'no-store' }),
};
