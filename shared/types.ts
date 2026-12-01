// Shapes that cross the HTTP/SSE boundary. Imported by the server (runtime-erased) and the web app.

export type SessionKind = 'interactive' | 'background' | 'dashboard';
export type Column = 'needs-you' | 'working' | 'idle' | 'done';
export type ChatStatus = 'starting' | 'idle' | 'running' | 'needs-you' | 'ended';
/** How a session was matched to a worktree: its cwd, a user pin, a ticket key in its title, or the files its transcript mentions. */
export type LocatedBy = 'pinned' | 'cwd' | 'ticket' | 'title' | 'transcript';

export interface TimelineEntry { at: string; state: string; detail: string; text: string }

export interface JobInfo {
  bgId: string; transcriptMissing: boolean;
  state: string; detail: string; tempo: string; needs: string; result: string; suggestedReply: string; intent: string;
  tokens: number | null; model: string | null; permissionMode: string | null;
  createdAt: string | null; updatedAt: string | null; cliVersion: string | null;
  inFlight: unknown; timeline: TimelineEntry[];
}

export interface Session {
  id: string; bgId: string | null; pid: number | null; kind: SessionKind;
  name: string; title: string; cwd: string; sessionId: string | null; startedAt: number | null;
  state: string; column: Column;
  repo: string | null; worktree: string | null; branch: string | null; locatedBy: LocatedBy | null;
  chatId?: string; stale?: boolean;
  job: Omit<JobInfo, 'cwd' | 'name' | 'sessionId'> | null;
}

export interface Worktree {
  path: string; head: string; branch: string | null; detached: boolean; locked: boolean; prunable: boolean;
  isMain: boolean; managed: boolean;
  sessions: { id: string; name: string; kind: SessionKind; state: string; column: Column }[];
}

export interface Repo { name: string; path: string; error?: string; worktrees: Worktree[] }

export interface Conversation {
  sessionId: string; title: string; firstPrompt: string; cwd: string; gitBranch: string | null;
  createdAt: number | null; lastModified: number | null; fileSize: number | null;
  repo: string | null; branch: string | null; worktree: string | null; locatedBy: LocatedBy | null;
  running: { id: string; kind: SessionKind; name: string; state: string } | null;
  chat: { id: string; status: ChatStatus; background: number } | null;
  /** Listed under Archived, collapsed, instead of with the recent ones: put there by the user, or idle long enough (`autoArchived`). */
  archived: boolean; autoArchived: boolean;
  /** Kept at the top of the recent ones, and never archived automatically. */
  pinned: boolean;
}

/** A slash command the chat's Claude process accepts: built-in, or a skill/command from the user, project, or a plugin. */
export interface SlashCommandView { name: string; description: string; argumentHint: string; aliases: string[]; builtin: boolean }
/** A file pasted or dropped into the composer, base64. Images go to the model inline; other files are saved for it to read. */
export interface Attachment { name: string; mediaType: string; data: string }
/** A path named in a chat, resolved against the chat's folder. `kind` is null when nothing is there. */
export interface FileRef { path: string; abs: string; kind: 'file' | 'dir' | null }
/** What the file viewer shows. `text` is set for text files; images load from the raw route. */
export interface FilePreview {
  abs: string; name: string; size: number; kind: 'text' | 'image' | 'binary' | 'too-large'; text?: string;
  /** VS Code is on the PATH. */ editor: boolean;
  /** Opening it with the default app would run it, so that button is off. */ runnable: boolean;
}
/** A model the chat's Claude process can switch to. `value` may be an alias ("opus"); `resolvedModel` is the full id it stands for. */
export interface ModelOption { value: string; displayName: string; description: string; resolvedModel: string | null }

/** An MCP server as one chat's process sees it. `needs-auth` means a browser sign-in is due; that happens in a terminal, not through the SDK. */
export interface McpServerView { name: string; status: 'connected' | 'failed' | 'needs-auth' | 'pending' | 'disabled'; scope: string | null; url: string | null; tools: number; error: string | null }

