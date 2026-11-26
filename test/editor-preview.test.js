import { test } from 'node:test';
import assert from 'node:assert/strict';

import { attachIfLoaded, createScrollKeeper, isTogglePreviewKey, splitRatio } from '../src/editor/assets/preview.js';

/** A fake window of the preview iframe. */
function fakeWindow(/** @type {{ x?: number, y?: number, max?: number }} */ { x = 0, y = 0, max = Infinity } = {}) {
  /** @type {Record<string, (() => void)[]>} */
  const listeners = {};
  const win = {
    scrollX: x,
    scrollY: y,
    location: { href: 'http://localhost/post/' },
    addEventListener(/** @type {string} */ name, /** @type {() => void} */ fn) {
      (listeners[name] ??= []).push(fn);
    },
    scrollTo(/** @type {number} */ nx, /** @type {number} */ ny) {
      win.scrollX = nx;
      win.scrollY = Math.min(ny, max);
    },
    /** Runs the frame callbacks at once. */
    requestAnimationFrame(/** @type {() => void} */ fn) {
      fn();
      return 1;
    },
    fire(/** @type {string} */ name) {
      for (const fn of listeners[name] ?? []) fn();
    },
  };
  return win;
}

test('the scroll position of the old document is restored in the next one', () => {
  const keeper = createScrollKeeper();
  const first = fakeWindow();
  keeper.attach(/** @type {any} */ (first));
  first.scrollX = 3;
  first.scrollY = 420;
  first.fire('scroll');
  const second = fakeWindow();
  keeper.attach(/** @type {any} */ (second));
  assert.equal(second.scrollY, 420);
  assert.equal(second.scrollX, 3);
});

test('the position is saved when the document goes away', () => {
  const keeper = createScrollKeeper();
  const first = fakeWindow();
  keeper.attach(/** @type {any} */ (first));
  first.scrollY = 77;
  first.fire('pagehide');
  const second = fakeWindow();
  keeper.attach(/** @type {any} */ (second));
  assert.equal(second.scrollY, 77);
});

test('a short page, such as the build error page, does not lose the position', () => {
  const keeper = createScrollKeeper();
  const page = fakeWindow();
  keeper.attach(/** @type {any} */ (page));
  page.scrollY = 900;
  page.fire('scroll');
  const error = fakeWindow({ max: 0 });
  keeper.attach(/** @type {any} */ (error));
  assert.equal(error.scrollY, 0);
  error.fire('pagehide');
  const back = fakeWindow();
  keeper.attach(/** @type {any} */ (back));
  assert.equal(back.scrollY, 900);
});

test('a window that cannot be read does not stop the editor', () => {
  const keeper = createScrollKeeper();
  const blocked = {
    get scrollX() {
      throw new Error('blocked');
    },
    addEventListener() {
      throw new Error('blocked');
    },
  };
  assert.doesNotThrow(() => keeper.attach(/** @type {any} */ (blocked)));
});

test('Ctrl+\\ and Cmd+\\ toggle the preview, other keys do not', () => {
  assert.equal(isTogglePreviewKey({ key: '\\', ctrlKey: true }), true);
  assert.equal(isTogglePreviewKey({ key: '\\', metaKey: true }), true);
  assert.equal(isTogglePreviewKey({ key: '\\' }), false);
  assert.equal(isTogglePreviewKey({ key: '/', ctrlKey: true }), false);
  assert.equal(isTogglePreviewKey({ key: '\\', ctrlKey: true, altKey: true }), false);
});

test('the split ratio follows the pointer and stays inside limits', () => {
  assert.equal(splitRatio(500, 0, 1000), 0.5);
  assert.equal(splitRatio(-50, 0, 1000), 0.15);
  assert.equal(splitRatio(2000, 0, 1000), 0.85);
  assert.equal(splitRatio(300, 100, 0), 0.5);
});

test('a document that loaded before the listener was added is attached once', () => {
  const keeper = createScrollKeeper();
  const first = fakeWindow();
  first.location = { href: 'http://localhost/blog/post/' };
  const frame = { contentWindow: first, contentDocument: { readyState: 'complete' } };
  assert.equal(attachIfLoaded(frame, (win) => keeper.attach(win)), true);
  first.scrollY = 250;
  first.fire('scroll');
  // The load event for the same document must not add the listeners again.
  keeper.attach(/** @type {any} */ (first));
  const second = fakeWindow();
  keeper.attach(/** @type {any} */ (second));
  assert.equal(second.scrollY, 250);
});

test('a blank or unfinished frame is not attached early', () => {
  const keeper = createScrollKeeper();
  const win = fakeWindow();
  win.location = { href: 'about:blank' };
  assert.equal(attachIfLoaded({ contentWindow: win, contentDocument: { readyState: 'complete' } }, (w) => keeper.attach(w)), false);
  win.location = { href: 'http://localhost/x/' };
  assert.equal(attachIfLoaded({ contentWindow: win, contentDocument: { readyState: 'loading' } }, (w) => keeper.attach(w)), false);
});

test('the same window with a new document gets the listeners again', () => {
  const keeper = createScrollKeeper();
  const win = /** @type {any} */ (fakeWindow());
  win.document = {};
  keeper.attach(win);
  win.scrollY = 300;
  win.fire('scroll');
  // A reload: the window object stays, the document is new.
  win.document = {};
  win.scrollY = 0;
  keeper.attach(win);
  assert.equal(win.scrollY, 300);
  win.scrollY = 640;
  win.fire('scroll');
  win.document = {};
  win.scrollY = 0;
  keeper.attach(win);
  assert.equal(win.scrollY, 640);
  // The same document is not attached twice.
  win.scrollY = 5;
  keeper.attach(win);
  assert.equal(win.scrollY, 5);
});
