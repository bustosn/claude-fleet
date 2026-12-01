import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Role, DispatchDefaults, TunnelSpec, SqlLookup } from '../shared/types.js';

export interface AwsConfig {
  profile: string; credProfile: string; resetScript: string; resetSh: string; teleportScript: string; ssoRegion: string; chromePath: string;
  autoApprove: boolean; autoRefresh: boolean; autoRefreshMinutesBefore: number;
}

/** Teleport session and DB tunnels. Off without a proxy. A tunnel `db` with * picks the newest match (dated dev clusters). */
export interface TeleportConfig {
  proxy: string; user: string; auth: string; tsh: string; dbUser: string; tunnels: TunnelSpec[];
  /** Re-point non-prod tunnels that still aim at an older match of their pattern. */
  autoRepoint: boolean;
  /** Restart running tunnels after a login, since they hold the old certificates. */
  restartAfterLogin: boolean;
}

export interface FleetConfig {
  port: number; reposRoot: string; extraRepos: string[]; claudeHome: string;
  poll: { agentsMs: number; gitMs: number; timelineLines: number; conversationsMs: number; conversationsLimit: number };
  dispatch: DispatchDefaults; roles: Record<string, Role>; aws: Partial<AwsConfig>; teleport: Partial<TeleportConfig>;
  /** Shell for terminal tabs. Null picks powershell.exe on Windows, $SHELL elsewhere. */
  terminal: { shell: string | null };
  /** Saved conversations idle this many days move to Archived on their own. 0 turns it off. */
  conversations: { archiveAfterDays: number };
  /** Start chats with the CLI's --chrome, so they can drive the person's Chrome through the Claude in Chrome extension. Never applies to QA reviewers. */
  claudeInChrome: boolean;
  /** `branchPrefix` starts the branches Fleet cuts for worktrees ("fleet/…"); worktrees idle `reapAfterHours` hours are cleaned up, 0 = never. */
  worktrees: { branchPrefix: string; reapAfterHours: number };
  /** `autoArchiveOnClose`: archive a chat's conversation when its pull request closes or merges. */
  prs: { autoArchiveOnClose: boolean };
  /** After each turn Claude predicts the person's next message (the SDK's prompt suggestions) and the chat offers it as a chip. */
  suggestions: { enabled: boolean };
  jira: JiraConfig;
  sql: SqlConfig;
  qa: QaConfig;
}

/** The SQL view: which tunnels it offers, where the DB credentials are read from (never stored here), and its limits.
 *  A prod tunnel is offered only when it points at a reader. `lookups` are palette shortcuts like "cb 123456"; their `sql` takes one ? for the value. */
/** QA runs (docs/plans/04-qa.md). Their own concurrency pool, separate from dispatch.maxConcurrent. Models by role; the deep profile runs
 *  lifecycle and consistency a second time on `deepSecondModel`. `devConnection` and `prodReader` are SQL view aliases (read-only from QA). */
export interface QaConfig {
  maxConcurrent: number;
  models: { spec: string; lens: string; verifier: string; planner: string; dedupe: string };
  deepSecondModel: string; effort: string;
  devConnection: string; prodReader: string;
  packBudgetKb: number; defaultProfile: 'quick' | 'standard' | 'deep'; deepTriggers: string[];
  /** Hard caps per run; hitting one stops the phase and the report says so. */
  maxAgents: number; maxMinutes: number;
  /** Paths never copied into a pack or a source snapshot (the never-commit list): globs on repo-relative paths. */
  neverPack: string[];
}

export interface SqlConfig {
  envFile: string; credentialsFile: string;
  /** Logins per connection alias, like DBeaver's: { "main-prd-reader": { "user": "…", "password": "…" } }. This file is not tracked. */
  credentials: Record<string, { user: string; password: string }>;
  aliases: string[]; defaultAlias: string; autoLimit: number; maxRows: number; timeoutMs: number;
  /** Rows an export re-run writes at most (a CSV streamed to disk, not shown in the grid). */
  exportMaxRows: number;
  lookups: SqlLookup[];
  /** Undeclared foreign keys guessed from the column name: { "mid_id": "cb911.cb_client_mids" } points at that table's id. Real FKs from the schema come first. */
  fkGuesses: Record<string, string>;
}

