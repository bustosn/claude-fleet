import { useEffect, useSyncExternalStore } from 'react';
import { api, type ChatChanges } from '../../lib/api';
import { openPane, type PaneContext } from './Panes';

// What a chat's checkout changed, shared by the Changes and Details panes so both show the same list from one request.
// The compare-against choice and the review comments are kept per chat in the browser.

const read = <T,>(k: string, fallback: T): T => { try { const v = localStorage.getItem(k); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

type Entry = { data: ChatChanges | null; error: string | null; loading: boolean };
const cache = new Map<string, Entry>();
const inflight = new Map<string, { again: boolean }>();
let version = 0;
const listeners = new Set<() => void>();
const bump = () => { version++; for (const l of listeners) l(); };
const useVersion = () => useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l); }, () => version);

const bases: Record<string, string> = read('fleet.changes.base', {});
export const baseFor = (chatId: string) => bases[chatId] || null;
export function setBase(chatId: string, base: string | null) {
  if (base) bases[chatId] = base; else delete bases[chatId];
  write('fleet.changes.base', bases);
  refreshChanges(chatId);
}

export function refreshChanges(chatId: string) {
  const busy = inflight.get(chatId);
  if (busy) { busy.again = true; return; }
  const flight = { again: false };
  inflight.set(chatId, flight);
  cache.set(chatId, { ...(cache.get(chatId) || { data: null, error: null }), loading: true }); bump();
  api.changes(chatId, baseFor(chatId))
    .then(data => cache.set(chatId, { data, error: null, loading: false }), err => cache.set(chatId, { data: cache.get(chatId)?.data || null, error: err.message, loading: false }))
    .finally(() => { inflight.delete(chatId); bump(); if (flight.again) refreshChanges(chatId); });
}

/** The chat's changes, fetched when first asked for and again after each finished edit and each turn. */
export function useChanges(ctx: Pick<PaneContext, 'chatId' | 'edits' | 'status'>): Entry {
  useVersion();
  const idle = ctx.status !== 'running';
  useEffect(() => {
    const t = setTimeout(() => refreshChanges(ctx.chatId), cache.has(ctx.chatId) ? 600 : 0);
    return () => clearTimeout(t);
  }, [ctx.chatId, ctx.edits, idle]);
  return cache.get(ctx.chatId) || { data: null, error: null, loading: true };
}

/** Shows a file in the chat's Changes pane: from an Edit or Write row in the transcript, or the Details pane. */
export function openInChanges(chatId: string, path?: string) { openPane(chatId, 'changes', path ? { path } : undefined); }

// ---- review comments

export interface ReviewComment { id: number; path: string; line: number; quote: string; text: string }
const comments: Record<string, ReviewComment[]> = read('fleet.changes.comments', {});
export function useComments(chatId: string): ReviewComment[] { useVersion(); return comments[chatId] || []; }
export function setComments(chatId: string, list: ReviewComment[]) {
  if (list.length) comments[chatId] = list; else delete comments[chatId];
  write('fleet.changes.comments', comments); bump();
}

/** All comments as one message: where, the line as it reads now, and what to do about it. */
export function commentsMessage(list: ReviewComment[]): string {
  const sorted = [...list].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
  return `Review comments on your changes. Address each one:\n\n${sorted.map((c, i) =>
    `${i + 1}. ${c.path}:${c.line}\n   > ${c.quote.trim() || '(empty line)'}\n   ${c.text.trim().replace(/\n/g, '\n   ')}`).join('\n\n')}`;
}
