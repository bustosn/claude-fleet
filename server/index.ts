import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createServer, type IncomingMessage } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { deleteSession, renameSession } from '@anthropic-ai/claude-agent-sdk';
import { CASE_JOINS, ConfigError, loadConfig, root } from './config.js';
import { buildInfo, patchSettings, settingsOf } from './settings.js';
import { Collector } from './collector.js';
import { ChatManager } from './chat.js';
import { AwsCreds } from './aws.js';
import { Teleport } from './teleport.js';
import { TerminalManager, type Terminal } from './terminals.js';
import { HerdrMonitor } from './herdr.js';
import { DialogueManager } from './dialogue.js';
import { TaskManager } from './tasks.js';
import { JiraClient, JiraWatcher, ticketKey } from './jira.js';
import { SqlManager } from './sql.js';
import { QaManager } from './qa.js';
import { SavedQueries, Snippets, defaultSnippets } from './sqlSaved.js';
import { ChatNotes } from './chatNotes.js';
import { usageReport } from './usage.js';
import { conversationHistory, exportMarkdown } from './sources/conversations.js';
import { listMcpConfig, putMcpConfig, removeMcpConfig } from './mcpConfig.js';
import { ARTIFACT_CSP, PAGE_CSP, openFile, openFolder, preview, previewAsset, rawImage, statRefs, suggestFiles } from './files.js';
import { ConflictError, Ide } from './ide.js';
import { grep } from './ideGrep.js';
import * as git from './ideGit.js';
import * as chatGit from './chatGit.js';
import { PrWatcher, archivable } from './prs.js';
import { LspManager, type LspKind } from './lsp.js';
import { run, errText, normPath, mapLimit } from './util.js';
import type { McpScope } from '../shared/types.js';

// Fleet tools are deliberately auto-approved via allowedTools; the SDK warns about that on every chat start.
process.on('warning', w => { if ((w as any).code !== 'CLAUDE_SDK_CAN_USE_TOOL_SHADOWED') console.warn(w); });

const config = loadConfig();
const stateDir = path.join(root, 'state');
fs.mkdirSync(stateDir, { recursive: true });

const chats = new ChatManager(config);
const prs = new PrWatcher();
const collector = new Collector(config, chats, path.join(stateDir, `homes-${config.port}.json`), path.join(stateDir, `conversation-marks-${config.port}.json`));
chats.titleFor = id => collector.titleOf(id);
chats.locate = (cwd, sessionId, title) => collector.locate(cwd, sessionId, title);
const aws = new AwsCreds(config.aws, stateDir, process.env.FLEET_CONFIG || path.join(root, 'fleet.config.json'));
const teleport = new Teleport(config.teleport, stateDir, process.env.FLEET_CONFIG || path.join(root, 'fleet.config.json'));
const terminals = new TerminalManager(config.terminal.shell);
collector.terminals = terminals;
const herdr = new HerdrMonitor();
collector.herdr = herdr;
herdr.on('change', () => collector.publish());
const sql = new SqlManager(config.sql, teleport, stateDir);
const saved = new SavedQueries(stateDir, a => sql.aliases().some(x => x.alias === a));
const snippets = new Snippets(stateDir, defaultSnippets(CASE_JOINS));
const notes = new ChatNotes(path.join(stateDir, `chat-notes-${config.port}.json`));
chats.terminals = terminals; chats.teleport = teleport; chats.sql = sql; chats.shellDir = path.join(stateDir, 'shell'); chats.attachDir = path.join(stateDir, 'attachments');
terminals.on('change', () => collector.publish());
const dialogues = new DialogueManager(chats);
chats.dialogues = dialogues;
collector.dialogues = dialogues;
dialogues.on('change', () => collector.publish());
const tasks = new TaskManager(chats, config);
collector.tasks = tasks;
tasks.on('change', () => collector.publish());
// Where a ticket gets worked: jira.repos by project key, else a ticket label that names a repo Fleet knows.
const folderFor = (project: string, labels: string[]) => {
  const mapped = config.jira.repos[project.toUpperCase()];
  if (mapped && fs.existsSync(mapped)) return mapped;
  const names = new Set(labels.map(l => l.toLowerCase()));
  return collector.repos.find(r => names.has(r.name.toLowerCase()))?.path || null;
};
const jira = new JiraWatcher(config.jira, new JiraClient(config.jira), tasks, folderFor, path.join(stateDir, `jira-claimed-${config.port}.json`));
collector.jira = jira;
jira.on('change', () => collector.publish());
// QA runs: their own pool of reviewer chats (qa.maxConcurrent), state under state/qa/<runId>/.
const jiraClient = new JiraClient(config.jira);
const qa = new QaManager(chats, config.qa, sql, path.join(stateDir, 'qa'),
  jiraClient.enabled ? async key => { const i = await jiraClient.issue(key); return { summary: i.summary, description: i.description, status: i.status }; } : undefined);
chats.qa = qa;
// Participant chats start here by default: no project CLAUDE.md, so the two sides argue the topic, not a repo.
const scratchDir = path.join(stateDir, 'scratch');
fs.mkdirSync(scratchDir, { recursive: true });

const app = express();
// Sending a message can carry attachments (base64 images and files), so that one route takes a larger body.
const smallJson = express.json({ limit: '1mb' }), sendJson = express.json({ limit: '60mb' }), saveJson = express.json({ limit: '12mb' });
app.use((req, res, next) => (/^\/api\/chats\/[^/]+\/send$/.test(req.path) ? sendJson : req.path === '/api/ide/file' ? saveJson : smallJson)(req, res, next));

function sse(res: Response) {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders();
  const ping = setInterval(() => res.write(': ping\n\n'), 15000);
  return { send: (data: unknown, event?: string) => res.write((event ? `event: ${event}\n` : '') + `data: ${JSON.stringify(data)}\n\n`), stop: () => clearInterval(ping) };
}
const UUID = /^[0-9a-f-]{36}$/i;

app.get('/api/snapshot', (_req, res) => res.json(collector.snapshot));
app.get('/api/config', (_req, res) => res.json({ roles: config.roles, dispatch: config.dispatch, reposRoot: config.reposRoot, port: config.port }));
// Settings screen: the editable slice of fleet.config.json (validated, written atomically), and the build the server is serving.
const startedAt = Date.now();
app.get('/api/settings', (_req, res) => res.json(settingsOf(config)));
app.patch('/api/settings', (req, res) => {
  try { res.json(patchSettings(config, req.body)); } catch (err) { res.status(err instanceof ConfigError ? 400 : 500).json({ error: err instanceof Error ? err.message : String(err) }); }
});
app.get('/api/build', (_req, res) => res.set('Cache-Control', 'no-store').json(buildInfo(startedAt)));
app.get('/api/events', (req, res) => {
  const s = sse(res);
  s.send(collector.snapshot);
  const onSnap = (snap: unknown) => s.send(snap);
  collector.on('snapshot', onSnap);
  req.on('close', () => { collector.off('snapshot', onSnap); s.stop(); });
});

