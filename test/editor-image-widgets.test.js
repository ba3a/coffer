import { test } from 'node:test';
import assert from 'node:assert/strict';

import { EditorState } from '@codemirror/state';
import { describeImage, formatBytes, imageWidgetExtensions, localName, scanImages, setImages, shownImageMarks } from '../src/editor/assets/image-widgets.js';

const TEXT = ['Intro.', '', '![A box](box.jpg "Caption")', '', '![Gone](./gone.jpg)', '', '<!-- ![c](hidden.jpg) -->', '', '![Far](https://x.example/a.jpg)', ''].join('\n');
const BOX = { name: 'box.jpg', bytes: 2048, width: 800, height: 600 };

/** @param {string} text */
const stateOf = (text) => EditorState.create({ doc: text, extensions: imageWidgetExtensions({ thumbUrl: (n) => `/t/${n}` }) });
/** @param {EditorState} state @param {any} images */
const withImages = (state, images) => state.update({ effects: setImages.of(images) }).state;

test('scan finds image addresses, not those in comments or remote ones', () => {
  const refs = scanImages(TEXT);
  assert.deepEqual(refs.map((r) => r.name), ['box.jpg', 'gone.jpg', '']);
  assert.equal(TEXT.slice(refs[0].from, refs[0].to), 'box.jpg');
  assert.equal(TEXT.slice(refs[0].lineEnd - 10, refs[0].lineEnd), '"Caption")');
});

test('names are decoded and made relative', () => {
  assert.equal(localName('my%20pic.jpg'), 'my pic.jpg');
  assert.equal(localName('<a b.jpg>'), 'a b.jpg');
  assert.equal(localName('/abs.jpg'), '');
  assert.equal(localName('data:image/png;base64,AA'), '');
});

test('an image line shows a thumbnail widget under its line', () => {
  const state = withImages(stateOf(TEXT), [BOX]);
  const thumbs = shownImageMarks(state).filter((m) => m.kind === 'thumbnail');
  assert.equal(thumbs.length, 1);
  assert.equal(thumbs[0].from, state.doc.line(3).to);
});

test('hover text has name, size and pixel size', () => {
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(describeImage(BOX), 'box.jpg\n2.0 KB, 800 × 600 px');
  const [thumb] = shownImageMarks(withImages(stateOf(TEXT), [BOX]));
  assert.equal(thumb.label, describeImage(BOX));
});

test('a missing file is underlined', () => {
  const state = withImages(stateOf(TEXT), [BOX]);
  const gone = shownImageMarks(state).filter((m) => m.kind === 'missing');
  assert.equal(gone.length, 1);
  assert.equal(state.doc.sliceString(gone[0].from, gone[0].to), './gone.jpg');
});

test('nothing is marked until the files are known', () => {
  assert.deepEqual(shownImageMarks(stateOf(TEXT)), []);
});

test('widgets never change the text', () => {
  const before = stateOf(TEXT);
  const after = withImages(before, [BOX]);
  assert.equal(after.doc.toString(), TEXT);
  const edited = after.update({ changes: { from: 0, insert: 'X' } }).state;
  assert.equal(edited.doc.toString(), `X${TEXT}`);
  assert.equal(shownImageMarks(edited).length, 2);
});
