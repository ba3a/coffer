/** The script of the cards of a catalog: the photo follows the mouse (specs/catalogs.md, section 9.1). */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const SOURCE = readFileSync(new URL('../../src/plugins/catalogs/assets/cards.js', import.meta.url), 'utf8');
const WIDTH = 300;

/** A row of photos that starts 20 pixels from the left, with the script. @param {number} count */
function row(count) {
  /** @type {Record<string, (event: { pointerType: string, clientX?: number }) => void>} */
  const listeners = {};
  /** @type {{ left: number, behavior: string }[]} */
  const scrolls = [];
  const track = {
    children: Array.from({ length: count }, (_, index) => ({ offsetLeft: 20 + index * WIDTH })),
    getBoundingClientRect: () => ({ left: 20, width: WIDTH }),
    addEventListener: (/** @type {string} */ name, /** @type {any} */ listener) => (listeners[name] = listener),
    scrollTo: (/** @type {any} */ options) => scrolls.push(options),
  };
  // A timer or an animation would fail here: the script gets the document only.
  runInNewContext(SOURCE, { document: { querySelectorAll: (/** @type {string} */ selector) => (selector === '.catalog-photos-track' ? [track] : []) } });
  return {
    listeners,
    scrolls,
    /** The photo that shows after the mouse is at `x` of the row. @param {number} x */
    photoAt: (x) => {
      listeners.pointermove({ pointerType: 'mouse', clientX: 20 + x });
      return (scrolls.at(-1)?.left ?? NaN) / WIDTH;
    },
  };
}

test('the width of the row is divided by the number of photos', () => {
  const { photoAt, scrolls } = row(3);
  assert.deepEqual([0, 99, 101, 199, 201, 299].map(photoAt), [0, 0, 1, 1, 2, 2]);
  // The pointer can be a fraction of a pixel outside.
  assert.deepEqual([-1, WIDTH, WIDTH + 1].map(photoAt), [0, 2, 2]);
  assert.ok(scrolls.every(({ behavior }) => behavior === 'instant'));
});

test('the first photo returns when the mouse leaves', () => {
  const { photoAt, listeners, scrolls } = row(3);
  assert.equal(photoAt(250), 2);
  listeners.pointerleave({ pointerType: 'mouse' });
  assert.equal(scrolls.at(-1)?.left, 0);
});

test('a finger scrolls the row itself, and lifting it changes nothing', () => {
  const { listeners, scrolls } = row(3);
  listeners.pointermove({ pointerType: 'touch', clientX: 250 });
  listeners.pointerleave({ pointerType: 'touch' });
  assert.deepEqual(scrolls, []);
});

test('one photo needs nothing', () => {
  assert.deepEqual(row(1).listeners, {});
});
