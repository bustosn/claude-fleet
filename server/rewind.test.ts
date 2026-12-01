import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beforePrompt, isPrompt, turnEnd, type ChainEntry } from './rewind.js';

const user = (uuid: string, content: unknown): ChainEntry => ({ type: 'user', uuid, message: { role: 'user', content } });
const asst = (uuid: string): ChainEntry => ({ type: 'assistant', uuid, message: { content: [{ type: 'text', text: 'x' }] } });
const result = (uuid: string): ChainEntry => user(uuid, [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }]);
const chain = [user('u1', 'first'), asst('a1'), user('u2', [{ type: 'text', text: 'second' }]), asst('a2'), result('r2'), asst('a3'), { type: 'system', uuid: 's1' }, user('u3', 'third'), asst('a4')];

test('tool results are not prompts', () => {
  assert.equal(isPrompt(chain[4]), false);
  assert.equal(isPrompt(chain[2]), true);
  assert.equal(isPrompt({ ...chain[0], parent_tool_use_id: 'x' }), false);
});

test('a rewind resumes at the entry just before the prompt', () => {
  assert.equal(beforePrompt(chain, 'u2'), 'a1');
  assert.equal(beforePrompt(chain, 'u3'), 's1');
});

test('rewinding the first prompt starts over', () => {
  assert.equal(beforePrompt(chain, 'u1'), null);
});

test('a rewind refuses unknown ids and entries that are not prompts', () => {
  assert.throws(() => beforePrompt(chain, 'nope'), /not in this conversation/);
  assert.throws(() => beforePrompt(chain, 'a2'), /not a message you sent/);
});

test('a fork keeps the whole turn, tool calls and all', () => {
  assert.equal(turnEnd(chain, 'u2'), 's1');
  assert.equal(turnEnd(chain, 'a2'), 's1');
  assert.equal(turnEnd(chain, 'u1'), 'a1');
  assert.equal(turnEnd(chain, 'u3'), 'a4');
});