/** An MCP server as written in a config file. `user` is ~/.claude.json, `local` is the same file under the project's path (this checkout only, never committed), `project` is .mcp.json in the folder.
 *  `shadowedBy` is the higher scope that defines the same name (local beats project beats user). */
export type McpScope = 'user' | 'project' | 'local';
export interface McpServerConfig { type: 'stdio' | 'http' | 'sse'; command?: string; args?: string[]; env?: Record<string, string>; url?: string; headers?: Record<string, string> }
export interface McpConfigEntry extends McpServerConfig { name: string; scope: McpScope; file: string; shadowedBy: McpScope | null }
/** What applying a change to a running chat did: `applied` is live now, otherwise `note` says what waits for a new chat. */
export interface McpApplyResult { applied: boolean; note: string }

/** One question Claude asks through its AskUserQuestion tool. The answer is an option label, several joined with ", ", or free text. */
export interface AskQuestion { question: string; header: string; multiSelect: boolean; options: { label: string; description: string }[] }

/** `questions` is set when the tool is AskUserQuestion: the card shows the choices instead of Allow/Deny. */
/** What an Edit, MultiEdit or Write changes in one file. Each hunk is old text replaced by new text; a Write is one hunk with no old text. Long text is cut. */
export interface EditPreview { path: string; write: boolean; hunks: { old: string; new: string }[] }
export type TodoItem = { content: string; status: 'pending' | 'in_progress' | 'completed'; activeForm: string };
/** `plan` is set for ExitPlanMode (the card shows the plan and the way to approve it), `edit` for file edits (the card shows the diff). */
export interface PermissionView { id: string; toolName: string; input: string; suggestions: number; questions?: AskQuestion[]; plan?: string; edit?: EditPreview }
export type PermissionChoice = { behavior: 'allow' | 'deny'; message?: string; answers?: Record<string, string>; always?: boolean; mode?: string };

/** Token counts. `input` is uncached prompt tokens; cacheRead and cacheWrite are the cached parts of the same prompt. */
export interface TokenUsage { input: number; cacheRead: number; cacheWrite: number; output: number }

/** Work a chat started that keeps running after its turn ends: a background shell command, a subagent, a monitor, a workflow. */
export interface BackgroundTask { taskId: string; kind: string; description: string }

export interface ChatSummary {
  id: string; sessionId: string | null; resumeId: string | null; forked: boolean; cwd: string; model: string; title: string;
  repo: string | null; branch: string | null; worktree: string | null; locatedBy: LocatedBy | null; permissionMode: string; effort: string | null; fast?: boolean; status: ChatStatus; startedAt: number;
  pending: PermissionView[]; error: string | null;
  asksIn: { id: string; from: string }[]; asksOut: { id: string; to: string }[];
  /** What is still running in the background right now, whether or not a turn is in progress. */
  background: BackgroundTask[];
  /** Follow-ups Claude predicts for the person's next message, offered after a turn; cleared when the next message is sent or they are dismissed. */
  suggestions: string[];
  /** Set while a dialogue orchestrates this chat: its turns arrive from Fleet, not from the person typing. */
  dialogueId: string | null;
  /** Set when the chat is the worker on a board task. */
  taskId: string | null;
  /** Session totals from the latest result (the SDK reports them cumulatively), plus the size of the prompt the model last saw. Null until the first turn ends. */
  tokens: { total: TokenUsage; context: number; contextWindow: number | null } | null;
}

/** The context window by category, as `/context` shows it. */
export interface ContextUsage { total: number; max: number; percentage: number; model: string; categories: { name: string; tokens: number; kind: string; color: string }[]; memoryFiles: { path: string; tokens: number }[] }
/** A user message the chat can restore files to, with what that would change. */
export interface RewindPreview { canRewind: boolean; error?: string; files: string[]; insertions: number; deletions: number }

export interface Role { model: string; effort: string; purpose: string }
export interface DispatchDefaults { permissionMode: string; defaultModel: string; maxConcurrent: number }

/** A shell running inside Fleet. The browser attaches over a WebSocket; it keeps running when its tab closes. */
export interface TerminalSummary { id: string; cwd: string; shell: string; title: string; startedAt: number; exitCode: number | null; /** This terminal runs the herdr client. */ herdr?: boolean }

