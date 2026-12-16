import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseInline, parseMarkdown } from '../extension/lib/markdown.js';

const text = (t) => ({ type: 'text', text: t });

test('headings map # count to level and strip closing hashes', () => {
  assert.deepEqual(parseMarkdown('# One\n## Two ##\n###### Six'), [
    { type: 'heading', level: 1, inlines: [text('One')] },
    { type: 'heading', level: 2, inlines: [text('Two')] },
    { type: 'heading', level: 6, inlines: [text('Six')] },
  ]);
});

test('more than six hashes or no space is not a heading', () => {
  assert.equal(parseMarkdown('####### Seven')[0].type, 'paragraph');
  assert.equal(parseMarkdown('#hashtag')[0].type, 'paragraph');
});

test('consecutive bullet items merge into one list; markers -, *, + all work', () => {
  assert.deepEqual(parseMarkdown('- a\n* b\n+ c'), [
    { type: 'list', ordered: false, start: 1, items: [[text('a')], [text('b')], [text('c')]] },
  ]);
});

test('ordered list keeps start number; switching list type starts a new list', () => {
  assert.deepEqual(parseMarkdown('3. x\n4) y\n- z'), [
    { type: 'list', ordered: true, start: 3, items: [[text('x')], [text('y')]] },
    { type: 'list', ordered: false, start: 1, items: [[text('z')]] },
  ]);
});

test('indented continuation lines join the previous list item', () => {
  assert.deepEqual(parseMarkdown('- first\n  continued\n- second'), [
    { type: 'list', ordered: false, start: 1, items: [[text('first continued')], [text('second')]] },
  ]);
});

test('nested bullets are flattened into the same list', () => {
  assert.equal(parseMarkdown('- a\n  - b')[0].items.length, 2);
});

test('blank line splits paragraphs; adjacent lines join with a space', () => {
  assert.deepEqual(parseMarkdown('line one\nline two\n\nnext'), [
    { type: 'paragraph', inlines: [text('line one line two')] },
    { type: 'paragraph', inlines: [text('next')] },
  ]);
});

test('unindented text after a list starts a paragraph; blank line ends a list', () => {
  const blocks = parseMarkdown('- a\nafter\n\n- b');
  assert.deepEqual(blocks.map((b) => b.type), ['list', 'paragraph', 'list']);
});

test('thematic break', () => {
  assert.deepEqual(parseMarkdown('a\n\n---\n\nb').map((b) => b.type), ['paragraph', 'rule', 'paragraph']);
  assert.deepEqual(parseMarkdown('* * *'), [{ type: 'rule' }]);
});

test('heading interrupts a paragraph', () => {
  assert.deepEqual(parseMarkdown('para\n## Head').map((b) => b.type), ['paragraph', 'heading']);
});

test('inline: strong, em, code, mixed with text', () => {
  assert.deepEqual(parseInline('a **b** _c_ *d* `e` __f__'), [
    text('a '),
    { type: 'strong', text: 'b' },
    text(' _c_ '),
    { type: 'em', text: 'd' },
    text(' '),
    { type: 'code', text: 'e' },
    text(' '),
    { type: 'strong', text: 'f' },
  ]);
});

test('inline: unclosed or empty markers stay literal (partial streaming input)', () => {
  assert.deepEqual(parseInline('**unclosed'), [text('**unclosed')]);
  assert.deepEqual(parseInline('a ** b'), [text('a ** b')]);
  assert.deepEqual(parseInline('****'), [text('****')]);
  assert.deepEqual(parseInline('`open'), [text('`open')]);
  assert.deepEqual(parseInline('2 * 3 * 4'), [text('2 * 3 * 4')]);
  assert.deepEqual(parseInline('*'), [text('*')]);
});

test('streaming prefixes of a document all parse without throwing', () => {
  const doc = '# Summary\n\n**Key point:** the *thing*.\n\n- one `x`\n- two\n\n1. a\n2. b\n\n---\nend';
  for (let i = 0; i <= doc.length; i += 1) {
    assert.doesNotThrow(() => parseMarkdown(doc.slice(0, i)));
  }
  const full = parseMarkdown(doc);
  assert.deepEqual(full.map((b) => b.type), ['heading', 'paragraph', 'list', 'list', 'rule', 'paragraph']);
  assert.deepEqual(full[1].inlines[0], { type: 'strong', text: 'Key point:' });
});

test('HTML in model output is kept as plain text, never markup', () => {
  assert.deepEqual(parseMarkdown('<img src=x onerror=alert(1)>'), [
    { type: 'paragraph', inlines: [text('<img src=x onerror=alert(1)>')] },
  ]);
});

test('empty and non-string input yield no blocks; CRLF handled', () => {
  assert.deepEqual(parseMarkdown(''), []);
  assert.deepEqual(parseMarkdown(null), []);
  assert.deepEqual(parseMarkdown(undefined), []);
  assert.deepEqual(parseInline(null), []);
  assert.deepEqual(parseMarkdown('a\r\nb'), [{ type: 'paragraph', inlines: [text('a b')] }]);
});

test('heading parsing stays linear on long whitespace runs (no regex backtracking)', () => {
  const MAX_MS = 50;
  const RUN = 40_000;
  for (const tail of ['x', '#x', '#', '']) {
    const started = performance.now();
    const [block] = parseMarkdown(`# a${' '.repeat(RUN)}${tail}`);
    assert.equal(block.type, 'heading');
    assert.ok(performance.now() - started < MAX_MS, `tail ${JSON.stringify(tail)} took too long`);
  }
});

test('closing hashes need preceding whitespace; C# keeps its hash', () => {
  assert.deepEqual(parseMarkdown('## Learn C#')[0].inlines, [{ type: 'text', text: 'Learn C#' }]);
  assert.deepEqual(parseMarkdown('## Title ###   ')[0].inlines, [{ type: 'text', text: 'Title' }]);
  assert.deepEqual(parseMarkdown('# ###')[0].inlines, []);
});

test('link syntax stays literal text (no clickable javascript: URLs)', () => {
  const [block] = parseMarkdown('[a](javascript:alert(1))');
  assert.deepEqual(block, { type: 'paragraph', inlines: [{ type: 'text', text: '[a](javascript:alert(1))' }] });
});