// The case joined to what is usually looked up next: its status name, client, MID and import parser.
export const CASE_JOINS = `SELECT s.name AS status_name, m.client_id, cl.business_name AS client_name, m.mid, p.name AS parser_name, c.*
FROM cb911.cb_chargebacks c
LEFT JOIN cb911.cb_status s ON s.id = c.status_id
LEFT JOIN cb911.cb_client_mids m ON m.id = c.mid_id
LEFT JOIN cb911.cb_clients cl ON cl.id = m.client_id
LEFT JOIN cb911.cb_chargebacks_meta meta ON meta.cb_id = c.id
LEFT JOIN cb911.cb_parsers p ON p.id = meta.import_parser_id`;
const DEFAULT_FK_GUESSES: Record<string, string> = {
  mid_id: 'cb911.cb_client_mids', client_id: 'cb911.cb_clients', status_id: 'cb911.cb_status', cb_id: 'cb911.cb_chargebacks',
  parser_id: 'cb911.cb_parsers', import_parser_id: 'cb911.cb_parsers',
};

const DEFAULT_LOOKUPS: SqlLookup[] = [
  { name: 'cb', label: 'Chargeback by id', pattern: '^\\d+$', alias: 'main-prd-reader', sql: `${CASE_JOINS}\nWHERE c.id = ?`, view: 'record', type: 'number' },
  { name: 'case', label: 'Chargebacks by case_no', pattern: '^\\S+$', alias: 'main-prd-reader', sql: `${CASE_JOINS}\nWHERE c.case_no = ?\nORDER BY c.ordinal`, view: 'grid', type: 'text' },
  { name: 'temp', label: 'Temp rows by case_no', pattern: '^\\S+$', alias: 'main-prd-reader', sql: 'SELECT * FROM cb911.cb_chargebacks_temp WHERE case_no = ? ORDER BY ordinal', view: 'grid', type: 'text' },
];

/** Jira Cloud (email + API token, REST v3) or Data Center (personal access token only, REST v2). Off without a baseUrl and token.
 *  `repos` maps a project key to the folder its tickets are worked in; a ticket label naming a repo under reposRoot also works.
 *  `jql` turns the watcher on: matching tickets become tasks, each picked up once. */
export interface JiraConfig {
  baseUrl: string; email: string; apiToken: string;
  repos: Record<string, string>; jql: string; everyMinutes: number;
  /** The Jira view: which tickets it shows; `projects` are the switcher's choices, the first one the default (none means one board of everything);
   *  `columns` are statuses to show first and in this order (even when empty, so cards can be dropped there): one list for every project, or a list per project key. */
  board: { jql: string; projects: { key: string; name: string }[]; columns: string[] | Record<string, string[]> };
  /** New tickets: the form's defaults, extra `fields` sent with the create, `afterCreate` field sets applied one at a time in order,
   *  then the ticket is assigned to you when `assignToMe` (last, because some workflows clear the assignee when other fields change). */
  create: { project: string; issueType: string; assignToMe: boolean; template: string; fields: Record<string, unknown>; afterCreate: Record<string, unknown>[] };
}

export const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export const configFile = () => process.env.FLEET_CONFIG || path.join(root, 'fleet.config.json');

/** A config the loader refuses; the Settings endpoint shows its message, startup prints it. */
export class ConfigError extends Error {}

// FLEET_CONFIG and FLEET_PORT let a second checkout (a dev worktree) run beside the daily instance.
export function loadConfig(): FleetConfig {
  const file = configFile();
  if (!fs.existsSync(file)) fail(`No config at ${file}.\nRun the installer (Windows: powershell -ExecutionPolicy Bypass -File scripts\\install.ps1; Mac: ./scripts/install.sh), or copy fleet.config.example.json to fleet.config.json and set reposRoot.`);
  let raw: any;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { fail(`${file} is not valid JSON: ${(err as Error).message}`); }
  try { return parseConfig(raw, file); } catch (err) { if (err instanceof ConfigError) fail(err.message); throw err; }
}