export type HerdrStatus = 'idle' | 'working' | 'blocked' | 'done' | 'unknown';
export interface HerdrAgent { paneId: string; workspaceId: string; workspace: string; status: HerdrStatus; agent: string; title: string; cwd?: string }
export interface HerdrWorkspace { id: string; label: string; status: HerdrStatus; cwd?: string }
/** herdr as seen over its local socket. `installed` is whether the binary was found; `running` whether its server answered. */
export interface HerdrState { installed: boolean; running: boolean; agents: HerdrAgent[]; workspaces: HerdrWorkspace[]; error?: string }

/** A unit of work on the board. A chat is its worker: Fleet starts one when a slot is free, and the chat reports back with fleet_report.
 *  queued → working → review | blocked → (approve) done, or (send back) working again. `failed` means the worker is gone. */
export type TaskStatus = 'queued' | 'working' | 'review' | 'blocked' | 'done' | 'failed';
export interface TaskSummary {
  id: string; title: string; prompt: string; cwd: string; model: string; permissionMode: string;
  status: TaskStatus; chatId: string | null;
  /** The worker's latest word: its fleet_report summary, its last message when it stopped without one, or what it is waiting on. */
  summary: string | null;
  /** How many times the person sent it back. */
  rounds: number;
  /** Work on its own branch in a new worktree (`cwd` is then only where the branch starts from). */
  isolate: boolean;
  /** Set once the worktree exists. `worktree` goes back to null when Approve removes it; the branch stays for merging. */
  branch: string | null; worktree: string | null;
  /** What the branch started from: a branch name, or a short sha when that checkout was detached. `baseSha` is the exact commit. */
  base: string | null; baseSha: string | null;
  /** Commits and changed lines against the base, refreshed at each report: "2 commits · 3 files, +40 −5". */
  diff: string | null;
  /** The Jira ticket the task came from, linked by hand or picked up by the watcher. */
  ticket: string | null; ticketUrl: string | null;
  createdAt: number; startedAt: number | null; updatedAt: number; finishedAt: number | null; error: string | null;
}

/** Jira as the board sees it. `jql` is set when the watcher is on; `unmapped` lists tickets it found but has no repo for. */
export interface JiraStatus {
  enabled: boolean; baseUrl: string; jql: string | null; everyMinutes: number;
  lastPoll: number | null; error: string | null; unmapped: string[];
}
/** A ticket as the New task form previews it. `cwd` is the folder Fleet would pick for it, if it knows one. */
export interface JiraIssuePreview { key: string; summary: string; url: string; status: string; type: string; cwd: string | null }
/** A ticket on the Jira view. `category` is Jira's status category: new (to do), indeterminate (in progress), done. */
export interface JiraCard { key: string; url: string; summary: string; status: string; category: string; type: string; priority: string; project: string; updated: number }
/** The Jira view: the board query's tickets and the status columns to lay them out in, in order. */
export interface JiraBoard {
  jql: string; columns: { name: string; category: string }[]; issues: JiraCard[]; fetchedAt: number;
  /** The switcher: the configured projects, and which one this board shows (null for all of them). */
  projects: { key: string; name: string }[]; project: string | null;
}
/** A move a ticket can make from its current status. */
export interface JiraTransition { id: string; name: string; to: string; category: string }
/** What the New ticket form starts from. */
export interface JiraCreateInfo { projects: { key: string; name: string }[]; project: string; issueType: string; assignToMe: boolean; template: string }
/** A created ticket. `warnings` are follow-up steps (extra fields, assignee) that failed after the ticket itself was made. */
export interface JiraCreated { key: string; url: string; warnings: string[] }

export interface Snapshot {
  jira: JiraStatus | null;
  generatedAt: number; sessions: Session[]; repos: Repo[]; conversations: Conversation[]; chats: ChatSummary[]; terminals: TerminalSummary[]; dialogues: DialogueSummary[]; tasks: TaskSummary[];
  herdr: HerdrState;
  errors: Record<string, string>; roles: Record<string, Role>; dispatch: DispatchDefaults;
}

