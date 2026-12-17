import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ChatNotes, MAX_NOTE } from './chatNotes.js';

const fresh = () => new ChatNotes(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'notes-')), 'n.json'));

test('a chat with no note reads as empty', () => {
  assert.deepEqual(fresh().get('abcd1234'), { text: '', updated: null });
});

test('notes are kept per chat and survive a new instance on the same file', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'notes-')), 'n.json');
  const a = new ChatNotes(file);
  a.set('aaaaaaaa', 'cb 123\n  indented');
  a.set('bbbbbbbb', 'other');
  const b = new ChatNotes(file);
  assert.equal(b.get('aaaaaaaa').text, 'cb 123\n  indented');
  assert.equal(b.get('bbbbbbbb').text, 'other');
});

test('saving over a note replaces it, and an emptied note is dropped', () => {
  const n = fresh();
  n.set('aaaaaaaa', 'one'); n.set('aaaaaaaa', 'two');
  assert.equal(n.get('aaaaaaaa').text, 'two');
  assert.deepEqual(n.set('aaaaaaaa', '  \n'), { text: '', updated: null });
  assert.equal(n.get('aaaaaaaa').updated, null);
});

test('refused: an id that is not a chat id, and a note over the limit', () => {
  const n = fresh();
  assert.throws(() => n.set('../x', 'hi'), /not a chat id/);
  assert.throws(() => n.set('aaaaaaaa', 'x'.repeat(MAX_NOTE + 1)), /up to/);
});

test('a corrupt file reads as no notes instead of throwing', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'notes-')), 'n.json');
  fs.writeFileSync(file, '{not json');
  assert.equal(new ChatNotes(file).get('aaaaaaaa').text, '');
});
