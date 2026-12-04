import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { confirmDialog } from '../components/Dialog';
import { Activity, AlignLeft, CheckCheck, Undo2, Ban, ChevronDown, Columns3, Copy, Database, Download, Gauge, KeyRound, LayoutList, ListChecks, MessageSquareShare, Pencil, Play, PlayCircle, Plus, Rows3, Search, ShieldCheck, Table, X } from 'lucide-react';
import type { SQLNamespace } from '@codemirror/lang-sql';
import { api, type SqlTx, type SqlFk, type SqlLookup, type SqlSaved, type SqlSnippet, type SqlReference, type SqlRunRequest, type SqlValue, type SqlColumnInfo, type SqlHistoryEntry, type SqlInfo, type SqlSchema, type SqlTab } from '../lib/api';
import { actions } from '../lib/store';
import { useContextMenu, type MenuItem } from '../components/ContextMenu';
import { Empty, Kbd } from '../components/ui';
import { age } from '../lib/format';
import { classify, classifyWrite, params as paramsOf, split as splitSql, statementAt, type Param } from '../../../shared/sqlClassify';
import { SqlEditor, type EditorHandle } from '../sql/SqlEditor';
import { ResultGrid, useOrder, type Selection, type Sort } from '../sql/ResultGrid';
import { RecordView } from '../sql/RecordView';
import { CellModal } from '../sql/CellModal';
import { LeftPane, type PaneMode } from '../sql/LeftPane';
import { CredentialsDialog } from '../sql/CredentialsDialog';
import { LookupEditor } from '../sql/LookupEditor';
import { columnCompletion } from '../sql/columnCompletion';
import { ProcessesPanel } from '../sql/ProcessesPanel';
import { SendToChat, type Intent, type ShareData } from '../sql/SendToChat';
import { startRun, type SqlResult } from '../sql/run';
import { fkOf, forgetMeta, keyLiteral, peekMeta, pkOf, resultTables, tableMeta } from '../sql/meta';
import { editTarget } from '../../../shared/resultIdentity';
import { EditBar, EditPreview, type EditItem } from '../sql/EditBar';
import { ReferencedBy } from '../sql/ReferencedBy';
import { ParamsDialog } from '../sql/ParamsDialog';
import { SavedPane } from '../sql/SavedPane';
import { SaveDialog, SnippetEditor } from '../sql/SaveDialog';
import { download, exportName, xlsx } from '../sql/xlsx';
import { exportOnServer } from '../sql/exportServer';
import { csv } from '../sql/copy';
import { ResultTabs, ScriptSummary, canPin, type ScriptRun, type Slot } from '../sql/ResultTabs';
import { ColumnStats } from '../sql/ColumnStats';
import { ExplainTree } from '../sql/ExplainTree';

/** Per tab, not saved: how its result is shown. */
interface TabUi { mode: 'grid' | 'record' | 'plan'; preferRecord: boolean; selection: Selection; sort: Sort; filter: string; hidden: number[]; record: number;
  /** Unsaved cell edits on a dev result, keyed "row:col" (row = index into the result's rows). */
  edits: Record<string, SqlValue> }
const freshUi = (preferRecord = false): TabUi => ({ mode: 'grid', preferRecord, selection: null, sort: null, filter: '', hidden: [], record: 0, edits: {} });
/** An EXPLAIN FORMAT=JSON result: one cell holding the plan, shown as a tree. */
const isJsonPlan = (r: SqlResult) => /^\s*EXPLAIN\s+FORMAT\s*=\s*JSON\b/i.test(r.statement) && r.columns.length === 1 && r.rows.length === 1;
const newId = () => Math.random().toString(36).slice(2, 10);
const readLs = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
const writeLs = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
// Lookups already opened, so the same palette pick (kept in the tab list across a reload) never opens a second tab.
const handledLookups = new Set<number>();