// AWS credentials (Hub)
app.get('/api/aws/status', async (req, res) => res.json(await aws.status(req.query.force === '1')));
app.post('/api/aws/refresh', (req, res) => res.json(aws.start({ forceLogin: !!req.body?.forceLogin })));
app.post('/api/aws/switch-user', async (_req, res) => res.json(await aws.switchUser()));
app.get('/api/aws/profiles', async (_req, res) => res.json({ profiles: await aws.profiles() }));
app.post('/api/aws/setup', async (req, res) => {
  try { await aws.setup(String(req.body?.profile || '')); res.json({ ok: true }); }
  catch (err) { res.status(400).json({ error: (err as Error).message }); }
});
app.post('/api/aws/reset', (_req, res) => {
  if (!aws.enabled) return res.status(400).json({ error: 'No AWS profile set up yet' });
  // reset.sh is a personal script. Without it the button runs the built-in refresh: silent first, then a browser login.
  if (fs.existsSync(aws.cfg.resetSh)) aws.openReset(); else aws.start();
  res.json({ ok: true });
});
app.post('/api/aws/cancel', (_req, res) => { aws.login?.kill(); res.json({ ok: true }); });

// Teleport session and DB tunnels
const tp = (fn: (req: Request) => Promise<unknown> | unknown) => async (req: Request, res: Response) => {
  try { res.json(await fn(req)); } catch (err) { res.status(400).json({ error: errText(err) }); }
};
app.get('/api/teleport/status', tp(req => teleport.status(req.query.force === '1')));
app.get('/api/teleport/setup', tp(() => teleport.setupInfo()));
app.post('/api/teleport/setup', tp(async req => { await teleport.setup(req.body || {}); return { ok: true }; }));
app.post('/api/teleport/login', tp(req => teleport.startLogin(!!req.body?.force)));
app.post('/api/teleport/cancel', tp(() => { teleport.cancelLogin(); return { ok: true }; }));
app.post('/api/teleport/tunnels/start-all', tp(req => teleport.startAll(!!req.body?.includeProd)));
app.post('/api/teleport/tunnels/:alias/start', tp(req => teleport.start(req.params.alias)));
app.post('/api/teleport/tunnels/:alias/stop', tp(req => teleport.stop(req.params.alias)));
app.post('/api/teleport/probe', tp(req => teleport.probe(req.body?.alias)));

// Background sessions
app.get('/api/sessions/:id/logs', async (req, res) => {
  if (!/^[a-z0-9-]{4,40}$/i.test(req.params.id)) return res.status(400).json({ error: 'bad id' });
  try { res.json({ logs: await run('claude', ['logs', req.params.id]) }); }
  catch (err) { res.status(500).json({ error: errText(err) }); }
});
// `claude rm` drops a background session from the list. It does not start the on-demand daemon itself, so start it and retry once.
app.post('/api/sessions/:id/remove', async (req, res) => {
  if (!/^[a-z0-9]{6,12}$/i.test(req.params.id)) return res.status(400).json({ error: 'bad id' });
  const rm = () => run('claude', ['rm', req.params.id]);
  try {
    let out: string;
    try { out = await rm(); }
    catch (err) {
      if (!/background service/i.test(errText(err))) throw err;
      spawn('claude', ['daemon', 'run'], { detached: true, stdio: 'ignore', shell: process.platform === 'win32', windowsHide: true }).unref();
      await new Promise(r => setTimeout(r, 6000));
      out = await rm();
    }
    await collector.pollAgents(); collector.publish(); res.json({ ok: true, out: out.trim() });
  } catch (err) { res.status(500).json({ error: errText(err) }); }
});

// Saved conversations
// Parsed history is kept until the transcript file changes, so switching back to a chat tab does not re-read and re-parse it.
const historyCache = new Map<string, { stamp: string; history: unknown }>();
function transcriptStamp(sessionId: string): string | null {
  const c = collector.conversations.find(x => x.sessionId === sessionId);
  if (!c?.cwd) return null;
  try { const st = fs.statSync(path.join(config.claudeHome, 'projects', c.cwd.replace(/[^A-Za-z0-9]/g, '-'), `${sessionId}.jsonl`)); return `${st.size}:${st.mtimeMs}`; }
  catch { return null; }
}
app.get('/api/conversations/:sessionId/history', async (req, res) => {
  const id = req.params.sessionId;
  if (!UUID.test(id)) return res.status(400).json({ error: 'bad session id' });
  try {
    const stamp = transcriptStamp(id), hit = historyCache.get(id);
    if (stamp && hit?.stamp === stamp) return res.json({ history: hit.history });
    const history = await conversationHistory(id);
    if (stamp) { historyCache.delete(id); historyCache.set(id, { stamp, history }); if (historyCache.size > 40) historyCache.delete(historyCache.keys().next().value!); }
    res.json({ history });
  }
  catch (err) { res.status(500).json({ error: errText(err) }); }
});
app.post('/api/conversations/:sessionId/rename', async (req, res) => {
  if (!UUID.test(req.params.sessionId)) return res.status(400).json({ error: 'bad session id' });
  const title = String(req.body?.title || '').trim().slice(0, 120);
  if (!title) return res.status(400).json({ error: 'empty title' });
  try { await renameSession(req.params.sessionId, title); await collector.pollConversations(); collector.publish(); res.json({ ok: true, title }); }
  catch (err) { res.status(500).json({ error: errText(err) }); }
});
app.post('/api/conversations/:sessionId/archive', (req, res) => {
  if (!UUID.test(req.params.sessionId)) return res.status(400).json({ error: 'bad session id' });
  collector.archive(req.params.sessionId, req.body?.archived !== false);
  res.json({ ok: true });
});
app.post('/api/conversations/:sessionId/fork', async (req, res) => {
  const c = collector.conversations.find(x => x.sessionId === req.params.sessionId);
  if (!c) return res.status(404).json({ error: 'no such conversation' });
  const cwd = c.cwd && fs.existsSync(c.cwd) ? c.cwd : config.reposRoot;
  try { res.json((await chats.fork(c.sessionId, { cwd, title: c.title })).summary()); } catch (err) { res.status(500).json({ error: errText(err) }); }
});
app.post('/api/conversations/:sessionId/pin', (req, res) => {
  if (!UUID.test(req.params.sessionId)) return res.status(400).json({ error: 'bad session id' });
  collector.pinToTop(req.params.sessionId, req.body?.pinned !== false);
  res.json({ ok: true });
});
// The whole transcript as markdown, downloaded as a file.
app.get('/api/conversations/:sessionId/export', async (req, res) => {
  const id = req.params.sessionId;
  if (!UUID.test(id)) return res.status(400).json({ error: 'bad session id' });
  const c = collector.snapshot.conversations.find(c => c.sessionId === id);
  const title = c?.title || id;
  try {
    const md = await exportMarkdown(id, { title, cwd: c?.cwd || null, branch: c?.branch || (c?.gitBranch !== 'HEAD' && c?.gitBranch) || null, createdAt: c?.createdAt || null, lastModified: c?.lastModified || null });
    const name = `${title.replace(/[^\w .-]+/g, '').trim().slice(0, 80) || id}.md`;
    res.set({ 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': `attachment; filename="${name.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}` }).send(md);
  } catch (err) { res.status(500).json({ error: errText(err) }); }
});
// Deletes the transcript for good (and its subagent transcripts). A conversation that is running somewhere is refused.
app.delete('/api/conversations/:sessionId', async (req, res) => {
  const id = req.params.sessionId;
  if (!UUID.test(id)) return res.status(400).json({ error: 'bad session id' });
  const live = collector.snapshot.conversations.find(c => c.sessionId === id);
  if (live?.running || live?.chat) return res.status(409).json({ error: 'this conversation is running; close it first' });
  try {
    await deleteSession(id);
    collector.marks.forget(id); collector.pin(id, null);
    await collector.pollConversations(); collector.publish();
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: errText(err) }); }
});