/** peer: a fleet tool call; manual: forwarded by the person from another chat; dialogue: relayed by a dialogue orchestrator. */
export type MessageOrigin = { kind: 'peer' | 'manual' | 'dialogue'; fromChatId: string; fromTitle: string; askId?: string; dialogueId?: string } | null;

/** Two chats talking to each other about a topic, with Fleet relaying every turn and counting rounds. */
export type DialogueStatus = 'running' | 'paused' | 'done' | 'failed' | 'ended';
export type Side = 'A' | 'B';
export interface Participant {
  side: Side; name: string; persona: string; chatId: string; model: string;
  /** The dialogue started this chat and ends it when it finishes. Chats the person attached are left running. */
  owned: boolean;
}
export interface DialogueSummary {
  id: string; topic: string; status: DialogueStatus; cwd: string;
  /** rounds: exchanges wanted (one message from each side); turns: messages delivered so far. */
  rounds: number; turns: number; maxWords: number;
  speaking: Side | null; participants: Participant[];
  startedAt: number; endedAt: number | null; error: string | null;
  /** Moderator notes queued for the next speaker, and whether a pause is waiting for the current message to finish. */
  pendingNotes: number; pausePending: boolean;
}
export type DialogueEvent =
  | { t: 'status'; status: DialogueStatus; at: number }
  | { t: 'speaking'; side: Side; turn: number; at: number }
  | { t: 'turn'; turn: number; side: Side; name: string; text: string; final: boolean; at: number }
  | { t: 'note'; text: string; kind: 'moderator' | 'system'; at: number };

export type ContentBlock =
  | { type: 'text'; text: string }
  /** `input` is the one field that matters (the command, the path, the pattern); `description` is the model's own note on a shell command. */
  | { type: 'tool_use'; id: string; name: string; input: string; description?: string; edit?: EditPreview }
  | { type: 'thinking'; text?: string }
  | { type: string };

export type ChatEvent =
  | { t: 'status'; status: ChatStatus; at: number }
  | { t: 'init'; sessionId: string; model: string; at: number }
  /** The person switched models mid-chat; the next turn uses it. */
  | { t: 'model'; model: string; at: number }
  /** `attachments` names what came with the message: pasted or dropped images and files. */
  | { t: 'user'; text: string; origin: MessageOrigin; attachments?: string[]; uuid?: string; at: number }
  /** The conversation went back to before a message (rewind and retry): the view reloads, with `text` back in the composer. */
  | { t: 'rewound'; text: string; at: number }
  | { t: 'delta'; text: string; at: number }
  | { t: 'tool_start'; name: string; at: number }
  | { t: 'thinking'; at: number }
  /** The chat's task list as it stands now (from TodoWrite, or TaskCreate and TaskUpdate). */
  | { t: 'todos'; todos: TodoItem[]; at: number }
  /** The person (or an approved plan) changed the permission mode. */
  | { t: 'mode'; mode: string; at: number }
  /** A subagent or background task: one event per change, matched by `taskId`. */
  | { t: 'task'; taskId: string; status: 'running' | 'completed' | 'failed' | 'stopped'; description: string; kind: string; tools: number; tokens: number; lastTool?: string; summary?: string; at: number }
  /** The full set of live background tasks after a change (replaces the previous set). */
  | { t: 'background'; tasks: BackgroundTask[]; at: number }
  | { t: 'assistant'; uuid: string; blocks: ContentBlock[]; at: number }
  | { t: 'tool_result'; toolUseId: string; isError: boolean; text: string; length: number; at: number }
  | ({ t: 'permission'; at: number } & PermissionView)
  | { t: 'permission_resolved'; id: string; behavior: 'allow' | 'deny'; answers?: Record<string, string>; always?: boolean; at: number }
  /** Live during a turn: what this turn has used so far, and how big the prompt was at the latest model step. */
  | { t: 'usage'; turn: TokenUsage; context: number; at: number }
  | { t: 'result'; subtype: string; isError: boolean; cost: number | null; duration: number | null; turns: number | null; errors: string[] | null;
      usage: TokenUsage | null; total: TokenUsage | null; context: number; contextWindow: number | null; at: number }
  | { t: 'error'; message: string; at: number }
  /** A `!` command the person ran in the chat's own shell. Output streams as snapshots; nothing reaches the model until sent. */
  | { t: 'shell'; id: string; cmd: string; cwd: string; terminalId: string; at: number }
  | { t: 'shell_out'; id: string; output: string; truncated: boolean; at: number }
  | { t: 'shell_done'; id: string; exitCode: number | null; interrupted: boolean; output: string; truncated: boolean; at: number };

