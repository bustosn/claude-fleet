import mysql from 'mysql2';

type Key = Record<string, string | number | null>;
/** Edits to rows of one table, built here from the table's own primary key and the values to change. The browser never sends SQL for an
 *  edit: it names the table, the key (or several keys, for rows that all get the same change) and the new values, and the statement is
 *  made (and shown in the preview) from those alone. */
export interface EditSpec { op: 'update' | 'delete'; db: string; table: string; pk: Key | Key[]; set?: Record<string, string | number | null> }

const NAME = /^[\w$]+$/;
export const quoteName = (n: string) => `\`${n}\``;

/** `UPDATE db.table SET a = ?, b = ? WHERE pk = ? LIMIT 1`, escaped through mysql2. Every primary-key column must be given (NULL is refused:
 *  `= NULL` matches nothing, and a key that is NULL does not identify a row), and every changed column must be one of the table's columns.
 *  Several keys make one statement for all their rows: `WHERE id IN (1, 2, 3) LIMIT 3`, or `(a, b) IN ((1, 'x'), (2, 'y'))` for a composite
 *  key. `rows` is how many distinct keys there are, which is how many rows the statement must match. */
export function buildEdit(e: EditSpec, columns: string[], pkCols: string[]): { sql: string; countSql: string; rows: number } {
  if (!NAME.test(e.db) || !NAME.test(e.table)) throw new Error('Not a table name.');
  if (!pkCols.length) throw new Error(`${e.db}.${e.table} has no primary key, so a single row cannot be identified. Edit it with a statement instead.`);
  const have = new Set(columns.map(c => c.toLowerCase()));
  const keys = Array.isArray(e.pk) ? e.pk : [e.pk];
  if (!keys.length) throw new Error('No row was given.');
  // Each key as its escaped values in primary-key order; the same row named twice counts once.
  const tuples = [...new Set(keys.map(k => {
    const given = Object.keys(k || {});
    if (given.length !== pkCols.length || !pkCols.every(c => given.some(g => g.toLowerCase() === c.toLowerCase()))) throw new Error(`The primary key is (${pkCols.join(', ')}); every part of it must be given.`);
    return JSON.stringify(pkCols.map(c => {
      const v = Object.entries(k).find(([g]) => g.toLowerCase() === c.toLowerCase())![1];
      if (v == null) throw new Error(`${c} is NULL; a row cannot be identified by it.`);
      return mysql.escape(v);
    }));
  }))].map(t => JSON.parse(t) as string[]);
  const where = tuples.length === 1 ? pkCols.map((c, i) => `${quoteName(c)} = ${tuples[0][i]}`).join(' AND ')
    : pkCols.length === 1 ? `${quoteName(pkCols[0])} IN (${tuples.map(t => t[0]).join(', ')})`
    : `(${pkCols.map(quoteName).join(', ')}) IN (${tuples.map(t => `(${t.join(', ')})`).join(', ')})`;
  const rows = tuples.length;
  const target = `${quoteName(e.db)}.${quoteName(e.table)}`;
  const countSql = `SELECT COUNT(*) AS n FROM ${target} WHERE ${where}`;
  if (e.op === 'delete') return { sql: `DELETE FROM ${target} WHERE ${where} LIMIT ${rows}`, countSql, rows };
  const set = Object.entries(e.set || {});
  if (!set.length) throw new Error('Nothing to change.');
  const parts = set.map(([c, v]) => {
    if (!NAME.test(c) || !have.has(c.toLowerCase())) throw new Error(`${e.table} has no column ${c}.`);
    if (pkCols.some(p => p.toLowerCase() === c.toLowerCase())) throw new Error(`${c} is part of the primary key; changing it is not an edit.`);
    return `${quoteName(c)} = ${v == null ? 'NULL' : mysql.escape(v)}`;
  });
  return { sql: `UPDATE ${target} SET ${parts.join(', ')} WHERE ${where} LIMIT ${rows}`, countSql, rows };
}