export function SqlView({ lookup, open }: { lookup?: { name: string; value: string; at: number }; open?: { saved: string; at: number } }) {
  const [info, setInfo] = useState<SqlInfo | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [tabs, setTabs] = useState<SqlTab[] | null>(null);
  const [activeId, setActiveId] = useState<string>(() => readLs('fleet.sql.active', ''));
  const [results, setResults] = useState<Record<string, SqlResult>>({});
  const [ui, setUi] = useState<Record<string, TabUi>>({});
  const [schemas, setSchemas] = useState<Record<string, SqlSchema>>({});
  const [schemaErr, setSchemaErr] = useState<Record<string, string>>({});
  const [schemaBusy, setSchemaBusy] = useState<Record<string, boolean>>({});
  const [cols, setCols] = useState<Record<string, Record<string, Record<string, SqlColumnInfo[]>>>>({});
  const [history, setHistory] = useState<SqlHistoryEntry[]>([]);
  const [pane, setPane] = useState<PaneMode>(() => readLs('fleet.sql.pane', 'schema'));
  const [leftW, setLeftW] = useState<number>(() => readLs('fleet.sql.left', 260));
  const [cell, setCell] = useState<{ tab: string; row: number; col: number } | null>(null);
  const [share, setShare] = useState<Intent | null>(null);
  const [login, setLogin] = useState(false);
  const [confirm, setConfirm] = useState<{ tab: string; req: SqlRunRequest; reason: string } | null>(null);
  // Open transactions by tab id (dev only), as the server last reported them.
  const [txs, setTxs] = useState<Record<string, SqlTx | null>>({});
  const [ask, setAsk] = useState<{ tab: string; req: SqlRunRequest; params: Param[]; statement: string; markErrors: boolean; script?: string[] } | null>(null);
  const [refsOf, setRefsOf] = useState<{ alias: string; prod: boolean; target: { db: string; table: string; column: string }; value: SqlValue } | null>(null);
  // Bumped when table facts for a result arrive, so its key columns are known.
  const [metaTick, setMetaTick] = useState(0);
  // Results beside the live one, per editor tab: which one is shown, the pinned ones and a script's statements, and the script's progress.
  // A result's key is the tab id (live), `<tab>:p<n>` (pinned), `<tab>:s<n>` (a script statement) or `<tab>:sum` (the script's summary view).
  const [views, setViews] = useState<Record<string, string>>({});
  const [slotsBy, setSlotsBy] = useState<Record<string, Slot[]>>({});
  const [scripts, setScripts] = useState<Record<string, ScriptRun>>({});
  const [scriptAsk, setScriptAsk] = useState<{ tab: string; stmts: string[]; values: Record<string, string>; alias: string; db: string | null; writes: string[] } | null>(null);
  const [statsCol, setStatsCol] = useState<number | null>(null);
  const pinCount = useRef(0);
  // An edit or delete being previewed and then run: the statements the server built, and how each went.
  const [editPrev, setEditPrev] = useState<{ key: string; kind: 'save' | 'delete'; title: string; verb: string; alias: string; readOnly: boolean; bodies: { ris: number[]; body: Parameters<typeof api.sqlEdit>[0] }[]; items: EditItem[]; loading: boolean; error: string | null } | null>(null);
  const [saved, setSaved] = useState<SqlSaved[]>([]);
  const [snippets, setSnippets] = useState<SqlSnippet[]>([]);
  const [saveEdit, setSaveEdit] = useState<(Partial<SqlSaved> & { sql: string; tab?: string }) | null>(null);
  const [snippetEdit, setSnippetEdit] = useState<(Partial<SqlSnippet> & { editing?: string }) | null>(null);
  // A server export in progress: bytes written so far, and how to stop it.
  const [exporting, setExporting] = useState<{ bytes: number; abort: () => void } | null>(null);
  // The request behind each tab's result, values included, so an export runs exactly what produced it.
  const lastReq = useRef<Record<string, SqlRunRequest>>({});
  // One Processes tab per connection: reopening focuses it.
  const openProcesses = (a: string) => {
    const t = tabs?.find(x => x.kind === 'processes' && x.alias === a);
    if (t) setActiveId(t.id); else addTab({ kind: 'processes', alias: a, title: 'Processes' });
  };
  const [lookupEdit, setLookupEdit] = useState<(Partial<SqlLookup> & { editing?: string }) | null>(null);
  const setLookups = (lookups: SqlLookup[]) => setInfo(i => i && { ...i, lookups });
  // The statement under the cursor (or the selection), to start a lookup from.
  const currentSql = () => {
    const snap = active && editors.current[active.id]?.snapshot();
    if (!snap) return '';
    return snap.selection ? snap.text.slice(snap.selection.from, snap.selection.to).trim() : statementAt(snap.text, snap.cursor)?.text || '';
  };
  const tabMenu = (e: React.MouseEvent, t: SqlTab) => openMenu(e, [
    // After the menu has closed: closing it hands focus back to the tab, which would blur the rename box at once.
    { label: 'Rename', icon: Pencil, onSelect: () => { setActiveId(t.id); setTimeout(() => setRenaming(t.id), 60); } },
    { label: 'Duplicate', icon: Copy, onSelect: () => addTab({ alias: t.alias, db: t.db, text: t.text, title: `${t.title} copy` }) },
    'separator',
    { label: 'Close', icon: X, onSelect: () => closeTab(t.id) },
    { label: 'Close others', disabled: (tabs?.length || 0) < 2, onSelect: async () => { for (const o of tabs || []) if (o.id !== t.id && !(await releaseTx(o.id, `Close "${o.title}"?`))) return; for (const o of tabs || []) if (o.id !== t.id) aborts.current[o.id]?.(); setTabs(ts => ts && ts.filter(o => o.id === t.id)); setActiveId(t.id); } },
  ]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [, tick] = useState(0);
  const editors = useRef<Record<string, EditorHandle | null>>({});
  const aborts = useRef<Record<string, () => void>>({});
  const [menu, openMenu] = useContextMenu();

  // Load: connections, saved tabs, history.
  useEffect(() => {
    api.sqlInfo().then(i => { setInfo(i); if (i.error) setInfoError(i.error); }).catch(err => setInfoError(err.message));
    api.sqlTabs().then(t => setTabs(t)).catch(() => setTabs([]));
    api.sqlHistory().then(setHistory).catch(() => {});
    api.sqlSaved().then(setSaved).catch(() => {});
    api.sqlSnippets().then(setSnippets).catch(() => {});
  }, []);
  const tabsReady = tabs != null && info != null;
  // What the server holds for each tab: after a reload or a pop-out the transaction is still open there. Polled while one is open,
  // to catch the idle-limit rollback and say so.
  const loadTx = useCallback((ids: string[]) => {
    for (const id of ids) api.sqlTxState(id).then(st => {
      setTxs(x => ({ ...x, [id]: st.txs[0] || null }));
      for (const n of st.notes) actions.toast(n, 'error');
    }).catch(() => {});
  }, []);
  useEffect(() => { if (tabsReady) loadTx((tabs || []).filter(t => t.kind !== 'processes').map(t => t.id)); }, [tabsReady]);
  const openTxTabs = Object.entries(txs).filter(([, t]) => t).map(([id]) => id).join(',');
  useEffect(() => {
    if (!openTxTabs) return;
    const h = setInterval(() => { loadTx(openTxTabs.split(',')); tick(n => n + 1); }, 30000);
    return () => clearInterval(h);
  }, [openTxTabs, loadTx]);
  const endTx = async (id: string, action: 'commit' | 'rollback') => {
    const t = txs[id];
    if (!t) return;
    try { const r = await api.sqlTxEnd(id, t.alias, action); setTxs(x => ({ ...x, [id]: null })); actions.toast(r.note); api.sqlHistory().then(setHistory).catch(() => {}); }
    catch (err: any) { actions.toast(err.message, 'error'); loadTx([id]); }
  };
  // At least one tab, on the default connection.
  useEffect(() => {
    if (!tabsReady || !info) return;
    if (!tabs!.length && info.defaultAlias) { const t = blank(1, info.defaultAlias); setTabs([t]); setActiveId(t.id); }
    else if (tabs!.length && !tabs!.some(t => t.id === activeId)) setActiveId(tabs![0].id);
  }, [tabsReady]);
  // Saved 800 ms after the last change.
  const firstSave = useRef(true);
  useEffect(() => {
    if (!tabs) return;
    if (firstSave.current) { firstSave.current = false; return; }
    const h = setTimeout(() => api.sqlSaveTabs(tabs).catch(() => {}), 800);
    return () => clearTimeout(h);
  }, [tabs]);
  useEffect(() => { if (activeId) writeLs('fleet.sql.active', activeId); }, [activeId]);

  const active = tabs?.find(t => t.id === activeId) || null;
  const alias = info?.aliases.find(a => a.alias === active?.alias) || null;
  const live = active ? results[active.id] : undefined;
  const vk = active ? views[active.id] ?? active.id : '';
  const slots = active ? slotsBy[active.id] || [] : [];
  const script = active ? scripts[active.id] : undefined;
  const summary = !!active && vk === `${active.id}:sum`;
  const result = !summary && vk ? results[vk] : undefined;
  const tui = (vk && ui[vk]) || freshUi();
  const patchUi = (id: string, p: Partial<TabUi>) => setUi(u => ({ ...u, [id]: { ...(u[id] || freshUi()), ...p } }));
  const patchTab = (id: string, p: Partial<SqlTab>) => setTabs(ts => ts && ts.map(t => t.id === id ? { ...t, ...p } : t));

  function blank(n: number, a: string, p: Partial<SqlTab> = {}): SqlTab { return { id: newId(), title: `Query ${n}`, alias: a, db: null, text: '', ...p }; }
  const addTab = (p: Partial<SqlTab> = {}, opts: { preferRecord?: boolean } = {}) => {
    const t = blank((tabs?.length || 0) + 1, p.alias || active?.alias || info?.defaultAlias || '', p);
    setTabs(ts => [...(ts || []), t]); setActiveId(t.id);
    if (opts.preferRecord) patchUi(t.id, { preferRecord: true });
    return t;
  };
  // An open transaction holds locks on dev: it is rolled back before its tab goes or changes connection, after asking.
  const releaseTx = async (id: string, why: string): Promise<boolean> => {
    const t = txs[id];
    if (!t) return true;
    if (!await confirmDialog({ title: why, message: `This tab has an open transaction on ${t.alias} (${t.statements} statement${t.statements === 1 ? '' : 's'}). It will be rolled back: nothing it changed is kept.`, confirmLabel: 'Roll back and continue', danger: true })) return false;
    try { await api.sqlTxEnd(id, t.alias, 'rollback'); setTxs(x => ({ ...x, [id]: null })); actions.toast('Rolled back.'); return true; }
    catch (err: any) { actions.toast(err.message, 'error'); return false; }
  };
  const closeTab = async (id: string) => {
    if (!(await releaseTx(id, 'Close this tab?'))) return;
    aborts.current[id]?.();
    setTabs(ts => {
      if (!ts) return ts;
      const i = ts.findIndex(t => t.id === id), next = ts.filter(t => t.id !== id);
      if (id === activeId) setActiveId((next[i] || next[i - 1])?.id || '');
      return next.length ? next : [blank(1, info?.defaultAlias || '')];
    });
    setResults(r => Object.fromEntries(Object.entries(r).filter(([k]) => k !== id && !k.startsWith(`${id}:`))));
    for (const set of [setViews, setSlotsBy, setScripts] as const) (set as any)((m: Record<string, unknown>) => { const { [id]: _, ...rest } = m; return rest; });
  };

  // Schema for the active connection, then the columns of the tab's database (cb911 by default) for completion.
  const loadSchema = useCallback(async (a: string, refresh = false) => {
    setSchemaBusy(b => ({ ...b, [a]: true }));
    try {
      const s = await api.sqlSchema(a, refresh);
      setSchemas(x => ({ ...x, [a]: s })); setSchemaErr(x => { const { [a]: _, ...rest } = x; return rest; });
      if (refresh) { forgetMeta(a); setCols(c => ({ ...c, [a]: {} })); for (const m of [colPromises.current, tablePromises.current]) for (const k of [...m.keys()]) if (k.startsWith(`${a}/`.toLowerCase()) || k.startsWith(`${a}/`)) m.delete(k); }
    } catch (err: any) { setSchemaErr(x => ({ ...x, [a]: err.message })); }
    finally { setSchemaBusy(b => ({ ...b, [a]: false })); }
  }, []);
  // Columns of one database, fetched once per connection and shared by the schema tree and column completion.
  const colPromises = useRef(new Map<string, Promise<Record<string, SqlColumnInfo[]>>>());
  const columnsFor = useCallback((a: string, db: string) => {
    const k = `${a}/${db}`;
    let p = colPromises.current.get(k);
    if (!p) {
      p = api.sqlColumns(a, db).then(c => { setCols(x => ({ ...x, [a]: { ...(x[a] || {}), [db]: c } })); return c; });
      p.catch(() => colPromises.current.delete(k));
      colPromises.current.set(k, p);
    }
    return p;
  }, []);
  const loadColumns = useCallback((a: string, db: string) => { columnsFor(a, db).catch(() => {}); }, [columnsFor]);
  // One table's columns for completion: from the whole database when that is already here, else just the table, fetched once.
  const tablePromises = useRef(new Map<string, Promise<SqlColumnInfo[]>>());
  const tableColumnsFor = useCallback((a: string, db: string, table: string): Promise<SqlColumnInfo[]> => {
    const loaded = cols[a]?.[db];
    const hit = loaded && Object.entries(loaded).find(([t]) => t.toLowerCase() === table.toLowerCase());
    if (hit) return Promise.resolve(hit[1]);
    const k = `${a}/${db}.${table}`.toLowerCase();
    let p = tablePromises.current.get(k);
    if (!p) {
      p = api.sqlTableColumns(a, db, table).then(c => { if (!c.length) tablePromises.current.delete(k); return c; });
      p.catch(() => tablePromises.current.delete(k));
      tablePromises.current.set(k, p);
    }
    return p;
  }, [cols]);
  useEffect(() => { if (alias && !schemas[alias.alias] && !schemaBusy[alias.alias] && !schemaErr[alias.alias]) loadSchema(alias.alias); }, [alias?.alias]);
  const schema = alias ? schemas[alias.alias] : undefined;
  useEffect(() => {
    if (!alias || !schema) return;
    const db = active?.db || (schema.databases.some(d => d.name === 'cb911') ? 'cb911' : null);
    if (db) loadColumns(alias.alias, db);
  }, [alias?.alias, schema, active?.db]);

  // Databases and tables for the SQL language's completion; columns come from columnCompletion, which reads the statement's own tables and aliases.
  const completion = useMemo<SQLNamespace>(() => {
    if (!schema) return {};
    const ns: Record<string, SQLNamespace> = {};
    for (const d of schema.databases) ns[d.name] = Object.fromEntries(d.tables.map(t => [t.name, []]));
    return ns;
  }, [schema]);

  // Running.
  const run = async (limit: 'auto' | 'max' = 'auto', override?: { text: string; cursor: number; selection: null }) => {
    if (!active || !alias) return;
    const pending = Object.keys(ui[active.id]?.edits || {}).length;
    if (pending && !await confirmDialog({ title: `Discard ${pending} unsaved change${pending === 1 ? '' : 's'} and run again?`, confirmLabel: 'Discard and run', danger: true })) return;
    const snap = override || editors.current[active.id]?.snapshot();
    if (!snap) return;
    const req: SqlRunRequest = { alias: alias.alias, text: snap.text, cursor: snap.cursor, selection: snap.selection, db: active.db, limit };
    // The statement the server will pick; when it asks for values, they are asked for first.
    const stmt = snap.selection && snap.selection.to > snap.selection.from ? splitSql(snap.text.slice(snap.selection.from, snap.selection.to), { blankLines: false })[0]?.text : statementAt(snap.text, snap.cursor)?.text;
    const ps = stmt ? paramsOf(stmt) : [];
    if (ps.length) { setAsk({ tab: active.id, req, params: ps, statement: stmt!, markErrors: !override }); return; }
    launch(active.id, req, !override);
  };
  // The tab's transaction, from what each run reports. A note (committed, rolled back, why it ended) shows once per run.
  const shownTxNotes = useRef(new Set<string>());
  const noteTx = (tab: string, r: SqlResult) => {
    if (r.tx !== undefined) setTxs(x => ({ ...x, [tab]: r.tx ?? null }));
    if (r.txNote && r.status !== 'running' && r.runId && !shownTxNotes.current.has(r.runId)) { shownTxNotes.current.add(r.runId); actions.toast(r.txNote); }
  };
  const launch = (id: string, given: SqlRunRequest, markErrors: boolean) => {
    // Every run names its tab, so a transaction started in it keeps its connection.
    const req: SqlRunRequest = { ...given, session: id };
    aborts.current[id]?.();
    lastReq.current[id] = req;
    setViews(v => v[id] && v[id] !== id ? { ...v, [id]: id } : v);
    editors.current[id]?.markError(null);
    const { abort } = startRun(req, r => {
      // A risky write on dev: the server asks first, and the same request goes again with confirm once you say so.
      if (r.status === 'error' && r.error?.code === 'CONFIRM') { delete aborts.current[id]; setResults(x => { const { [id]: _, ...rest } = x; return rest; }); setConfirm({ tab: id, req, reason: r.error.message }); return; }
      setResults(x => ({ ...x, [id]: r }));
      noteTx(id, r);
      if (r.status === 'running') return;
      delete aborts.current[id];
      // Facts for the tables the columns came from: primary and foreign keys, for following them from a cell.
      if (r.status === 'done') for (const t of resultTables(r.columns)) tableMeta(req.alias, t.db, t.table).then(() => setMetaTick(n => n + 1), () => {});
      api.sqlHistory().then(setHistory).catch(() => {});
      if (r.status === 'error' && r.error?.offset != null && markErrors) editors.current[id]?.markError({ from: r.error.offset, to: r.error.offset + Math.max(1, r.error.length) });
      setUi(u => {
        const cur = u[id] || freshUi();
        const mode: TabUi['mode'] = r.status === 'done' && isJsonPlan(r) ? 'plan' : cur.mode === 'plan' ? 'grid'
          : cur.preferRecord && r.status === 'done' && r.rows.length === 1 ? 'record' : r.status === 'done' && r.rows.length !== 1 && cur.mode === 'record' && cur.preferRecord ? 'grid' : cur.mode;
        return { ...u, [id]: { ...cur, mode, selection: null, sort: null, hidden: [], record: 0, preferRecord: false, edits: {} } };
      });
    });
    aborts.current[id] = abort;
  };
  const cancel = () => {
    if (!active) return;
    const r = results[active.id];
    if (r?.status === 'running' && r.runId) api.sqlCancel(r.runId).catch(() => aborts.current[active.id]?.());
    else aborts.current[active.id]?.();
  };
  const explain = () => {
    const snap = active && editors.current[active.id]?.snapshot();
    if (!snap) return;
    const s = snap.selection ? { text: snap.text.slice(snap.selection.from, snap.selection.to).trim() } : statementAt(snap.text, snap.cursor);
    if (!s?.text) return;
    run('auto', { text: /^\s*explain\b/i.test(s.text) ? s.text : `EXPLAIN FORMAT=JSON ${s.text}`, cursor: 0, selection: null });
  };
  // The classic grid EXPLAIN of the same statement, from the plan view.
  const explainTabular = (r: SqlResult) => run('auto', { text: r.statement.replace(/^\s*EXPLAIN\s+FORMAT\s*=\s*JSON\s+/i, 'EXPLAIN '), cursor: 0, selection: null });
  const format = async () => {
    const ed = active && editors.current[active.id];
    if (!ed) return;
    const { format: fmt } = await import('sql-formatter');
    const snap = ed.snapshot();
    try {
      if (snap.selection) {
        const out = fmt(snap.text.slice(snap.selection.from, snap.selection.to), { language: 'mysql', keywordCase: 'upper', tabWidth: 2 });
        ed.insert(out);
      } else ed.replaceAll(fmt(snap.text, { language: 'mysql', keywordCase: 'upper', tabWidth: 2, linesBetweenQueries: 2 }));
    } catch (err: any) { actions.toast(`Could not format: ${String(err.message || err).split('\n')[0]}`, 'error'); }
  };

  // Lookups from the palette or the left pane: a new tab with the statement, already run.
  const openLookup = async (name: string, value: string) => {
    try {
      const l = await api.sqlLookup(name, value);
      const t = addTab({ alias: l.alias, title: l.title, text: l.sql }, { preferRecord: l.view === 'record' });
      setTimeout(() => runTab(t.id), 60);
    } catch (err: any) { actions.toast(err.message, 'error'); }
  };
  // A tab run before its editor exists (just opened) waits for it.
  const pendingRun = useRef<string | null>(null);
  const runTab = (id: string) => { pendingRun.current = id; tick(n => n + 1); };
  useEffect(() => {
    const id = pendingRun.current;
    if (!id || id !== activeId || !editors.current[id]) return;
    pendingRun.current = null;
    run('auto');
  });
  useEffect(() => {
    if (!lookup || !tabsReady || handledLookups.has(lookup.at) || Date.now() - lookup.at > 15000) return;
    handledLookups.add(lookup.at);
    if (lookup.name) openLookup(lookup.name, lookup.value); else addTab();
    actions.go({ kind: 'sql' });
  }, [lookup?.at, tabsReady]);

  // Following keys from a cell: the row it points at, in record view, or the rows that point at it.
  const follow = (fk: SqlFk, v: SqlValue) => {
    if (!active) return;
    const t = addTab({ alias: active.alias, db: active.db, title: `${fk.refTable} ${String(v).slice(0, 20)}`, text: `SELECT *
FROM ${fk.refDb}.${fk.refTable}
WHERE ${fk.refColumn} = ${keyLiteral(v)}` }, { preferRecord: true });
    setTimeout(() => runTab(t.id), 60);
  };
  const openRefs = (r: SqlReference) => {
    if (!refsOf) return;
    const t = addTab({ alias: refsOf.alias, db: active?.db ?? null, title: `${r.table} → ${String(refsOf.value).slice(0, 16)}`, text: `SELECT *
FROM ${r.db}.${r.table}
WHERE ${r.column} = ${keyLiteral(refsOf.value)}` });
    setTimeout(() => runTab(t.id), 60);
  };
  // Saved queries: Ctrl+S updates the one the tab came from, or asks for a name; Ctrl+Shift+S always asks.
  const saveCurrent = (saveAs = false) => {
    if (!active || active.kind === 'processes') return;
    const text = editors.current[active.id]?.snapshot().text ?? active.text;
    if (!text.trim()) { actions.toast('Nothing to save yet', 'error'); return; }
    const s = !saveAs && active.savedId ? saved.find(x => x.id === active.savedId) : undefined;
    if (s) { api.sqlSaveQuery(s.id, { ...s, sql: text }).then(all => { setSaved(all); actions.toast(`Saved ${s.name}`); }).catch(err => actions.toast(err.message, 'error')); return; }
    setSaveEdit({ sql: text, name: saveAs ? '' : active.title.replace(/^Query \d+$/, ''), alias: active.alias, db: active.db, tab: active.id });
  };
  const openSaved = (s: SqlSaved, runIt = false) => {
    // Already open and unchanged: that tab, not a second copy.
    const open = tabs?.find(x => x.savedId === s.id && x.text === s.sql);
    if (open) { setActiveId(open.id); if (runIt) runTab(open.id); return; }
    const t = addTab({ text: s.sql, title: s.name, alias: s.alias && info?.aliases.some(a => a.alias === s.alias) ? s.alias : active?.alias, db: s.db ?? active?.db ?? null, savedId: s.id });
    if (runIt) setTimeout(() => runTab(t.id), 60);
  };
  // From a Jira card: open the saved query it lists.
  const handledOpens = useRef(new Set<number>());
  useEffect(() => {
    if (!open || !tabsReady || handledOpens.current.has(open.at) || Date.now() - open.at > 15000) return;
    handledOpens.current.add(open.at);
    api.sqlSaved().then(all => { setSaved(all); const s = all.find(x => x.id === open.saved); if (s) openSaved(s); else actions.toast('That saved query is gone', 'error'); }).catch(() => {});
  }, [open?.at, tabsReady]);

  // Export: what the grid shows (its columns, filter and sort), or the read run again on the server for more rows.
  const exportMenu = (e: React.MouseEvent) => {
    if (!active || !result) return;
    const cols = visible.map(i => columns[i]), rows = order.map(i => visible.map(c => result.rows[i][c]));
    const name = exportName(active.title), req = lastReq.current[vk] || lastReq.current[active.id];
    openMenu(e, [
      { label: `CSV · ${rows.length.toLocaleString()} rows shown`, icon: Download, onSelect: () => download(new Blob(['\ufeff' + csv(cols, rows)], { type: 'text/csv;charset=utf-8' }), `${name}.csv`) },
      { label: `Excel .xlsx · ${rows.length.toLocaleString()} rows shown`, onSelect: () => download(xlsx(cols, rows, active.title), `${name}.xlsx`) },
      'separator',
      { label: `Run again on ${req?.alias || active.alias} and save CSV · up to ${(info?.exportMaxRows || 0).toLocaleString()} rows, all columns`, danger: !!alias?.prod, disabled: !req || !!exporting, onSelect: () => {
        const job = exportOnServer(req!, `${name} all rows`, bytes => setExporting(x => x && { ...x, bytes }));
        setExporting({ bytes: 0, abort: job.abort });
        job.done.then(r => { if (r.saved) actions.toast(`Exported ${(r.bytes / 1048576).toFixed(1)} MB`); }, err => actions.toast(err.name === 'AbortError' ? 'Export cancelled' : `Export failed: ${err.message}`, err.name === 'AbortError' ? 'info' : 'error'))
          .finally(() => setExporting(null));
      } },
    ]);
  };

  const openQuery = (sql: string, opts: { run?: boolean; title?: string; alias?: string; db?: string | null } = {}) => {
    const t = addTab({ text: sql, title: opts.title || `Query ${(tabs?.length || 0) + 1}`, alias: opts.alias && info?.aliases.some(a => a.alias === opts.alias) ? opts.alias : active?.alias, db: opts.db ?? active?.db ?? null });
    if (opts.run) setTimeout(() => runTab(t.id), 60);
  };

  // Editing in place. The result must be one table with its whole primary key in it (shared/resultIdentity); the server decides again
  // on every save and builds each statement itself from the key. On prod the edits are drafts: the server only builds the statements
  // to show (and refuses to run them), so the change can be handed to someone with write access.
  const editInfo = useMemo(() => {
    if (!result || !alias || !active || vk !== active.id || result.status !== 'done' || !result.columns.length) return null;
    const first = result.columns.find(c => c.db && c.table);
    const meta = first ? peekMeta(alias.alias, first.db!, first.table) : undefined;
    return meta ? editTarget(result.statement, result.columns, meta.pk) : null;
  }, [result?.version, result?.status, alias?.alias, vk, active?.id, metaTick]);
  const pendingCount = Object.keys(tui.edits).length;
  const colName = (i: number) => columns[i].orgName || columns[i].name;
  const setEdit = (ri: number, c: number, v: SqlValue | undefined) => setUi(u => {
    const cur = u[vk] || freshUi(), edits = { ...cur.edits }, k = `${ri}:${c}`;
    if (v === undefined) delete edits[k]; else edits[k] = v;
    return { ...u, [vk]: { ...cur, edits } };
  });
  const openEditPreview = async (kind: 'save' | 'delete', bodies: { ris: number[]; body: Parameters<typeof api.sqlEdit>[0] }[], title: string, verb: string) => {
    if (!alias) return;
    setEditPrev({ key: vk, kind, title, verb, alias: alias.alias, readOnly: alias.prod, bodies, items: [], loading: true, error: null });
    try {
      const rs = await Promise.all(bodies.map(b => api.sqlEdit({ ...b.body, dryRun: true })));
      setEditPrev(p => p && { ...p, loading: false, readOnly: p.readOnly || rs.some(r => r.readOnly), items: rs.map(r => ({ sql: r.sql, rows: r.rows, matches: r.matches, status: 'preview' as const })) });
    } catch (err: any) { setEditPrev(p => p && { ...p, loading: false, error: err.message }); }
  };
  const saveEdits = () => {
    const t = editInfo?.target;
    if (!t || !result || !alias || !pendingCount) return;
    const byRow: Record<number, Record<string, SqlValue>> = {};
    for (const [k, v] of Object.entries(tui.edits)) { const [ri, c] = k.split(':').map(Number); (byRow[ri] ||= {})[colName(c)] = v; }
    // Rows given exactly the same change (same columns, same values) share one statement: WHERE id IN (…).
    const groups = new Map<string, { ris: number[]; set: Record<string, SqlValue> }>();
    for (const [ri, set] of Object.entries(byRow)) {
      const sig = JSON.stringify(Object.entries(set).sort(([a], [b]) => a.localeCompare(b)));
      const g = groups.get(sig);
      if (g) g.ris.push(Number(ri)); else groups.set(sig, { ris: [Number(ri)], set });
    }
    const keyOf = (ri: number) => Object.fromEntries(t.pk.map(i => [colName(i), result.rows[ri][i]]));
    const bodies = [...groups.values()].map(({ ris, set }) => ({ ris, body: { alias: alias.alias, op: 'update' as const, db: t.db, table: t.table, pk: ris.length === 1 ? keyOf(ris[0]) : ris.map(keyOf), set, dryRun: true } }));
    const rowCount = Object.keys(byRow).length;
    openEditPreview('save', bodies, `${alias.prod ? 'Change' : 'Save'} ${pendingCount} value${pendingCount === 1 ? '' : 's'} in ${t.table}`, `Save ${rowCount} row${rowCount === 1 ? '' : 's'}`);
  };
  const deleteRow = (ri: number) => {
    const t = editInfo?.target;
    if (!t || !result || !alias) return;
    if (pendingCount && !alias.prod) { actions.toast('Save or discard the unsaved changes first.', 'error'); return; }
    openEditPreview('delete', [{ ris: [ri], body: { alias: alias.alias, op: 'delete', db: t.db, table: t.table, pk: Object.fromEntries(t.pk.map(i => [colName(i), result.rows[ri][i]])), dryRun: true } }], `Delete a row from ${t.table}`, 'Delete row');
  };
  // Runs the previewed statements one by one (each may cover several rows); a failure stops the rest, and what was saved stays saved (and shows in the grid).
  const confirmEdit = async () => {
    const p = editPrev;
    if (!p || p.readOnly) return;
    const mark = (i: number, patch: Partial<EditItem>) => setEditPrev(x => x && { ...x, items: x.items.map((it, j) => j === i ? { ...it, ...patch } : it) });
    for (let i = 0; i < p.bodies.length; i++) {
      const { ris, body } = p.bodies[i];
      mark(i, { status: 'running' });
      try {
        await api.sqlEdit({ ...body, dryRun: false });
        mark(i, { status: 'done' });
        setResults(x => {
          const r = x[p.key];
          if (!r) return x;
          let rows = r.rows.slice();
          if (p.kind === 'delete') rows = rows.filter((_, j) => !ris.includes(j));
          else for (const ri of ris) rows[ri] = rows[ri].map((v, c) => { const k = columns[c] && colName(c); return k && body.set && k in body.set ? body.set[k] : v; });
          return { ...x, [p.key]: { ...r, rows, version: r.version + 1 } };
        });
        setUi(u => {
          const cur = u[p.key]; if (!cur) return u;
          const edits = Object.fromEntries(Object.entries(cur.edits).filter(([k]) => !ris.includes(Number(k.split(':')[0]))));
          return { ...u, [p.key]: { ...cur, edits, selection: p.kind === 'delete' ? null : cur.selection } };
        });
      } catch (err: any) {
        mark(i, { status: 'failed', error: err.message });
        break;
      }
    }
    api.sqlHistory().then(setHistory).catch(() => {});
  };

  // Pinned results: a copy of a result that no later run replaces. The live "Result" tab takes the next run.
  const pin = (key: string) => {
    if (!active) return;
    const r = results[key];
    if (!r || r.status === 'running') return;
    if (!canPin(slots)) { actions.toast('At most 8 results can be pinned. Close one first.', 'error'); return; }
    const n = ++pinCount.current, pk = `${active.id}:p${n}-${Math.random().toString(36).slice(2, 5)}`, id = active.id;
    setResults(x => ({ ...x, [pk]: { ...r } }));
    setUi(u => ({ ...u, [pk]: { ...(u[key] || freshUi()) } }));
    lastReq.current[pk] = lastReq.current[key] || lastReq.current[id];
    setSlotsBy(sl => ({ ...sl, [id]: [{ key: pk, label: r.statement.replace(/\s+/g, ' ').slice(0, 22) || `Pin ${n}`, kind: 'pin' as const }, ...(sl[id] || [])] }));
    setViews(v => ({ ...v, [id]: pk }));
  };
  const closeSlot = (key: string) => {
    if (!active) return;
    const id = active.id;
    setSlotsBy(sl => ({ ...sl, [id]: (sl[id] || []).filter(x => x.key !== key) }));
    setResults(x => { const { [key]: _, ...rest } = x; return rest; });
    setViews(v => v[id] === key ? { ...v, [id]: id } : v);
  };
  // Alt+[ and Alt+]: the live result, then the others in the order shown.
  const stepResult = (dir: 1 | -1) => {
    if (!active) return;
    const keys = [active.id, ...slots.map(x => x.key)], i = keys.indexOf(vk);
    setViews(v => ({ ...v, [active.id]: keys[(i + dir + keys.length) % keys.length] }));
  };

  // One statement as a promise, its result going to `key`; `onAbort` receives the way to stop it.
  const runOne = (req: SqlRunRequest, key: string, onAbort: (abort: () => void) => void) => new Promise<SqlResult>(resolve => {
    lastReq.current[key] = req;
    const { abort } = startRun(req, r => {
      setResults(x => ({ ...x, [key]: r }));
      if (req.session) noteTx(req.session, r);
      if (r.status === 'running') return;
      if (r.status === 'done') for (const t of resultTables(r.columns)) tableMeta(req.alias, t.db, t.table).then(() => setMetaTick(n => n + 1), () => {});
      resolve(r);
    });
    onAbort(abort);
  });
  // Run script: every statement in order, one result tab each, stopped at the first error. Each one goes through the server's classifier
  // on its own, so a prod connection still takes reads only.
  const execScript = async (id: string, stmts: string[], a: { alias: string }, db: string | null, values: Record<string, string>, confirmed: boolean) => {
    aborts.current[id]?.();
    const key = (i: number) => `${id}:s${i}`;
    const items: ScriptRun['items'] = stmts.map((text, i) => ({ text, key: key(i), status: 'waiting', rows: null, affected: null, ms: null, error: null }));
    setResults(x => Object.fromEntries(Object.entries(x).filter(([k]) => !/:s\d+$/.test(k) || !k.startsWith(`${id}:`))));
    setScripts(sc => ({ ...sc, [id]: { items, running: true } }));
    setSlotsBy(sl => ({ ...sl, [id]: [...(sl[id] || []).filter(x => x.kind === 'pin'), { key: `${id}:sum`, label: 'Script', kind: 'summary' as const },
      ...stmts.map((t, i) => ({ key: key(i), label: `${i + 1} ${t.replace(/\s+/g, ' ').slice(0, 14)}`, kind: 'script' as const }))] }));
    setViews(v => ({ ...v, [id]: `${id}:sum` }));
    let stopped = false, current: (() => void) | null = null;
    aborts.current[id] = () => { stopped = true; current?.(); };
    const patch = (i: number, p: Partial<ScriptRun['items'][number]>) => setScripts(sc => sc[id] ? { ...sc, [id]: { ...sc[id], items: sc[id].items.map((x, j) => j === i ? { ...x, ...p } : x) } } : sc);
    for (let i = 0; i < stmts.length; i++) {
      if (stopped) { for (let j = i; j < stmts.length; j++) patch(j, { status: 'skipped' }); break; }
      patch(i, { status: 'running' });
      const r = await runOne({ alias: a.alias, text: stmts[i], cursor: 0, db, limit: 'auto', params: values, confirm: confirmed, session: id }, key(i), ab => { current = ab; });
      if (r.status === 'error') {
        patch(i, { status: 'error', error: r.error?.code === 'CONFIRM' ? 'Needs a confirmation: run it on its own' : r.error?.message || 'Failed', ms: r.ms });
        for (let j = i + 1; j < stmts.length; j++) patch(j, { status: 'skipped' });
        break;
      }
      patch(i, { status: 'done', rows: r.columns.length ? r.rows.length : null, affected: r.affected, ms: r.ms });
    }
    delete aborts.current[id];
    setScripts(sc => sc[id] ? { ...sc, [id]: { ...sc[id], running: false } } : sc);
    api.sqlHistory().then(setHistory).catch(() => {});
  };
  // A script's values, writes and run, in that order.
  const scriptFlow = (stmts: string[], values: Record<string, string>) => {
    if (!active || !alias) return;
    const writes = alias.prod ? [] : stmts.filter(t => classifyWrite(t).write);
    if (writes.length) { setScriptAsk({ tab: active.id, stmts, values, alias: alias.alias, db: active.db, writes }); return; }
    execScript(active.id, stmts, alias, active.db, values, false);
  };
  const runScript = () => {
    if (!active || !alias || active.kind === 'processes' || script?.running) return;
    const snap = editors.current[active.id]?.snapshot();
    if (!snap) return;
    const stmts = splitSql(snap.selection ? snap.text.slice(snap.selection.from, snap.selection.to) : snap.text).map(x => x.text);
    if (!stmts.length) { actions.toast('Nothing to run.', 'error'); return; }
    if (stmts.length > 100) { actions.toast(`${stmts.length} statements is more than a script takes (100).`, 'error'); return; }
    const bad = alias.prod ? stmts.findIndex(t => !classify(t).ok) : -1;
    if (bad >= 0) { actions.toast(`Statement ${bad + 1} is not a read, and ${alias.alias} is read-only. Nothing ran.`, 'error'); return; }
    const withParams = stmts.filter(t => paramsOf(t).length);
    if (withParams.length) { setAsk({ tab: active.id, req: { alias: alias.alias, text: '', cursor: 0 }, params: withParams.flatMap(t => paramsOf(t)), statement: withParams.join('\n\n'), markErrors: false, script: stmts }); return; }
    scriptFlow(stmts, {});
  };

  // Keys inside the view. Alt, not Ctrl: Ctrl+T, Ctrl+W and Ctrl+R belong to the browser when Fleet runs in a tab.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape' && (live?.status === 'running' || script?.running)) { e.preventDefault(); cancel(); return; }
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.code === 'KeyT') { e.preventDefault(); addTab(); }
      else if (e.code === 'KeyW' && active) { e.preventDefault(); closeTab(active.id); }
      else if (e.code === 'KeyR' && active && result && result.status !== 'running') { e.preventDefault(); const modes: TabUi['mode'][] = ['grid', 'record', ...(isJsonPlan(result) ? ['plan' as const] : [])]; patchUi(vk, { mode: modes[(modes.indexOf(tui.mode) + 1) % modes.length] }); }
      else if (e.code === 'KeyS' && pendingCount) { e.preventDefault(); saveEdits(); }
      else if (e.code === 'Enter') { e.preventDefault(); runScript(); }
      else if (e.code === 'KeyP' && active && !summary) { e.preventDefault(); pin(vk); }
      else if (e.code === 'BracketRight') { e.preventDefault(); stepResult(1); }
      else if (e.code === 'BracketLeft') { e.preventDefault(); stepResult(-1); }
      else if (/^Digit[1-9]$/.test(e.code) && tabs) { const t = tabs[Number(e.code.slice(5)) - 1]; if (t) { e.preventDefault(); setActiveId(t.id); } }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  // Elapsed time while anything runs: the result on screen, a script, or a query in another tab (its tab shows the time).
  const anyRunning = Object.values(results).some(r => r.status === 'running') || Object.values(scripts).some(sc => sc?.running);
  useEffect(() => {
    if (!anyRunning) return;
    const h = setInterval(() => tick(n => n + 1), 100);
    return () => clearInterval(h);
  }, [anyRunning]);

  // Draggable splits: the left pane's width, and the editor's share of the height (per tab).
  const right = useRef<HTMLDivElement>(null);
  const dragLeft = (e: RPointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX, w0 = leftW;
    const move = (ev: PointerEvent) => setLeftW(Math.max(180, Math.min(520, w0 + ev.clientX - x0)));
    const up = (ev: PointerEvent) => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); writeLs('fleet.sql.left', Math.max(180, Math.min(520, w0 + ev.clientX - x0))); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  };
  const dragSplit = (e: RPointerEvent) => {
    if (!active || !right.current) return;
    e.preventDefault();
    const box = right.current.getBoundingClientRect(), id = active.id;
    const move = (ev: PointerEvent) => patchTab(id, { split: Math.max(0.12, Math.min(0.85, (ev.clientY - box.top) / box.height)) });
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); document.body.style.cursor = ''; };
    addEventListener('pointermove', move); addEventListener('pointerup', up); document.body.style.cursor = 'row-resize';
  };

  // Result shaping shared by the grid, the record view, copying, and sending.
  const columns = result?.columns || [];
  const visible = useMemo(() => columns.map((_, i) => i).filter(i => !tui.hidden.includes(i)), [columns, tui.hidden]);
  const order = useOrder(columns, result?.rows || [], result?.version || 0, visible, tui.filter, tui.sort);
  const recordPos = Math.min(tui.record, Math.max(0, order.length - 1));
  const keys = useMemo(() => alias && info ? {
    fk: (c: number) => columns[c] ? fkOf(alias.alias, columns[c], info.fkGuesses || {}) : null,
    pk: (c: number) => columns[c] ? pkOf(alias.alias, columns[c]) : null,
  } : undefined, [alias?.alias, columns, info, metaTick]);
  const recordRow = result && order.length ? result.rows[order[tui.selection && tui.selection.kind !== 'col' && tui.mode === 'grid' ? tui.selection.r : recordPos]] : null;

  const shareData = (): ShareData | null => {
    if (!active || !alias) return null;
    const statement = result?.statement || (editors.current[active.id] && statementAt(editors.current[active.id]!.snapshot().text, editors.current[active.id]!.snapshot().cursor)?.text) || '';
    return { alias: alias.alias, prod: alias.prod, db: active.db, statement,
      columns: visible.map(i => columns[i]), rows: order.map(i => visible.map(c => result!.rows[i][c])), rowCount: result?.rows.length || 0,
      ms: result?.ms ?? null, truncated: !!result?.truncated, autoLimited: !!result?.autoLimited, error: result?.error?.message || null,
      record: tui.mode === 'record' && recordRow ? visible.map(c => recordRow[c]) : null };
  };
  const sendMenu = (e: React.MouseEvent) => openMenu(e, [
    { label: 'Share the result', icon: MessageSquareShare, onSelect: () => setShare('result') },
    { label: 'Write a query for…', onSelect: () => setShare('write') },
    { label: 'Explain this query', onSelect: () => setShare('explain') },
    { label: 'Fix this error', disabled: result?.status !== 'error', onSelect: () => setShare('fix') },
  ]);
  const columnsMenu = (e: React.MouseEvent) => {
    if (!active) return;
    const id = vk, hidden = tui.hidden;
    const items: MenuItem[] = [
      { label: 'Show all', disabled: !hidden.length, onSelect: () => patchUi(id, { hidden: [] }) },
      { label: 'Hide all-NULL columns', onSelect: () => patchUi(id, { hidden: columns.map((_, i) => i).filter(i => result!.rows.every(r => r[i] == null)) }) },
      'separator',
      ...columns.map((c, i): MenuItem => ({ label: `${hidden.includes(i) ? '◻' : '☑'}  ${c.name}`, onSelect: () => patchUi(id, { hidden: hidden.includes(i) ? hidden.filter(x => x !== i) : [...hidden, i] }) })),
    ];
    openMenu(e, items);
  };

  if (infoError && !info?.aliases.length) return <Empty title="The SQL view is not set up">{infoError}</Empty>;
  if (!tabs || !info) return <div className="m-auto text-[12px] text-fg-faint">Loading…</div>;

  const running = live?.status === 'running' || !!script?.running;
  const split = active?.split ?? 0.4;
  const envOf = (a: string) => info.aliases.find(x => x.alias === a);

  return (
    <div className="sql-view" style={{ gridTemplateColumns: `${leftW}px 5px minmax(0, 1fr)` }}>
      <LeftPane mode={pane} onMode={m => { setPane(m); writeLs('fleet.sql.pane', m); }}
        alias={alias?.alias || ''} schema={schema || null} schemaError={alias ? schemaErr[alias.alias] || null : null} loading={!!(alias && schemaBusy[alias.alias])}
        onRefresh={() => alias && loadSchema(alias.alias, true)} columns={(alias && cols[alias.alias]) || {}} loadColumns={db => alias && loadColumns(alias.alias, db)}
        history={history} lookups={info.lookups} onInsert={t => active && editors.current[active.id]?.insert(t)} onQuery={openQuery} onLookup={openLookup}
        onEditLookup={setLookupEdit} currentSql={currentSql}
        saved={<SavedPane saved={saved} snippets={snippets} onOpen={openSaved} onEdit={s => setSaveEdit({ ...s })} onSaveCurrent={() => saveCurrent()}
          onDelete={s => api.sqlDeleteSaved(s.id).then(all => { setSaved(all); actions.toast(`Deleted ${s.name}`); }).catch(err => actions.toast(err.message, 'error'))}
          onEditSnippet={setSnippetEdit} onInsertSnippet={s => active && editors.current[active.id]?.insertSnippet(s.body)}
          onDeleteSnippet={name => api.sqlDeleteSnippet(name).then(setSnippets).catch(err => actions.toast(err.message, 'error'))} />}
        onDeleteLookup={name => api.sqlDeleteLookup(name).then(l => { setLookups(l); actions.toast(`Deleted ${name}`); }).catch(err => actions.toast(err.message, 'error'))} />
      <div className="sql-vsplit" onPointerDown={dragLeft} role="separator" aria-orientation="vertical" aria-label="Resize the schema pane" />

      <div className="flex min-h-0 min-w-0 flex-col">
        <div className="sql-tabs" role="tablist" aria-label="Query tabs">
          {tabs.map((t, i) => {
            const env = envOf(t.alias), r = results[t.id];
            return (
              <div key={t.id} role="tab" aria-selected={t.id === activeId} className={`sql-tab ${t.id === activeId ? 'is-active' : ''} ${env?.prod ? 'prod' : ''}`}
                onClick={() => setActiveId(t.id)} onDoubleClick={() => setRenaming(t.id)} onAuxClick={e => { if (e.button === 1) closeTab(t.id); }} onContextMenu={e => tabMenu(e, t)}
                title={`${t.title} · ${t.alias}${i < 9 ? `  (Alt+${i + 1})` : ''}
Double-click to rename; right-click for more`}>
                <span className={`dot ${r?.status === 'running' ? '' : ''}`} data-s={r?.status === 'running' ? 'running' : txs[t.id] ? 'blocked' : env?.prod ? 'failed' : 'done'} aria-hidden="true" />
                {renaming === t.id
                  ? <input autoFocus className="sql-tab-input" defaultValue={t.title} onBlur={e => { patchTab(t.id, { title: e.target.value.trim() || t.title }); setRenaming(null); }}
                    onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null); }} onClick={e => e.stopPropagation()} />
                  : <span className="truncate">{t.title}</span>}
                {t.id !== activeId && results[t.id]?.status === 'running' && <span className="sql-tab-time num" title="Running">{elapsed(Date.now() - results[t.id].startedAt, true)}</span>}
                <button className="sql-tab-x" aria-label={`Close ${t.title}`} onClick={e => { e.stopPropagation(); closeTab(t.id); }}><X size={12} /></button>
              </div>
            );
          })}
          <button className="iconbtn h-7 w-7 flex-none" aria-label="New query tab (Alt+T)" title="New query tab (Alt+T)" onClick={() => addTab()}><Plus size={14} /></button>
        </div>

        {active && active.kind === 'processes' && alias && <ProcessesPanel key={active.id} alias={alias} aliases={info.aliases} onAlias={a => patchTab(active.id, { alias: a })}
          onLogin={() => setLogin(true)} onOpenQuery={sql => openQuery(sql, { alias: active.alias, title: 'From processes' })} />}
        {/* Query tabs stay mounted behind a Processes tab, so their editors keep undo history. */}
        {active && <div style={{ display: active.kind === 'processes' ? 'none' : 'contents' }}>
          <div className="sql-toolbar">
            <label className={`sql-conn ${alias?.prod ? 'prod' : 'dev'}`} title={alias?.prod ? 'Production reader: read-only' : 'Development: reads and writes, each statement committed as it runs unless the tab has a transaction open (START TRANSACTION … COMMIT)'}>
              <Database size={13} aria-hidden="true" />
              <select value={active.alias} onChange={async e => { const next = e.target.value; if (await releaseTx(active.id, `Switch this tab to ${next}?`)) patchTab(active.id, { alias: next, db: null }); }} aria-label="Connection">
                {info.aliases.map(a => <option key={a.alias} value={a.alias}>{a.alias}{a.prod ? ' (PRD)' : ''}</option>)}
              </select>
              <ChevronDown size={12} aria-hidden="true" />
            </label>
            <button className="iconbtn h-7 w-7 flex-none" onClick={() => setLogin(true)} title={`Username and password for ${active.alias}`} aria-label={`Login for ${active.alias}`}><KeyRound size={14} /></button>
            <label className="sql-conn" title="Default database for unqualified names">
              <select value={active.db || ''} onChange={e => patchTab(active.id, { db: e.target.value || null })} aria-label="Default database">
                <option value="">no default db</option>
                {(schema?.databases || []).map(d => <option key={d.name} value={d.name}>{d.name}</option>)}
              </select>
              <ChevronDown size={12} aria-hidden="true" />
            </label>
            <span className="sql-tsep" />
            {running
              ? <button className="btn sm danger" onClick={cancel} title="Esc"><Ban size={13} aria-hidden="true" /> Cancel{live?.status === 'running' ? <span className="num">· {elapsed(Date.now() - live.startedAt, true)}</span> : null}</button>
              : <button className="btn sm primary" onClick={() => run('auto')} title={`Run the statement under the cursor (Ctrl+Enter). Adds LIMIT ${info.autoLimit} when there is none.`}><Play size={13} aria-hidden="true" /> Run</button>}
            <button className="btn sm ghost" onClick={runScript} disabled={running} title="Run every statement in the tab, one result tab each, stopping at the first error (Alt+Enter). Select some to run only those."><ListChecks size={13} aria-hidden="true" /> Script</button>
            <button className="btn sm ghost" onClick={() => run('max')} disabled={running} title={`Run up to ${info.maxRows.toLocaleString()} rows (Ctrl+Shift+Enter)`}><PlayCircle size={13} aria-hidden="true" /> {info.maxRows.toLocaleString()}</button>
            <button className="btn sm ghost" onClick={explain} disabled={running} title="EXPLAIN the statement (Ctrl+Shift+E)"><Gauge size={13} aria-hidden="true" /> Explain</button>
            <button className="btn sm ghost" onClick={format} title="Format (Ctrl+Shift+F)"><AlignLeft size={13} aria-hidden="true" /> Format</button>
            <button className="btn sm ghost" onClick={() => openProcesses(active.alias)} title={`Live processes on ${active.alias}: what runs, for how long, and Kill`}><Activity size={13} aria-hidden="true" /> Processes</button>
            <span className="grow" />
            <button className="btn sm ghost" onClick={sendMenu} title="Send the statement and result to a chat"><MessageSquareShare size={13} aria-hidden="true" /> Send to chat <ChevronDown size={12} aria-hidden="true" /></button>
            <div className="sql-seg" role="tablist" aria-label="Result view">
              <button role="tab" aria-selected={tui.mode === 'grid'} onClick={() => patchUi(vk, { mode: 'grid' })} title="Grid"><Table size={13} aria-label="Grid" /></button>
              <button role="tab" aria-selected={tui.mode === 'record'} onClick={() => patchUi(vk, { mode: 'record' })} title="Record (Alt+R)"><Rows3 size={13} aria-label="Record" /></button>
              {result && isJsonPlan(result) && <button role="tab" aria-selected={tui.mode === 'plan'} onClick={() => patchUi(vk, { mode: 'plan' })} title="Plan (Alt+R)"><Gauge size={13} aria-label="Plan" /></button>}
            </div>
          </div>

          {txs[active.id] && <TxBar tx={txs[active.id]!} onCommit={() => endTx(active.id, 'commit')} onRollback={() => endTx(active.id, 'rollback')} />}
          <div ref={right} className="relative flex min-h-0 flex-1 flex-col">
            <div className={`sql-editor-wrap ${alias?.prod ? 'prod' : ''}`} style={{ height: `${split * 100}%` }}>
              {tabs.filter(t => t.kind !== 'processes').map(t => (
                <div key={t.id} className="h-full" style={{ display: t.id === activeId ? 'block' : 'none' }}>
                  <SqlEditor ref={h => { editors.current[t.id] = h; }} value={t.text} onChange={text => patchTab(t.id, { text })}
                    schema={t.id === activeId ? completion : {}} defaultSchema={t.db || undefined} onRun={run} onFormat={format} onExplain={explain} snippets={snippets} onSave={saveCurrent}
                    columns={columnCompletion((db, table) => tableColumnsFor(t.alias, db, table), () => t.db)} />
                </div>
              ))}
            </div>
            <div className="sql-hsplit" onPointerDown={dragSplit} role="separator" aria-orientation="horizontal" aria-label="Resize the editor" />
            <div className="flex min-h-0 flex-1 flex-col bg-surface">
              {slots.length > 0 && <ResultTabs slots={slots} view={vk} liveKey={active.id} results={results} onView={k => setViews(v => ({ ...v, [active.id]: k }))} onClose={closeSlot} onPin={pin} />}
              {running && <div className="sql-progress" aria-hidden="true" />}
              {live?.status === 'running' && vk === active.id && !live.rows.length && <RunningClock result={live} alias={alias} timeoutMs={info.timeoutMs} onCancel={cancel} />}
              {summary && script && <ScriptSummary run={script} onView={k => setViews(v => ({ ...v, [active.id]: k }))} />}
              {result?.notice && running && <div className="sql-banner warn">{result.notice}</div>}
              {result?.status === 'error' && result.error && (
                <div className="sql-banner crit" role="alert">
                  <span className="grow mono whitespace-pre-wrap">{result.error.message}{result.error.line ? `  (line ${result.error.line})` : ''}</span>
                  {/denied|access/i.test(result.error.message) && <button className="btn sm" onClick={() => setLogin(true)}><KeyRound size={12} aria-hidden="true" /> Set login</button>}
                  <button className="btn sm" onClick={() => setShare('fix')}>Fix in chat</button>
                </div>
              )}
              {!result && !summary && <EmptyResult history={history.filter(h => h.alias === active.alias).slice(0, 3)} onOpen={h => editors.current[active.id]?.replaceAll(h.sql)} autoLimit={info.autoLimit} />}
              {result && result.columns.length > 0 && <>
                {tui.mode === 'grid' && (
                  <div className="sql-subbar">
                    <div className="sql-search">
                      <Search size={12} aria-hidden="true" />
                      <input value={tui.filter} onChange={e => patchUi(vk, { filter: e.target.value })} placeholder="Filter rows" aria-label="Filter rows" />
                      {tui.filter && <button aria-label="Clear filter" onClick={() => patchUi(vk, { filter: '' })}><X size={11} /></button>}
                    </div>
                    <button className="btn sm ghost" onClick={columnsMenu}><Columns3 size={13} aria-hidden="true" /> Columns{tui.hidden.length ? ` · ${tui.hidden.length} hidden` : ''}</button>
                    {editInfo?.target && <EditBar count={pendingCount} table={editInfo.target.table} readOnly={!!alias?.prod} onSave={saveEdits} onDiscard={() => patchUi(vk, { edits: {} })} />}
                    {tui.sort && <button className="chip" onClick={() => patchUi(vk, { sort: null })} title="Clear sort">sorted by {columns[tui.sort.col]?.name} {tui.sort.dir > 0 ? '↑' : '↓'} ×</button>}
                    <span className="grow" />
                    {tui.filter && <span className="num text-[11px] text-fg-muted">{order.length.toLocaleString()} of {result.rows.length.toLocaleString()}</span>}
                    {exporting
                      ? <button className="chip warn" onClick={exporting.abort} title="Stop the export (the query on the server stops too)">exporting {(exporting.bytes / 1048576).toFixed(1)} MB · Stop</button>
                      : <button className="btn sm ghost" onClick={exportMenu} disabled={result.status === 'running'} title="Download as CSV or Excel"><Download size={13} aria-hidden="true" /> Export <ChevronDown size={12} aria-hidden="true" /></button>}
                  </div>
                )}
                {tui.mode === 'plan' && isJsonPlan(result) ? <ExplainTree json={String(result.rows[0][0])} statement={result.statement} alias={alias?.alias || ''} db={active.db} onTabular={() => explainTabular(result)} />
                  : tui.mode === 'grid'
                  ? <ResultGrid key={`${vk}:${result.startedAt}`} columns={columns} rows={result.rows} version={result.version} order={order} visible={visible}
                    sort={tui.sort} onSort={s => patchUi(vk, { sort: s })} selection={tui.selection} onSelect={s => patchUi(vk, { selection: s })}
                    onHide={c => patchUi(vk, { hidden: [...tui.hidden, c] })} onShowAll={() => patchUi(vk, { hidden: [] })} onFilter={f => patchUi(vk, { filter: f })}
                    onOpenCell={(row, col) => setCell({ tab: vk, row, col })} onRecord={row => patchUi(vk, { mode: 'record', record: Math.max(0, order.indexOf(row)) })}
                    keys={keys} onFollow={follow} onReferencedBy={(target, value) => alias && setRefsOf({ alias: alias.alias, prod: alias.prod, target, value })} onStats={setStatsCol}
                    edit={editInfo?.target ? { readOnly: !!alias?.prod, editable: editInfo.target.editable, pending: tui.edits, onChange: setEdit, onDelete: deleteRow } : undefined} />
                  : <RecordView columns={columns} row={recordRow} position={recordPos} count={order.length} onMove={to => patchUi(vk, { record: to, selection: null })}
                    onOpenCell={col => { const row = result.rows.indexOf(recordRow!); if (row >= 0) setCell({ tab: vk, row, col }); }}
                    keys={keys} onFollow={follow} onReferencedBy={(target, value) => alias && setRefsOf({ alias: alias.alias, prod: alias.prod, target, value })} />}
              </>}
              {result && result.status === 'done' && !result.columns.length && <div className="m-auto text-[12px] text-fg-muted">{result.affected != null ? <><b className="num text-fg">{result.affected.toLocaleString()}</b> row{result.affected === 1 ? '' : 's'} affected. Committed.</> : 'The statement ran and returned no result set.'}</div>}
              {result && result.status === 'done' && result.columns.length > 0 && !result.rows.length && <div className="p-6 text-center text-[12px] text-fg-faint">No rows.</div>}
            </div>
          </div>

          <StatusBar alias={alias} db={active.db} result={result} autoLimit={info.autoLimit} maxRows={info.maxRows} onCancel={cancel} onRunMax={() => run('max')} />
        </div>}
      </div>

      {cell && results[cell.tab] && <CellModal column={results[cell.tab].columns[cell.col]} value={results[cell.tab].rows[cell.row]?.[cell.col] ?? null} onClose={() => setCell(null)} />}
      {login && alias && <CredentialsDialog alias={alias.alias} prod={alias.prod} onClose={() => setLogin(false)}
        onSaved={() => { setSchemaErr(x => { const { [alias.alias]: _, ...rest } = x; return rest; }); if (schemaErr[alias.alias]) loadSchema(alias.alias); }} />}
      {lookupEdit && <LookupEditor initial={lookupEdit} aliases={info.aliases} schema={completion} columnsFor={tableColumnsFor} onClose={() => setLookupEdit(null)} onSaved={setLookups} />}
      {confirm && <ConfirmWrite reason={confirm.reason} statement={confirm.req.selection ? confirm.req.text.slice(confirm.req.selection.from, confirm.req.selection.to).trim() : statementAt(confirm.req.text, confirm.req.cursor)?.text || ''} alias={confirm.req.alias}
        onClose={() => setConfirm(null)} onRun={() => { const c = confirm; setConfirm(null); launch(c.tab, { ...c.req, confirm: true }, true); }} />}
      {saveEdit && <SaveDialog initial={saveEdit} folders={[...new Set(saved.map(s => s.folder))]} aliases={info.aliases} onClose={() => setSaveEdit(null)}
        onSaved={(all, id) => { setSaved(all); const s = all.find(x => x.id === id); if (saveEdit.tab && s) patchTab(saveEdit.tab, { savedId: s.id, title: s.name }); actions.toast(`Saved ${s?.name || ''}`); }} />}
      {snippetEdit && <SnippetEditor initial={snippetEdit} onClose={() => setSnippetEdit(null)} onSaved={setSnippets} />}
      {ask && <ParamsDialog params={ask.params} statement={ask.statement} onClose={() => setAsk(null)} onRun={values => { const a = ask; setAsk(null); if (a.script) scriptFlow(a.script, values); else launch(a.tab, { ...a.req, params: values }, a.markErrors); }} />}
      {editPrev && <EditPreview alias={editPrev.alias} title={editPrev.title} verb={editPrev.verb} readOnly={editPrev.readOnly} items={editPrev.items} loading={editPrev.loading} error={editPrev.error}
        onConfirm={confirmEdit} onClose={() => setEditPrev(null)} />}
      {scriptAsk && <ConfirmWrite reason={`This script changes data on ${scriptAsk.alias}: ${scriptAsk.writes.length} of its ${scriptAsk.stmts.length} statements write, and the ones that run commit one by one. It stops at the first error, and what already ran stays.`}
        statement={scriptAsk.writes.join(';\n\n')} alias={scriptAsk.alias} onClose={() => setScriptAsk(null)}
        onRun={() => { const a = scriptAsk; setScriptAsk(null); execScript(a.tab, a.stmts, { alias: a.alias }, a.db, a.values, true); }} />}
      {statsCol != null && result && columns[statsCol] && alias && <ColumnStats column={columns[statsCol]} values={order.map(i => result.rows[i][statsCol])} loaded={result.rows.length} total={result.rows.length}
        statement={result.statement} req={lastReq.current[vk] || lastReq.current[active!.id]} prod={alias.prod} onFilter={v => { patchUi(vk, { filter: v == null ? '' : String(v) }); }} onClose={() => setStatsCol(null)} />}
      {refsOf && <ReferencedBy alias={refsOf.alias} prod={refsOf.prod} target={refsOf.target} value={refsOf.value} onOpen={openRefs} onClose={() => setRefsOf(null)} />}
      {share && (() => { const d = shareData(); return d ? <SendToChat data={d} intent={share} onClose={() => setShare(null)} /> : null; })()}
      {menu}
    </div>
  );
}

