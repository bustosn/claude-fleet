import { useEffect, useRef } from 'react';

/** Anything that wants text (or a file) in a chat's message box without owning it: panes, chips, the terminal's "Send selection".
 *  Dispatched on `window` as a CustomEvent named `fleet:composer-insert`. The chat whose id matches appends `text` to the box
 *  (on a new line when the box is not empty) and adds `files` as attachments. Nothing is sent. */
export interface ComposerInsert { chatId: string; text?: string; files?: File[] }
export const COMPOSER_INSERT = 'fleet:composer-insert';

export function insertIntoComposer(detail: ComposerInsert) {
  window.dispatchEvent(new CustomEvent<ComposerInsert>(COMPOSER_INSERT, { detail }));
}

/** The composer's side: `handler` runs for events addressed to `chatId`. The latest handler is always used, so it may close over state. */
export function useComposerInsert(chatId: string, handler: (d: ComposerInsert) => void) {
  const h = useRef(handler); h.current = handler;
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent<ComposerInsert>).detail; if (d && d.chatId === chatId) h.current(d); };
    window.addEventListener(COMPOSER_INSERT, on);
    return () => window.removeEventListener(COMPOSER_INSERT, on);
  }, [chatId]);
}

/** A fenced block for pasted output. The fence grows when the text itself contains one. */
export function fenced(text: string, lang = ''): string {
  const longest = Math.max(2, ...(text.match(/`{3,}/g) || []).map(m => m.length));
  const f = '`'.repeat(longest + 1);
  return `${f}${lang}\n${text.replace(/\n+$/, '')}\n${f}\n`;
}
