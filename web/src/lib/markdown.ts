import { highlight } from './highlight';
import { MOD } from './platform';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const unesc = (s: string) => s.replace(/&(amp|lt|gt|quot);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"' }[e as 'amp']));

/** A path in running text: a drive path, an absolute POSIX path (a Mac's /Users/..., extension or not), or something with a slash
 *  and an extension. Not inside a URL or a longer word. */
const PATH = String.raw`(?<![\w/\\:.@-])(?:[A-Za-z]:[\\/][^\s\x60<>"'|*?()\[\]&]+|~?\/(?:[\w.@-]+\/)+[\w@-][\w.@-]*|(?:~|\.{1,2})?[\\/]?(?:[\w.@-]+[\\/])+[\w@-][\w.@-]*\.[A-Za-z0-9]{1,8})(?::\d+(?::\d+)?)?`;
// One pass over prose: inline code, a markdown link, or a bare path. Matching all three together keeps a link from being linked twice.
const TOKEN = new RegExp(String.raw`\x60{3,}|\x60([^\x60]+)\x60|!\[([^\]\n]*)\]\(([^)\s]+)\)|\[([^\]\n]+)\]\(([^)\s]+)\)|(${PATH})`, 'g');
/** Inline code that names a file: no spaces, and a slash, a drive, or a file name with an extension. */
const CODE_PATH = /^(?:[A-Za-z]:[\\/]\S*|\S*[\\/]\S*|[\w@-][\w.@-]*\.[A-Za-z0-9]{1,8}(?::\d+(?::\d+)?)?)$/;

/** "src/a.ts:42", "src/a.ts:42:7" and "src/a.ts#L42" all name line 42 of src/a.ts. */
export function splitLine(ref: string): { path: string; line: number | null } {
  const m = /^(.*?)(?::(\d+)(?::\d+)?|#L(\d+)(?:-L?\d+)?)?$/.exec(ref)!;
  return { path: m[1], line: m[2] || m[3] ? Number(m[2] || m[3]) : null };
}

/** `isFile` decides which named paths become links (the chat asks the server which exist). Without it, paths stay text.
 *  `image` turns a local image path into a URL; without it, a local image shows as its alt text. */
function linkify(prose: string, isFile?: (path: string) => boolean, image?: (path: string) => string): string {
  const fileLink = (ref: string, inner: string) => {
    const { path, line } = splitLine(unesc(ref));
    if (!isFile?.(path)) return null;
    return `<a class="file-link" href="#" data-path="${esc(path)}"${line ? ` data-line="${line}"` : ''} title="Open ${esc(path)}${line ? `, line ${line}` : ''} (${MOD}click: VS Code)">${inner}</a>`;
  };
  return prose.replace(TOKEN, (all, code?: string, alt?: string, src?: string, text?: string, target?: string, bare?: string) => {
    if (code == null && alt == null && text == null && bare == null) return all; // a run of ``` mid-sentence stays as typed
    if (code != null) {
      const c =`<code>${code}</code>`;
      return code.length < 300 && !/^[a-z][a-z+.-]*:\/\//i.test(code) && CODE_PATH.test(code) ? fileLink(code, c) ?? c : c;
    }
    if (alt != null) {
      // https images load as they are; a path with no scheme (or a drive letter) is a file in the chat's folder. Anything else (data:, javascript:, file:) stays text.
      const local = !/^[a-z][a-z0-9+.-]*:/i.test(src!) || /^[A-Za-z]:[\/]/.test(src!);
      const url = /^https?:\/\//i.test(src!) ? src! : local ? image?.(unesc(src!)) : undefined;
      return url ? `<img class="md-img" src="${esc(url)}" alt="${alt}" loading="lazy">` : alt || all;
    }
    if (text != null) {
      const inner = text.replace(/\x60([^\x60]+)\x60/g, '<code>$1</code>');
      if (/^https?:\/\//i.test(target!)) return `<a href="${target}" target="_blank" rel="noopener noreferrer">${inner}</a>`;
      // [name](fleet-chat:<id>): a chat this one started; the click opens it as a tab.
      const chat = /^fleet-chat:([\w-]+)$/.exec(target!);
      if (chat) return `<a class="chat-link" href="#" data-chat-id="${chat[1]}" title="Open this chat in a new tab">${inner}</a>`;
      return fileLink(target!, inner) ?? inner;
    }
    // Sentence punctuation after a bare path is not part of it.
    const [, ref, tail] = /^(.*?)([.,;:!?]*)$/.exec(bare!)!;
    return (fileLink(ref, ref) ?? ref) + tail;
  });
}

/** Bold, italics and strikethrough over finished inline html. Tags and inline code are set aside first, so a `*` in a path, an attribute or a code span is left alone. */
function emphasis(html: string): string {
  const held: string[] = [];
  const hold = (m: string) => `\x00${held.push(m) - 1}\x00`;
  return html.replace(/<code>[\s\S]*?<\/code>|<[^>]+>/g, hold)
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(?<![\w*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![\w*])/g, '<i>$1</i>')
    .replace(/(?<!\w)_(?!\s)([^_\n]+?)(?<!\s)_(?!\w)/g, '<i>$1</i>')
    .replace(/~~(?!\s)([^~\n]+?)(?<!\s)~~/g, '<del>$1</del>')
    .replace(/\x00(\d+)\x00/g, (_, i) => held[+i]);
}

const SEP_ROW = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const splitRow = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
const NUMERIC = /^[\d,.\s%$+-]+$/;

/** GitHub-style pipe tables: a header row, a separator row of dashes, then body rows. Alignment follows the separator's colons; plain numbers right-align. */
function tables(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (i + 1 < lines.length && lines[i].includes('|') && SEP_ROW.test(lines[i + 1])) {
      const head = splitRow(lines[i]);
      const align = splitRow(lines[i + 1]).map(c => c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : '');
      const rows: string[][] = [];
      let j = i + 2;
      while (j < lines.length && lines[j].includes('|') && lines[j].trim()) rows.push(splitRow(lines[j++]));
      const cell = (tag: string, c: string, k: number) => {
        const a = align[k] || (tag === 'td' && c && NUMERIC.test(c) ? 'right' : '');
        return `<${tag}${a ? ` style="text-align:${a}"` : ''}${a === 'right' ? ' class="num"' : ''}>${c}</${tag}>`;
      };
      out.push(`<table><thead><tr>${head.map((c, k) => cell('th', c, k)).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${head.map((_, k) => cell('td', r[k] ?? '', k)).join('')}</tr>`).join('')}</tbody></table>`);
      i = j - 1;
    } else out.push(lines[i]);
  }
  return out.join('\n');
}

/** A fenced block: the first line after the fence names the language, which picks the highlighting. */
function codeBlock(raw: string): string {
  const m = /^([\w+#-]*)\n/.exec(raw);
  const lang = m?.[1] || '', code = m ? raw.slice(m[0].length) : raw;
  const html = highlight(code.replace(/\n$/, ''), lang);
  return `<div class="codeblock">${lang ? `<span class="code-lang">${esc(lang)}</span>` : ''}<button type="button" class="copy-btn" title="Copy to clipboard">Copy</button><pre><code${html ? ' class="hljs"' : ''}>${html ?? esc(code)}</code></pre></div>`;
}

const LIST_ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}&gt;[ \t]?/;
const isItem = (l: string | undefined) => l != null && LIST_ITEM.test(l) && !HR.test(l);

/** One run of list lines as nested ul/ol: a deeper indent opens a list inside the item above, and `[ ]` / `[x]` make a checkbox. */
function list(lines: string[]): string {
  const out: string[] = [];
  const open: { indent: number; tag: 'ul' | 'ol' }[] = [];
  const close = () => out.push(`</li></${open.pop()!.tag}>`);
  for (const line of lines) {
    const m = LIST_ITEM.exec(line);
    if (!m || HR.test(line)) { out.push(`<br>${line.trim()}`); continue; } // an indented line under an item continues it
    const indent = m[1].replace(/\t/g, '    ').length, tag = /\d/.test(m[2]) ? 'ol' : 'ul';
    while (open.length && open[open.length - 1].indent > indent) close();
    const top = open[open.length - 1];
    if (top && top.indent === indent && top.tag === tag) out.push('</li>');
    else {
      if (top && top.indent === indent) close();
      const n = tag === 'ol' ? Number.parseInt(m[2], 10) : 1;
      out.push(`<${tag}${n > 1 ? ` start="${n}"` : ''}>`); open.push({ indent, tag });
    }
    const task = /^\[([ xX])\] (.*)$/.exec(m[3]);
    out.push(task ? `<li class="task"><input type="checkbox" disabled${task[1] === ' ' ? '' : ' checked'}> ${task[2]}` : `<li>${m[3]}`);
  }
  while (open.length) close();
  return out.join('');
}

/** Block structure over escaped, inline-formatted lines: headings, rules, quotes, lists, paragraphs. Finished tables pass through. */
function blocks(html: string): string {
  const lines = html.split('\n'), out: string[] = [];
  let para: string[] = [];
  const flush = () => { if (para.length) out.push(`<p>${para.join('<br>')}</p>`); para = []; };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const h = /^(#{1,4}) (.*)$/.exec(l);
    if (!l.trim()) flush();
    else if (l.startsWith('<table>')) { flush(); out.push(l); }
    else if (HR.test(l)) { flush(); out.push('<hr>'); }
    else if (h) { flush(); out.push(`<h${h[1].length}>${h[2]}</h${h[1].length}>`); }
    else if (QUOTE.test(l)) {
      flush();
      const q: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i]); i++) q.push(lines[i].replace(QUOTE, ''));
      i--; out.push(`<blockquote>${blocks(q.join('\n'))}</blockquote>`);
    } else if (isItem(l)) {
      flush();
      const items: string[] = [];
      // One blank line between items keeps the list going (and the numbering).
      for (; i < lines.length; i++) {
        if (isItem(lines[i]) || /^[ \t]{2,}\S/.test(lines[i])) items.push(lines[i]);
        else if (!lines[i].trim() && isItem(lines[i + 1])) continue;
        else break;
      }
      i--; out.push(list(items));
    } else para.push(l);
  }
  flush();
  return out.join('');
}

/** Markdown for chat replies: fenced code, inline code, links, images, emphasis, headings, rules, quotes, nested bullet / numbered / task lists, tables, paragraphs.
 *  Everything is escaped first, and only https images and the chat's own files are loaded. `image` maps a local image path to a URL. */
export function md(src: string, isFile?: (path: string) => boolean, image?: (path: string) => string): string {
  src = src.replace(/\x00/g, '');
  const prose = (p: string) => blocks(tables(emphasis(linkify(esc(p), isFile, image))));
  // A fence is ``` at the start of a line (indent allowed); ``` in the middle of a sentence is just text.
  // An unclosed fence runs to the end, as while a reply streams.
  const out: string[] = [];
  let last = 0;
  for (const m of src.matchAll(/^[ \t]*```([^\n`]*)\n?([\s\S]*?)(?:^[ \t]*```[ \t]*$|(?![\s\S]))/gm)) {
    out.push(prose(src.slice(last, m.index)), codeBlock(`${m[1].trim()}\n${m[2]}`));
    last = m.index! + m[0].length;
  }
  out.push(prose(src.slice(last)));
  return out.join('');
}

/** Quote-aware CSV/TSV parse. Returns null when the text is not a clean grid. */
function parseGrid(text: string, sep: string): string[][] | null {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false, wasQuoted = false;
  const endCell = () => { row.push(cell); cell = ''; wasQuoted = false; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c;
    } else if (c === '"' && cell === '') { quoted = true; wasQuoted = true; }
    else if (c === sep) endCell();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endCell(); rows.push(row); row = [];
    } else if (wasQuoted) return null; // stray text after a closing quote: not CSV
    else cell += c;
  }
  if (quoted) return null;
  if (cell !== '' || row.length) { endCell(); rows.push(row); }
  return rows;
}