function StatusBar({ alias, db, result, autoLimit, maxRows, onCancel, onRunMax }: { alias: { alias: string; prod: boolean } | null; db: string | null; result: SqlResult | undefined; autoLimit: number; maxRows: number; onCancel: () => void; onRunMax: () => void }) {
  const running = result?.status === 'running';
  const ms = running ? Date.now() - result!.startedAt : result?.ms;
  return (
    <div className={`sql-status ${alias?.prod ? 'prod' : ''}`} role="status">
      <span className={`sql-env ${alias?.prod ? 'prod' : 'dev'}`}><ShieldCheck size={11} aria-hidden="true" /> {alias?.prod ? 'PRD · read-only' : 'DEV · read-write'}</span>
      <span className="text-fg-muted">{alias?.alias}{db ? ` / ${db}` : ''}</span>
      <span className="grow" />
      {result?.autoLimited && <button className="chip warn" onClick={onRunMax} title={`Run again with up to ${maxRows.toLocaleString()} rows`}>LIMIT {autoLimit} added · Ctrl+Shift+Enter for {maxRows.toLocaleString()}</button>}
      {result?.truncated && <span className="chip warn" title="The query was stopped at the row cap. Narrow the WHERE or add a LIMIT.">capped at {maxRows.toLocaleString()} rows</span>}
      {result && (result.affected != null
        ? <span className="num">{result.affected.toLocaleString()} row{result.affected === 1 ? '' : 's'} affected</span>
        : <span className="num">{result.rows.length.toLocaleString()} row{result.rows.length === 1 ? '' : 's'}</span>)}
      {ms != null && <span className={`num ${running ? 'text-fg' : 'text-fg-muted'}`}>{running ? elapsed(ms) : ms < 1000 ? `${ms} ms` : elapsed(ms)}</span>}
      {running && <button className="chip crit" onClick={onCancel}>Cancel · Esc</button>}
    </div>
  );
}