// A worktree opened in VS Code or the file manager. Only paths Fleet tracks.
app.post('/api/worktrees/open', (req, res) => {
  const p = String(req.body?.path || '');
  const wt = collector.repos.flatMap(r => r.worktrees).find(w => w.path.toLowerCase() === p.toLowerCase());
  if (!wt) return res.status(400).json({ error: 'not a tracked worktree' });
  try { openFolder(wt.path, req.body?.how === 'editor' ? 'editor' : 'folder'); res.json({ ok: true }); }
  catch (err) { res.status(400).json({ error: errText(err) }); }
});

// Pin a session to a worktree (or clear the pin) when the automatic placement is wrong.
app.post('/api/conversations/:sessionId/home', (req, res) => {
  if (!UUID.test(req.params.sessionId)) return res.status(400).json({ error: 'bad session id' });
  const wt = req.body?.worktree ? String(req.body.worktree) : null;
  if (wt && !collector.repos.some(r => r.worktrees.some(w => w.path.toLowerCase() === wt.toLowerCase()))) return res.status(400).json({ error: 'not a tracked worktree' });
  collector.pin(req.params.sessionId, wt);
  res.json({ ok: true });
});

// Chats: one live SDK session per chat. Resuming a session that is open in a terminal forks it.
app.post('/api/chats', (req, res) => {
  const { sessionId, cwd, model, permissionMode } = req.body || {};
  if (sessionId && !UUID.test(sessionId)) return res.status(400).json({ error: 'bad session id' });
  const dir = cwd || config.reposRoot;
  if (!fs.existsSync(dir)) return res.status(400).json({ error: `cwd not found: ${dir}` });
  const running = !!sessionId && collector.agents.some(a => a.sessionId === sessionId);
  res.json(chats.open({ sessionId, cwd: dir, model, permissionMode, fork: running }).summary());
});
app.get('/api/chats', (_req, res) => res.json(chats.list()));
app.get('/api/chats/:id/commands', async (req, res) => { const c = chats.get(req.params.id); c ? res.json(await c.commandList()) : res.status(404).json({ error: 'no such chat' }); });
app.get('/api/chats/:id/models', async (req, res) => { const c = chats.get(req.params.id); c ? res.json(await c.modelList()) : res.status(404).json({ error: 'no such chat' }); });
app.post('/api/chats/:id/model', async (req, res) => {
  const c = chats.get(req.params.id); if (!c) return res.status(404).json({ error: 'no such chat' });
  const model = String(req.body?.model || '').trim(); if (!model) return res.status(400).json({ error: 'no model given' });
  try { await c.setModel(model); res.json(c.summary()); } catch (e: any) { res.status(409).json({ error: String(e.message || e) }); }
});
// MCP servers per chat: status, reconnect, on/off. Signing in to a server that needs it happens in a terminal running `claude` (`/mcp`), which the SDK cannot do for us.
app.get('/api/chats/:id/mcp', async (req, res) => {
  const c = chats.get(req.params.id); if (!c) return res.status(404).json({ error: 'no such chat' });
  try { res.json(await c.mcpList()); } catch (e: any) { res.status(409).json({ error: String(e.message || e) }); }
});
app.post('/api/chats/:id/mcp/login', (req, res) => {
  const c = chats.get(req.params.id); if (!c) return res.status(404).json({ error: 'no such chat' });
  try { const t = terminals.open({ cwd: c.cwd }); t.write('claude\r'); res.json(t.summary()); }
  catch (err) { res.status(500).json({ error: `could not start a shell: ${errText(err)}` }); }
});
// Re-authenticate Claude itself: same as typing `claude /login` in a shell. The browser OAuth is finished by the user in the terminal tab.
app.post('/api/chats/:id/claude-login', (req, res) => {
  const c = chats.get(req.params.id); if (!c) return res.status(404).json({ error: 'no such chat' });
  try { const t = terminals.open({ cwd: c.cwd }); t.write('claude /login\r'); res.json(t.summary()); }
  catch (err) { res.status(500).json({ error: `could not start a shell: ${errText(err)}` }); }
});
app.post('/api/chats/:id/mcp/:name/:action', async (req, res) => {
  const c = chats.get(req.params.id); if (!c) return res.status(404).json({ error: 'no such chat' });
  const { name, action } = req.params;
  if (!['reconnect', 'enable', 'disable'].includes(action)) return res.status(400).json({ error: `unknown action: ${action}` });
  try {
    if (action === 'reconnect') await c.mcpReconnect(name); else await c.mcpToggle(name, action === 'enable');
    res.json(await c.mcpList());
  } catch (e: any) { res.status(409).json({ error: String(e.message || e) }); }
});
// The person's own notepad for a chat (the Notes pane). Not sent to Claude.
app.get('/api/chats/:id/notes', (req, res) => res.json(notes.get(req.params.id)));
app.put('/api/chats/:id/notes', (req, res) => {
  try { res.json(notes.set(req.params.id, typeof req.body?.text === 'string' ? req.body.text : '')); } catch (err) { res.status(400).json({ error: errText(err) }); }
});
// Files named in a chat: which exist (so only real ones become links), a preview, and opening them outside Fleet. Paths resolve from the chat's folder.
app.post('/api/chats/:id/files/resolve', (req, res) => {
  const c = chats.get(req.params.id); if (!c) return res.status(404).json({ error: 'no such chat' });
  const paths = Array.isArray(req.body?.paths) ? req.body.paths.slice(0, 200).map(String) : [];
  res.json(statRefs(c.cwd, paths));
});
app.get('/api/chats/:id/file', (req, res) => {
  const c = chats.get(req.params.id); if (!c) return res.status(404).json({ error: 'no such chat' });
  try { res.json(preview(c.cwd, String(req.query.path || ''))); } catch (err) { res.status(404).json({ error: errText(err) }); }
});
app.get('/api/chats/:id/file/raw', (req, res) => {
  const c = chats.get(req.params.id); if (!c) return res.status(404).end();
  try {
    const { abs, type } = rawImage(c.cwd, String(req.query.path || ''));
    res.set({ 'Content-Type': type, 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'X-Content-Type-Options': 'nosniff' }).sendFile(abs);
  } catch { res.status(404).end(); }
});
// HTML and SVG the chat wrote, for the viewer's sandboxed frame. The path is in the URL (not the query) so the page's relative links reach its sibling files.
app.get('/api/chats/:id/page/*', (req, res) => {
  const c = chats.get(req.params.id); if (!c) return res.status(404).end();
  try {
    let p = String((req.params as any)[0] || ''); // Express has already decoded it
    if (!/^[a-zA-Z]:\//.test(p) && !p.startsWith('/')) p = `/${p}`; // POSIX absolute paths lose their first slash in the URL
    const { abs, type } = previewAsset(c.cwd, p);
    res.set({ 'Content-Type': type, 'Content-Security-Policy': req.query.artifact === '1' ? ARTIFACT_CSP : PAGE_CSP, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).sendFile(abs);
  } catch { res.status(404).end(); }
});
app.post('/api/chats/:id/file/open', (req, res) => {
  const c = chats.get(req.params.id); if (!c) return res.status(404).json({ error: 'no such chat' });
  const how = req.body?.how === 'editor' || req.body?.how === 'reveal' ? req.body.how : 'default';
  try { openFile(c.cwd, String(req.body?.path || ''), how, Number(req.body?.line) || undefined); res.json({ ok: true }); }
  catch (err) { res.status(400).json({ error: errText(err) }); }
});
// The IDE view: browse, open and save files under a checkout Fleet knows (or a chat's folder).
const ide = new Ide(() => [...collector.repos.flatMap(r => [r.path, ...r.worktrees.map(w => w.path)]), ...chats.list().map(c => c.cwd)]);
const ideRoute = (fn: (req: Request) => unknown) => async (req: Request, res: Response) => {
  try { res.json(await fn(req)); } catch (err) { res.status(err instanceof ConflictError ? 409 : 400).json({ error: errText(err), conflict: err instanceof ConflictError || undefined }); }
};
const ideRoot = (req: Request) => ide.root(String(req.query.root ?? req.body?.root ?? ''));
app.get('/api/ide/list', ideRoute(req => ide.list(ideRoot(req), String(req.query.dir || ''))));
app.get('/api/ide/file', ideRoute(req => ide.read(ideRoot(req), String(req.query.path || ''))));
app.put('/api/ide/file', ideRoute(req => ide.write(ideRoot(req), String(req.body?.path || ''), String(req.body?.text ?? ''), { expect: typeof req.body?.expect === 'number' ? req.body.expect : undefined, eol: req.body?.eol === 'crlf' ? 'crlf' : 'lf', bom: !!req.body?.bom, force: !!req.body?.force })));
app.get('/api/ide/find', ideRoute(req => ide.find(ideRoot(req), String(req.query.q || ''), Math.min(200, Number(req.query.limit) || 50))));
app.get('/api/ide/grep', async (req, res) => {
  // A search the person has typed past is cancelled with the request, so a slow one does not pile up behind a newer one.
  const stop = new AbortController();
  res.on('close', () => stop.abort());
  try {
    const flag = (k: string) => req.query[k] === '1';
    res.json(await grep(ideRoot(req), { q: String(req.query.q || ''), regex: flag('regex'), caseSensitive: flag('case'), word: flag('word'), glob: String(req.query.glob || ''), limit: Number(req.query.limit) || 500 }, stop.signal));
  } catch (err) { res.status(400).json({ error: errText(err) }); }
});
const ideFile = (req: Request) => ide.check(ideRoot(req), String(req.query.path || ''));
app.get('/api/ide/git/status', ideRoute(async req => await git.status(ideRoot(req))));
app.get('/api/ide/git/changes', ideRoute(req => git.changes(ideRoot(req), ideFile(req))));
app.get('/api/ide/git/blame', ideRoute(req => git.blame(ideRoot(req), ideFile(req))));
app.get('/api/ide/git/log', ideRoute(req => git.log(ideRoot(req), ideFile(req))));
app.get('/api/ide/git/show', ideRoute(req => { const rev = String(req.query.rev || ''); if (!git.validRev(rev)) throw new Error('bad revision'); return git.show(ideRoot(req), rev, ideFile(req)); }));
app.post('/api/ide/lines', ideRoute(req => ide.lines(ideRoot(req), (Array.isArray(req.body?.items) ? req.body.items : []).slice(0, 300).map((i: any) => ({ path: String(i?.path || ''), line: Number(i?.line) || 0 })))));
app.post('/api/ide/stale', ideRoute(req => ({ stale: (Array.isArray(req.body?.files) ? req.body.files : []).slice(0, 100).filter((f: any) => f && typeof f.path === 'string' && !ide.unchanged(ideRoot(req), f.path, Number(f.mtime))).map((f: any) => f.path) })));
app.get('/api/chats/:id', (req, res) => { const c = chats.get(req.params.id); c ? res.json(c.summary()) : res.status(404).json({ error: 'no such chat' }); });
app.get('/api/chats/:id/events', (req, res) => {
  const c = chats.get(req.params.id); if (!c) return res.status(404).end();
  c.wake(); // someone is looking at it: start a chat that was restored asleep
  const s = sse(res);
  s.send(c.summary(), 'chat');
  for (const ev of c.events) s.send(ev);
  const onEv = (ev: unknown) => s.send(ev);
  c.on('event', onEv);
  req.on('close', () => { c.off('event', onEv); s.stop(); });
});
app.post('/api/chats/:id/send', (req, res) => {
  const c = chats.get(req.params.id); if (!c) return res.status(404).json({ error: 'no such chat' });
  const text = String(req.body?.text || '').trim();
  const raw = Array.isArray(req.body?.attachments) ? req.body.attachments : [];
  if (raw.length > 20) return res.status(400).json({ error: 'at most 20 attachments per message' });
  const attachments = raw.map((a: any) => ({ name: String(a?.name || 'file'), mediaType: String(a?.mediaType || 'application/octet-stream'), data: String(a?.data || '') }));
  if (attachments.some((a: { data: string }) => !a.data || !/^[A-Za-z0-9+/]*={0,2}$/.test(a.data))) return res.status(400).json({ error: 'attachment data must be base64' });
  if (!text && !attachments.length) return res.status(400).json({ error: 'empty' });
  const from = req.body?.fromChatId ? chats.get(String(req.body.fromChatId)) : null;
  // A saved conversation has no chat to name, only its title.
  const fromTitle = req.body?.fromTitle ? String(req.body.fromTitle).slice(0, 120) : '';
  const origin = from && from.id !== c.id ? { kind: 'manual' as const, fromChatId: from.id, fromTitle: from.title }
    : fromTitle ? { kind: 'manual' as const, fromChatId: '', fromTitle } : undefined;
  try { c.send(text, origin, attachments); res.json({ ok: true }); } catch (err: any) { res.status(409).json({ error: err.message }); }
});
const answersOf = (a: unknown): Record<string, string> | undefined => a && typeof a === 'object' && !Array.isArray(a)
  ? Object.fromEntries(Object.entries(a).filter(([, v]) => typeof v === 'string')) as Record<string, string> : undefined;
app.post('/api/chats/:id/permission', (req, res) => {
  const c = chats.get(req.params.id); if (!c) return res.status(404).json({ error: 'no such chat' });
  const b = req.body || {};
  res.json({ ok: c.resolvePermission(String(b.id || ''), { behavior: b.behavior === 'allow' ? 'allow' : 'deny', message: b.message ? String(b.message) : undefined, answers: answersOf(b.answers), always: !!b.always, mode: b.mode ? String(b.mode) : undefined }) });
});
const guarded = (fn: (c: import('./chat.js').Chat, req: Request) => Promise<unknown>) => async (req: Request, res: Response) => {
  const c = chats.get(req.params.id); if (!c) return res.status(404).json({ error: 'no such chat' });
  try { res.json(await fn(c, req)); } catch (e: any) { res.status(409).json({ error: String(e.message || e) }); }
};
app.post('/api/chats/:id/mode', guarded(async (c, req) => { await c.setPermissionMode(String(req.body?.mode || '')); return c.summary(); }));
// MCP config files for a chat's folder (user, project, local scope), written like `claude mcp add`. A change is also applied to the running chat when the SDK allows it.
app.get('/api/chats/:id/mcp-config', guarded(async c => listMcpConfig(c.cwd)));
app.put('/api/chats/:id/mcp-config', guarded(async (c, req) => {
  const b = req.body || {}, name = String(b.name || '').trim(), scope = String(b.scope) as McpScope;
  const from = b.from && typeof b.from === 'object' ? { scope: String(b.from.scope) as McpScope, name: String(b.from.name) } : undefined;
  const entries = putMcpConfig({ cwd: c.cwd, scope, name }, b.config, from);
  const apply = await c.mcpApply(name, entries.find(e => e.scope === scope && e.name === name) ?? null).catch(e => ({ applied: false, note: `Saved, but not applied to this chat: ${errText(e)}` }));
  if (from && (from.name !== name || from.scope !== scope) && !entries.some(e => e.name === from.name)) await c.mcpApply(from.name, null).catch(() => {});
  return { entries, apply };
}));
app.post('/api/chats/:id/mcp-config/remove', guarded(async (c, req) => {
  const name = String(req.body?.name || ''), scope = String(req.body?.scope) as McpScope;
  const entries = removeMcpConfig({ cwd: c.cwd, scope, name });
  const apply = entries.some(e => e.name === name) ? { applied: false, note: 'Removed here; the same name is still defined in another scope.' } : await c.mcpApply(name, null).catch(e => ({ applied: false, note: `Removed, but not applied to this chat: ${errText(e)}` }));
  return { entries, apply };
}));
app.post('/api/chats/:id/suggestions/dismiss', guarded(async c => { c.suggestions = []; chats.emit('change'); return c.summary(); }));
app.post('/api/chats/:id/effort', guarded(async (c, req) => { await c.setEffort(req.body?.effort ? String(req.body.effort) : null); return c.summary(); }));
app.post('/api/chats/:id/fast', guarded(async (c, req) => { await c.setFast(!!req.body?.on); return c.summary(); }));
app.get('/api/chats/:id/context', guarded(c => c.contextUsage()));
app.post('/api/chats/:id/rewind', guarded((c, req) => c.rewind(String(req.body?.uuid || ''), req.body?.dryRun !== false)));
// Fork: a new chat branched from this one, whole or from one of its messages, with the same folder, model and mode.
app.post('/api/chats/:id/fork', guarded(async (c, req) => {
  if (!c.sessionId) throw new Error('nothing to fork yet; send a first message');
  return (await chats.fork(c.sessionId, { cwd: c.cwd, uuid: req.body?.uuid ? String(req.body.uuid) : undefined, model: c.model, permissionMode: c.permissionMode, title: c.title })).summary();
}));
// Rewind and retry: the chat continues from before one of your messages. The uncut transcript is archived, not deleted, so it can still be found.
app.post('/api/chats/:id/rewind-conversation', guarded(async (c, req) => {
  const r = await c.rewindConversation(String(req.body?.uuid || ''), !!req.body?.files, String(req.body?.text || ''));
  collector.archive(r.previous, true);
  return { ok: true, files: r.files };
}));
app.post('/api/chats/:id/tasks/:taskId/stop', guarded(async (c, req) => { await c.stopTask(req.params.taskId); return { ok: true }; }));
app.get('/api/chats/:id/files/suggest', guarded(async (c, req) => suggestFiles(c.cwd, String(req.query.q || ''))));
// The Changes pane: what the chat's checkout changed since its branch left the base (uncommitted work included), and one file's two sides.
const baseOf = (req: Request) => req.query.base ? String(req.query.base) : null;
app.get('/api/chats/:id/changes', guarded((c, req) => chatGit.changes(c.cwd, baseOf(req))));
app.get('/api/chats/:id/changes/file', guarded((c, req) => chatGit.fileDiff(c.cwd, baseOf(req), String(req.query.path || ''))));
// The PR card: the branch's pull request through gh (kept a minute), and turning on auto-merge. Creating a PR is left to the chat.
app.get('/api/chats/:id/pr', guarded((c, req) => prs.get(c.cwd, req.query.force === '1')));
app.post('/api/chats/:id/pr/merge', guarded((c, req) => prs.mergeWhenReady(c.cwd, ['squash', 'rebase'].includes(req.body?.method) ? req.body.method : 'merge')));
// `!` commands: run in the chat's own shell. Output streams on the chat's event feed; the model only sees it when sent.
app.post('/api/chats/:id/shell', (req, res) => {
  const c = chats.get(req.params.id); if (!c) return res.status(404).json({ error: 'no such chat' });
  const cmd = String(req.body?.cmd || '').trim(); if (!cmd) return res.status(400).json({ error: 'empty command' });
  try { const run = c.runShell(cmd); res.json({ id: run.id, terminalId: run.terminalId }); }
  catch (e: any) { res.status(409).json({ error: String(e.message || e) }); }
});
app.post('/api/chats/:id/shell/interrupt', (req, res) => { const c = chats.get(req.params.id); if (!c) return res.status(404).end(); res.json({ ok: c.interruptShell() }); });
app.post('/api/chats/:id/shell/:runId/send', (req, res) => {
  const c = chats.get(req.params.id); if (!c) return res.status(404).json({ error: 'no such chat' });
  try { c.sendShellRun(req.params.runId); res.json({ ok: true }); } catch (e: any) { res.status(400).json({ error: String(e.message || e) }); }
});
app.post('/api/chats/:id/interrupt', async (req, res) => { const c = chats.get(req.params.id); if (!c) return res.status(404).end(); await c.interrupt(); res.json({ ok: true }); });
app.delete('/api/chats/:id', (req, res) => { const c = chats.get(req.params.id); if (!c) return res.status(404).end(); c.close(); res.json({ ok: true }); });

// Dialogues: two chats talking about a topic, Fleet relaying each turn. The person is the moderator: pause, steer, extend, stop.
app.post('/api/dialogues', (req, res) => {
  const b = req.body || {};
  const dir = b.cwd ? String(b.cwd) : scratchDir;
  if (!fs.existsSync(dir)) return res.status(400).json({ error: `cwd not found: ${dir}` });
  try { res.json(dialogues.start({ topic: b.topic, rounds: b.rounds, maxWords: b.maxWords, cwd: dir, permissionMode: b.permissionMode, participants: b.participants }).summary()); }
  catch (err) { res.status(400).json({ error: errText(err) }); }
});
app.get('/api/dialogues', (_req, res) => res.json(dialogues.list()));
app.get('/api/dialogues/:id', (req, res) => { const d = dialogues.get(req.params.id); d ? res.json(d.summary()) : res.status(404).json({ error: 'no such dialogue' }); });
app.get('/api/dialogues/:id/transcript.md', (req, res) => { const d = dialogues.get(req.params.id); d ? res.type('text/markdown').send(d.transcript()) : res.status(404).json({ error: 'no such dialogue' }); });
app.get('/api/dialogues/:id/events', (req, res) => {
  const d = dialogues.get(req.params.id); if (!d) return res.status(404).end();
  const s = sse(res);
  s.send(d.summary(), 'dialogue');
  for (const ev of d.events) s.send(ev);
  const onEv = (ev: unknown) => { s.send(ev); s.send(d.summary(), 'dialogue'); };
  d.on('event', onEv);
  req.on('close', () => { d.off('event', onEv); s.stop(); });
});
for (const action of ['pause', 'resume', 'stop', 'steer', 'extend'] as const) {
  app.post(`/api/dialogues/:id/${action}`, (req, res) => {
    const d = dialogues.get(req.params.id); if (!d) return res.status(404).json({ error: 'no such dialogue' });
    try {
      if (action === 'steer') d.steer(String(req.body?.text || ''));
      else if (action === 'extend') d.extend(Number(req.body?.rounds) || 1);
      else d[action]();
      res.json(d.summary());
    } catch (err) { res.status(400).json({ error: errText(err) }); }
  });
}
app.delete('/api/dialogues/:id', (req, res) => dialogues.remove(req.params.id) ? res.json({ ok: true }) : res.status(404).json({ error: 'no such dialogue' }));

// QA runs (docs/plans/04-qa.md). A target's repo is a folder, or a repo name under reposRoot.
app.post('/api/qa', (req, res) => {
  const b = req.body || {};
  try {
    const targets = (Array.isArray(b.targets) ? b.targets : []).map((t: any) => {
      const raw = String(t?.repo || '').trim();
      const repo = raw && !fs.existsSync(raw) && fs.existsSync(path.join(config.reposRoot, raw)) ? path.join(config.reposRoot, raw) : raw;
      return { repo, head: t?.head ? String(t.head) : undefined, base: t?.base ? String(t.base) : undefined, pr: Number(t?.pr) || undefined,
        prTitle: t?.prTitle ? String(t.prTitle) : undefined, prBody: t?.prBody ? String(t.prBody) : undefined };
    });
    res.json(qa.start({ targets, jiraKey: b.jiraKey ? String(b.jiraKey) : undefined, ticketText: b.ticketText ? String(b.ticketText) : undefined, profile: b.profile, title: b.title, lenses: Array.isArray(b.lenses) ? b.lenses.map(String) : undefined }));
  } catch (err) { res.status(400).json({ error: errText(err) }); }
});
app.get('/api/qa', (_req, res) => res.json(qa.list()));
app.get('/api/qa/:id', (req, res) => { const d = qa.detail(req.params.id); d ? res.json(d) : res.status(404).json({ error: 'no such QA run' }); });
app.get('/api/qa/:id/report.md', (req, res) => { const md = qa.report(req.params.id); md != null ? res.type('text/markdown').send(md) : res.status(404).json({ error: 'no such QA run' }); });
app.get('/api/qa/:id/events', (req, res) => {
  const d = qa.detail(req.params.id); if (!d) return res.status(404).end();
  const s = sse(res);
  s.send(d, 'detail');
  const onEv = (id: string, ev: unknown) => { if (id === req.params.id) s.send(ev); };
  qa.on('run-event', onEv);
  req.on('close', () => { qa.off('run-event', onEv); s.stop(); });
});
for (const action of ['stop', 'resume'] as const) {
  app.post(`/api/qa/:id/${action}`, (req, res) => { try { res.json(qa[action](req.params.id)); } catch (err) { res.status(400).json({ error: errText(err) }); } });
}
app.delete('/api/qa/:id', (req, res) => { try { qa.remove(req.params.id); res.json({ ok: true }); } catch (err) { res.status(404).json({ error: errText(err) }); } });

// Board tasks: queued work that Fleet hands to a chat when a slot frees up. The chat reports back; the person approves or sends it back.
// With a ticket, the task is built from the Jira issue and `prompt` is only extra notes; the folder can come from jira.repos.
app.post('/api/tasks', async (req, res) => {
  const b = req.body || {};
  const dir = b.cwd ? String(b.cwd) : b.ticket ? '' : config.reposRoot;
  if (dir && !fs.existsSync(dir)) return res.status(400).json({ error: `cwd not found: ${dir}` });
  try {
    if (b.ticket) {
      const key = ticketKey(String(b.ticket));
      if (!key) return res.status(400).json({ error: `Not a ticket key or link: ${b.ticket}` });
      return res.json(await jira.taskFor(key, { cwd: dir || undefined, notes: String(b.prompt || ''), model: b.model, permissionMode: b.permissionMode, isolate: b.isolate !== false }));
    }
    res.json(tasks.add({ title: b.title, prompt: b.prompt, cwd: dir, model: b.model, permissionMode: b.permissionMode, isolate: b.isolate !== false }));
  } catch (err) { res.status(400).json({ error: errText(err) }); }
});
app.get('/api/jira/issue/:key', async (req, res) => {
  const key = ticketKey(req.params.key);
  if (!key) return res.status(400).json({ error: 'not a ticket key' });
  try { res.json(await jira.preview(key)); } catch (err) { res.status(400).json({ error: errText(err) }); }
});
app.post('/api/jira/poll', async (_req, res) => res.json(await jira.poll()));
app.get('/api/usage', async (req, res) => {
  const days = Math.min(3650, Math.max(0, Math.floor(Number(req.query.days)) || 0));
  try { res.json(await usageReport(config.claudeHome, days)); } catch (err) { res.status(500).json({ error: errText(err) }); }
});
// The Jira view: your tickets by status, moving them, and making new ones. Unlike the watcher, these write to Jira.
const jiraRoute = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response) => {
  try { res.json(await fn(req)); } catch (err) { res.status(400).json({ error: errText(err) }); }
};
const keyParam = (req: Request) => { const key = ticketKey(req.params.key); if (!key) throw new Error('not a ticket key'); return key; };
app.get('/api/jira/board', jiraRoute(req => jira.client.board(req.query.project ? String(req.query.project) : undefined)));
app.get('/api/jira/issue/:key/transitions', jiraRoute(req => jira.client.transitions(keyParam(req))));
app.post('/api/jira/issue/:key/transition', jiraRoute(async req => {
  await jira.client.transition(keyParam(req), { id: req.body?.id ? String(req.body.id) : undefined, to: req.body?.to ? String(req.body.to) : undefined });
  return { ok: true };
}));
app.get('/api/jira/create', jiraRoute(() => jira.client.createInfo()));
app.get('/api/jira/projects/:project/types', jiraRoute(req => jira.client.issueTypes(String(req.params.project))));
app.post('/api/jira/issues', jiraRoute(async req => {
  const b = req.body || {};
  if (!String(b.summary || '').trim()) throw new Error('A summary is required.');
  if (!b.project || !b.issueType) throw new Error('Pick a project and an issue type.');
  return jira.client.create({ project: String(b.project), issueType: String(b.issueType), summary: String(b.summary), description: String(b.description || ''), assignToMe: b.assignToMe !== false });
}));
app.post('/api/tasks/clear-done', (_req, res) => { tasks.clearDone(); res.json({ ok: true }); });
for (const action of ['approve', 'send-back', 'retry', 'start'] as const) {
  app.post(`/api/tasks/:id/${action}`, (req, res) => {
    try {
      const id = req.params.id;
      res.json(action === 'approve' ? tasks.approve(id) : action === 'send-back' ? tasks.sendBack(id, String(req.body?.text || '')) : action === 'retry' ? tasks.retry(id) : tasks.startNow(id));
    } catch (err) { res.status(400).json({ error: errText(err) }); }
  });
}
app.delete('/api/tasks/:id', (req, res) => { try { tasks.remove(req.params.id); res.json({ ok: true }); } catch (err) { res.status(404).json({ error: errText(err) }); } });

// SQL view: read-only queries over the Teleport tunnels. A run is a POST whose answer is an event stream (columns, row batches, done or error).
const sqlRoute = (fn: (req: Request) => Promise<unknown> | unknown) => async (req: Request, res: Response) => {
  try { res.json(await fn(req)); } catch (err) { res.status(400).json({ error: errText(err) }); }
};
const sqlName = (v: unknown) => { const s = String(v || ''); if (!/^[\w$.-]+$/.test(s)) throw new Error(`Not a name: ${s}`); return s; };
app.get('/api/sql/info', sqlRoute(() => sql.info()));
app.post('/api/sql/run', (req, res) => {
  const s = sse(res);
  let runId: string | null = null, finished = false;
  // Closing the tab or navigating away mid-run stops the query on the server too.
  res.on('close', () => { if (!finished && runId) sql.cancel(runId); s.stop(); });
  sql.run(req.body || {}, ev => { if (ev.t === 'start') runId = ev.id; s.send(ev); })
    .catch(err => s.send({ t: 'error', message: errText(err), code: null, offset: null, length: 0, line: null }))
    .finally(() => { finished = true; s.stop(); res.end(); });
});
app.delete('/api/sql/runs/:id', (req, res) => res.json({ ok: sql.cancel(String(req.params.id)) }));
// A tab's open transactions (dev only): read on load, and the Commit and Rollback buttons.
app.get('/api/sql/tx/:session', sqlRoute(req => sql.txState(sqlName(req.params.session))));
app.post('/api/sql/tx/:session/:alias/:action', sqlRoute(req => {
  const action = String(req.params.action);
  if (action !== 'commit' && action !== 'rollback') throw new Error('commit or rollback');
  return sql.txEnd(sqlName(req.params.session), sqlName(req.params.alias), action);
}));
// An export: the read run again up to sql.exportMaxRows and streamed out as CSV, never held in memory. Closing the download cancels the query.
app.post('/api/sql/export', (req, res) => {
  let runId: string | null = null, started = false, finished = false;
  const cell = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const name = String(req.body?.name || 'export').replace(/[^\w.-]+/g, '_').slice(0, 80) || 'export';
  res.on('close', () => { if (!finished && runId) sql.cancel(runId); });
  sql.exportRun(req.body?.req || {}, {
    start: id => { runId = id; },
    columns: cols => {
      if (started) return;
      started = true;
      res.status(200).set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.csv"`, 'X-Sql-Run': runId || '', 'Cache-Control': 'no-store' });
      // The byte order mark makes Excel read the file as UTF-8.
      res.write(`﻿${cols.map(c => cell(c.name)).join(',')}\r\n`);
    },
    rows: rows => { res.write(rows.map(r => `${r.map(cell).join(',')}\r\n`).join('')); },
  }).then(r => {
    finished = true;
    if (!started) return res.status(400).json({ error: r.error || 'The statement returned no result set to export.' });
    // An error after rows went out: end the download broken, so it is not taken for the whole result.
    if (r.error) res.destroy(new Error(r.error)); else res.end();
  }, err => { finished = true; if (!started) res.status(400).json({ error: errText(err) }); else res.destroy(); });
});
app.get('/api/sql/schema/:alias', sqlRoute(req => sql.schema(sqlName(req.params.alias), req.query.refresh === '1')));
app.get('/api/sql/schema/:alias/:db/:table/columns', sqlRoute(req => sql.tableColumns(sqlName(req.params.alias), sqlName(req.params.db), sqlName(req.params.table))));
app.get('/api/sql/schema/:alias/:db/columns', sqlRoute(req => sql.columns(sqlName(req.params.alias), sqlName(req.params.db))));
app.get('/api/sql/schema/:alias/:db/:table/meta', sqlRoute(req => sql.tableMeta(sqlName(req.params.alias), sqlName(req.params.db), sqlName(req.params.table))));
app.get('/api/sql/schema/:alias/:db/:table/referenced-by', sqlRoute(req => sql.referencedBy(sqlName(req.params.alias), sqlName(req.params.db), sqlName(req.params.table), req.query.all === '1')));
app.get('/api/sql/find-columns/:alias', sqlRoute(req => sql.findColumns(sqlName(req.params.alias), String(req.query.q || ''), req.query.db ? sqlName(req.query.db) : null)));
app.get('/api/sql/schema/:alias/:db/:table/indexes', sqlRoute(req => sql.indexes(sqlName(req.params.alias), sqlName(req.params.db), sqlName(req.params.table))));
// Per-connection logins, like DBeaver's. Passwords are written, never read back.
app.get('/api/sql/credentials', sqlRoute(() => sql.credentials()));
app.put('/api/sql/credentials/:alias', sqlRoute(req => { sql.setCredentials(sqlName(req.params.alias), { user: String(req.body?.user || ''), password: req.body?.password ? String(req.body.password) : undefined }); return sql.credentials(); }));
app.delete('/api/sql/credentials/:alias', sqlRoute(req => { sql.setCredentials(sqlName(req.params.alias), null); return sql.credentials(); }));
app.get('/api/sql/processes/:alias', sqlRoute(req => sql.processes(sqlName(req.params.alias))));
app.post('/api/sql/processes/:alias/:id/kill', sqlRoute(req => sql.killProcess(sqlName(req.params.alias), Number(req.params.id), req.body?.mode === 'connection' ? 'connection' : 'query')));
app.get('/api/sql/tabs', sqlRoute(() => sql.getTabs()));
app.put('/api/sql/tabs', sqlRoute(req => { sql.setTabs(req.body?.tabs); return { ok: true }; }));
app.get('/api/sql/history', sqlRoute(() => sql.getHistory()));
app.put('/api/sql/lookups/:name', sqlRoute(req => sql.saveLookup(String(req.params.name), req.body || {}, req.body?.rename ? String(req.body.rename) : undefined)));
app.delete('/api/sql/lookups/:name', sqlRoute(req => sql.deleteLookup(String(req.params.name))));
app.post('/api/sql/edit', sqlRoute(req => sql.applyEdit(sqlName(req.body?.alias), { op: req.body?.op === 'delete' ? 'delete' : 'update', db: sqlName(req.body?.db), table: sqlName(req.body?.table), pk: Array.isArray(req.body?.pk) ? req.body.pk.slice(0, 1000).filter((k: unknown) => k && typeof k === 'object') : req.body?.pk && typeof req.body.pk === 'object' ? req.body.pk : {}, set: req.body?.set && typeof req.body.set === 'object' ? req.body.set : undefined }, req.body?.dryRun !== false)));
app.get('/api/sql/saved', sqlRoute(req => { const all = saved.list(); const k = String(req.query.jira || '').toUpperCase(); return k ? all.filter(s => s.jira === k) : all; }));
app.put('/api/sql/saved/:id', sqlRoute(req => saved.save(String(req.params.id), req.body || {})));
app.delete('/api/sql/saved/:id', sqlRoute(req => saved.remove(String(req.params.id))));
app.get('/api/sql/snippets', sqlRoute(() => snippets.list()));
app.put('/api/sql/snippets/:name', sqlRoute(req => snippets.save(String(req.params.name), req.body || {}, req.body?.rename ? String(req.body.rename) : undefined)));
app.delete('/api/sql/snippets/:name', sqlRoute(req => snippets.remove(String(req.params.name))));
app.post('/api/sql/lookup', sqlRoute(req => sql.lookup(String(req.body?.name || ''), String(req.body?.value || ''))));

// Terminals: a shell per tab, attached over a WebSocket. REST creates and lists; the socket carries keystrokes and output.
app.get('/api/terminals', (_req, res) => res.json(terminals.list()));
app.post('/api/terminals', (req, res) => {
  const dir = String(req.body?.cwd || config.reposRoot);
  if (!fs.existsSync(dir)) return res.status(400).json({ error: `cwd not found: ${dir}` });
  try { res.json(terminals.open({ cwd: dir, cols: Number(req.body?.cols) || undefined, rows: Number(req.body?.rows) || undefined }).summary()); }
  catch (err) { res.status(500).json({ error: `could not start a shell: ${errText(err)}` }); }
});
// herdr: its client runs in a terminal here (one at a time); the socket API gives agent state and moves its focus.
app.post('/api/herdr/open', async (req, res) => {
  await herdr.refresh();
  const bin = herdr.binary;
  if (!bin) return res.status(400).json({ error: 'herdr is not installed (no herdr on PATH). See https://herdr.dev/' });
  const dir = String(req.body?.cwd || config.reposRoot);
  let t = terminals.findHerdr();
  if (!t) {
    try { t = terminals.open({ cwd: fs.existsSync(dir) ? dir : config.reposRoot, shell: bin, herdr: true, cols: Number(req.body?.cols) || undefined, rows: Number(req.body?.rows) || undefined }); }
    catch (err) { return res.status(500).json({ error: `could not start herdr: ${errText(err)}` }); }
  }
  let hop: { workspaceId: string; opened: boolean } | null = null, note: string | undefined;
  if (req.body?.cwd && fs.existsSync(dir)) {
    // A fresh client needs a moment to start the herdr server before its socket answers.
    for (let i = 0; i < 8 && !hop; i++) {
      try { hop = await herdr.hop(dir); } catch (err) { note = errText(err); await new Promise(r => setTimeout(r, 500)); }
    }
    if (hop) note = undefined;
  }
  res.json({ terminal: t.summary(), hop, note });
});
app.post('/api/herdr/focus', async (req, res) => {
  try { await herdr.focusAgent(String(req.body?.paneId || '')); res.json({ ok: true }); }
  catch (err) { res.status(502).json({ error: errText(err) }); }
});
app.delete('/api/terminals/:id', (req, res) => terminals.close(req.params.id) ? res.json({ ok: true }) : res.status(404).json({ error: 'no such terminal' }));

// Browsers do not apply same-origin rules to WebSockets, so any web page could otherwise open a shell here. Only Fleet's own pages may.
function originAllowed(req: IncomingMessage): boolean {
  const o = req.headers.origin;
  if (!o) return true; // not a browser
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(o);
}
function attachTerminal(ws: WebSocket, t: Terminal) {
  const send = (m: unknown) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };
  if (t.scrollback) send({ t: 'out', d: t.scrollback });
  if (t.exitCode != null) send({ t: 'exit', code: t.exitCode });
  const onData = (d: string) => send({ t: 'out', d });
  const onExit = (code: number) => send({ t: 'exit', code });
  t.on('data', onData); t.on('exit', onExit);
  ws.on('message', raw => {
    let m: any; try { m = JSON.parse(String(raw)); } catch { return; }
    if (m.t === 'in' && typeof m.d === 'string') t.write(m.d);
    else if (m.t === 'resize') t.resize(Number(m.cols), Number(m.rows));
    else if (m.t === 'title' && typeof m.title === 'string') t.setTitle(m.title);
  });
  ws.on('close', () => { t.off('data', onData); t.off('exit', onExit); });
}

