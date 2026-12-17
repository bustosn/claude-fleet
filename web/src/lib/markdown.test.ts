import { test } from 'node:test';
import assert from 'node:assert/strict';

// platform.ts reads navigator at load; older Node has none.
(globalThis as any).navigator ??= { platform: '' };
const { md } = await import('./markdown');

test('ordered, nested and task lists', () => {
  assert.equal(md('1. a\n2. b'), '<ol><li>a</li><li>b</li></ol>');
  assert.equal(md('3) c'), '<ol start="3"><li>c</li></ol>');
  assert.equal(md('- a\n  - b\n- c'), '<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>');
  assert.equal(md('- [x] done\n- [ ] todo'), '<ul><li class="task"><input type="checkbox" disabled checked> done</li><li class="task"><input type="checkbox" disabled> todo</li></ul>');
  assert.equal(md('1. a\n\n2. b'), '<ol><li>a</li><li>b</li></ol>');
});

test('quotes, rules, emphasis', () => {
  assert.equal(md('> hi\n> there'), '<blockquote><p>hi<br>there</p></blockquote>');
  assert.equal(md('a\n\n---\n\nb'), '<p>a</p><hr><p>b</p>');
  assert.equal(md('*it* **b** ~~gone~~ _x_'), '<p><i>it</i> <b>b</b> <del>gone</del> <i>x</i></p>');
  assert.equal(md('snake_case_name and 2 * 3 * 4'), '<p>snake_case_name and 2 * 3 * 4</p>');
  assert.equal(md('`a*b*c`'), '<p><code>a*b*c</code></p>');
});

test('images load only from https or the chat folder', () => {
  assert.equal(md('![x](https://a.b/c.png)'), '<p><img class="md-img" src="https://a.b/c.png" alt="x" loading="lazy"></p>');
  assert.equal(md('![x](shots/a.png)', undefined, p => `/raw?p=${p}`), '<p><img class="md-img" src="/raw?p=shots/a.png" alt="x" loading="lazy"></p>');
  assert.equal(md('![x](javascript:alert)'), '<p>x</p>');
  assert.equal(md('![x](data:image/png;base64,AAAA)', undefined, p => p), '<p>x</p>');
});

test('markup in the source stays escaped', () => {
  const html = md('<script>alert(1)</script> ![<img onerror=1>](https://a.b/"x)\n> <b>q</b>\n- <i>l</i>');
  assert.ok(!/<script|<b>q|<i>l/.test(html), html);
  assert.ok(!html.includes('onerror=1>'), html);
});

test('a fleet-chat link opens that chat as a tab', () => {
  assert.equal(md('[Fix login](fleet-chat:abc-123)'), '<p><a class="chat-link" href="#" data-chat-id="abc-123" title="Open this chat in a new tab">Fix login</a></p>');
  assert.ok(!md('[x](fleet-chat:a"onclick=1)').includes('chat-link'));
});