function EmptyResult({ history, onOpen, autoLimit }: { history: SqlHistoryEntry[]; onOpen: (h: SqlHistoryEntry) => void; autoLimit: number }) {
  const keys: [string[], string][] = [[['Ctrl', 'Enter'], 'run the statement under the cursor'], [['Ctrl', 'Shift', 'Enter'], 'run with the bigger row cap'], [['Ctrl', 'Shift', 'E'], 'EXPLAIN it'],
    [['Ctrl', 'Shift', 'F'], 'format'], [['Alt', 'R'], 'grid or record view'], [['Ctrl', 'click'], 'open the row a key cell points at'], [['Alt', 'Enter'], 'run every statement as a script'], [['Alt', 'P'], 'pin this result'], [['F2'], 'edit the selected cell (results of one table; on prod it only drafts)'], [['Alt', 'S'], 'preview and save cell edits (prod: show the SQL)'], [['Alt', '[ ]'], 'switch result tabs'], [['Ctrl', 'S'], 'save the query'], [['Tab'], 'after a snippet name (cbj, case, hist) expands it'], [['Alt', 'T'], 'new tab'], [['Alt', 'W'], 'close tab'], [['Esc'], 'cancel a running query']];
  return (
    <div className="m-auto grid max-w-[560px] gap-4 p-6 text-[12px] text-fg-muted">
      <div className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-1.5">
        {keys.map(([k, what]) => <div key={what} className="contents"><span className="flex gap-1">{k.map(x => <Kbd key={x}>{x}</Kbd>)}</span><span>{what}</span></div>)}
      </div>
      <div className="text-fg-faint">Prod connections are read-only: cell edits there show the UPDATE that would make them, and nothing runs. Dev connections run anything, each statement committed as it runs unless you START TRANSACTION (then nothing is kept until COMMIT), and ask first before an UPDATE or DELETE with no WHERE, a TRUNCATE or a DROP. A SELECT without a LIMIT gets LIMIT {autoLimit}.</div>
      {history.length > 0 && <div className="grid gap-1">
        <div className="section-title !m-0 !h-auto !p-0"><LayoutList size={11} aria-hidden="true" /> Recent on this connection</div>
        {history.map(h => <button key={h.at} className="sql-hist" onClick={() => onOpen(h)}><div className="text-[10.5px] text-fg-faint">{age(h.at)} ago</div><div className="sql-hist-sql">{h.sql}</div></button>)}
      </div>}
    </div>
  );
}

