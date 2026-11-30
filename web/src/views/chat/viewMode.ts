import { useSyncExternalStore } from 'react';

/** How much of the work the transcript shows. Normal is the usual log; verbose opens tool groups, thinking and long output; focus keeps your prompts, one line per run of tool calls, and the final replies. */
export type ViewMode = 'normal' | 'verbose' | 'focus';
export const VIEW_MODES: { value: ViewMode; label: string; hint: string }[] = [
  { value: 'normal', label: 'Normal', hint: 'Tool calls and thinking folded' },
  { value: 'verbose', label: 'Verbose', hint: 'Tool calls, thinking and tool output expanded' },
  { value: 'focus', label: 'Focus', hint: 'Your prompts, a one-line summary of tool calls, and final replies' },
];

const KEY = 'fleet.chat.viewMode';
const read = (): ViewMode => { try { const v = localStorage.getItem(KEY); return VIEW_MODES.some(m => m.value === v) ? v as ViewMode : 'normal'; } catch { return 'normal'; } };
let mode = read();
const subs = new Set<() => void>();
const emit = () => subs.forEach(f => f());
// Another window (a popped-out chat) changed it.
if (typeof window !== 'undefined') window.addEventListener('storage', e => { if (e.key === KEY) { mode = read(); emit(); } });

export function setViewMode(next: ViewMode) {
  mode = next;
  try { localStorage.setItem(KEY, next); } catch {}
  emit();
}
export const cycleViewMode = () => setViewMode(VIEW_MODES[(VIEW_MODES.findIndex(m => m.value === mode) + 1) % VIEW_MODES.length].value);
export const useViewMode = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => mode);
