import { useEffect, useRef, type RefObject } from 'react';

/** Keys for the chat view. Only fires while this chat is the one on screen and focus is in it (or nowhere), so the SQL, IDE and terminal views keep their own.
 *  The handler returns true for a key it used, which stops the browser's own action. */
export function useChatKeys(root: RefObject<HTMLElement | null>, on: (e: KeyboardEvent) => boolean) {
  const latest = useRef(on); latest.current = on;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const el = root.current, a = document.activeElement;
      if (!el || el.offsetParent === null || e.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (a && a !== document.body && !el.contains(a)) return;
      if (latest.current(e)) e.preventDefault();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [root]);
}
