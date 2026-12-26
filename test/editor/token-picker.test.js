/** The picker of a list field: how values are matched and added. */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { addTokens, isNew, matchingOffers, splitTokens } from '../../src/editor/assets/token-picker.js';

const OFFERS = [
  { value: 'joinery', label: '3 posts' },
  { value: 'workshop', label: 'Workshop' },
  { value: 'workshop/boxes', label: 'Boxes' },
  { value: 'workshop/boxes/dovetails' },
  { value: 'trips/box-canyon' },
];
const names = (/** @type {{ value: string }[]} */ offers) => offers.map(({ value }) => value);

test('the text of a list is split at commas, without empty values', () => {
  assert.deepEqual(splitTokens(' a, b c ,, d,'), ['a', 'b c', 'd']);
  assert.deepEqual(splitTokens(''), []);
});

test('an empty box offers every value that is not chosen yet', () => {
  assert.deepEqual(names(matchingOffers(OFFERS, ['workshop'], '')), ['joinery', 'workshop/boxes', 'workshop/boxes/dovetails', 'trips/box-canyon']);
});

test('typing finds a value by any part of its path and by its label, the best first', () => {
  assert.deepEqual(names(matchingOffers(OFFERS, [], 'work')), ['workshop', 'workshop/boxes', 'workshop/boxes/dovetails']);
  assert.deepEqual(names(matchingOffers(OFFERS, [], 'BOX')), ['workshop/boxes', 'workshop/boxes/dovetails', 'trips/box-canyon']);
  assert.deepEqual(names(matchingOffers(OFFERS, [], 'tails work')), ['workshop/boxes/dovetails']);
  assert.deepEqual(matchingOffers(OFFERS, [], 'zebra'), []);
});

test('a new value is added as typed, and a known one as it is written already', () => {
  assert.deepEqual(addTokens(['a'], 'New Thing', OFFERS).tokens, ['a', 'New Thing']);
  assert.deepEqual(addTokens(['a'], 'Joinery', OFFERS).tokens, ['a', 'joinery']);
  assert.deepEqual(addTokens(['joinery'], 'JOINERY, x, x', OFFERS).tokens, ['joinery', 'x']);
  assert.equal(isNew('work', OFFERS, []), true);
  assert.equal(isNew('Workshop', OFFERS, []), false);
  assert.equal(isNew('x', OFFERS, ['X']), false);
  assert.equal(isNew(' ', OFFERS, []), false);
});

test('a fixed list gives back what it does not know', () => {
  assert.deepEqual(addTokens([], 'joinery, zebra', OFFERS, true), { tokens: ['joinery'], refused: ['zebra'] });
});

test('a list with repeat offers and adds a value that is chosen already', () => {
  assert.deepEqual(addTokens(['joinery'], 'JOINERY, x, X', OFFERS, false, true).tokens, ['joinery', 'joinery', 'x', 'x']);
  assert.deepEqual(addTokens(['joinery'], 'joinery, zebra', OFFERS, true, true), { tokens: ['joinery', 'joinery'], refused: ['zebra'] });
  assert.deepEqual(names(matchingOffers(OFFERS, ['joinery'], 'join', true)), ['joinery']);
  assert.equal(isNew('x', OFFERS, ['x'], true), true);
  assert.equal(isNew('joinery', OFFERS, [], true), false);
});
