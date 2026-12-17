// List editing for the notes textarea. Notes stay plain text ("- item", "1. item", "- [ ] task"); these helpers only work out edits.
// Each returns the replacement of one span of the text plus where the selection goes, or null to leave the key to the browser.

export interface ListEdit { from: number; to: number; insert: string; selStart: number; selEnd: number }
export type ListKind = 'bullet' | 'number' | 'check';

const MARK = /^(\s*)([-*•+]|\d+[.)])([ \t]+)(\[[ xX]\][ \t]+)?/;
const INDENT = '  ';

/** The lines a selection touches, as a span of the text. A selection that ends at the very start of a line does not take that line. */
function lineSpan(text: string, start: number, end: number) {
  const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const from = text.lastIndexOf('\n', start - 1) + 1;
  const nl = text.indexOf('\n', last);
  return { from, to: nl < 0 ? text.length : nl };
}

/** Enter on a list line starts the next item (the next number, an unchecked box for tasks); Enter on an empty item ends the list (or outdents it). */
export function continueList(text: string, start: number, end: number): ListEdit | null {
  if (start !== end) return null;
  const { from, to } = lineSpan(text, start, end), line = text.slice(from, to), m = MARK.exec(line);
  if (!m || start - from < m[0].length) return null; // not a list line, or the caret is inside the marker
  if (line.slice(m[0].length).trim() === '') {
    if (start !== to) return null;
    const out = m[1].length ? line.slice(Math.min(m[1].length, INDENT.length)) : '';
    return { from, to, insert: out, selStart: from + out.length, selEnd: from + out.length };
  }
  const n = /^\d+/.test(m[2]) ? `${parseInt(m[2], 10) + 1}${m[2].slice(-1)}` : m[2];
  const insert = `\n${m[1]}${n}${m[3]}${m[4] ? '[ ] ' : ''}`;
  return { from: start, to: start, insert, selStart: start + insert.length, selEnd: start + insert.length };
}

/** Tab indents the list line the caret is on, or every line of a multi-line selection; Shift+Tab takes one level back. A caret on a plain line is left to the browser. */
export function shiftLines(text: string, start: number, end: number, out: boolean): ListEdit | null {
  const { from, to } = lineSpan(text, start, end), lines = text.slice(from, to).split('\n');
  if (lines.length === 1 && !MARK.test(lines[0])) return null;
  const deltas: number[] = [];
  const next = lines.map(l => {
    if (!out) { deltas.push(l.trim() ? INDENT.length : 0); return l.trim() ? INDENT + l : l; }
    const cut = /^\t/.test(l) ? 1 : (/^ {1,2}/.exec(l)?.[0].length ?? 0);
    deltas.push(-cut); return l.slice(cut);
  });
  const total = deltas.reduce((a, b) => a + b, 0);
  const selStart = Math.max(from, start + deltas[0]);
  return { from, to, insert: next.join('\n'), selStart, selEnd: Math.max(selStart, end + total) };
}

const kindOf = (m: RegExpExecArray | null): ListKind | null => !m ? null : /^\d/.test(m[2]) ? 'number' : m[4] ? 'check' : 'bullet';

/** The toolbar: turns the lines under the selection into that kind of list, or back into plain lines when they all already are. */
export function toggleList(text: string, start: number, end: number, kind: ListKind): ListEdit {
  const { from, to } = lineSpan(text, start, end), lines = text.slice(from, to).split('\n');
  const targets = lines.some(l => l.trim()) ? lines.map(l => !!l.trim()) : lines.map(() => true);
  const matches = lines.map(l => kindOf(MARK.exec(l)));
  const off = lines.every((_, i) => !targets[i] || matches[i] === kind);
  let n = 0;
  const next = lines.map((l, i) => {
    if (!targets[i]) return l;
    const body = l.replace(MARK, '$1');
    if (off) return body;
    n++;
    const indent = /^\s*/.exec(body)![0], rest = body.slice(indent.length);
    return indent + (kind === 'number' ? `${n}. ` : kind === 'check' ? '- [ ] ' : '- ') + rest;
  });
  const insert = next.join('\n');
  return lines.length === 1 ? { from, to, insert, selStart: from + insert.length, selEnd: from + insert.length }
    : { from, to, insert, selStart: from, selEnd: from + insert.length };
}

/** Ctrl+Enter ticks or unticks the task on the caret's line; on a plain list item it turns it into a task. Anything else is left alone. */
export function toggleTask(text: string, start: number, end: number): ListEdit | null {
  const { from, to } = lineSpan(text, start, end), line = text.slice(from, to), m = MARK.exec(line);
  if (!m) return null;
  const head = m[1] + m[2] + m[3];
  const box = m[4] ? (/[xX]/.test(m[4]) ? '[ ] ' : '[x] ') : '[ ] ';
  const insert = head + box + line.slice(m[0].length), grew = m[4] ? 0 : box.length;
  return { from, to, insert, selStart: start + (start - from > head.length ? grew : 0), selEnd: end + grew };
}

/** Every task item the rendered note draws a checkbox for, in order: where its box letter sits in the text. Fenced code is skipped, as the renderer skips it. */
export function taskBoxes(text: string): { at: number; done: boolean }[] {
  const out: { at: number; done: boolean }[] = [];
  let pos = 0, fence = false;
  for (const line of text.split('\n')) {
    const from = pos; pos += line.length + 1;
    if (/^[ \t]*```/.test(line)) { fence = !fence; continue; }
    const m = fence ? null : /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[([ xX])\] /.exec(line);
    if (m) out.push({ at: from + m[0].indexOf('[') + 1, done: m[1] !== ' ' });
  }
  return out;
}

/** Ticks or unticks the nth task of the rendered note, in the text it came from. */
export function toggleNthTask(text: string, n: number): ListEdit | null {
  const b = taskBoxes(text)[n];
  return b ? { from: b.at, to: b.at + 1, insert: b.done ? ' ' : 'x', selStart: b.at, selEnd: b.at } : null;
}

export function applyEdit(text: string, e: ListEdit): string { return text.slice(0, e.from) + e.insert + text.slice(e.to); }
