// Where to cut a transcript for a rewind or a fork. The entries come from getSessionMessages (system entries included), in chain order.

export interface ChainEntry { type: string; uuid: string; message?: unknown; parent_tool_use_id?: string | null }

/** A prompt someone sent, as opposed to a tool result the loop fed back. A turn starts at one. */
export function isPrompt(m: ChainEntry): boolean {
  if (m.type !== 'user' || m.parent_tool_use_id) return false;
  const c = (m.message as any)?.content;
  return typeof c === 'string' || (Array.isArray(c) && c.some((b: any) => b?.type !== 'tool_result'));
}

/** The entry to resume at so the conversation continues from just before the prompt `uuid`. Null when it is the first message (start over). */
export function beforePrompt(msgs: ChainEntry[], uuid: string): string | null {
  const i = msgs.findIndex(m => m.uuid === uuid);
  if (i < 0) throw new Error('that message is not in this conversation');
  if (!isPrompt(msgs[i])) throw new Error('that is not a message you sent');
  return i > 0 ? msgs[i - 1].uuid : null;
}

/** The last entry of the turn holding `uuid`: everything up to the next prompt. Forking there keeps the reply whole, with no tool call left open. */
export function turnEnd(msgs: ChainEntry[], uuid: string): string {
  const i = msgs.findIndex(m => m.uuid === uuid);
  if (i < 0) throw new Error('that message is not in this conversation');
  let j = i + 1;
  while (j < msgs.length && !isPrompt(msgs[j])) j++;
  return msgs[j - 1].uuid;
}
