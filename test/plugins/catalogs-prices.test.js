/** The price keys of a catalog item: arithmetic, texts and checks (specs/catalogs.md, section 5). */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { lowestOf, moneyText, priceOfExtra, priceOfOne, priceText, sumOf, sumText, unitsOf } from '../../src/plugins/catalogs/assets/order.js';
import { checkPrice, priceFormat, priceOf, priceWords } from '../../src/plugins/catalogs/prices.js';
import { Translator, loadPluginStrings } from '../../src/render/i18n.js';

/** @typedef {import('../../src/plugins/catalogs/assets/order.js').Price} Price */

const pluginStrings = loadPluginStrings(
  /** @type {any} */ ([{ name: 'catalogs', external: false, i18n: fileURLToPath(new URL('../../src/plugins/catalogs/i18n/', import.meta.url)) }]),
);
/** @param {string} lang */
const wordsOf = (lang) => {
  const translator = new Translator({ lang, pluginStrings });
  return priceWords((key) => translator.t(key));
};

/** @param {string} lang @param {string} currency @param {number} decimals */
const intl = (lang, currency, decimals) =>
  new Intl.NumberFormat(lang, { style: 'currency', currency, minimumFractionDigits: decimals, maximumFractionDigits: decimals, trailingZeroDisplay: 'stripIfInteger' });

/** The price of front matter that has no problem. @param {Record<string, unknown>} values @returns {Price} */
function made(values, decimals = 3) {
  assert.deepEqual(checkPrice(values, decimals), { errors: [], warnings: [] });
  return priceOf(values) ?? assert.fail('no price');
}

/** Spaces as a person reads them. @param {string} text */
const plain = (text) => text.replace(/\s/gu, ' ');

describe('the module of the browser', () => {
  it('imports nothing and uses nothing of a browser, of Node or of the language data', () => {
    const source = readFileSync(new URL('../../src/plugins/catalogs/assets/order.js', import.meta.url), 'utf8');
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');
    assert.match(code, /export function priceText/);
    assert.doesNotMatch(code, /\bimport\b|\brequire\b|\bIntl\b|toLocale|localeCompare|\bdocument\b|\bwindow\b|\bglobalThis\b|\bprocess\b|\bDate\b/);
  });
});

describe('arithmetic', () => {
  it('has no error of a binary fraction', () => {
    assert.equal(unitsOf(1.1, 2) + unitsOf(2.2, 2), 330n);
    assert.equal(priceOfOne(made({ rate: 0.1, unit: 'kg', min: 1 }), { amount: 3 }, 2).units, 30n);
    assert.equal(unitsOf(1.005, 3), 1005n);
    assert.equal(unitsOf(1e21, 0), 10n ** 21n);
    assert.equal(priceOfOne(made({ rate: 1, unit: 'kg', min: 1 }), { amount: 1e-7 }, 2).units, 0n);
  });

  it('adds the constant part to the weight, and rounds rate × amount to one unit', () => {
    const cake = made({ price: 2000, rate: 8000, unit: 'kg', min: 1 });
    assert.deepEqual(priceOfOne(cake, { amount: 1.5 }, 0), { units: 14000n, open: false });
    const at = (/** @type {number} */ rate, /** @type {number} */ amount, /** @type {number} */ decimals) =>
      priceOfOne(made({ price: 1, rate, unit: 'kg', min: 1 }), { amount }, decimals).units;
    assert.equal(at(3.33, 0.35, 2), 217n); // 1.1655 is 1.17.
    assert.equal(at(1.15, 0.5, 2), 158n); // 0.575 is 0.58; a binary fraction gives 0.57.
    assert.equal(at(3.33, 0.35, 3), 2166n);
    assert.equal(at(1, 0.4, 0), 1n);
  });

  it('makes a sum open with an extra without a price or with a price that is at least', () => {
    const [format, words] = [priceFormat('de', 'EUR', 2), wordsOf('en')];
    const box = priceOfOne(made({ price: 24 }), {}, 2);
    const text = (/** @type {Parameters<typeof sumOf>[0]} */ ...parts) => plain(sumText(sumOf(parts), format, words));
    assert.equal(text(box, priceOfExtra(3.5, 2)), '27,50 €');
    assert.equal(text(box, priceOfExtra(null, 2)), 'from 24 €');
    assert.equal(text(priceOfOne(made({ price: 24, from: true }), {}, 2), priceOfExtra(3, 2)), 'from 27 €');
    const ask = priceOfOne(made({ ask: true }), {}, 2);
    assert.equal(text(ask, priceOfExtra(3, 2)), 'from 3 €');
    assert.equal(text(ask, priceOfExtra(null, 2)), 'by agreement');
    assert.deepEqual(sumOf([]), { units: null, open: false });
  });

  it('refuses a choice that the price does not have', () => {
    assert.throws(() => priceOfOne(made({ sizes: { Small: 1 } }), { size: 'Large' }, 2), /no size "Large"/);
    assert.throws(() => priceOfOne(made({ rate: 1, unit: 'kg', min: 1 }), {}, 2), /needs an amount/);
  });
});

