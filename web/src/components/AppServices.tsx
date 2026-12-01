import { useEffect } from 'react';
import { actions } from '../lib/store';
import { desktop, hasDesktopSettings } from '../lib/desktop';
import { modKey } from '../lib/platform';
import { DesktopBridge } from './DesktopBridge';
import { UpdateNotice } from './UpdateNotice';

/** Things the main window does without drawing anything of its own: the Settings shortcut and the pieces below. Mounted once in App. */
export function AppServices() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (!e.defaultPrevented && modKey(e) && !e.shiftKey && !e.altKey && e.key === ',') { e.preventDefault(); actions.go({ kind: 'settings' }); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // The tray's New chat, and a chat started from Quick Entry.
  useEffect(() => {
    if (!hasDesktopSettings || !desktop!.onCommand) return;
    return desktop!.onCommand(cmd => {
      if (cmd.type === 'new-chat') actions.go({ kind: 'new-chat' });
      else if (cmd.type === 'chat') actions.go({ kind: 'chat', chatId: cmd.chatId, title: cmd.title });
      else if (cmd.type === 'settings') actions.go({ kind: 'settings', section: 'desktop' });
    });
  }, []);
  return <><DesktopBridge /><UpdateNotice /></>;
}