export interface TunnelSpec { alias: string; db: string; port: number; prod?: boolean; dbUser?: string }
export interface TeleportTunnel {
  alias: string; port: number; db: string; prod: boolean;
  /** The database the tunnel should point at now: `db` itself, or the newest match of its pattern. Null when nothing matches. */
  target: string | null;
  /** up, stale (an older match of the pattern), other (a db outside the pattern), down, busy (port held by something else), missing, expired, starting. */
  state: 'up' | 'stale' | 'other' | 'down' | 'busy' | 'missing' | 'expired' | 'starting';
  note: string; pid: number | null; runningDb: string | null; owner: 'fleet' | 'external' | null;
  probe: { at: number; ok: boolean; detail: string } | null;
}
export interface TeleportRun {
  id: string; startedAt: number; done: boolean; ok: boolean | null; state: string;
  log: { at: number; line: string }[]; url: string | null; error: string | null; restarted: string[];
}
/** What the setup panel can prefill. `running` and each database's `suggest` are ready-made tunnel rows (port 0: not chosen yet). */
export interface TeleportSetupInfo {
  /** Null version: tsh is not installed or not runnable at `tsh`. */
  tsh: string; version: string | null; proxies: string[]; loggedIn: boolean; user: string | null;
  current: { proxy: string; user: string; tunnels: TunnelSpec[] };
  running: TunnelSpec[];
  databases: { name: string; label: string; stage: string; endpoint: string; suggest: TunnelSpec }[];
  dbError: string | null;
}
export interface TeleportStatus {
  /** False without `teleport.proxy` in the config. */
  enabled: boolean; proxy: string; tsh: string;
  session: { loggedIn: boolean; user: string | null; roles: string[]; validUntil: string | null; expired: boolean; error: string | null } | null;
  tunnels: TeleportTunnel[]; dbListAt: number | null; dbListError: string | null; run: TeleportRun | null; events: { at: number; line: string }[];
}

export interface AwsRun {
  id: string; startedAt: number; done: boolean; ok: boolean | null; state: string;
  log: { at: number; line: string }[]; approveUrl: string | null; code: string | null; error: string | null; forceLogin: boolean; auto: boolean;
}
export interface AwsStatus {
  /** False when no `aws.profile` is configured: the hub is hidden and nothing polls. */
  enabled: boolean;
  profile: string; credProfile: string; expiration: string | null; arn: string | null;
  ssoExpiresAt: string | null; ssoHasRefresh: boolean; error: string | null; run: AwsRun | null;
  /** The timer found the SSO session expired. It stays quiet until you click Refresh, so no browser tabs pop up on their own. */
  needsLogin: boolean;
}

// SQL view. A connection is a Teleport tunnel alias; prod ones are readers only, and every statement is read-only.
export interface SqlAlias { alias: string; port: number; prod: boolean; label: string }
export type SqlKind = 'number' | 'string' | 'date' | 'json' | 'blob';
/** `db` and `orgName` are where the column came from (empty for an expression), so a cell can follow a foreign key even under an alias. */
export interface SqlColumn { name: string; table: string; kind: SqlKind; type: string; db?: string; orgName?: string }
export type SqlValue = string | number | null;
/** What a run streams: an id first, then the columns, rows in batches, and done or error. */
export type SqlEvent =
  | { t: 'start'; id: string; statement: string; offset: number }
  | { t: 'notice'; text: string }
  | { t: 'columns'; columns: SqlColumn[] }
  | { t: 'rows'; rows: SqlValue[][] }
  | { t: 'done'; ms: number; rowCount: number; truncated: boolean; autoLimited: boolean; affected: number | null }
  | { t: 'error'; message: string; code: string | null; offset: number | null; length: number; line: number | null }
  /** After a run in a tab's session: whether that tab now holds an open transaction, and why it ended when it just did. */
  | { t: 'tx'; tx: SqlTx | null; note?: string };
