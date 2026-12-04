import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import mysql from 'mysql2';
import type { SqlConfig } from './config.js';
import type { Teleport } from './teleport.js';
import type { SqlTx, SqlLookup, SqlProcess, SqlAlias, SqlColumn, SqlColumnHit, SqlColumnInfo, SqlFk, SqlReference, SqlTableMeta, SqlEvent, SqlHistoryEntry, SqlIndexInfo, SqlInfo, SqlKind, SqlRunRequest, SqlSchema, SqlTab, SqlValue } from '../shared/types.js';
import { buildEdit, type EditSpec } from './sqlEdit.js';
import { bindParams, classify, classifyWrite, countParams, errorOffset, limitable, paramNames, split, statementAt, withLimit } from '../shared/sqlClassify.js';

const SYSTEM_DBS = ['mysql', 'sys', 'performance_schema', 'information_schema'];
const BATCH = 200, FLUSH_MS = 80, HISTORY = 500;
const IDLE_MS = 5 * 60 * 1000, META_MS = 10 * 60 * 1000;
const serverIds = new WeakMap<object, number>();
// The same ids by connection alias, so the process list can mark Fleet's own connections.
const fleetIds = new Map<string, Set<number>>();

interface Run { id: string; alias: string; conn: object | null; cancelled: boolean; timedOut: boolean }
/** A tab's open transaction: the connection is kept out of the pool until COMMIT, ROLLBACK, the idle limit, or the tab goes away. */
interface Tx { key: string; session: string; alias: string; conn: mysql.PoolConnection; startedAt: number; lastAt: number; statements: number; timer: NodeJS.Timeout | null }
// An open transaction holds row locks that make COR3, the parsers and everyone else on dev wait, so an idle one is rolled back.
const TX_IDLE_MS = 15 * 60 * 1000, TX_PER_ALIAS = 2;
interface SchemaCache extends SqlSchema { columns: Record<string, Record<string, SqlColumnInfo[]>>; indexes: Record<string, SqlIndexInfo[]> }
type Emit = (ev: SqlEvent) => void;

/** Read-only SQL over the Teleport tunnels. One pool per alias; credentials come from the configured .env each time a pool opens and are kept nowhere else.
 *  Every connection is READ ONLY with a statement time cap, and every statement passes the classifier first: either alone has gaps. */
export class SqlManager {
  private pools = new Map<string, mysql.Pool>();
  private runs = new Map<string, Run>();
  private txs = new Map<string, Tx>();
  // Why a transaction ended while nobody was running anything (the idle limit), kept until the tab asks.
  private txNotes = new Map<string, string>();
  private schemas = new Map<string, SchemaCache>();
  // One table's columns, for completion, by alias/db.table; dropped with the schema on Refresh.
  private tableCols = new Map<string, SqlColumnInfo[]>();
  // Table facts and who points at a table: they change slowly, so they are kept in memory for ten minutes.
  private metas = new Map<string, { at: number; v: SqlTableMeta }>();
  private refs = new Map<string, { at: number; v: SqlReference[] }>();
  private tabs: SqlTab[] = []; private history: SqlHistoryEntry[] = [];
  private persistFile: string | null = null; private saveTimer: NodeJS.Timeout | null = null;

  constructor(public cfg: SqlConfig, private teleport: Teleport, private stateDir: string) {}

  /** Offered connections: the configured aliases that are tunnels, in config order. A prod tunnel is offered only when it points at a reader. */
  aliases(): SqlAlias[] {
    const tunnels = this.teleport.cfg.tunnels || [];
    return this.cfg.aliases.map(a => tunnels.find(t => t.alias === a)).filter((t): t is NonNullable<typeof t> => !!t && (!t.prod || /reader/i.test(t.db)))
      .map(t => ({ alias: t.alias, port: t.port, prod: !!t.prod, label: `${t.alias} · ${t.port}` }));
  }
  info(): SqlInfo {
    const aliases = this.aliases();
    let error: string | null = null;
    if (!aliases.length) error = 'No tunnels to offer. The SQL view uses the Teleport tunnels named in sql.aliases (main-dev, data-dev, main-prd-reader, data-prd-reader by default).';
    const defaultAlias = aliases.find(a => a.alias === this.cfg.defaultAlias)?.alias || aliases[0]?.alias || '';
    return { aliases, defaultAlias, autoLimit: this.cfg.autoLimit, maxRows: this.cfg.maxRows, lookups: this.lookups(), error, fkGuesses: this.cfg.fkGuesses, exportMaxRows: this.cfg.exportMaxRows, timeoutMs: this.cfg.timeoutMs };
  }
  private alias(name: string): SqlAlias {
    const a = this.aliases().find(x => x.alias === name);
    if (!a) throw new Error(`${name} is not a connection the SQL view offers.`);
    return a;
  }

