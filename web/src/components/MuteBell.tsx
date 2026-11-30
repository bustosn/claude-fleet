import { Bell, BellOff } from 'lucide-react';
import { setMuted, useMuted } from '../lib/prefs';
import { actions } from '../lib/store';

/** A bell toggle for one chat's notifications. Mount it in the chat header: `<MuteBell sessionId={chat.sessionId} chatId={chat.id} />`. */
export function MuteBell({ sessionId, chatId }: { sessionId?: string | null; chatId: string }) {
  const muted = useMuted(sessionId, chatId);
  const key = sessionId || chatId;
  return (
    <button className="iconbtn" style={{ width: 24, height: 24 }} aria-pressed={muted} aria-label={muted ? 'Notifications off for this chat. Turn on' : 'Mute notifications for this chat'}
      title={muted ? 'Notifications are off for this chat. Click to turn on.' : 'Mute notifications for this chat'}
      onClick={() => { setMuted(!muted, key, chatId); actions.toast(muted ? 'Notifications on for this chat' : 'Notifications muted for this chat'); }}>
      {muted ? <BellOff size={14} aria-hidden="true" /> : <Bell size={14} aria-hidden="true" />}
    </button>
  );
}