/** A transaction a SQL tab holds on its own dev connection, from START TRANSACTION until COMMIT or ROLLBACK. */
export interface SqlTx { session: string; alias: string; startedAt: number; lastAt: number; statements: number; idleMs: number }
export interface SqlRunRequest { alias: string; text: string; cursor: number; selection?: { from: number; to: number } | null; db?: string | null; limit?: 'auto' | 'max';
  /** Run a risky write (UPDATE or DELETE with no WHERE, TRUNCATE, DROP) that the server asked about with an error coded CONFIRM. */
  confirm?: boolean;
  /** Values for the statement's :name and ? parameters (shared/sqlClassify params), bound on the server through mysql2's escaping. */
  params?: Record<string, string>;
  /** The tab this run comes from. A transaction started in it keeps its connection for every later run with the same session. */
  session?: string }
export interface SqlHistoryEntry { at: number; alias: string; db: string | null; sql: string; rows: number | null; ms: number | null; error: string | null }
/** A tab in the SQL view: a query editor, or the connection's live process list. */
export interface SqlTab { id: string; title: string; alias: string; db: string | null; text: string; split?: number; kind?: 'query' | 'processes';
  /** The saved query this tab was opened from or saved as: Ctrl+S updates it. */
  savedId?: string }
/** A palette shortcut like "cb 123456": every ? in `sql` gets the value, escaped. `type` number passes it unquoted (for numeric ids, so the index is used).
 *  `source`: from fleet.config.json (or the built-ins), or made in the SQL view, which can also override a config one by name. */
export interface SqlLookup { name: string; label: string; pattern: string; alias: string; sql: string; view: 'record' | 'grid'; type?: 'text' | 'number'; source?: 'config' | 'user' }
export interface SqlTableInfo { name: string; type: string; rows: number | null }
export interface SqlColumnInfo { name: string; type: string; nullable: boolean; key: string; comment: string }
export interface SqlIndexInfo { name: string; unique: boolean; columns: string[] }
export interface SqlSchema { alias: string; target: string | null; at: number; databases: { name: string; tables: SqlTableInfo[] }[] }
/** One row of the server's process list. `fleet` marks Fleet's own connections. */
export interface SqlProcess { id: number; user: string; host: string; db: string | null; command: string; time: number; state: string | null; info: string | null;
  trxStarted: string | null; rowsLocked: number | null; rowsModified: number | null; fleet: boolean }
/** Token counts for a set of assistant messages. */
export interface UsageTotals { messages: number; input: number; output: number; cacheRead: number; cacheWrite: number }
/** The Usage page: what the transcripts under ~/.claude/projects add up to. `days` 0 is all time. */
export interface UsageReport {
  days: number; generatedAt: number; total: UsageTotals; sessions: number; activeDays: number; longestStreak: number; currentStreak: number;
  daily: ({ day: string } & UsageTotals)[];
  /** Messages by local hour of day, and by weekday (0 is Sunday). */
  hours: number[]; weekdays: number[];
  models: ({ model: string } & UsageTotals)[];
  projects: ({ project: string; sessions: number } & UsageTotals)[];
}
export interface SqlInfo { aliases: SqlAlias[]; defaultAlias: string; autoLimit: number; maxRows: number; lookups: SqlLookup[]; error: string | null;
  /** How long a statement may run before the server stops it (sql.timeoutMs). */
  timeoutMs: number;
  /** Column name to the db.table its value is the id of, for keys the schema does not declare. */
  fkGuesses: Record<string, string>;
  /** The most rows an export re-run on the server writes. */
  exportMaxRows: number }