// Built web app (vite build → dist/web). In dev, Vite serves the app and proxies /api here.
const webDist = path.join(root, 'dist', 'web');
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get(/^(?!\/api\/).*/, (_req: Request, res: Response) => res.sendFile(path.join(webDist, 'index.html')));
} else {
  app.get('/', (_req, res) => res.type('text').send(`claude-fleet API on :${config.port}. No built web app found; run "npm run build" or use "npm run dev" for the Vite dev server.`));
}

collector.start();
herdr.start();
chats.persistTo(path.join(stateDir, `chats-${config.port}.json`));
sql.persistTo(path.join(stateDir, `sql-${config.port}.json`));
dialogues.persistTo(path.join(stateDir, `dialogues-${config.port}.json`));
tasks.persistTo(path.join(stateDir, `tasks-${config.port}.json`));
prs.persistTo(path.join(stateDir, `pr-states-${config.port}.json`));
// prs.autoArchiveOnClose: a conversation whose branch's PR is merged or closed goes to Archived. Live chats are checked through the PR chip's polling;
// this sweep covers chats nobody is looking at and conversations active in the last week, every 5 minutes.
prs.on('closed', (cwd: string, pr: { number: number; state: string }) => {
  if (!config.prs.autoArchiveOnClose) return;
  for (const id of archivable(collector.snapshot.conversations, cwd)) {
    collector.archive(id, true);
    console.log(`archived conversation ${id}: PR #${pr.number} was ${pr.state.toLowerCase()} (${cwd})`);
  }
});
setInterval(() => {
  if (!config.prs.autoArchiveOnClose) return;
  const weekAgo = Date.now() - 7 * 86400000;
  const cwds = new Map<string, string>();
  for (const c of chats.list()) if (c.sessionId) cwds.set(normPath(c.cwd), c.cwd);
  for (const c of collector.snapshot.conversations) if (!c.archived && c.cwd && (c.lastModified || 0) > weekAgo) cwds.set(normPath(c.cwd), c.cwd);
  void mapLimit([...cwds.values()].filter(d => fs.existsSync(d)).slice(0, 40), 2, d => prs.get(d).catch(() => null));
}, 5 * 60000).unref();
const server = createServer(app);
const wss = new WebSocketServer({ noServer: true });
const lsp = new LspManager(stateDir);
server.on('upgrade', (req, socket, head) => {
  // The IDE's language servers: /api/ide/lsp?root=<folder>&kind=php|ts|python
  if ((req.url || '').startsWith('/api/ide/lsp?')) {
    const q = new URL(req.url!, 'http://x').searchParams;
    const kind = q.get('kind') as LspKind;
    let folder: string | null = null;
    try { folder = originAllowed(req) && ['php', 'ts', 'python'].includes(kind) ? ide.root(q.get('root') || '') : null; } catch {}
    if (!folder) { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, ws => lsp.attach(folder!, kind, ws));
    return;
  }
  const m = /^\/api\/terminals\/([a-z0-9]{4,16})\/ws$/i.exec(req.url || '');
  const t = m && originAllowed(req) ? terminals.get(m[1]) : null;
  if (!t) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, ws => attachTerminal(ws, t));
});
server.listen(config.port, '127.0.0.1', () => {
  console.log(`claude-fleet API on http://127.0.0.1:${config.port}  repos=${config.reposRoot}${fs.existsSync(webDist) ? '  web=dist/web' : '  web=none'}`);
  const reopened = chats.reopen();
  if (reopened) console.log(`reopened ${reopened} chat(s) from the previous run`);
  const kept = dialogues.reopen();
  if (kept) console.log(`restored ${kept} dialogue(s); live ones are paused until resumed`);
  const runs = qa.reopen();
  if (runs) console.log(`restored ${runs} QA run(s); unfinished ones wait for Resume`);
  const board = tasks.reopen();
  if (board) console.log(`restored ${board} task(s)`);
  jira.start();
  if (jira.status.jql) console.log(`watching Jira every ${config.jira.everyMinutes} min: ${jira.status.jql}`);
});
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { terminals.closeAll(); qa.saveAll(); lsp.stopAll(); process.exit(0); });
