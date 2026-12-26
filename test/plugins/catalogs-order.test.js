/** The lines and the total of a basket (specs/catalogs.md, sections 5.2 and 9.3). */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { addLine, amountText, readLine, totalOf } from '../../src/plugins/catalogs/assets/order.js';
import { priceFormat } from '../../src/plugins/catalogs/prices.js';
import { CLOSED, NOW, kit, line, offer } from './catalog-offers.js';

const OFFERS = [
  offer('box', 24, { extras: [['Lid', 3.5], ['Engraving', null]], notice: 2 }),
  offer('bowl', { form: 'from', price: 10 }),
  offer('spoon', { form: 'range', price: 5, upTo: 9 }),
  offer('table', { form: 'agreement' }, { extras: [['Drawer', 40]] }),
  offer('cake', { form: 'size', sizes: [['Small', 12], ['Large', 20]] }),
  offer('oil', { form: 'amount', price: 1, rate: 3.33, unit: 'kg', min: 0.35, max: 2.1, step: 0.35 }),
  offer('cloth', 4, { notice: 5 }),
  offer('brush', 6, { availability: CLOSED }),
  offer('wax', 5, { availability: { available: false, opens: null, closes: null } }),
  offer('soap', 5, { availability: { available: true, opens: NOW + 1, closes: null } }),
  kit('set', 20, { box: 1 }, { cloth: 3, brush: 5 }, { notice: 1 }),
];

/** @param {import('./catalog-offers.js').StoredLine} stored */
const read = (stored) => readLine(stored, OFFERS, NOW, 2);
/** @param {import('./catalog-offers.js').StoredLine} stored */
const sumOfLine = (stored) => {
  const found = read(stored);
  return found.available ? found.sum : assert.fail('the line is not available');
};

describe('a line', () => {
  it('has the price of one with the extras, times the count', () => {
    assert.deepEqual(sumOfLine(line('box', 3)), { units: 7200n, open: false });
    assert.deepEqual(sumOfLine(line('box', 3, { extras: ['Lid'] })), { units: 8250n, open: false });
    assert.deepEqual(sumOfLine(line('cake', 2, { size: 'Large' })), { units: 4000n, open: false });
  });

  it('rounds the price of one, and not that of all', () => {
    // 1 + 1.1655 is 2.17, three times.
    assert.deepEqual(sumOfLine(line('oil', 3, { amount: 0.35 })), { units: 651n, open: false });
  });

  it('is open with a price or an extra that is at least or not known', () => {
    assert.deepEqual(sumOfLine(line('bowl', 2)), { units: 2000n, open: true });
    assert.deepEqual(sumOfLine(line('spoon', 2)), { units: 1000n, open: true });
    assert.deepEqual(sumOfLine(line('box', 2, { extras: ['Engraving'] })), { units: 4800n, open: true });
    assert.deepEqual(sumOfLine(line('table', 2)), { units: null, open: true });
    assert.deepEqual(sumOfLine(line('table', 2, { extras: ['Drawer'] })), { units: 8000n, open: true });
  });

  it('adds the kit price of an optional component, and takes the largest notice', () => {
    assert.deepEqual(sumOfLine(line('set', 2, { optional: ['cloth'] })), { units: 4600n, open: false });
    assert.equal(/** @type {any} */ (read(line('set'))).notice, 1);
    assert.equal(/** @type {any} */ (read(line('set', 1, { optional: ['cloth'] }))).notice, 5);
  });

  it('counts a repeated extra or optional component once', () => {
    assert.deepEqual(sumOfLine(line('box', 1, { extras: ['Lid', 'Lid'] })), { units: 2750n, open: false });
    assert.deepEqual(sumOfLine(line('set', 1, { optional: ['cloth', 'cloth'] })), { units: 2300n, open: false });
  });

  for (const [name, stored] of /** @type {const} */ ([
    ['a removed offer', line('chair')],
    ['a closed offer', line('brush')],
    ['an offer that is not available', line('wax')],
    ['an offer whose orders are not open yet', line('soap')],
    ['a removed extra', line('box', 1, { extras: ['Lid', 'Handle'] })],
    ['a removed size', line('cake', 1, { size: 'Huge' })],
    ['a size that is not chosen', line('cake')],
    ['a size of an offer without sizes', line('box', 1, { size: 'Small' })],
    ['an amount of an offer without amounts', line('box', 1, { amount: 2 })],
    ['an amount that is not chosen', line('oil')],
    ['a removed optional component', line('set', 1, { optional: ['oil'] })],
    ['a closed optional component', line('set', 1, { optional: ['brush'] })],
    ['an optional component of an offer that is no kit', line('box', 1, { optional: ['cloth'] })],
    ...[0, -1, 1.5, NaN, Infinity, 2 ** 53, /** @type {any} */ ('2'), /** @type {any} */ (null)].map((count) => /** @type {const} */ ([`the count ${typeof count} ${count}`, line('box', count)])),
    ...[0, -0.35, 0.34, 0.5, 2.45, NaN, Infinity, /** @type {any} */ ('0.7'), /** @type {any} */ (null)].map((amount) => /** @type {const} */ ([`the amount ${typeof amount} ${amount}`, line('oil', 1, { amount })])),
  ])) {
    it(`is not available with ${name}, and not in the total`, () => {
      const found = read(stored);
      assert.deepEqual(found, { available: false, line: stored, offer: OFFERS.find(({ slug }) => slug === stored.slug) ?? null });
      assert.deepEqual(totalOf([found, read(line('cloth'))]), { units: 400n, open: false });
    });
  }

  it('can have each amount from min to max by step, without the error of a binary fraction', () => {
    for (const amount of [0.35, 0.7, 1.05, 1.4, 1.75, 2.1]) assert.equal(read(line('oil', 1, { amount })).available, true, String(amount));
  });
});