/** The symbol before and after the number; 0, 2 and 3 decimals. */
const SITES = /** @type {const} */ ([
  ['en', 'EUR', 2], ['ru', 'EUR', 2], ['en', 'JPY', 0], ['ru', 'AMD', 0], ['en', 'KWD', 3], ['ru', 'KWD', 3],
]);

describe('the six forms', () => {
  for (const [lang, currency, decimals] of SITES) {
    it(`have the price of one and the text of ${lang} in ${currency}`, () => {
      const [format, words, number] = [priceFormat(lang, currency, decimals), wordsOf(lang), intl(lang, currency, decimals)];
      const text = (/** @type {number} */ value) => number.format(value);
      const from = (/** @type {number} */ value) => `${lang === 'en' ? 'from' : 'от'} ${text(value)}`;
      const scale = 10 ** decimals;
      const smallest = 1 / scale;
      // As an author writes the sum, without the error of a binary fraction.
      const sum = (/** @type {number} */ a, /** @type {number} */ b) => Number((a + b).toFixed(decimals));
      for (const value of [0, 7, 24, 999, 1234, 12345, 1234567, sum(24, smallest), sum(24, 5 * smallest)]) {
        const units = BigInt(Math.round(value * scale));
        /** @param {Record<string, unknown>} values @param {bigint | null} one @param {boolean} open @param {string} shown @param {{ amount?: number, size?: string }} [choice] */
        const check = (values, one, open, shown, choice = {}) => {
          const price = made(values, decimals);
          assert.deepEqual(priceOfOne(price, choice, decimals), { units: one, open }, JSON.stringify(values));
          assert.equal(priceText(price, format, words), shown);
        };
        check({ price: value }, units, false, text(value));
        check({ price: value, from: true }, units, true, from(value));
        check({ price: value, up_to: sum(value, 1000) }, units, true, number.formatRange(value, sum(value, 1000)));
        check({ sizes: { Large: sum(value, 8), Small: value } }, units, false, from(value), { size: 'Small' });
        check({ rate: value, unit: 'kg', min: 2 }, units * 2n, false, `${from(sum(value, value))}, ${text(value)} ${lang === 'en' ? 'per' : 'за'} kg`, { amount: 2 });
        check({ price: 3, rate: value, unit: 'kg', min: 1 }, units + BigInt(3 * scale), false, `${from(sum(value, 3))}, ${text(value)} ${lang === 'en' ? 'per' : 'за'} kg`, { amount: 1 });
        check({ ask: true }, null, true, lang === 'en' ? 'Price by agreement' : 'Цена по договорённости');
      }
    });
  }

  it('read as in the specification', () => {
    const [format, words] = [priceFormat('de', 'EUR', 2), wordsOf('en')];
    const text = (/** @type {Record<string, unknown>} */ values) => plain(priceText(made(values), format, words));
    assert.equal(text({ price: 24 }), '24 €');
    assert.equal(text({ price: 24.5 }), '24,50 €');
    assert.equal(text({ price: 24, from: true }), 'from 24 €');
    assert.equal(text({ price: 24, up_to: 60 }), '24–60 €');
    assert.equal(text({ sizes: { Large: 20, Small: 12 } }), 'from 12 €');
    assert.equal(text({ price: 2, rate: 8, unit: 'kg', min: 0.5 }), 'from 6 €, 8 € per kg');
  });

  it('keep a unit with characters that a replacement would read', () => {
    assert.match(priceText(made({ rate: 8, unit: '$& {price}', min: 1 }), priceFormat('en', 'EUR', 2), wordsOf('en')), / per \$& \{price\}$/);
  });
});

