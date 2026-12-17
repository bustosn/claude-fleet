import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyEdit, continueList, shiftLines, taskBoxes, toggleList, toggleNthTask, toggleTask } from './noteList';
import { md } from './markdown';

const enter = (t: string, at = t.length) => { const e = continueList(t, at, at); return e && { text: applyEdit(t, e), caret: e.selStart }; };

test('Enter on a bullet starts the next bullet, keeping the marker, indent and spacing', () => {
  assert.equal(enter('- one')!.text, '- one\n- ');
  assert.equal(enter('  * two')!.text, '  * two\n  * ');
  assert.equal(enter('• dot')!.text, '• dot\n• ');
  assert.equal(enter('- one')!.caret, '- one\n- '.length);
});

test('Enter on a numbered item counts up, and on a task starts an unchecked task', () => {
  assert.equal(enter('1. a')!.text, '1. a\n2. ');
  assert.equal(enter('9) a')!.text, '9) a\n10) ');
  assert.equal(enter('- [x] done')!.text, '- [x] done\n- [ ] ');
});

test('Enter in the middle of an item splits it', () => {
  assert.equal(enter('- onetwo', 5)!.text, '- one\n- two');
});

test('Enter on an empty item ends the list, or outdents a nested one', () => {
  assert.equal(enter('- a\n- ')!.text, '- a\n');
  assert.equal(enter('- a\n  - ')!.text, '- a\n- ');
  assert.equal(enter('1. ')!.text, '');
});

test('Enter is left to the browser on plain lines and inside the marker', () => {
  assert.equal(continueList('plain', 5, 5), null);
  assert.equal(continueList('- a', 1, 1), null);
  assert.equal(continueList('- a b', 0, 5), null);
  assert.equal(continueList('-not a list', 11, 11), null);
});

test('Tab indents a list line; Shift+Tab takes one level back; plain lines are left alone', () => {
  const t = '- a\n- b';
  assert.equal(applyEdit(t, shiftLines(t, 6, 6, false)!), '- a\n  - b');
  assert.equal(applyEdit('- a\n    - b', shiftLines('- a\n    - b', 10, 10, true)!), '- a\n  - b');
  assert.equal(shiftLines('plain text', 3, 3, false), null);
  assert.equal(applyEdit('- a', shiftLines('- a', 3, 3, true)!), '- a');
});

test('Tab on a selection of lines indents all of them and keeps them selected', () => {
  const t = 'x\ny\nz', e = shiftLines(t, 0, 5, false)!;
  assert.equal(applyEdit(t, e), '  x\n  y\n  z');
  assert.deepEqual([e.selStart, e.selEnd], [2, 11]);
});

test('the toolbar makes bullets, numbers and tasks of the selected lines, skipping blank ones', () => {
  const t = 'a\n\nb';
  assert.equal(applyEdit(t, toggleList(t, 0, t.length, 'bullet')), '- a\n\n- b');
  assert.equal(applyEdit(t, toggleList(t, 0, t.length, 'number')), '1. a\n\n2. b');
  assert.equal(applyEdit(t, toggleList(t, 0, t.length, 'check')), '- [ ] a\n\n- [ ] b');
});

test('the toolbar switches one kind of list to another, and takes it off when it is already that kind', () => {
  assert.equal(applyEdit('- a\n- b', toggleList('- a\n- b', 0, 7, 'number')), '1. a\n2. b');
  assert.equal(applyEdit('- a\n- b', toggleList('- a\n- b', 0, 7, 'bullet')), 'a\nb');
  assert.equal(applyEdit('- [ ] a', toggleList('- [ ] a', 0, 0, 'bullet')), '- a');
  assert.equal(applyEdit('  - a', toggleList('  - a', 2, 2, 'bullet')), '  a');
});

test('the toolbar works on an empty note and keeps the caret after the marker', () => {
  const e = toggleList('', 0, 0, 'bullet');
  assert.equal(applyEdit('', e), '- ');
  assert.equal(e.selStart, 2);
});

test('Ctrl+Enter ticks, unticks, or adds a box', () => {
  assert.equal(applyEdit('- [ ] a', toggleTask('- [ ] a', 7, 7)!), '- [x] a');
  assert.equal(applyEdit('- [x] a', toggleTask('- [x] a', 7, 7)!), '- [ ] a');
  const t = '- a', e = toggleTask(t, 3, 3)!;
  assert.equal(applyEdit(t, e), '- [ ] a');
  assert.equal(e.selStart, 7);
  assert.equal(toggleTask('plain', 2, 2), null);
});

test('ticking a task in the rendered note changes the right line, skipping fenced code and plain items', () => {
  const t = ['- [ ] a', '- b', '```', '- [ ] not a task', '```', '  1. [x] c', '- [ ] d'].join('\n');
  assert.equal(taskBoxes(t).length, 3);
  assert.equal(applyEdit(t, toggleNthTask(t, 0)!), t.replace('- [ ] a', '- [x] a'));
  assert.equal(applyEdit(t, toggleNthTask(t, 1)!), t.replace('[x] c', '[ ] c'));
  assert.equal(applyEdit(t, toggleNthTask(t, 2)!), t.replace('- [ ] d', '- [x] d'));
  assert.equal(toggleNthTask(t, 3), null);
  assert.equal(md(t).split('<li class="task">').length - 1, taskBoxes(t).length);
});

test('a pasted markdown table renders as one table with every row', () => {
  const t = `| What happened | Why the light is wrong |
| --- | --- |
| Ethoca PayPal (email lane) | SUCCESS means "email sent", not "Ethoca enrolled it" |
| RDR / Order Insight | SUCCESS means a person clicked Completed |
| A deactivation succeeds | The sync sets Live instead of Off. #1605 fixes this. |
| Switched off in tools2 within 3 days of a success | The sync turns it back on. #1605 fixes this. |
| The service is cancelled or removed on the network side | Nothing reads the network, so it stays Live |
| Someone flips a tools2 toggle by hand | The light shows whatever they set |`;
  const html = md(t);
  assert.equal(html.split('<table>').length - 1, 1);
  assert.equal(html.split('<tr>').length - 1, 7);
  assert.equal(html.match(/<th[ >]/g)!.length, 2);
  assert.match(html, /#1605 fixes this\./);
});
