import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EditorSelection } from '@codemirror/state';
import { undo } from '@codemirror/commands';

import { blockInsertion, imageMarkdown, insertError, selectCard, usedWhere } from '../../src/editor/assets/insert.js';
import { createSourceState } from '../../src/editor/assets/source.js';

test('alt text is required unless the image is decorative', () => {
  assert.match(insertError({ alt: '', decorative: false }) ?? '', /required/);
  assert.match(insertError({ alt: '   ', decorative: false }) ?? '', /required/);
  assert.equal(insertError({ alt: 'A gauge', decorative: false }), null);
  assert.equal(insertError({ alt: '', decorative: true }), null);
});

test('the Markdown is exactly ![alt](file "caption")', () => {
  assert.equal(imageMarkdown({ alt: 'A marking gauge.', decorative: false, file: 'gauge.jpg', caption: 'On the bench.' }), '![A marking gauge.](gauge.jpg "On the bench.")');
  assert.equal(imageMarkdown({ alt: 'A gauge', decorative: false, file: 'gauge.jpg' }), '![A gauge](gauge.jpg)');
  assert.equal(imageMarkdown({ alt: 'ignored', decorative: true, file: 'gauge.jpg' }), '![](gauge.jpg)');
  assert.equal(imageMarkdown({ alt: '', decorative: true, file: 'gauge.jpg', caption: 'Still *here*.' }), '![](gauge.jpg "Still *here*.")');
});

test('characters that would end the alt text or caption are escaped', () => {
  assert.equal(imageMarkdown({ alt: 'a [b] c', decorative: false, file: 'x.jpg', caption: 'say "hi"' }), '![a \\[b\\] c](x.jpg "say \\"hi\\"")');
  assert.equal(imageMarkdown({ alt: 'two\nlines', decorative: false, file: 'x.jpg' }), '![two lines](x.jpg)');
});

test('the image is its own paragraph at the cursor', () => {
  const md = '![a](a.jpg)';
  /** @param {string} text @param {number} at */
  const apply = (text, at) => {
    const r = blockInsertion(text, at, md);
    return text.slice(0, r.from) + r.insert + text.slice(r.to);
  };
  assert.equal(apply('', 0), '![a](a.jpg)\n');
  assert.equal(apply('One.\n\nTwo.', 6), 'One.\n\n![a](a.jpg)\n\nTwo.');
  assert.equal(apply('One.\n\nTwo.', 4), 'One.\n\n![a](a.jpg)\n\nTwo.');
  assert.equal(apply('One.', 4), 'One.\n\n![a](a.jpg)\n');
  assert.equal(apply('One. Two.', 4), 'One.\n\n![a](a.jpg)\n\n Two.');
  assert.equal(apply('One.\nTwo.', 5), 'One.\n\n![a](a.jpg)\n\nTwo.');
});

test('the image never goes into the front matter', () => {
  const fm = '---\ntitle: T\n---\n';
  const md = '![a](a.jpg)';
  /** @param {string} text @param {number} at */
  const apply = (text, at) => {
    const r = blockInsertion(text, at, md);
    return text.slice(0, r.from) + r.insert + text.slice(r.to);
  };
  assert.equal(apply(`${fm}\nBody.`, 0), `${fm}\n![a](a.jpg)\n\nBody.`);
  assert.equal(apply(`${fm}\nBody.`, 10), `${fm}\n![a](a.jpg)\n\nBody.`);
  assert.equal(apply(`${fm}Body.`, 0), `${fm}\n![a](a.jpg)\n\nBody.`);
  assert.equal(apply('Body.', 0), '![a](a.jpg)\n\nBody.');
  assert.equal(apply('---\nnot closed', 0), '![a](a.jpg)\n\n---\nnot closed');
});

test('the insert is one undo step', () => {
  let state = createSourceState('One.\n\nTwo.');
  state = state.update({ selection: EditorSelection.cursor(6) }).state;
  const r = blockInsertion(state.doc.toString(), 6, '![a](a.jpg "c")');
  state = state.update({ changes: { from: r.from, to: r.to, insert: r.insert }, selection: { anchor: r.cursor }, userEvent: 'input.insert-image' }).state;
  assert.equal(state.doc.toString(), 'One.\n\n![a](a.jpg "c")\n\nTwo.');
  undo({ state, dispatch: (tr) => (state = tr.state) });
  assert.equal(state.doc.toString(), 'One.\n\nTwo.');
});

test('a used image says where it is used', () => {
  assert.equal(usedWhere({ used: [] }), null);
  assert.equal(usedWhere({ used: [12] }), 'Already used on line 12.');
  assert.equal(usedWhere({ used: [3, 9, 20] }), 'Already used on lines 3, 9 and 20.');
});

test('cards are selected by click, Shift and Ctrl or tap', () => {
  const order = ['a', 'b', 'c', 'd'];
  let s = selectCard({ selected: [], anchor: null, order, name: 'b' });
  assert.deepEqual(s, { selected: ['b'], anchor: 'b' });
  s = selectCard({ ...s, order, name: 'd', range: true });
  assert.deepEqual(s.selected, ['b', 'c', 'd']);
  s = selectCard({ ...s, order, name: 'c', toggle: true });
  assert.deepEqual(s.selected, ['b', 'd']);
  s = selectCard({ ...s, order, name: 'a' });
  assert.deepEqual(s.selected, ['a']);
});