it('writes every language as the build does, with its digits, groups and signs of direction', () => {
  for (const lang of ['de', 'de-CH', 'fr', 'es', 'pl', 'pt-PT', 'hy', 'bg', 'nl', 'ja', 'zh', 'hi', 'en-IN', 'ar', 'ar-EG', 'fa', 'he', 'bn', 'my']) {
    for (const [currency, decimals] of /** @type {const} */ ([['EUR', 2], ['CHF', 1], ['AMD', 0], ['KWD', 3]])) {
      const [format, number] = [priceFormat(lang, currency, decimals), intl(lang, currency, decimals)];
      assert.deepEqual(JSON.parse(JSON.stringify(format)), format);
      for (const value of [0, 5, 100, 1234, 12345, 123456789, ...(decimals > 0 ? [1234.5, 0.1] : [])]) {
        assert.equal(moneyText(unitsOf(value, decimals), format), number.format(value), `${lang} ${currency} ${value}`);
        const range = priceText({ form: 'range', price: value, upTo: value + 3000 }, format, wordsOf('en'));
        assert.equal(range, number.formatRange(value, value + 3000), `${lang} ${currency} ${value}`);
      }
    }
  }
});

it('knows the lowest price of each form', () => {
  const lowest = (/** @type {Record<string, unknown>} */ values) => lowestOf(made(values), 2);
  assert.equal(lowest({ price: 5, up_to: 9 }), 500n);
  assert.equal(lowest({ sizes: { L: 9, S: 4.5, M: 6 } }), 450n);
  assert.equal(lowest({ price: 1, rate: 4, unit: 'kg', min: 0.5 }), 300n);
  assert.equal(lowest({ ask: true }), null);
});