/** A pasted CSV or spreadsheet (TSV) as a markdown table, or null when the text does not look like one: at least a header and two rows, two or more columns, every row the same width, short non-empty header cells. */
export function csvToMarkdownTable(text: string): string | null {
  const t = text.trim();
  if (!t.includes('\n')) return null;
  for (const sep of [',', '\t']) {
    if (!t.split('\n')[0].includes(sep)) continue;
    const rows = parseGrid(t, sep);
    if (!rows || rows.length < 3 || rows[0].length < 2 || rows.some(r => r.length !== rows[0].length)) continue;
    if (rows[0].some(h => !h.trim() || h.length > 40)) continue;
    const cell = (s: string) => s.replace(/\s*\n\s*/g, ' ').trim().replace(/\|/g, '\\|');
    const line = (r: string[]) => `| ${r.map(cell).join(' | ')} |`;
    return [line(rows[0]), `| ${rows[0].map(() => '---').join(' | ')} |`, ...rows.slice(1).map(line)].join('\n');
  }
  return null;
}

/** Your own message with any markdown table drawn as a table. Null when there is none, so the caller keeps plain text. */
export function userTables(text: string): string | null {
  if (!/^\s*\|.*\|\s*\n\s*\|?\s*:?-{2,}/m.test(text)) return null;
  const html = tables(esc(text));
  return html.includes('<table>') ? html : null;
}

/** Every path `md` would consider linking, so the caller can check which exist before rendering. */
export function fileRefs(src: string): string[] {
  const seen = new Set<string>();
  md(src, p => { seen.add(p); return false; });
  return [...seen];
}
export { esc };