/** The second look before a risky write on dev. Cancel is the default button; running it takes a click or Ctrl+Enter. */
function ConfirmWrite({ reason, statement, alias, onClose, onRun }: { reason: string; statement: string; alias: string; onClose: () => void; onRun: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className="w-[min(620px,94vw)]" onClose={onClose}
      onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); onRun(); } }}>
      <h2>Run this on {alias}?</h2>
      <p className="mb-3 text-[12.5px] text-fg">{reason} It commits as soon as it runs.</p>
      <pre className="sql-pre mb-4 max-h-[240px] overflow-auto rounded-lg border border-line bg-raised">{statement}</pre>
      <div className="flex justify-end gap-2">
        <button className="btn" autoFocus onClick={() => ref.current?.close()}>Cancel</button>
        <button className="btn danger" onClick={onRun}>Run it</button>
      </div>
    </dialog>
  );
}

/** While a tab holds a transaction: what is pending, for how long, when the idle limit rolls it back, and Commit or Rollback. */
function TxBar({ tx, onCommit, onRollback }: { tx: SqlTx; onCommit: () => void; onRollback: () => void }) {
  const [, setNow] = useState(0);
  useEffect(() => { const h = setInterval(() => setNow(n => n + 1), 15000); return () => clearInterval(h); }, []);
  const mins = (ms: number) => ms < 60000 ? `${Math.max(0, Math.round(ms / 1000))}s` : `${Math.round(ms / 60000)}m`;
  const left = tx.lastAt + tx.idleMs - Date.now();
  return (
    <div className="sql-banner warn sql-txbar" role="status">
      <span className="dot" data-s="blocked" aria-hidden="true" />
      <span className="grow">
        <b>Transaction open on {tx.alias}</b> · {tx.statements} statement{tx.statements === 1 ? '' : 's'} · {mins(Date.now() - tx.startedAt)} · nothing is saved until you commit, and rows it changed stay locked for everyone else.
        <span className="text-fg-muted"> Rolls back after {mins(tx.idleMs)} idle{left < 5 * 60000 ? ` (in ${mins(left)})` : ''}.</span>
      </span>
      <button className="btn sm" onClick={onRollback} title="ROLLBACK: undo everything since START TRANSACTION"><Undo2 size={13} aria-hidden="true" /> Rollback</button>
      <button className="btn sm primary" onClick={onCommit} title="COMMIT: keep everything since START TRANSACTION"><CheckCheck size={13} aria-hidden="true" /> Commit</button>
    </div>
  );
}