/** A column that points at another table's row: declared in the schema (`fk`) or guessed from its name (`guess`). */
export interface SqlFk { column: string; refDb: string; refTable: string; refColumn: string; source: 'fk' | 'guess' }
/** One table, for the schema tree's hover card and for following keys. Sizes in bytes; times as the server writes them. */
export interface SqlTableMeta { db: string; table: string; type: 'table' | 'view'; engine: string | null; rows: number | null; dataBytes: number | null; indexBytes: number | null;
  created: string | null; updated: string | null; comment: string; pk: string[]; fks: SqlFk[] }
/** A column in another table that points at this one. `indexed` when it leads an index, so looking it up is cheap. */
export interface SqlReference { db: string; table: string; column: string; refColumn: string; indexed: boolean; source: 'fk' | 'guess' }
export interface SqlColumnHit { db: string; table: string; column: string; type: string; key: string }
/** A saved query. `alias` and `db` are where it opens (null: the current tab's); `jira` ties it to a ticket card. */
export interface SqlSaved { id: string; name: string; folder: string; jira: string | null; alias: string | null; db: string | null; sql: string; created: number; updated: number }
/** A Tab-expanded template: type `name`, press Tab. ${field} placeholders are filled in turn (Tab moves on); fields with one name change together. */
export interface SqlSnippet { name: string; label: string; body: string; source?: 'config' | 'user' }
/** A connection's login as the SQL view shows it: never the password, only whether one is set. */
export interface SqlCredential { alias: string; user: string; hasPassword: boolean; source: 'saved' | 'config' | 'env' | 'none' }

// QA runs (docs/plans/04-qa.md). QA1: intake, context pack, lenses, dedupe, verify, report. Spec, tests and the gate come later.
export type QaProfile = 'quick' | 'standard' | 'deep';
export type QaPhase = 'intake' | 'pack' | 'spec' | 'awaiting-signoff' | 'lenses' | 'dedupe' | 'verify' | 'plan' | 'tests' | 'report' | 'done' | 'failed' | 'stale';
export type QaSeverity = 'blocker' | 'major' | 'minor';
export type QaVerdict = 'CONFIRMED' | 'PLAUSIBLE' | 'REJECTED';
export type QaGate = 'blocked' | 'needs-decisions' | 'clear';

/** One repo at one head. `repo` is the checkout's folder; `name` its short name. The base is the merge base with the remote default branch. */
export interface QaTarget { repo: string; name: string; head: string; headSha: string; base: string; baseSha: string; pr?: number; worktree?: string }

export interface QaCodeRef { repo: string; file: string; line: number; endLine?: number }

export interface QaFinding {
  id: string; fingerprint: string; lenses: string[]; groupId?: string; agentId: string;
  title: string; scenario: string; refs: QaCodeRef[]; suggestedFix?: string; checklistItem?: string; lensSeverity?: QaSeverity;
  verdict?: QaVerdict; verdictReason?: string; severity?: QaSeverity; settle?: string;
  disposition: 'open' | 'fixed' | 'accepted' | 'deferred'; dispositionNote?: string;
  testIds: string[]; carriedFrom?: string;
}

/** A checklist item a lens checked and why it holds; feeds the coverage section. */
export interface QaChecked { agentId: string; lens: string; item: string; reason: string }

/** Findings that share a root cause, verified once. */
export interface QaGroup { id: string; title: string; rootCause: string; findingIds: string[]; lenses: string[]; verdict?: QaVerdict; verdictReason?: string; severity?: QaSeverity; settle?: string }

export type QaAgentRole = 'lens' | 'dedupe' | 'verifier';
export interface QaAgent {
  id: string; role: QaAgentRole; label: string; lens?: string; model: string; chatId: string | null; sessionId: string | null; cwd: string;
  status: 'queued' | 'running' | 'done' | 'failed'; startedAt: number | null; endedAt: number | null; error: string | null;
  turns: number; inputTokens: number; outputTokens: number; costUsd: number;
  /** Verifier batches: the groups it was given. */
  groupIds?: string[];
}