describe('the total', () => {
  const total = (/** @type {import('./catalog-offers.js').StoredLine[]} */ stored, other = '') => totalOf(stored.map(read), other);

  it('sums the known parts, and is open when a line is', () => {
    assert.deepEqual(total([line('box'), line('cloth', 2)]), { units: 3200n, open: false });
    assert.deepEqual(total([line('box'), line('bowl')]), { units: 3400n, open: true });
    assert.deepEqual(total([line('box'), line('table')]), { units: 2400n, open: true });
    assert.deepEqual(total([line('table')]), { units: null, open: true });
  });

  it('is open with something that is not in the catalog', () => {
    assert.deepEqual(total([line('box')], 'A chair'), { units: 2400n, open: true });
    assert.deepEqual(total([line('box')], ' \n'), { units: 2400n, open: false });
  });
});

describe('adding a line', () => {
  it('joins the same offer with the same choices, in any order, and does not change its input', () => {
    const lines = Object.freeze([Object.freeze(line('box', 1, { extras: ['Lid', 'Engraving'] })), line('cloth')]);
    assert.deepEqual(addLine(lines, line('box', 2, { extras: ['Engraving', 'Lid'] })), [line('box', 3, { extras: ['Lid', 'Engraving'] }), line('cloth')]);
    assert.equal(lines[0].count, 1);
  });

  it('keeps other choices apart', () => {
    for (const [a, b] of [
      [line('box'), line('box', 1, { extras: ['Lid'] })],
      [line('oil', 1, { amount: 0.35 }), line('oil', 1, { amount: 0.7 })],
      [line('cake', 1, { size: 'Small' }), line('cake', 1, { size: 'Large' })],
      [line('set'), line('set', 1, { optional: ['cloth'] })],
      [line('a', 1, { extras: ['b'] }), line('a', 1, { optional: ['b'] })],
    ]) assert.deepEqual(addLine([a], b), [a, b]);
  });

  it('does not join a line with a wrong count', () => {
    assert.deepEqual(addLine([line('box', 1.5)], line('box')), [line('box', 1.5), line('box')]);
  });
});

it('writes an amount with the separators of the site', () => {
  const text = (/** @type {number} */ value, /** @type {string} */ lang) => amountText(value, priceFormat(lang, 'JPY', 0));
  assert.equal(text(1.5, 'en'), '1.5');
  assert.equal(text(1.125, 'ru'), '1,125');
  assert.equal(text(1500, 'en'), '1,500');
  assert.equal(text(2, 'ru'), '2');
});