  // Credentials: what was entered for the connection in the SQL view first (sql.credentialsFile, outside every repo),
  // then sql.credentials in fleet.config.json, then the .env in sql.envFile. Passwords go to the database and nowhere else; the browser only learns whether one is saved.
  private saved(): Record<string, { user: string; password: string }> {
    try { const j = JSON.parse(fs.readFileSync(this.cfg.credentialsFile, 'utf8')); return j && typeof j === 'object' ? j : {}; } catch { return {}; }
  }
  private envCreds(alias: string): { user: string; password: string } | null {
    if (!fs.existsSync(this.cfg.envFile)) return null;
    const env: Record<string, string> = {};
    for (const line of fs.readFileSync(this.cfg.envFile, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
      if (m) env[m[1]] = m[2].trim().replace(/^(["'])(.*)\1$/, '$2');
    }
    // data-* tunnels are the data cluster, everything else the main one.
    const pre = alias.startsWith('data') && env.DB_DATA_USERNAME ? 'DB_DATA' : 'DB_MAIN';
    const user = env[`${pre}_USERNAME`] || env.DB_USERNAME || '';
    return user ? { user, password: env[`${pre}_PASSWORD`] || env.DB_PASSWORD || '' } : null;
  }
  private creds(alias: string) {
    const c = this.saved()[alias] || this.cfg.credentials[alias] || this.envCreds(alias);
    if (!c) throw new Error(`No username for ${alias}. Click the key next to the connection to enter one.`);
    return { user: c.user, password: c.password };
  }
  credentials() {
    const saved = this.saved();
    return this.aliases().map(a => {
      const s = saved[a.alias], cf = s ? null : this.cfg.credentials[a.alias], e = s || cf ? null : this.envCreds(a.alias);
      const c = s || cf || e;
      return { alias: a.alias, user: c?.user || '', hasPassword: !!c?.password, source: s ? 'saved' as const : cf ? 'config' as const : e ? 'env' as const : 'none' as const };
    });
  }
  /** Saves a username and, when given, a new password for one connection; an empty password keeps the saved one. `null` forgets the entry. */
  setCredentials(alias: string, v: { user: string; password?: string } | null) {
    this.alias(alias);
    const all = this.saved();
    if (v) {
      const user = String(v.user || '').trim();
      if (!user) throw new Error('Enter a username.');
      all[alias] = { user, password: v.password ? String(v.password) : all[alias]?.password || '' };
    } else delete all[alias];
    fs.mkdirSync(path.dirname(this.cfg.credentialsFile), { recursive: true });
    fs.writeFileSync(this.cfg.credentialsFile, JSON.stringify(all, null, 2), { mode: 0o600 });
    // Open connections still use the old login.
    this.dropPool(alias);
  }
  private connOpts(a: SqlAlias): mysql.ConnectionOptions {
    return { host: '127.0.0.1', port: a.port, ...this.creds(a.alias), charset: 'utf8mb4', connectTimeout: 10000, dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, multipleStatements: false,
      // JSON columns as their text, binary as bytes; everything else as mysql2 reads it with the options above.
      typeCast: (field: any, next: () => unknown) => field.type === 'JSON' ? field.string('utf8') : next() };
  }
  private pool(a: SqlAlias): mysql.Pool {
    let p = this.pools.get(a.alias);
    if (p) return p;
    p = mysql.createPool({ ...this.connOpts(a), connectionLimit: 4, maxIdle: 0, idleTimeout: IDLE_MS, waitForConnections: true, queueLimit: 20 });
    const capSec = Math.ceil(this.cfg.timeoutMs / 1000);
    p.on('connection', conn => {
      // Prod is read-only at the session too; dev connections may write.
      if (a.prod) conn.query('SET SESSION TRANSACTION READ ONLY');
      conn.query(`SET SESSION max_execution_time = ${this.cfg.timeoutMs}`);
      conn.query(`SET SESSION wait_timeout = ${Math.max(capSec * 3, 600)}`);
      // Teleport's proxy answers the handshake itself, so conn.threadId is its id, not the server's; KILL QUERY needs the server's.
      conn.query('SELECT CONNECTION_ID() AS id', (err: any, rows: any) => { if (err) return; const id = Number(rows[0].id); serverIds.set(conn, id); if (!fleetIds.has(a.alias)) fleetIds.set(a.alias, new Set()); fleetIds.get(a.alias)!.add(id); });
    });
    this.pools.set(a.alias, p);
    return p;
  }
  private dropPool(alias: string) { const p = this.pools.get(alias); this.pools.delete(alias); p?.end(() => {}); }

  private getConn(a: SqlAlias): Promise<mysql.PoolConnection> {
    return new Promise((res, rej) => this.pool(a).getConnection((err, c) => err ? rej(err) : res(c)));
  }

  /** Runs `fn` with a connection; when the tunnel is down, restarts it through Teleport once and tries again. */
  private async withConn<T>(a: SqlAlias, fn: (c: mysql.PoolConnection) => Promise<T>, onRetry?: (text: string) => void): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      let conn: mysql.PoolConnection | null = null;
      try {
        conn = await this.getConn(a);
        return await fn(conn);
      } catch (err: any) {
        if (attempt > 0 || !tunnelError(err) || err.rowsSent) throw err;
        conn?.destroy(); conn = null;
        this.dropPool(a.alias);
        onRetry?.(`${a.alias} did not answer (${err.code || err.message}). Restarting the tunnel and trying once more…`);
        try { await this.teleport.start(a.alias); }
        catch (e: any) { throw Object.assign(new Error(`${a.alias} is down and the tunnel would not start: ${e.message || e}`), { code: 'TUNNEL' }); }
      } finally { conn?.release(); }
    }
  }

  private queryAll<T = any>(a: SqlAlias, sql: string, params: unknown[] = []): Promise<T[]> {
    return this.withConn(a, c => new Promise((res, rej) => c.query(sql, params, (err, rows) => err ? rej(err) : res(rows as T[]))));
  }

  /** Picks the statement (selection, or the one under the cursor), checks it, limits it, runs it, and streams what comes back.
   *  Prod connections, and any run with `readOnly` (the fleet_sql tool), take reads only; dev connections take any one statement,
   *  and the risky ones (UPDATE or DELETE with no WHERE, TRUNCATE, DROP) only with `confirm`. */
  async run(req: SqlRunRequest, emit: Emit, opts: { maxRows?: number; readOnly?: boolean } = {}): Promise<void> {
    const t0 = Date.now();
    const text = String(req.text || '');
    let stmtText = '', offset = 0;
    const entry: SqlHistoryEntry = { at: t0, alias: req.alias, db: req.db || null, sql: '', rows: null, ms: null, error: null };
    const fail = (message: string, extra: Partial<Extract<SqlEvent, { t: 'error' }>> = {}) => {
      emit({ t: 'error', message, code: null, offset: null, length: 0, line: null, ...extra });
      if (entry.sql) { entry.error = message; entry.ms = Date.now() - t0; this.addHistory(entry); }
    };
    let a: SqlAlias;
    try { a = this.alias(req.alias); } catch (err: any) { return fail(err.message); }
    if (req.selection && req.selection.to > req.selection.from) {
      const body = text.slice(req.selection.from, req.selection.to);
      const all = split(body, { blankLines: false });
      if (all.length !== 1) return fail(all.length ? 'The selection has more than one statement. Select one, or put the cursor in it.' : 'The selection has no statement in it.');
      stmtText = all[0].text; offset = req.selection.from + all[0].start;
    } else {
      const s = statementAt(text, Number(req.cursor) || 0);
      if (!s) return fail('Nothing to run.');
      stmtText = s.text; offset = s.start;
    }
    entry.sql = stmtText;
    const writable = !a.prod && !opts.readOnly;
    const check = (sql: string) => writable ? classifyWrite(sql) : { ...classify(sql), write: false, danger: null };
    // Transaction control on prod (or from fleet_sql) gets a plain answer rather than "START is not a read".
    if (!writable && classifyWrite(stmtText).tx) return fail(a.prod
      ? `${a.alias} is a production reader: it is read-only, so there is nothing to commit. Transactions are for dev connections.`
      : 'Transactions are not available here: this run is read-only.');
    // The statement as written is checked, then again with the values in: each value is one escaped literal, so the two agree.
    let c = check(stmtText);
    if (!c.ok) return fail(c.reason || 'Not a read.');
    const bound = paramNames(stmtText).length > 0;
    if (bound) {
      const b = bindParams(stmtText, req.params || {}, v => mysql.escape(v));
      if (b.missing.length) return fail(`This statement needs a value for ${b.missing.map(n => n.startsWith('?') ? `? number ${n.slice(1)}` : `:${n}`).join(', ')}.`, { code: 'PARAMS' });
      if (b.error) return fail(b.error);
      stmtText = b.text; entry.sql = stmtText;
      c = check(stmtText);
      if (!c.ok) return fail(c.reason || 'Not a read.');
    }
    // A transaction belongs to the tab (session) and the connection; prod and read-only runs never get one.
    const key = writable && req.session ? `${String(req.session).slice(0, 64)}|${a.alias}` : null;
    const held = key ? this.txs.get(key) : undefined;
    if (c.tx) {
      if (!key) return fail('Transactions need a SQL tab on a dev connection.');
      if (c.tx === 'begin' && held) return fail('A transaction is already open in this tab. COMMIT or ROLLBACK it first.');
      if (c.tx !== 'begin' && !held) return fail(`There is no open transaction in this tab: every statement here committed as it ran.${c.tx === 'savepoint' ? ' Start one with START TRANSACTION first.' : ''}`);
      if (c.tx === 'begin' && [...this.txs.values()].filter(t => t.alias === a.alias).length >= TX_PER_ALIAS)
        return fail(`${a.alias} already has ${TX_PER_ALIAS} open transactions in other tabs. Commit or roll one back first.`);
    }
    const danger = held && c.implicitCommit
      ? `${c.kind} commits your open transaction first (MySQL does that before DDL), so what you ran before it can no longer be rolled back.${c.danger ? ` ${c.danger}` : ''}`
      : c.danger;
    // Asked once, answered in the browser: the same request again with confirm set.
    if (danger && !req.confirm) return emit({ t: 'error', message: danger, code: 'CONFIRM', offset: null, length: 0, line: null });
    const db = req.db ? String(req.db) : null;
    if (db && !/^[\w$]+$/.test(db)) return fail(`Not a database name: ${db}`);

    const maxRows = opts.maxRows || this.cfg.maxRows;
    const appended = limitable(stmtText);
    const limit = req.limit === 'max' ? maxRows : Math.min(this.cfg.autoLimit, maxRows);
    const exec = appended ? withLimit(stmtText, limit) : stmtText;
    const run: Run = { id: randomUUID().slice(0, 8), alias: a.alias, conn: null, cancelled: false, timedOut: false };
    this.runs.set(run.id, run);
    emit({ t: 'start', id: run.id, statement: stmtText, offset });

    let rowCount = 0, truncated = false, affected: number | null = null;
    // A new transaction's connection, taken from the pool and kept once START TRANSACTION has run on it.
    let fresh: mysql.PoolConnection | null = null;
    const timer = setTimeout(() => { run.timedOut = true; this.kill(a, run); }, this.cfg.timeoutMs + 2000);
    try {
      const execOn = (conn: mysql.PoolConnection) => new Promise<void>((resolve, reject) => {
        run.conn = conn;
        if (run.cancelled) return reject(Object.assign(new Error('Cancelled.'), { code: 'CANCELLED' }));
        const go = () => {
          let buf: SqlValue[][] = [], sent = false, failed = false, fields: mysql.FieldPacket[] | null = null;
          const flush = () => { if (buf.length) { emit({ t: 'rows', rows: buf }); buf = []; sent = true; } };
          const tick = setInterval(flush, FLUSH_MS);
          const q = conn.query({ sql: exec, rowsAsArray: true });
          // A write fires 'fields' too, with nothing in it.
          q.on('fields', (f: mysql.FieldPacket[] | undefined) => { if (!f) return; fields = f; emit({ t: 'columns', columns: f.map(column) }); });
          q.on('result', (row: any) => {
            if (!Array.isArray(row)) { if (row && typeof row.affectedRows === 'number') affected = (affected || 0) + row.affectedRows; return; }
            if (rowCount >= maxRows) { if (!truncated) { truncated = true; this.kill(a, run, true); } return; }
            rowCount++;
            buf.push(row.map(cell));
            if (buf.length >= BATCH) flush();
          });
          q.on('error', (err: any) => { failed = true; clearInterval(tick); flush(); err.rowsSent = sent || rowCount > 0 || c.write; reject(err); });
          q.on('end', () => { if (failed) return; clearInterval(tick); flush(); if (!fields) emit({ t: 'columns', columns: [] }); resolve(); });
        };
        if (db) conn.query(`USE \`${db}\``, err => err ? reject(err) : go()); else go();
      });
      if (held) await execOn(held.conn);
      else if (c.tx === 'begin') { fresh = await this.getConn(a); await execOn(fresh); }
      else await this.withConn(a, execOn, text => emit({ t: 'notice', text }));
      // A killed SLEEP or a query stopped between rows can still end cleanly; it was stopped all the same.
      if (run.cancelled || run.timedOut) throw Object.assign(new Error('Cancelled.'), { code: 'CANCELLED' });
      // What the statement did to the tab's transaction.
      if (fresh && key) { this.openTx(key, String(req.session), a.alias, fresh); fresh = null; emit({ t: 'tx', tx: this.txView(key) }); }
      else if (held) {
        if (c.tx === 'commit' || c.tx === 'rollback') { this.endTx(held.key, null, 'release'); emit({ t: 'tx', tx: null, note: c.tx === 'commit' ? 'Committed.' : 'Rolled back.' }); }
        else if (c.implicitCommit) { this.endTx(held.key, null, 'release'); emit({ t: 'tx', tx: null, note: `${c.kind} committed the transaction: MySQL commits before DDL. What ran after it commits as it runs again.` }); }
        else { held.statements++; this.touchTx(held); emit({ t: 'tx', tx: this.txView(held.key) }); }
      }
      const ms = Date.now() - t0;
      emit({ t: 'done', ms, rowCount, truncated, autoLimited: appended && req.limit !== 'max' && rowCount >= limit, affected });
      entry.rows = affected ?? rowCount; entry.ms = ms; this.addHistory(entry);
    } catch (err: any) {
      // START TRANSACTION itself failed: the connection goes back unused.
      if (fresh) { fresh.release(); fresh = null; }
      if (held) {
        // A failed statement leaves the transaction open, as in MySQL, except when the connection is gone or InnoDB rolled it back (deadlock).
        const deadlock = Number(err.errno) === 1213, gone = !!err.fatal || tunnelError(err);
        if (deadlock || gone) {
          this.endTx(held.key, null, gone ? 'destroy' : 'release');
          emit({ t: 'tx', tx: null, note: deadlock ? 'MySQL rolled the whole transaction back: it was chosen as the victim of a deadlock.' : 'The connection dropped, so the server rolled the transaction back.' });
        } else { this.touchTx(held); emit({ t: 'tx', tx: this.txView(held.key) }); }
      }
      // Hitting the row cap kills the query on purpose; what was read is the result.
      if (truncated && /interrupted/i.test(String(err.message))) {
        const ms = Date.now() - t0;
        emit({ t: 'done', ms, rowCount, truncated: true, autoLimited: false, affected: null });
        entry.rows = rowCount; entry.ms = ms; this.addHistory(entry);
      } else {
        const msg = run.timedOut ? `Stopped after ${Math.round(this.cfg.timeoutMs / 1000)} s (the SQL view's time limit).`
          : run.cancelled ? 'Cancelled.' : explain(String(err.sqlMessage || err.message || err), a);
        const pos = errorOffset(exec, msg);
        // With values bound, positions in the statement that ran no longer match the editor's text.
        const inStmt = !bound && pos.offset != null && pos.offset < stmtText.length;
        fail(msg, { code: err.code || null, line: pos.line, offset: inStmt ? offset + pos.offset! : null, length: inStmt ? pos.length : 0 });
      }
    } finally {
      clearTimeout(timer);
      this.runs.delete(run.id);
    }
  }

  /** Who is connected and what they run, like DBeaver's Session Manager: the server's process list with each open transaction's age.
   *  The connection reading the list leaves itself out. Without the rights to read INNODB_TRX, the plain list. */
  async processes(alias: string): Promise<SqlProcess[]> {
    const a = this.alias(alias);
    let rows: any[];
    try {
      rows = await this.queryAll(a, `SELECT p.ID AS id, p.USER AS user, p.HOST AS host, p.DB AS db, p.COMMAND AS command, p.TIME AS time, p.STATE AS state, p.INFO AS info,
        t.trx_started AS trxStarted, t.trx_rows_locked AS rowsLocked, t.trx_rows_modified AS rowsModified
        FROM information_schema.PROCESSLIST p LEFT JOIN information_schema.INNODB_TRX t ON t.trx_mysql_thread_id = p.ID
        WHERE p.ID <> CONNECTION_ID() ORDER BY p.TIME DESC`);
    } catch {
      rows = (await this.queryAll(a, 'SHOW FULL PROCESSLIST')).map((r: any) => ({ id: r.Id, user: r.User, host: r.Host, db: r.db, command: r.Command, time: r.Time, state: r.State, info: r.Info }));
    }
    const mine = fleetIds.get(a.alias) || new Set<number>();
    return rows.map(r => ({ id: Number(r.id), user: String(r.user ?? ''), host: String(r.host ?? ''), db: r.db ?? null, command: String(r.command ?? ''), time: Number(r.time) || 0,
      state: r.state || null, info: r.info == null ? null : String(r.info), trxStarted: r.trxStarted ?? null,
      rowsLocked: r.rowsLocked == null ? null : Number(r.rowsLocked), rowsModified: r.rowsModified == null ? null : Number(r.rowsModified), fleet: mine.has(Number(r.id)) }));
  }
  /** KILL QUERY (stop the statement, keep the connection) or KILL (end the connection). RDS refuses a plain KILL of another user's thread
   *  unless the login may; then its own procedures, mysql.rds_kill_query and mysql.rds_kill, are tried. Each kill goes into history. */
  async killProcess(alias: string, id: number, mode: 'query' | 'connection'): Promise<{ ok: true; via: string }> {
    const a = this.alias(alias);
    if (!Number.isInteger(id) || id <= 0) throw new Error('Not a process id.');
    const plain = mode === 'query' ? `KILL QUERY ${id}` : `KILL ${id}`;
    const rds = mode === 'query' ? `CALL mysql.rds_kill_query(${id})` : `CALL mysql.rds_kill(${id})`;
    const log = (sql: string, error: string | null) => this.addHistory({ at: Date.now(), alias: a.alias, db: null, sql, rows: null, ms: null, error });
    try { await this.queryAll(a, plain); log(plain, null); return { ok: true, via: plain }; }
    catch (err: any) {
      if (!/denied|not owner|1095/i.test(`${err.code} ${err.errno} ${err.message}`)) { log(plain, err.message); throw err; }
      try { await this.queryAll(a, rds); log(rds, null); return { ok: true, via: rds }; }
      catch (e: any) { log(rds, e.message); throw new Error(`${err.message} (and ${rds}: ${e.message})`); }
    }
  }

  // Transactions per tab (dev only). The connection that ran START TRANSACTION stays out of the pool, and every later run from that tab
  // on that connection alias uses it, until COMMIT or ROLLBACK, a statement that commits implicitly, the idle limit, or the tab closing.
  private openTx(key: string, session: string, alias: string, conn: mysql.PoolConnection) {
    const tx: Tx = { key, session, alias, conn, startedAt: Date.now(), lastAt: Date.now(), statements: 0, timer: null };
    this.txs.set(key, tx);
    this.touchTx(tx);
  }
  private touchTx(tx: Tx) {
    tx.lastAt = Date.now();
    if (tx.timer) clearTimeout(tx.timer);
    tx.timer = setTimeout(() => {
      if (this.txs.get(tx.key) !== tx) return;
      this.txNotes.set(tx.key, `Rolled back after ${Math.round(TX_IDLE_MS / 60000)} minutes without a statement: an open transaction holds locks that make everyone else on ${tx.alias} wait.`);
      this.addHistory({ at: Date.now(), alias: tx.alias, db: null, sql: 'ROLLBACK -- idle limit', rows: null, ms: null, error: null });
      this.endTx(tx.key, 'ROLLBACK', 'release');
    }, TX_IDLE_MS);
  }
  private txView(key: string): SqlTx | null {
    const t = this.txs.get(key);
    return t ? { session: t.session, alias: t.alias, startedAt: t.startedAt, lastAt: t.lastAt, statements: t.statements, idleMs: TX_IDLE_MS } : null;
  }
  /** Ends a tab's transaction: runs COMMIT or ROLLBACK first when asked (the statement may have run already), then returns the connection,
   *  or destroys it when it is broken. Resolves once the connection is back. */
  private endTx(key: string, statement: 'COMMIT' | 'ROLLBACK' | null, then: 'release' | 'destroy'): Promise<void> {
    const t = this.txs.get(key);
    if (!t) return Promise.resolve();
    this.txs.delete(key);
    if (t.timer) clearTimeout(t.timer);
    return new Promise((resolve, reject) => {
      const finish = (err?: Error | null) => {
        // A ROLLBACK that failed leaves the connection in doubt: closing it makes the server roll back.
        if (then === 'destroy' || (err && statement)) t.conn.destroy(); else t.conn.release();
        err ? reject(err) : resolve();
      };
      if (statement && then === 'release') t.conn.query(statement, err => finish(err)); else finish();
    });
  }
  /** The open transactions of one tab, and why one ended on its own since the tab last asked. */
  txState(session: string): { txs: SqlTx[]; notes: string[] } {
    const txs = [...this.txs.values()].filter(t => t.session === session).map(t => this.txView(t.key)!);
    const notes: string[] = [];
    for (const [k, n] of this.txNotes) if (k.startsWith(`${session}|`)) { notes.push(n); this.txNotes.delete(k); }
    return { txs, notes };
  }
  /** The Commit and Rollback buttons, and closing a tab or switching its connection (rollback). Recorded in history like a typed COMMIT. */
  async txEnd(session: string, alias: string, action: 'commit' | 'rollback'): Promise<{ ok: true; note: string }> {
    const key = `${session.slice(0, 64)}|${alias}`;
    const t = this.txs.get(key);
    if (!t) return { ok: true, note: 'No open transaction.' };
    const sql = action === 'commit' ? 'COMMIT' : 'ROLLBACK';
    const t0 = Date.now();
    try { await this.endTx(key, sql, 'release'); }
    catch (err: any) {
      this.addHistory({ at: t0, alias, db: null, sql, rows: null, ms: Date.now() - t0, error: err.message });
      throw new Error(`${sql} failed: ${err.message}.${action === 'commit' ? ' The connection was closed, so the server rolled the transaction back.' : ''}`);
    }
    this.addHistory({ at: t0, alias, db: null, sql, rows: null, ms: Date.now() - t0, error: null });
    return { ok: true, note: action === 'commit' ? 'Committed.' : 'Rolled back.' };
  }

  cancel(id: string): boolean {
    const run = this.runs.get(id);
    if (!run) return false;
    run.cancelled = true;
    this.kill(this.alias(run.alias), run);
    return true;
  }
  /** KILL QUERY from a second connection: the running one is busy. */
  private kill(a: SqlAlias, run: Run, quiet = false) {
    // Read now, not at checkout: on a new connection the id query is still in flight when the run starts.
    const id = run.conn ? serverIds.get(run.conn) : undefined;
    if (id == null) { if (run.conn && !quiet) console.error(`sql: no server connection id for a run on ${a.alias}; cannot cancel it`); return; }
    const c = mysql.createConnection(this.connOpts(a));
    c.query(`KILL QUERY ${Number(id)}`, err => { if (err && !quiet) console.error(`sql: KILL QUERY on ${a.alias} failed: ${err.message}`); c.end(() => {}); });
    c.on('error', () => {});
  }

  /** Changes one row on a dev connection. The statement is built here from the table's primary key (information_schema) and the values;
   *  nothing the browser wrote is run. `dryRun` returns the statement for the preview. On prod only the dry run is allowed: the statement comes
   *  back marked `readOnly` so the change can be handed to someone with write access, and a real run is refused before anything else.
   *  A real run first counts the rows the keys match (exactly one each), then goes through run(): the dev classifier, auto-commit, history. */
  async applyEdit(alias: string, e: EditSpec, dryRun: boolean): Promise<{ sql: string; rows: number; matches: number | null; affected: number | null; readOnly: boolean }> {
    const a = this.alias(alias);
    if (a.prod && !dryRun) throw new Error(`${a.alias} is a production reader: it is read-only, and rows cannot be edited there.`);
    const meta = await this.tableMeta(a.alias, e.db, e.table);
    if (meta.type === 'view') throw new Error(`${e.table} is a view; edit the table behind it.`);
    const cols = await this.tableColumns(a.alias, meta.db, meta.table);
    const { sql, countSql, rows } = buildEdit({ ...e, db: meta.db, table: meta.table }, cols.map(c => c.name), meta.pk);
    const [row] = await this.queryAll<{ n: number | string }>(a, countSql);
    const matches = Number(row?.n);
    if (dryRun) return { sql, rows, matches, affected: null, readOnly: a.prod };
    if (matches !== rows) throw new Error(matches === 0 ? `No row has ${rows === 1 ? 'that key' : 'those keys'} any more. Run the query again.`
      : `${rows === 1 ? 'That key matches' : `Those ${rows} keys match`} ${matches} rows, not ${rows}. Nothing was changed.`);
    let affected: number | null = null, error: string | null = null;
    await this.run({ alias: a.alias, text: sql, cursor: 0, confirm: false }, ev => {
      if (ev.t === 'done') affected = ev.affected; else if (ev.t === 'error') error = ev.message;
    });
    if (error) throw new Error(error);
    return { sql, rows, matches, affected, readOnly: false };
  }

  /** A read run again for an export: up to sql.exportMaxRows rows, read-only even on dev, through run() like any statement (classifier, READ ONLY
   *  session on prod, time cap, cancel). `out` gets the columns once and then the rows as they arrive; nothing is kept in memory. */
  async exportRun(req: SqlRunRequest, out: { start: (id: string) => void; columns: (c: SqlColumn[]) => void; rows: (r: SqlValue[][]) => void }): Promise<{ rows: number; truncated: boolean; error: string | null }> {
    const res = { rows: 0, truncated: false, error: null as string | null };
    await this.run({ ...req, limit: 'max', confirm: false }, ev => {
      if (ev.t === 'start') out.start(ev.id);
      else if (ev.t === 'columns') out.columns(ev.columns);
      else if (ev.t === 'rows') { res.rows += ev.rows.length; out.rows(ev.rows); }
      else if (ev.t === 'done') res.truncated = ev.truncated;
      else if (ev.t === 'error') res.error = ev.message;
    }, { maxRows: this.cfg.exportMaxRows, readOnly: true });
    return res;
  }

  /** A whole result at once, for the fleet_sql tool. */
  async collect(alias: string, sql: string, maxRows: number) {
    const out = { statement: '', columns: [] as SqlColumn[], rows: [] as SqlValue[][], error: null as string | null, ms: 0, truncated: false, autoLimited: false };
    await this.run({ alias, text: sql, cursor: 0, limit: 'auto' }, ev => {
      if (ev.t === 'start') out.statement = ev.statement;
      else if (ev.t === 'columns') out.columns = ev.columns;
      else if (ev.t === 'rows') out.rows.push(...ev.rows);
      else if (ev.t === 'done') { out.ms = ev.ms; out.truncated = ev.truncated; out.autoLimited = ev.autoLimited; }
      else if (ev.t === 'error') out.error = ev.message;
    }, { maxRows, readOnly: true });
    return out;
  }

  // Schema: databases and tables in one query; columns per database and indexes per table when first asked for.
  // Kept on disk per alias, and thrown away when the tunnel points at another cluster (the dev clone is rebuilt nightly).
  private cacheFile(alias: string) { return path.join(this.stateDir, `sql-schema-${alias.replace(/[^\w.-]/g, '_')}.json`); }
  private async target(alias: string): Promise<string | null> {
    try { return (await this.teleport.status()).tunnels.find(t => t.alias === alias)?.target || null; } catch { return null; }
  }
  private async cached(alias: string, refresh = false): Promise<SchemaCache> {
    const a = this.alias(alias);
    const target = await this.target(alias);
    let c = this.schemas.get(alias);
    if (!c) { try { c = JSON.parse(fs.readFileSync(this.cacheFile(alias), 'utf8')); } catch {} }
    if (c && !refresh && (!target || !c.target || c.target === target)) { this.schemas.set(alias, c); return c; }
    for (const m of [this.tableCols, this.metas, this.refs]) for (const k of [...m.keys()]) if (k.startsWith(`${alias.toLowerCase()}/`)) m.delete(k);
    const rows = await this.queryAll<{ TABLE_SCHEMA: string; TABLE_NAME: string; TABLE_TYPE: string; TABLE_ROWS: number | null }>(a,
      `SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE, TABLE_ROWS FROM information_schema.TABLES WHERE TABLE_SCHEMA NOT IN (${SYSTEM_DBS.map(() => '?').join(',')}) ORDER BY TABLE_SCHEMA, TABLE_NAME`, SYSTEM_DBS);
    const dbs = new Map<string, SqlSchema['databases'][number]>();
    for (const r of rows) {
      if (!dbs.has(r.TABLE_SCHEMA)) dbs.set(r.TABLE_SCHEMA, { name: r.TABLE_SCHEMA, tables: [] });
      dbs.get(r.TABLE_SCHEMA)!.tables.push({ name: r.TABLE_NAME, type: r.TABLE_TYPE === 'VIEW' ? 'view' : 'table', rows: r.TABLE_ROWS == null ? null : Number(r.TABLE_ROWS) });
    }
    c = { alias, target, at: Date.now(), databases: [...dbs.values()], columns: {}, indexes: {} };
    this.schemas.set(alias, c); this.saveCache(c);
    return c;
  }
  private saveCache(c: SchemaCache) { try { fs.writeFileSync(this.cacheFile(c.alias), JSON.stringify(c)); } catch {} }

  async schema(alias: string, refresh = false): Promise<SqlSchema> {
    const c = await this.cached(alias, refresh);
    return { alias: c.alias, target: c.target, at: c.at, databases: c.databases };
  }
  /** One table's columns, for completion: a few rows from information_schema, where a whole database (cb911_imports: 874 tables, 3 MB) takes seconds. */
  async tableColumns(alias: string, db: string, table: string): Promise<SqlColumnInfo[]> {
    // Memory only, no schema-cache lookup: that asks Teleport which cluster the tunnel points at, which is most of the wait.
    const c = this.schemas.get(alias);
    const whole = c?.columns[db] && Object.entries(c.columns[db]).find(([t]) => t.toLowerCase() === table.toLowerCase());
    if (whole) return whole[1];
    const key = `${alias}/${db}.${table}`.toLowerCase();
    const hit = this.tableCols.get(key);
    if (hit) return hit;
    const rows = await this.queryAll<{ COLUMN_NAME: string; COLUMN_TYPE: string; IS_NULLABLE: string; COLUMN_KEY: string; COLUMN_COMMENT: string }>(this.alias(alias),
      'SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY, COLUMN_COMMENT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION', [db, table]);
    const cols = rows.map(r => ({ name: r.COLUMN_NAME, type: String(r.COLUMN_TYPE), nullable: r.IS_NULLABLE === 'YES', key: r.COLUMN_KEY || '', comment: r.COLUMN_COMMENT || '' }));
    // An empty answer is a table that does not exist (or a typo still being typed): not worth keeping.
    if (cols.length) this.tableCols.set(key, cols);
    return cols;
  }
  async columns(alias: string, db: string): Promise<Record<string, SqlColumnInfo[]>> {
    const c = await this.cached(alias);
    if (c.columns[db]) return c.columns[db];
    const rows = await this.queryAll<{ TABLE_NAME: string; COLUMN_NAME: string; COLUMN_TYPE: string; IS_NULLABLE: string; COLUMN_KEY: string; COLUMN_COMMENT: string }>(this.alias(alias),
      'SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY, COLUMN_COMMENT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, ORDINAL_POSITION', [db]);
    const out: Record<string, SqlColumnInfo[]> = {};
    for (const r of rows) (out[r.TABLE_NAME] ||= []).push({ name: r.COLUMN_NAME, type: String(r.COLUMN_TYPE), nullable: r.IS_NULLABLE === 'YES', key: r.COLUMN_KEY || '', comment: r.COLUMN_COMMENT || '' });
    c.columns[db] = out; this.saveCache(c);
    return out;
  }
  async indexes(alias: string, db: string, table: string): Promise<SqlIndexInfo[]> {
    const key = `${db}.${table}`;
    const c = await this.cached(alias);
    if (c.indexes[key]) return c.indexes[key];
    if (!/^[\w$]+$/.test(db) || !/^[\w$]+$/.test(table)) throw new Error('Not a table name.');
    const rows = await this.queryAll<{ Key_name: string; Non_unique: number; Column_name: string; Seq_in_index: number }>(this.alias(alias), `SHOW INDEX FROM \`${db}\`.\`${table}\``);
    const byName = new Map<string, SqlIndexInfo>();
    for (const r of [...rows].sort((x, y) => x.Seq_in_index - y.Seq_in_index)) {
      if (!byName.has(r.Key_name)) byName.set(r.Key_name, { name: r.Key_name, unique: Number(r.Non_unique) === 0, columns: [] });
      byName.get(r.Key_name)!.columns.push(r.Column_name);
    }
    c.indexes[key] = [...byName.values()]; this.saveCache(c);
    return c.indexes[key];
  }

  /** One table's facts from information_schema: size and row estimate (TABLES), primary key and declared foreign keys (KEY_COLUMN_USAGE),
   *  and foreign keys guessed from column names (sql.fkGuesses) where none is declared. */
  async tableMeta(alias: string, db: string, table: string): Promise<SqlTableMeta> {
    const a = this.alias(alias);
    const key = `${a.alias}/${db}.${table}`.toLowerCase();
    const hit = this.metas.get(key);
    if (hit && Date.now() - hit.at < META_MS) return hit.v;
    const [t] = await this.queryAll<any>(a, `SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE, ENGINE, TABLE_ROWS, DATA_LENGTH, INDEX_LENGTH, CREATE_TIME, UPDATE_TIME, TABLE_COMMENT
      FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`, [db, table]);
    if (!t) throw new Error(`No table ${db}.${table} on ${a.alias}.`);
    const [keys, cols] = await Promise.all([
      this.queryAll<any>(a, `SELECT CONSTRAINT_NAME, COLUMN_NAME, REFERENCED_TABLE_SCHEMA, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
        FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY CONSTRAINT_NAME, ORDINAL_POSITION`, [t.TABLE_SCHEMA, t.TABLE_NAME]),
      this.tableColumns(a.alias, t.TABLE_SCHEMA, t.TABLE_NAME),
    ]);
    const num = (v: unknown) => v == null ? null : Number(v);
    const fks: SqlFk[] = keys.filter(k => k.REFERENCED_TABLE_NAME).map(k => ({ column: k.COLUMN_NAME, refDb: k.REFERENCED_TABLE_SCHEMA, refTable: k.REFERENCED_TABLE_NAME, refColumn: k.REFERENCED_COLUMN_NAME, source: 'fk' as const }));
    const self = `${t.TABLE_SCHEMA}.${t.TABLE_NAME}`.toLowerCase();
    for (const c of cols) {
      const target = this.cfg.fkGuesses[c.name.toLowerCase()];
      if (!target || target.toLowerCase() === self || fks.some(f => f.column === c.name)) continue;
      const [refDb, refTable] = target.split('.');
      fks.push({ column: c.name, refDb, refTable, refColumn: 'id', source: 'guess' });
    }
    const v: SqlTableMeta = { db: t.TABLE_SCHEMA, table: t.TABLE_NAME, type: t.TABLE_TYPE === 'VIEW' ? 'view' : 'table', engine: t.ENGINE || null,
      rows: num(t.TABLE_ROWS), dataBytes: num(t.DATA_LENGTH), indexBytes: num(t.INDEX_LENGTH), created: t.CREATE_TIME || null, updated: t.UPDATE_TIME || null,
      comment: t.TABLE_COMMENT || '', pk: keys.filter(k => k.CONSTRAINT_NAME === 'PRIMARY').map(k => k.COLUMN_NAME), fks };
    this.metas.set(key, { at: Date.now(), v });
    return v;
  }

  /** Columns elsewhere that point at this table: declared foreign keys in any database, and columns named like a guess for this table
   *  (cb_id for cb911.cb_chargebacks) in the same database, or in every database with `everywhere` (cb_id alone is ~1,400 columns there). */
  async referencedBy(alias: string, db: string, table: string, everywhere = false): Promise<SqlReference[]> {
    const a = this.alias(alias);
    const key = `${a.alias}/${db}.${table}/${everywhere ? 'all' : 'db'}`.toLowerCase();
    const hit = this.refs.get(key);
    if (hit && Date.now() - hit.at < META_MS) return hit.v;
    const indexed = 'EXISTS (SELECT 1 FROM information_schema.STATISTICS s WHERE s.TABLE_SCHEMA = k.TABLE_SCHEMA AND s.TABLE_NAME = k.TABLE_NAME AND s.COLUMN_NAME = k.COLUMN_NAME AND s.SEQ_IN_INDEX = 1)';
    const target = `${db}.${table}`.toLowerCase();
    const names = Object.entries(this.cfg.fkGuesses).filter(([, t]) => t.toLowerCase() === target).map(([n]) => n);
    const [declared, guessed] = await Promise.all([
      this.queryAll<any>(a, `SELECT k.TABLE_SCHEMA, k.TABLE_NAME, k.COLUMN_NAME, k.REFERENCED_COLUMN_NAME, ${indexed} AS ix
        FROM information_schema.KEY_COLUMN_USAGE k WHERE k.REFERENCED_TABLE_SCHEMA = ? AND k.REFERENCED_TABLE_NAME = ?`, [db, table]),
      names.length ? this.queryAll<any>(a, `SELECT k.TABLE_SCHEMA, k.TABLE_NAME, k.COLUMN_NAME, 'id' AS REFERENCED_COLUMN_NAME, ${indexed} AS ix
        FROM information_schema.COLUMNS k WHERE k.COLUMN_NAME IN (?) AND ${everywhere ? 'k.TABLE_SCHEMA NOT IN (?)' : 'k.TABLE_SCHEMA = ?'}`, [names, everywhere ? SYSTEM_DBS : db]) : Promise.resolve([]),
    ]);
    const seen = new Set<string>(), v: SqlReference[] = [];
    for (const [rows, source] of [[declared, 'fk'], [guessed, 'guess']] as const)
      for (const r of rows) {
        const k = `${r.TABLE_SCHEMA}.${r.TABLE_NAME}.${r.COLUMN_NAME}`.toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        v.push({ db: r.TABLE_SCHEMA, table: r.TABLE_NAME, column: r.COLUMN_NAME, refColumn: r.REFERENCED_COLUMN_NAME, indexed: Number(r.ix) === 1, source });
      }
    v.sort((x, y) => Number(y.indexed) - Number(x.indexed) || Number(y.db === db) - Number(x.db === db) || x.db.localeCompare(y.db) || x.table.localeCompare(y.table));
    this.refs.set(key, { at: Date.now(), v });
    return v;
  }

  /** Columns whose name matches, in every database or one: "mid" finds any name containing it, and * is a wildcard. At most 500. */
  async findColumns(alias: string, q: string, db?: string | null): Promise<SqlColumnHit[]> {
    const a = this.alias(alias);
    const t = q.trim();
    if (t.length < 2) throw new Error('Type at least two characters of the column name.');
    const esc = t.replace(/[%\\]/g, m => `\\${m}`);
    const like = t.includes('*') ? esc.replace(/\*/g, '%') : `%${esc}%`;
    const rows = await this.queryAll<any>(a, `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, COLUMN_KEY FROM information_schema.COLUMNS
      WHERE COLUMN_NAME LIKE ? AND ${db ? 'TABLE_SCHEMA = ?' : 'TABLE_SCHEMA NOT IN (?)'} ORDER BY COLUMN_NAME = ? DESC, TABLE_SCHEMA, TABLE_NAME LIMIT 500`, [like, db || SYSTEM_DBS, t]);
    return rows.map(r => ({ db: r.TABLE_SCHEMA, table: r.TABLE_NAME, column: r.COLUMN_NAME, type: String(r.COLUMN_TYPE), key: r.COLUMN_KEY || '' }));
  }

  // Lookups: the configured ones (fleet.config.json, or the built-ins), plus the ones made in the SQL view, kept in state/sql-lookups.json
  // and shared by every Fleet instance. One made in the view replaces a configured one of the same name.
  private lookupsFile() { return path.join(this.stateDir, 'sql-lookups.json'); }
  private userLookups(): SqlLookup[] {
    try { const j = JSON.parse(fs.readFileSync(this.lookupsFile(), 'utf8')); return Array.isArray(j) ? j.map((l: SqlLookup) => ({ ...l, source: 'user' as const })) : []; } catch { return []; }
  }
  lookups(): SqlLookup[] {
    const mine = this.userLookups(), names = new Set(mine.map(l => l.name));
    return [...this.cfg.lookups.filter(l => !names.has(l.name)), ...mine];
  }
  /** Saves a lookup made or edited in the SQL view. It must be one read with at least one ?, since lookups run on prod readers too. */
  saveLookup(name: string, v: Partial<SqlLookup>, rename?: string) {
    const n = String(name || '').trim().toLowerCase();
    if (!/^[a-z][a-z0-9_-]{0,23}$/.test(n)) throw new Error('The name is what you type in the palette: letters, digits, - or _, starting with a letter (like cb or client).');
    const sql = String(v.sql || '').trim().replace(/;\s*$/, '');
    if (!sql) throw new Error('The lookup needs SQL.');
    if (split(sql, { blankLines: false }).length !== 1) throw new Error('A lookup is one statement.');
    if (!countParams(sql)) throw new Error('Put a ? where the value goes, like WHERE c.case_no = ?. Every ? gets the value.');
    const c = classify(sql);
    if (!c.ok) throw new Error(`Lookups only read: ${c.reason}`);
    const alias = String(v.alias || this.info().defaultAlias);
    this.alias(alias);
    const type = v.type === 'number' ? 'number' : 'text';
    const l: SqlLookup = { name: n, label: String(v.label || '').trim() || n, pattern: type === 'number' ? '^\\d+$' : '^\\S+$', alias, sql, view: v.view === 'grid' ? 'grid' : 'record', type };
    const all = this.userLookups().filter(x => x.name !== n && x.name !== rename).map(({ source: _, ...x }) => x);
    all.push(l);
    fs.writeFileSync(this.lookupsFile(), JSON.stringify(all, null, 2));
    return this.lookups();
  }
  /** Removes a lookup made in the view; a configured one of the same name shows again. */
  deleteLookup(name: string) {
    const all = this.userLookups().filter(x => x.name !== name.toLowerCase()).map(({ source: _, ...x }) => x);
    fs.writeFileSync(this.lookupsFile(), JSON.stringify(all, null, 2));
    return this.lookups();
  }

  /** A lookup turned into a statement. Every ? gets the value through mysql2's escaping, never pasted. */
  lookup(name: string, value: string) {
    const l = this.lookups().find(x => x.name === name.toLowerCase());
    if (!l) throw new Error(`No lookup named ${name}.`);
    const v = value.trim();
    if (!new RegExp(l.pattern).test(v)) throw new Error(`"${v}" does not look like a ${l.label.toLowerCase()} value.`);
    const alias = this.aliases().some(a => a.alias === l.alias) ? l.alias : this.info().defaultAlias;
    // Numbers unquoted for numeric ids, so the comparison uses the index; quoted for text, so a varchar column is not compared to a number.
    const asNumber = l.type ? l.type === 'number' && /^-?\d+$/.test(v) : /^\d+$/.test(v) && l.pattern.includes('\\d');
    const arg = asNumber ? Number(v) : v;
    return { alias, sql: mysql.format(l.sql, Array(countParams(l.sql)).fill(arg)), view: l.view, title: `${l.name} ${v}` };
  }

  // Tabs and history, kept per Fleet port like every other state file so a dev instance never overwrites the daily one's.
  getTabs() { return this.tabs; }
  setTabs(tabs: unknown) {
    if (!Array.isArray(tabs)) throw new Error('tabs must be a list');
    this.tabs = tabs.slice(0, 50).filter((t: any) => t && typeof t.id === 'string').map((t: any): SqlTab => ({
      id: String(t.id).slice(0, 40), title: String(t.title || 'Query').slice(0, 80), alias: String(t.alias || ''), db: t.db ? String(t.db) : null,
      text: String(t.text || '').slice(0, 200000), split: Number.isFinite(t.split) ? Math.min(0.9, Math.max(0.1, Number(t.split))) : undefined,
      ...(t.kind === 'processes' ? { kind: 'processes' as const } : {}), ...(typeof t.savedId === 'string' && t.savedId ? { savedId: t.savedId.slice(0, 40) } : {}) }));
    this.save();
  }
  getHistory() { return this.history; }
  private addHistory(e: SqlHistoryEntry) {
    const last = this.history[0];
    if (last && last.sql === e.sql && last.alias === e.alias) this.history[0] = e; else this.history.unshift(e);
    if (this.history.length > HISTORY) this.history.length = HISTORY;
    this.save();
  }
  persistTo(file: string) {
    this.persistFile = file;
    try { const s = JSON.parse(fs.readFileSync(file, 'utf8')); this.tabs = Array.isArray(s.tabs) ? s.tabs : []; this.history = Array.isArray(s.history) ? s.history : []; } catch {}
  }
  private save() {
    if (!this.persistFile || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      try { fs.writeFileSync(this.persistFile!, JSON.stringify({ tabs: this.tabs, history: this.history })); } catch {}
    }, 500);
  }
}

function tunnelError(err: any): boolean {
  return ['ECONNREFUSED', 'ECONNRESET', 'PROTOCOL_CONNECTION_LOST', 'ETIMEDOUT', 'EPIPE', 'PROTOCOL_SEQUENCE_TIMEOUT'].includes(err?.code)
    || [2006, 2013].includes(err?.errno) || /gone away|lost connection|handshake/i.test(String(err?.message || ''));
}

// mysql2 type codes to what the grid needs: alignment and how to sort.
const NUMERIC = new Set([0, 1, 2, 3, 4, 5, 8, 9, 13, 16, 246]);
const DATES = new Set([7, 10, 11, 12, 14, 17, 18, 19]);
const TYPE_NAMES: Record<number, string> = { 0: 'decimal', 1: 'tinyint', 2: 'smallint', 3: 'int', 4: 'float', 5: 'double', 7: 'timestamp', 8: 'bigint', 9: 'mediumint', 10: 'date', 11: 'time', 12: 'datetime', 13: 'year', 15: 'varchar', 16: 'bit', 245: 'json', 246: 'decimal', 247: 'enum', 248: 'set', 249: 'tinyblob', 250: 'mediumblob', 251: 'longblob', 252: 'text', 253: 'varchar', 254: 'char', 255: 'geometry' };
function column(f: mysql.FieldPacket): SqlColumn {
  const code = Number((f as any).columnType ?? (f as any).type);
  const binary = Number((f as any).characterSet) === 63;
  const kind: SqlKind = NUMERIC.has(code) ? 'number' : DATES.has(code) ? 'date' : code === 245 ? 'json' : binary && code >= 249 && code <= 254 ? 'blob' : 'string';
  const type = binary && code >= 249 && code <= 252 ? 'blob' : binary && code >= 253 ? 'binary' : TYPE_NAMES[code] || String(code);
  return { name: f.name, table: (f as any).orgTable || f.table || '', kind, type, db: (f as any).schema || '', orgName: (f as any).orgName || '' };
}
function cell(v: unknown): SqlValue {
  if (v == null) return null;
  if (typeof v === 'number' || typeof v === 'string') return v;
  if (Buffer.isBuffer(v)) return v.length <= 32 ? `0x${v.toString('hex')}` : `0x${v.subarray(0, 32).toString('hex')}… (${v.length} bytes)`;
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

// Teleport answers some refusals itself, in words that do not say it was Teleport.
function explain(msg: string, a: SqlAlias): string {
  if (/access to db denied/i.test(msg)) return `${msg}\n\nThis came from Teleport, not MySQL: your Teleport role does not let the tunnel's database user into ${a.alias}. Check "tsh status" for your roles, or request access to the ${a.prod ? 'prod ' : ''}database.`;
  return msg;
}
