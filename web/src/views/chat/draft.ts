import { useEffect, useRef } from 'react';

const key = (chatId: string) => `fleet.draft.${chatId}`;

export function loadDraft(chatId: string): string { try { return localStorage.getItem(key(chatId)) || ''; } catch { return ''; } }
export function saveDraft(chatId: string, text: string) {
  try { if (text) localStorage.setItem(key(chatId), text); else localStorage.removeItem(key(chatId)); } catch { /* storage blocked or full: the draft just does not survive */ }
}

/** Unsent composer text lives per chat in localStorage: restored when the chat opens, saved as you type, dropped when the box is emptied (send clears it).
 *  Attachments are not kept; their file data is too large for storage. */
export function useDraft(chatId: string, text: string, setText: (t: string) => void) {
  const ready = useRef<string | null>(null);
  const latest = useRef(text); latest.current = text;
  const skip = useRef(false); // the save effect of the render that starts the load still sees the old (empty) text
  useEffect(() => { ready.current = chatId; skip.current = true; setText(loadDraft(chatId)); return () => { if (latest.current) saveDraft(chatId, latest.current); }; }, [chatId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (ready.current !== chatId) return;
    if (skip.current) { skip.current = false; return; }
    if (!text) { saveDraft(chatId, ''); return; }
    const t = setTimeout(() => saveDraft(chatId, text), 250);
    return () => clearTimeout(t);
  }, [chatId, text]);
}