export interface QaCost { agents: number; turns: number; inputTokens: number; outputTokens: number; costUsd: number; ms: number }

export interface QaPackInfo { dir: string; bytes: number; files: number; trimmed: string[]; notes: string[]; lensesSuggested: string[]; profileSuggested: QaProfile }

export interface QaRunSummary {
  id: string; title: string; createdAt: number; updatedAt: number; finishedAt: number | null; profile: QaProfile; phase: QaPhase; error: string | null; stale: boolean;
  /** Fleet restarted mid-run: the run waits for Resume, which picks up at the phase it was in. */
  paused: boolean;
  targets: QaTarget[]; jiraKey?: string; lenses: string[];
  counts: { findings: number; groups: number; confirmed: number; plausible: number; rejected: number; blocker: number; major: number; minor: number };
  cost: QaCost; parentRunId?: string;
}

export interface QaRunDetail extends QaRunSummary {
  pack: QaPackInfo | null; agents: QaAgent[]; findings: QaFinding[]; groups: QaGroup[]; checked: QaChecked[]; log: { at: number; text: string }[];
  matrixSignedOff: boolean;
}

export type QaEvent = { t: 'run'; run: QaRunSummary } | { t: 'log'; at: number; text: string };

/** The IDE view: a folder listing, and a file read for editing. `mtime` guards a save against the file having changed on disk meanwhile. */
export interface IdeEntry { name: string; dir: boolean; ignored: boolean }
export interface IdeFile { kind: 'text' | 'binary' | 'too-large'; size: number; mtime: number; text?: string; eol?: 'lf' | 'crlf'; bom?: boolean }

/** Git for the IDE view. Blame: one entry per commit, and `lines[i]` is the index of the commit that last changed line i+1. */
export interface IdeBlame { commits: { sha: string; author: string; time: number; summary: string }[]; lines: number[] }
/** A run of lines that differ from HEAD. A `deleted` run sits after line `start` (0 for the top of the file). */
export interface IdeHunk { kind: 'added' | 'modified' | 'deleted'; start: number; count: number }
export interface IdeLogEntry { sha: string; author: string; time: number; subject: string }
/** Status codes by path under the folder: M modified, A added, D deleted, R renamed, ? untracked, U conflict. */
export interface IdeGitStatus { branch: string; ahead: number; behind: number; files: Record<string, string> }

/** A file a chat changed against its base: committed on its branch, uncommitted, or untracked (`?`). Paths are relative to the repo top. */
export interface ChangedFile { path: string; oldPath?: string; status: 'A' | 'M' | 'D' | 'R' | 'C' | 'T' | 'U' | '?'; add: number; del: number; binary: boolean; uncommitted: boolean }
/** Everything a chat's checkout changed since its branch left `base` (null when the repo has none). */
export interface ChatChanges { top: string | null; branch: string | null; base: string | null; mergeBase: string | null; branches: string[]; files: ChangedFile[]; error?: string }
/** One file's two sides for the Changes pane. */
export interface ChangeDiff { path: string; oldPath?: string; status: ChangedFile['status'] | null; base: string | null; oldText: string; newText: string; binary: boolean; tooLarge: boolean }

/** One CI check on a pull request. */
export interface PrCheck { name: string; workflow?: string; state: 'pass' | 'fail' | 'pending' | 'skipped' | 'neutral'; url: string | null }
/** A branch's GitHub pull request as gh reports it. `unresolved` counts review threads nobody resolved (null when unknown). */
export interface PrInfo {
  number: number; url: string; title: string; state: 'OPEN' | 'MERGED' | 'CLOSED'; isDraft: boolean; reviewDecision: string | null; mergeStateStatus: string | null;
  autoMerge: boolean; headRefName: string; baseRefName: string; checks: PrCheck[]; ci: 'pass' | 'fail' | 'pending' | 'none'; unresolved: number | null;
}
/** The PR for a chat's branch. `available` is false when gh cannot answer (not installed, not signed in, no GitHub remote), with `reason`. */
export interface PrStatus { available: boolean; reason?: string; branch: string | null; pr: PrInfo | null; checkedAt: number }
