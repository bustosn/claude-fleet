import fs from 'node:fs';

export const MAX_NOTE = 200000;

/** A personal notepad per chat, kept in state/chat-notes-<port>.json beside the chats file. Claude never sees it; it is for the person at the keyboard.
 *  Keyed by chat id, so a note follows its chat through restarts. An emptied note is dropped rather than kept as "". */
export class ChatNotes {
  constructor(private file: string) {}
  private all(): Record<string, { text: string; updated: number }> {
    try { const j = JSON.parse(fs.readFileSync(this.file, 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return {}; }
  }
  get(chatId: string): { text: string; updated: number | null } { const n = this.all()[chatId]; return n ? { text: n.text, updated: n.updated } : { text: '', updated: null }; }
  set(chatId: string, text: string): { text: string; updated: number | null } {
    if (!/^[0-9a-f]{6,8}$/.test(chatId)) throw new Error('That is not a chat id.');
    if (text.length > MAX_NOTE) throw new Error(`A note holds up to ${MAX_NOTE.toLocaleString('en-US')} characters.`);
    const all = this.all(), now = Date.now();
    if (text.trim()) all[chatId] = { text, updated: now }; else delete all[chatId];
    fs.writeFileSync(this.file, JSON.stringify(all, null, 2));
    return { text: all[chatId]?.text ?? '', updated: all[chatId] ? now : null };
  }
}
