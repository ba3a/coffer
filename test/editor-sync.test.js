import { test } from 'node:test';
import assert from 'node:assert/strict';

import { collectMarks, connectDocument, createScrollSync, lineToTop, topToLine } from '../src/editor/assets/sync.js';

const marks = [
  { line: 1, top: 0 },
  { line: 5, top: 200 },
  { line: 9, top: 600 },
];

test('a source line maps to the nearest block at or above it', () => {
  assert.equal(lineToTop(marks, 1), 0);
  assert.equal(lineToTop(marks, 5), 200);
  assert.equal(lineToTop(marks, 7), 400);
  assert.equal(lineToTop(marks, 40), 600);
  assert.equal(lineToTop([], 3), null);
});

test('a preview position maps back to a source line', () => {
  assert.equal(topToLine(marks, 0), 1);
  assert.equal(topToLine(marks, 200), 5);
  assert.equal(topToLine(marks, 400), 7);
  assert.equal(topToLine(marks, 9000), 9);
  assert.equal(topToLine([], 3), null);
});

test('collectMarks reads the marked blocks in line order and ignores bad marks', () => {
  const el = (/** @type {string} */ line, /** @type {number} */ top) => ({
    getAttribute: () => line,
    getBoundingClientRect: () => ({ top }),
  });
  const doc = { querySelectorAll: () => [el('9', 50), el('x', 1), el('3', -100)] };
  assert.deepEqual(collectMarks(doc, 300), [
    { line: 3, top: 200 },
    { line: 9, top: 350 },
  ]);
});

/** Two fake panes. A scroll event is queued, as in a browser, and fired by `flush`. */
function setup(initialMarks = marks) {
  let sourceLine = 1;
  let previewTop = 0;
  const queue = /** @type {string[]} */ ([]);
  const log = /** @type {string[]} */ ([]);
  const sync = createScrollSync({
    source: {
      get: () => sourceLine,
      set: (v) => {
        sourceLine = v;
        queue.push('source');
        log.push(`source=${v}`);
      },
    },
    preview: {
      get: () => previewTop,
      set: (v) => {
        previewTop = Math.min(v, 1000);
        queue.push('preview');
        log.push(`preview=${previewTop}`);
      },
    },
    marks: () => initialMarks,
  });
  return {
    sync,
    log,
    state: () => ({ sourceLine, previewTop }),
    userSource(/** @type {number} */ line) {
      sourceLine = line;
      queue.length = 0;
      sync.sourceScrolled();
    },
    userPreview(/** @type {number} */ top) {
      previewTop = top;
      queue.length = 0;
      sync.previewScrolled();
    },
    /** Delivers the scroll events that the moves caused, until none is left. */
    flush() {
      let guard = 0;
      while (queue.length > 0) {
        assert.ok(++guard < 20, 'the panes keep scrolling each other');
        const name = queue.shift();
        if (name === 'source') sync.sourceScrolled();
        else sync.previewScrolled();
      }
    },
  };
}

test('scrolling the source moves the preview to the matching block', () => {
  const t = setup();
  t.userSource(5);
  t.flush();
  assert.equal(t.state().previewTop, 200);
});

test('scrolling the preview moves the source to the matching block', () => {
  const t = setup();
  t.userPreview(600);
  t.flush();
  assert.equal(t.state().sourceLine, 9);
});

test('there is no jitter loop: the scroll that sync caused is not sent back', () => {
  const t = setup();
  t.userSource(7);
  t.flush();
  assert.deepEqual(t.log, ['preview=400']);
  t.userPreview(600);
  t.flush();
  assert.deepEqual(t.log, ['preview=400', 'source=9']);
});

test('a real scroll after a caused one is followed', () => {
  const t = setup();
  t.userSource(5);
  t.flush();
  t.userPreview(0);
  t.flush();
  assert.equal(t.state().sourceLine, 1);
});

test('a pane that cannot move leaves no stale guard behind', () => {
  const t = setup([
    { line: 1, top: 0 },
    { line: 9, top: 5000 },
  ]);
  t.userSource(9);
  t.flush();
  assert.equal(t.state().previewTop, 1000);
  t.userPreview(0);
  t.flush();
  assert.equal(t.state().sourceLine, 1);
});

test('nothing moves without marks', () => {
  const t = setup([]);
  t.userSource(5);
  t.userPreview(300);
  t.flush();
  assert.deepEqual(t.log, []);
});

test('the restore of a reloaded preview does not move the source', () => {
  const t = setup();
  t.userSource(5);
  t.flush();
  t.sync.reset();
  t.sync.holdPreview(true);
  t.userPreview(600);
  t.flush();
  assert.equal(t.state().sourceLine, 5);
  t.sync.holdPreview(false);
  t.userPreview(600);
  t.flush();
  assert.equal(t.state().sourceLine, 9);
});

test('source and preview have their own tolerance', () => {
  let line = 1;
  let top = 0;
  const sync = createScrollSync({
    source: { get: () => line, set: (v) => void (line = v) },
    preview: { get: () => top, set: (v) => void (top = v) },
    marks: () => [
      { line: 1, top: 0 },
      { line: 100, top: 1000 },
    ],
    tolerance: { source: 0, preview: 2 },
  });
  top = 20; // about 2 lines
  sync.previewScrolled();
  assert.equal(line, 3);
  top = 21;
  line = 3;
  sync.previewScrolled();
  assert.equal(line, 3);
  line = 10; // the user scrolls the source by a few lines
  sync.sourceScrolled();
  assert.ok(Math.abs(top - 90.9) < 0.1);
});

test('a loaded document holds the preview scroll until the keeper has settled', () => {
  const t = setup();
  t.userSource(5);
  t.flush();
  const frames = /** @type {Array<() => void>} */ ([]);
  const listeners = /** @type {Array<() => void>} */ ([]);
  const win = {
    document: {},
    addEventListener: (/** @type {string} */ _n, /** @type {() => void} */ f) => listeners.push(f),
    requestAnimationFrame: (/** @type {() => void} */ f) => void frames.push(f),
  };
  const seen = new WeakSet();
  connectDocument(t.sync, win, seen);
  connectDocument(t.sync, win, seen);
  assert.equal(listeners.length, 1);
  // The keeper's restore scrolls arrive while the hold is on.
  t.userPreview(600);
  listeners[0]();
  assert.equal(t.state().sourceLine, 5);
  frames.shift()?.();
  frames.shift()?.();
  t.userPreview(600);
  listeners[0]();
  assert.equal(t.state().sourceLine, 9);
});
