import { GitBranch } from 'lucide-react';
import { api, type ChatSummary } from '../../lib/api';
import { actions } from '../../lib/store';

const opened = (c: ChatSummary) => { actions.go({ kind: 'chat', chatId: c.id, title: c.title }); actions.toast(`Forked into "${c.title}"`); };
const failed = (e: Error) => actions.toast(`Could not fork: ${e.message}`, 'error');

/** A new chat (new tab) branched from this one: all of it, or through the turn of message `uuid`. Same folder, model and mode. */
export const forkChat = (chatId: string, uuid?: string) => api.forkChat(chatId, uuid).then(opened, failed);
/** The same for a saved conversation that has no live chat. */
export const forkConversation = (sessionId: string) => api.forkConversation(sessionId).then(opened, failed);

export function ForkButton({ chatId, disabled }: { chatId: string; disabled: boolean }) {
  return <button className="btn sm ghost" disabled={disabled} onClick={() => forkChat(chatId)} title="Fork: continue this conversation in a new chat, leaving this one as it is"><GitBranch size={13} aria-hidden="true" /> Fork</button>;
}