/** Builds the config from the file's JSON. Throws ConfigError for what cannot run. */
export function parseConfig(raw: any, file: string): FleetConfig {
  if (!raw.reposRoot || !fs.existsSync(raw.reposRoot)) throw new ConfigError(`reposRoot in ${file} is ${raw.reposRoot ? `"${raw.reposRoot}", which does not exist` : 'not set'}. Set it to the folder your git repos live in.`);
  // Claude Code keeps its sessions under ~/.claude unless told otherwise; the example's placeholder path counts as unset.
  if (!raw.claudeHome || /[\\/]you[\\/]/.test(raw.claudeHome)) raw.claudeHome = path.join(os.homedir(), '.claude');
  const cfg: FleetConfig = {
    port: Number(process.env.FLEET_PORT || raw.port || 7777),
    reposRoot: raw.reposRoot, extraRepos: Array.isArray(raw.extraRepos) ? raw.extraRepos.map(String) : [], claudeHome: raw.claudeHome,
    poll: { agentsMs: 3000, gitMs: 10000, timelineLines: 30, conversationsMs: 15000, conversationsLimit: 200, ...(raw.poll || {}) },
    dispatch: { permissionMode: 'auto', defaultModel: 'fable', maxConcurrent: 4, ...(raw.dispatch || {}) },
    roles: raw.roles || {}, aws: raw.aws || {}, teleport: raw.teleport || {},
    terminal: { shell: raw.terminal?.shell ? String(raw.terminal.shell) : null },
    conversations: { archiveAfterDays: Number(raw.conversations?.archiveAfterDays ?? 14) || 0 },
    claudeInChrome: raw.claudeInChrome !== false,
    worktrees: { branchPrefix: String(raw.worktrees?.branchPrefix ?? 'fleet').trim().replace(/^\/+|\/+$/g, '') || 'fleet', reapAfterHours: Math.max(0, Number(raw.worktrees?.reapAfterHours) || 0) },
    prs: { autoArchiveOnClose: raw.prs?.autoArchiveOnClose === true },
    suggestions: { enabled: raw.suggestions?.enabled !== false },
    jira: {
      baseUrl: String(raw.jira?.baseUrl || '').replace(/\/+$/, ''), email: String(raw.jira?.email || ''),
      // The token can stay out of the file.
      apiToken: String(raw.jira?.apiToken || process.env.JIRA_API_TOKEN || ''),
      repos: raw.jira?.repos && typeof raw.jira.repos === 'object' ? Object.fromEntries(Object.entries(raw.jira.repos).map(([k, v]) => [k.toUpperCase(), String(v)])) : {},
      jql: String(raw.jira?.jql || '').trim(), everyMinutes: Math.max(1, Number(raw.jira?.everyMinutes) || 5),
      board: {
        jql: String(raw.jira?.board?.jql || '').trim() || 'assignee = currentUser() AND (statusCategory != Done OR resolved >= -7d) ORDER BY updated DESC',
        projects: (Array.isArray(raw.jira?.board?.projects) ? raw.jira.board.projects : []).map((p: any) => typeof p === 'string' ? { key: p, name: p } : { key: String(p?.key || ''), name: String(p?.name || p?.key || '') })
          .map((p: { key: string; name: string }) => ({ ...p, key: p.key.toUpperCase() })).filter((p: { key: string }) => /^[A-Z][A-Z0-9_]+$/.test(p.key)),
        columns: Array.isArray(raw.jira?.board?.columns) ? raw.jira.board.columns.map(String)
          : raw.jira?.board?.columns && typeof raw.jira.board.columns === 'object' ? Object.fromEntries(Object.entries(raw.jira.board.columns).map(([k, v]) => [k.toUpperCase(), Array.isArray(v) ? v.map(String) : []])) : [],
      },
      create: {
        project: String(raw.jira?.create?.project || '').toUpperCase(), issueType: String(raw.jira?.create?.issueType || 'Task'),
        assignToMe: raw.jira?.create?.assignToMe !== false, template: String(raw.jira?.create?.template || ''),
        fields: raw.jira?.create?.fields && typeof raw.jira.create.fields === 'object' ? raw.jira.create.fields : {},
        afterCreate: Array.isArray(raw.jira?.create?.afterCreate) ? raw.jira.create.afterCreate.filter((f: unknown) => f && typeof f === 'object') : [],
      },
    },
    sql: {
      // The example's placeholder path counts as unset, like claudeHome's.
      envFile: raw.sql?.envFile && !/[\\/]you[\\/]/.test(raw.sql.envFile) ? String(raw.sql.envFile) : path.join(os.homedir(), 'Code', 'COR3', '.env'),
      credentialsFile: String(raw.sql?.credentialsFile || path.join(os.homedir(), '.fleet', 'sql-credentials.json')),
      credentials: Object.fromEntries(Object.entries(raw.sql?.credentials && typeof raw.sql.credentials === 'object' ? raw.sql.credentials : {})
        .filter(([, v]: [string, any]) => v && v.user).map(([k, v]: [string, any]) => [k, { user: String(v.user), password: String(v.password ?? '') }])),
      aliases: Array.isArray(raw.sql?.aliases) ? raw.sql.aliases.map(String) : ['main-dev', 'data-dev', 'main-prd-reader', 'data-prd-reader'],
      defaultAlias: String(raw.sql?.defaultAlias || 'main-prd-reader'),
      autoLimit: Math.max(1, Number(raw.sql?.autoLimit) || 500), maxRows: Math.max(1, Number(raw.sql?.maxRows) || 5000),
      timeoutMs: Math.max(1000, Number(raw.sql?.timeoutMs) || 120000),
      exportMaxRows: Math.max(1, Number(raw.sql?.exportMaxRows) || 200000),
      lookups: (Array.isArray(raw.sql?.lookups) ? raw.sql.lookups : DEFAULT_LOOKUPS)
        .filter((l: any) => l && l.name && l.sql)
        .map((l: any): SqlLookup => ({ name: String(l.name).toLowerCase(), label: String(l.label || l.name), pattern: String(l.pattern || '^\\S+$'), alias: String(l.alias || raw.sql?.defaultAlias || 'main-prd-reader'), sql: String(l.sql), view: l.view === 'grid' ? 'grid' : 'record', ...(l.type === 'number' || l.type === 'text' ? { type: l.type } : {}), source: 'config' })),
      fkGuesses: Object.fromEntries(Object.entries(raw.sql?.fkGuesses && typeof raw.sql.fkGuesses === 'object' ? raw.sql.fkGuesses : DEFAULT_FK_GUESSES)
        .filter(([k, v]) => /^[\w$]+$/.test(k) && /^[\w$]+\.[\w$]+$/.test(String(v))).map(([k, v]) => [k.toLowerCase(), String(v)])),
    },
    qa: {
      maxConcurrent: Math.max(1, Number(raw.qa?.maxConcurrent) || 6),
      models: { spec: 'opus', lens: 'opus', verifier: 'opus', planner: 'sonnet', dedupe: 'sonnet', ...(raw.qa?.models || {}) },
      deepSecondModel: String(raw.qa?.deepSecondModel || 'sonnet'), effort: String(raw.qa?.effort || 'high'),
      devConnection: String(raw.qa?.devConnection || 'main-dev'), prodReader: String(raw.qa?.prodReader || 'main-prd-reader'),
      packBudgetKb: Math.max(100, Number(raw.qa?.packBudgetKb) || 1500),
      defaultProfile: ['quick', 'standard', 'deep'].includes(raw.qa?.defaultProfile) ? raw.qa.defaultProfile : 'standard',
      deepTriggers: Array.isArray(raw.qa?.deepTriggers) ? raw.qa.deepTriggers.map(String) : ['status_id', 'verdict', 'save_case', 'Gate::', 'amount'],
      maxAgents: Math.max(1, Number(raw.qa?.maxAgents) || 40), maxMinutes: Math.max(5, Number(raw.qa?.maxMinutes) || 180),
      neverPack: Array.isArray(raw.qa?.neverPack) ? raw.qa.neverPack.map(String)
        : ['**/.env', '**/.env.*', '**/secrets.env', '**/emulation/Config.py', '**/emulation/test.py', 'dev/null/**', '**/.env.backup-*', '**/whop_fail_logs.txt', '**/whop_ok_logs.txt', '**/tmp_local_*/**', '**/__pycache__/**'],
    },
  };
  return cfg;
}

/** A setup mistake: one readable line instead of a stack trace. */
function fail(msg: string): never {
  console.error(`
Fleet cannot start: ${msg}
`);
  process.exit(1);
}
