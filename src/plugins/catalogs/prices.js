/**
 * The price of an item (specs/catalogs.md, section 5): its front-matter keys,
 * their checks, and what the pages show. The arithmetic and the texts are in
 * `assets/order.js`, which the browser uses too.
 */

import { isMapping } from '../api.js';
import { decimalsIn, lowestOf, moneyText, priceOfExtra, priceText, sumText } from './assets/order.js';

/** @typedef {import('./assets/order.js').Price} Price */
/** @typedef {import('./assets/order.js').PriceFormat} PriceFormat */

/** @type {readonly import('../api.js').FieldSpec[]} */
export const PRICE_FIELDS = Object.freeze([
  { key: 'price', type: 'number' },
  { key: 'rate', type: 'number' },
  { key: 'unit', type: 'string' },
  { key: 'min', type: 'number' },
  { key: 'max', type: 'number' },
  { key: 'step', type: 'number' },
  { key: 'sizes', type: 'amounts' },
  { key: 'from', type: 'boolean' },
  { key: 'up_to', type: 'number' },
  { key: 'ask', type: 'boolean' },
  { key: 'extras', type: 'amounts' },
]);

/** The keys that mean nothing without another key. */
const NEEDS = Object.freeze({ unit: 'rate', min: 'rate', max: 'rate', step: 'rate', from: 'price', up_to: 'price' });

/** Whether a key says something: `from: false`, an empty text and an empty map do not. @param {unknown} value */
const isWritten = (value) =>
  value !== undefined && value !== null && value !== false && !(typeof value === 'string' && value.trim() === '') && !(isMapping(value) && Object.keys(value).length === 0);

/** The keys that have no effect, each with the one it needs. @param {Readonly<Record<string, unknown>>} data */
const withoutEffect = (data) => Object.entries(NEEDS).filter(([key, needed]) => isWritten(data[key]) && !isWritten(data[needed]));

/**
 * Checks the price keys of one item. A value of a wrong type is the matter of the field specs, and gives nothing here.
 *
 * @param {Readonly<Record<string, unknown>>} data The front matter.
 * @param {number} decimals Decimals of a price.
 * @returns {{ errors: string[], warnings: string[] }} With a warning, the price is hidden.
 */
export function checkPrice(data, decimals) {
  /** @type {string[]} */
  const errors = [];
  const has = (/** @type {string} */ key) => isWritten(data[key]);
  const numberOf = (/** @type {string} */ key) => (Number.isFinite(data[key]) ? /** @type {number} */ (data[key]) : undefined);

  const forms = ['rate', 'sizes', 'from', 'up_to', 'ask'].filter(has);
  // The other forms can have a price.
  if (has('price') && (has('sizes') || has('ask'))) forms.unshift('price');
  if (forms.length > 1) errors.push(`the price has two forms: ${forms.join(', ')}`);

  /** @param {string} key @param {number} value @param {string} [name] The name in a map of amounts. */
  const checkMoney = (key, value, name) => {
    const where = name === undefined ? '' : ` ("${name}")`;
    if (value < 0) errors.push(`${key}: must not be negative${where}`);
    if (decimalsIn(value) > decimals) errors.push(`${key}: has more than ${decimals} decimals${where}`);
  };
  for (const key of ['price', 'rate', 'up_to']) {
    const value = numberOf(key);
    if (value !== undefined) checkMoney(key, value);
  }
  for (const key of ['sizes', 'extras', 'optional']) {
    const amounts = data[key];
    if (!isMapping(amounts)) continue;
    for (const [name, value] of Object.entries(amounts)) {
      if (Number.isFinite(value)) checkMoney(key, /** @type {number} */ (value), name);
      else if (key === 'sizes' && value === null) errors.push(`sizes: must have a price for each size ("${name}")`);
    }
  }

  const [price, upTo, min, max, step] = ['price', 'up_to', 'min', 'max', 'step'].map(numberOf);
  if (min !== undefined && min < 0) errors.push('min: must not be negative');
  if (max !== undefined && max < 0) errors.push('max: must not be negative');
  if (has('rate')) for (const key of ['unit', 'min']) if (!has(key)) errors.push(`${key}: is required with "rate"`);
  // A negative number has its own error.
  if (min !== undefined && max !== undefined && max >= 0 && max < min) errors.push('max: must not be less than "min"');
  if (step !== undefined && step <= 0) errors.push('step: must be more than 0');
  if (price !== undefined && upTo !== undefined && upTo >= 0 && upTo <= price) errors.push('up_to: must be more than "price"');

  return { errors, warnings: withoutEffect(data).map(([key, needed]) => `${key}: has no effect without "${needed}"; the price is hidden`) };
}

/**
 * The price of an item. One with errors, such as a rate without a unit, only has the right form.
 *
 * @param {Readonly<Record<string, any>>} values
 * @returns {Price | null} Null for an item without a price, or with one that is incomplete.
 */
