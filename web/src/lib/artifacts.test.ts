import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatArtifacts } from './artifacts';

const win = (name: string) => ['C:', 'tmp', name].join(String.fromCharCode(92));
const tool = (input: object, text: string, isError = false) => ({ k: 'tool', name: 'Artifact', input: JSON.stringify(input), result: { text, isError } });

test('collects each published artifact once, oldest first, named from the file', () => {
  const links = chatArtifacts([
    tool({ file_path: win('opener-test.html') }, 'Published x at https://claude.ai/artifact/AAA111 (Version 1)'),
    { k: 'user' },
    tool({ file_path: win('second_page.html') }, 'Published y at https://claude.ai/artifact/BBB222'),
    tool({ file_path: win('opener-test.html') }, 'Published x at https://claude.ai/artifact/AAA111 (Version 2)'),
  ]);
  assert.deepEqual(links, [
    { url: 'https://claude.ai/artifact/AAA111', title: 'opener test', path: win('opener-test.html'), versions: 2 },
    { url: 'https://claude.ai/artifact/BBB222', title: 'second page', path: win('second_page.html'), versions: 1 },
  ]);
});

test('ignores errors, other tools and results with no artifact link', () => {
  assert.deepEqual(chatArtifacts([
    tool({}, 'failed https://claude.ai/artifact/AAA111', true),
    { k: 'tool', name: 'Bash', input: '{}', result: { text: 'https://claude.ai/artifact/CCC333', isError: false } },
    tool({}, 'Listed 3 artifacts'),
  ]), []);
});

test('reads the bare path the server keeps as the tool input', () => {
  const links = chatArtifacts([{ k: 'tool', name: 'Artifact', input: win('sql-features.html'), result: { text: 'Published at https://claude.ai/artifact/DDD444', isError: false } }]);
  assert.deepEqual(links, [{ url: 'https://claude.ai/artifact/DDD444', title: 'sql features', path: win('sql-features.html'), versions: 1 }]);
});
