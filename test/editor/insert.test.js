import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EditorSelection } from '@codemirror/state';
import { undo } from '@codemirror/commands';

import { buildSites } from '../../src/build.js';
import { loadConfig } from '../../src/config.js';
import { blockInsertion, imageMarkdown, insertError, moveItem, multiMarkdown, selectCard, usedWhere } from '../../src/editor/assets/insert.js';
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

const BS = String.fromCharCode(92);
const MIST = { alt: 'Mist in the valley below the camp.', decorative: false, file: 'mist.jpg', caption: 'Six in the morning.' };
const TENT = { alt: 'The tent, from inside.', decorative: false, file: 'tent.jpg' };

test('a carousel is exactly the block of the spec', () => {
  assert.equal(
    multiMarkdown({ mode: 'carousel', name: 'Day two on the ridge', images: [MIST, TENT] }),
    [
      ':::carousel[Day two on the ridge]',
      '![Mist in the valley below the camp.](mist.jpg "Six in the morning.")',
      '',
      '![The tent, from inside.](tent.jpg)',
      ':::',
    ].join('\n'),
  );
});

test('a carousel without a name has no brackets, and a name is escaped', () => {
  assert.equal(multiMarkdown({ mode: 'carousel', name: '  ', images: [MIST, TENT] }).split('\n')[0], ':::carousel');
  assert.equal(multiMarkdown({ mode: 'carousel', name: 'a [b]', images: [MIST, TENT] }).split('\n')[0], ':::carousel[a ' + BS + '[b' + BS + ']]');
});

test('separate images are one paragraph each', () => {
  assert.equal(
    multiMarkdown({ mode: 'separate', name: 'ignored', images: [MIST, TENT] }),
    '![Mist in the valley below the camp.](mist.jpg "Six in the morning.")\n\n![The tent, from inside.](tent.jpg)',
  );
});

test('rows move before the insert and the output follows their order', () => {
  assert.deepEqual(moveItem(['a', 'b', 'c'], 0, 2), ['b', 'c', 'a']);
  assert.deepEqual(moveItem(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b']);
  assert.deepEqual(moveItem(['a', 'b', 'c'], 1, 9), ['a', 'c', 'b']);
  assert.deepEqual(moveItem(['a', 'b'], 5, 0), ['a', 'b']);
  const moved = moveItem([MIST, TENT], 1, 0);
  assert.deepEqual(multiMarkdown({ mode: 'carousel', images: moved }).split('\n'), [
    ':::carousel',
    '![The tent, from inside.](tent.jpg)',
    '',
    '![Mist in the valley below the camp.](mist.jpg "Six in the morning.")',
    ':::',
  ]);
});

test('a carousel goes in as its own block, in one undo step', () => {
  let state = createSourceState('One.\n\nTwo.');
  const block = multiMarkdown({ mode: 'carousel', name: 'Day', images: [MIST, TENT] });
  const r = blockInsertion(state.doc.toString(), 6, block);
  state = state.update({ changes: { from: r.from, to: r.to, insert: r.insert }, userEvent: 'input.insert-image' }).state;
  assert.equal(state.doc.toString(), `One.\n\n${block}\n\nTwo.`);
  undo({ state, dispatch: (tr) => (state = tr.state) });
  assert.equal(state.doc.toString(), 'One.\n\nTwo.');
});

test('the example site builds with the inserted Markdown', async () => {
  const example = join(fileURLToPath(new URL('../..', import.meta.url)), 'example');
  const root = mkdtempSync(join(tmpdir(), 'coffer-insert-'));
  try {
    cpSync(example, root, { recursive: true, filter: (src) => !/[\/]dist([\/]|$)/.test(src) });
    const post = join(root, 'content', 'journal', 'first-dovetail', 'index.md');
    const gauge = { alt: 'A marking gauge.', decorative: false, file: 'marking-gauge.jpg', caption: 'On the bench.' };
    const joint = { alt: 'The finished joint.', decorative: false, file: 'dovetail-joint.jpg' };
    const fit = { alt: 'A dry fit.', decorative: false, file: 'dry-fit.jpg' };
    const original = readFileSync(post, 'utf8');
    const carousel = multiMarkdown({ mode: 'carousel', name: 'Day two', images: [gauge, joint] });
    const separate = multiMarkdown({ mode: 'separate', images: [fit, joint] });
    writeFileSync(post, `${original.replace(/\n*$/, '')}\n\n${carousel}\n\n${separate}\n`);
    const offline = async () => {
      throw new Error('no network');
    };
    const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
      out: join(root, 'out'),
      now: new Date('2026-06-01T12:00:00Z'),
      cacheDir: join(root, 'out', '.cache'),
      videoFetch: { fetch: offline },
    });
    assert.ok(result);
    const page = readFileSync(join(result.outDir, 'journal', 'first-dovetail', 'index.html'), 'utf8');
    assert.match(page, /<section class="carousel" aria-label="Day two"/);
    assert.match(page, /A marking gauge\./);
    assert.match(page, /A dry fit\./);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
