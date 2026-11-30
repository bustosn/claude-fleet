import { useEffect, useRef } from 'react';
import { useStore } from '../lib/store';
import { desktop, hasDesktopSettings } from '../lib/desktop';
import { inQuietHours } from '../lib/prefs';
import { countWaiting } from './Notifier';

/** A round badge with the count, as a PNG the shell can lay over the taskbar icon. */
function badgeImage(n: number): string | null {
  try {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d')!;
    g.fillStyle = '#d9822b'; g.beginPath(); g.arc(32, 32, 31, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const label = n > 9 ? '9+' : String(n);
    g.font = `700 ${label.length > 1 ? 34 : 42}px "Segoe UI", system-ui, sans-serif`;
    g.fillText(label, 32, 35);
    return c.toDataURL('image/png');
  } catch { return null; }
}

/** Reports to the desktop shell (Electron only; renders nothing): how many things need you, for the taskbar badge and flash, and whether a chat is running. */
export function DesktopBridge() {
  const chats = useStore(s => s.snapshot?.chats);
  const tasks = useStore(s => s.snapshot?.tasks);
  const last = useRef(0);
  const waiting = chats ? countWaiting(chats, tasks) : null;
  const busy = chats ? chats.some(c => c.status === 'running') : null;

  useEffect(() => {
    if (!hasDesktopSettings || waiting == null) return;
    // Flash only when the count went up, the window is not in use, and it is not quiet hours.
    const alert = waiting > last.current && !document.hasFocus() && !inQuietHours();
    last.current = waiting;
    desktop!.setAttention(waiting, waiting ? badgeImage(waiting) : null, alert);
  }, [waiting]);
  // Any chat running keeps the computer awake (the shell decides whether that is allowed).
  useEffect(() => { if (hasDesktopSettings && busy != null) desktop!.setBusy(busy); }, [busy]);
  return null;
}