describe('the checks of the price keys', () => {
  /** @param {Record<string, unknown>} data */
  const errorsOf = (data, decimals = 2) => checkPrice(data, decimals).errors;
  const weight = { rate: 8, unit: 'kg', min: 1 };

  it('refuse two forms', () => {
    const two = (/** @type {string} */ keys) => [`the price has two forms: ${keys}`];
    assert.deepEqual(errorsOf({ price: 1, from: true, up_to: 5 }), two('from, up_to'));
    assert.deepEqual(errorsOf({ price: 1, sizes: { S: 1 } }), two('price, sizes'));
    assert.deepEqual(errorsOf({ price: 1, ask: true }), two('price, ask'));
    assert.deepEqual(errorsOf({ price: 1, ...weight, from: true }), two('rate, from'));
    assert.deepEqual(errorsOf({ ...weight, sizes: { S: 1 } }), two('rate, sizes'));
    assert.deepEqual(errorsOf({ from: true, up_to: 5 }), two('from, up_to'));
    assert.deepEqual(errorsOf({ price: 1, from: false, ask: false, sizes: {} }), []);
  });

  it('refuse negative values and too many decimals, and name the size or the extra', () => {
    assert.deepEqual(errorsOf({ price: -1 }), ['price: must not be negative']);
    assert.deepEqual(errorsOf({ rate: -8, unit: 'kg', min: -1, max: -2 }), ['rate: must not be negative', 'min: must not be negative', 'max: must not be negative']);
    assert.deepEqual(errorsOf({ price: 1, up_to: -1 }), ['up_to: must not be negative']);
    assert.deepEqual(errorsOf({ extras: { Lid: -3, Other: null } }), ['extras: must not be negative ("Lid")']);
    assert.deepEqual(errorsOf({ sizes: { S: 1.234, L: -2 } }), ['sizes: has more than 2 decimals ("S")', 'sizes: must not be negative ("L")']);
    assert.deepEqual(errorsOf({ price: 0.5 }, 0), ['price: has more than 0 decimals']);
    assert.deepEqual(errorsOf({ price: 1.25, up_to: 2.255, extras: { Lid: 1e-7 } }), ['up_to: has more than 2 decimals', 'extras: has more than 2 decimals ("Lid")']);
    assert.deepEqual(errorsOf({ ...weight, rate: 8.123 }), ['rate: has more than 2 decimals']);
    // An amount is not a price.
    assert.deepEqual(errorsOf({ ...weight, min: 0.125, step: 0.125 }, 0), []);
  });

  it('require unit and min with rate, and a price for each size', () => {
    assert.deepEqual(errorsOf({ rate: 8, unit: ' ' }), ['unit: is required with "rate"', 'min: is required with "rate"']);
    assert.deepEqual(errorsOf({ sizes: { S: null } }), ['sizes: must have a price for each size ("S")']);
  });

  it('compare max, step and up_to', () => {
    assert.deepEqual(errorsOf({ ...weight, max: 0.5 }), ['max: must not be less than "min"']);
    assert.deepEqual(errorsOf({ ...weight, max: 1 }), []);
    assert.deepEqual(errorsOf({ ...weight, step: 0 }), ['step: must be more than 0']);
    assert.deepEqual(errorsOf({ ...weight, step: -1 }), ['step: must be more than 0']);
    assert.deepEqual(errorsOf({ price: 5, up_to: 5 }), ['up_to: must be more than "price"']);
  });

  it('warn about each key without the one that it needs', () => {
    const warning = (/** @type {string} */ key, /** @type {string} */ needed) => `${key}: has no effect without "${needed}"; the price is hidden`;
    for (const [values, needed] of /** @type {const} */ ([
      [{ from: true }, 'price'],
      [{ up_to: 5 }, 'price'],
      [{ price: 1, unit: 'kg' }, 'rate'],
      [{ min: 1 }, 'rate'],
      [{ ask: true, max: 1 }, 'rate'],
      [{ sizes: { S: 1 }, step: 1 }, 'rate'],
    ])) {
      const key = /** @type {string} */ (Object.keys(values).at(-1));
      assert.deepEqual(checkPrice(values, 2), { errors: [], warnings: [warning(key, needed)] });
      assert.equal(priceOf(values), null);
    }
    assert.deepEqual(checkPrice({ from: false, unit: '', min: null }, 2), { errors: [], warnings: [] });
  });

  it('leave a value of a wrong type to the field specs', () => {
    assert.deepEqual(checkPrice({ price: 'x', from: true }, 2), { errors: [], warnings: [] });
    assert.deepEqual(checkPrice({ rate: 8, unit: 7, min: 'x' }, 2), { errors: [], warnings: [] });
    assert.deepEqual(checkPrice({ extras: [1], sizes: { S: 'x' } }, 2), { errors: [], warnings: [] });
  });
});

it('has the defaults of an amount', () => {
  assert.deepEqual(priceOf({ rate: 8, unit: ' kg ', min: 1 }), { form: 'amount', price: 0, rate: 8, unit: 'kg', min: 1, max: null, step: 1 });
  assert.equal(priceOf({}), null);
  assert.equal(priceOf({ extras: { Lid: 1 } }), null);
});