/** Elapsed time as people read it: 0.4 s, 12.4 s, then 1:05 and 1:02:03. `short` drops the tenths past ten seconds, for tight spots. */
function elapsed(ms: number, short = false): string {
  const s = Math.max(0, ms) / 1000;
  if (s < 60) return s < 10 || !short ? `${s.toFixed(1)} s` : `${Math.floor(s)} s`;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

/** While a query runs and nothing has come back yet: how long it has been, where it runs, and Cancel. Past ten seconds, how long until the
 *  server's time limit stops it. Rows arriving replace this with the grid, and the status bar keeps counting. */
function RunningClock({ result, alias, timeoutMs, onCancel }: { result: SqlResult; alias: { alias: string; prod: boolean } | null; timeoutMs: number; onCancel: () => void }) {
  const ms = Date.now() - result.startedAt;
  const left = timeoutMs - ms;
  return (
    <div className="sql-clock" role="status" aria-live="off">
      <div className="sql-clock-time num">{elapsed(ms)}</div>
      <div className="text-[12px] text-fg-muted">Running on <b className={alias?.prod ? 'text-crit' : 'text-fg'}>{alias?.alias}</b>{result.statement ? <> · <span className="mono">{result.statement.replace(/s+/g, ' ').slice(0, 80)}{result.statement.length > 80 ? '…' : ''}</span></> : null}</div>
      {ms > 10000 && left > 0 && <div className="text-[11.5px] text-fg-faint">The server stops it at {elapsed(timeoutMs, true)}, in {elapsed(left, true)}.</div>}
      <button className="btn sm danger mt-1" onClick={onCancel}><Ban size={13} aria-hidden="true" /> Cancel · Esc</button>
    </div>
  );
}
