/** Opens one of the chat header's dropdowns (they are native selects, so the browser draws the list). */
export function openHeaderMenu(label: 'Model for this chat' | 'Thinking effort for this chat' | 'Permission mode for this chat') {
  const el = document.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);
  if (!el || el.disabled) return false;
  el.focus();
  try { el.showPicker(); } catch { /* not allowed right now: focus alone lets the arrow keys change it */ }
  return true;
}

/** Composer chord → action, from the key's physical code so keyboard layouts do not matter. Ctrl or Cmd plus Shift. */
export const chord = (e: { code: string; shiftKey: boolean; altKey: boolean }): 'model' | 'effort' | 'mode' | 'fast' | 'dictate' | null =>
  !e.shiftKey || e.altKey ? null : e.code === 'KeyM' ? 'model' : e.code === 'KeyE' ? 'effort' : e.code === 'KeyP' ? 'mode' : e.code === 'KeyF' ? 'fast' : e.code === 'Space' ? 'dictate' : null;