export function priceOf(values) {
  if (withoutEffect(values).length > 0) return null;
  const { price, rate, unit, min, max = null, step = 1, sizes, from, up_to: upTo, ask } = values;
  if (ask === true) return { form: 'agreement' };
  if (isWritten(sizes)) return { form: 'size', sizes: Object.entries(sizes) };
  if (rate !== undefined) return { form: 'amount', price: price ?? 0, rate, unit: (unit ?? '').trim(), min, max, step };
  if (price === undefined) return null;
  if (upTo !== undefined) return { form: 'range', price, upTo };
  return { form: from === true ? 'from' : 'fixed', price };
}

/** Whether an item says nothing about its price. An incomplete price says something. @param {Readonly<Record<string, any>>} values */
export const isWithoutPrice = (values) => priceOf(values) === null && withoutEffect(values).length === 0;

/**
 * How a language writes a price.
 *
 * @param {string} lang
 * @param {string} currency
 * @param {number} decimals
 * @returns {PriceFormat}
 */
export function priceFormat(lang, currency, decimals) {
  // One decimal, so that the separator is known also for a currency without decimals.
  const formatter = new Intl.NumberFormat(lang, { style: 'currency', currency, minimumFractionDigits: 1, maximumFractionDigits: 1 });
  /** The texts around the numbers. @param {readonly { type: string, value: string }[]} parts */
  const around = (parts) => {
    const texts = [''];
    let inNumber = false;
    for (const { type, value } of parts) {
      const isNumber = ['integer', 'group', 'decimal', 'fraction'].includes(type);
      if (isNumber && !inNumber) texts.push('');
      if (!isNumber) texts[texts.length - 1] += value;
      inNumber = isNumber;
    }
    return texts;
  };
  const parts = formatter.formatToParts(12345678.5);
  const valueOf = (/** @type {string} */ type) => parts.find((part) => part.type === type)?.value ?? '';
  const sizes = parts.filter(({ type }) => type === 'integer').map(({ value }) => [...value].length);
  const [before, after] = around(parts);
  const [first, between, last] = around(formatter.formatRangeToParts(1.5, 2.5));
  const lastSize = sizes.at(-1) ?? 3;
  return {
    decimals,
    before,
    after,
    range: { before: first, between, after: last },
    group: valueOf('group'),
    groupSizes: [lastSize, sizes.at(-2) ?? lastSize],
    // Some languages write 1234 without a separator, and 12 345 with one.
    groupFrom: formatter.formatToParts(1234.5).some(({ type }) => type === 'group') ? 4 : 5,
    decimal: valueOf('decimal'),
    digits: [...new Intl.NumberFormat(lang, { useGrouping: false }).format(9876543210)].reverse(),
  };
}

/** @param {(key: string) => string} t @returns {import('./assets/order.js').PriceWords} */
export const priceWords = (t) => ({
  from: t('catalogs.price_from'),
  rate: t('catalogs.price_rate'),
  agreement: t('catalogs.price_agreement'),
  byAgreement: t('catalogs.by_agreement'),
});

/** What a template shows as a price. @typedef {{ form: Price['form'], text: string }} PriceView */

/**
 * The prices of the items of one catalog, as the templates show them.
 *
 * @param {any} ctx
 */
export function createPrices(ctx) {
  const { currency, decimals } = /** @type {import('./config.js').CatalogConfig} */ (ctx.instance.options);
  const format = priceFormat(ctx.site.lang, currency, decimals);
  const words = priceWords(ctx.t);
  /** @typedef {Pick<import('./items.js').Item, 'values'>} Priced */

  return {
    /** @param {Priced} item @returns {PriceView | null} */
    priceView: ({ values }) => {
      const price = priceOf(values);
      return price && { form: price.form, text: priceText(price, format, words) };
    },

    /**
     * The sizes and the extras of an item, each with its price.
     *
     * @param {Priced} item
     */
    optionsView: ({ values }) => {
      const price = priceOf(values);
      const textOf = (/** @type {[string, number | null]} */ [name, amount]) => ({ name, price: sumText(priceOfExtra(amount, decimals), format, words) });
      return {
        sizes: price?.form === 'size' ? price.sizes.map(textOf) : [],
        extras: Object.entries(/** @type {Record<string, number | null>} */ (values.extras ?? {})).map(textOf),
      };
    },

    /** @param {bigint} units */
    moneyView: (units) => moneyText(units, format),

    /** The lowest known price of some items, as "from {price}". @param {readonly Priced[]} items @returns {PriceView | null} */
    lowestView: (items) => {
      /** @type {bigint | null} */
      let lowest = null;
      for (const { values } of items) {
        const price = priceOf(values);
        const units = price && lowestOf(price, decimals);
        if (units !== null && (lowest === null || units < lowest)) lowest = units;
      }
      return lowest === null ? null : { form: 'from', text: sumText({ units: lowest, open: true }, format, words) };
    },
  };
}
