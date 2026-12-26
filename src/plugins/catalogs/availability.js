/**
 * When an item can be ordered (specs/catalogs.md, section 7): its front-matter
 * keys, their checks, and what the pages show. `assets/order.js` compares the
 * moments with the clock, in the build and in the browser.
 */

import { formatDate, parseDateValue } from '../api.js';
import { orderState } from './assets/order.js';

/** @typedef {import('./items.js').Item} Item */
/** @typedef {import('./assets/order.js').Availability} Availability */

/** @type {readonly import('../api.js').FieldSpec[]} */
export const AVAILABILITY_FIELDS = Object.freeze([
  { key: 'available', type: 'boolean' },
  { key: 'order_from', type: 'date' },
  { key: 'order_by', type: 'date' },
  { key: 'notice', type: 'number' },
]);

const DAY_MS = 24 * 60 * 60 * 1000;

/** The day after a day, both as `YYYY-MM-DD`. It has no time zone, so every day has 24 hours. @param {string} day */
const dayAfter = (day) => new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().split('T')[0];

/** The day of a date field, or undefined. @param {unknown} value */
const dayOf = (value) => (value === undefined ? undefined : /** @type {string} */ (value).trim());

/**
 * Checks the keys of one item together. A value of a wrong type is the matter of the field specs.
 *
 * @param {Readonly<Record<string, unknown>>} values The right values.
 * @returns {string[]}
 */
export function checkAvailability(values) {
  const errors = [];
  const [from, by] = [dayOf(values.order_from), dayOf(values.order_by)];
  if (from !== undefined && by !== undefined && by < from) errors.push('order_by: must not be before "order_from"');
  // The orders close at the start of the next day, which must have a date.
  if (by !== undefined && 'error' in parseDateValue(dayAfter(by))) errors.push(`order_by: must be before ${by}, the last day that a date can have`);
  if (values.notice !== undefined && !(Number.isInteger(values.notice) && Number(values.notice) >= 0)) {
    errors.push('notice: must be a whole number of days, not negative');
  }
  return errors;
}

/**
 * The moments of an item without errors.
 *
 * @param {Readonly<Record<string, unknown>>} values
 * @param {string} timezone That of the site.
 * @returns {Availability}
 */
export function availabilityOf(values, timezone) {
  /** The start of a day, which can have 23 or 25 hours. @param {string | undefined} day */
  const startOf = (day) => {
    const parsed = day === undefined ? null : parseDateValue(day, timezone);
    return parsed === null || 'error' in parsed ? null : parsed.date.getTime();
  };
  const by = dayOf(values.order_by);
  return { available: values.available !== false, opens: startOf(dayOf(values.order_from)), closes: startOf(by && dayAfter(by)) };
}

/** Whether an item can be ordered at the moment of the build. @param {any} ctx @param {Pick<Item, 'values'>} item */
export const stateNow = (ctx, { values }) => orderState(availabilityOf(values, ctx.site.timezone), ctx.mode.now.getTime());

/** The moments when the state of an item changes. @param {Pick<Item, 'values'>} item @param {string} timezone @returns {Date[]} */
export function orderMoments({ values }, timezone) {
  const { available, opens, closes } = availabilityOf(values, timezone);
  return available ? [opens, closes].flatMap((moment) => (moment === null ? [] : [new Date(moment)])) : [];
}

/**
 * What the pages say about the orders of an item.
 *
 * @param {any} ctx
 * @param {Pick<Item, 'values'>} item
 * @returns {{ state: import('./assets/order.js').OrderState, texts: string[] }} No text for an item that can always be ordered.
 */
export function availabilityView(ctx, item) {
  const { order_from: from, order_by: by, notice } = item.values;
  const state = stateNow(ctx, item);
  if (state === 'unavailable') return { state, texts: [ctx.t('catalogs.available_not')] };
  if (state === 'closed') return { state, texts: [ctx.t('catalogs.order_closed')] };
  const dated = (/** @type {string} */ key, /** @type {unknown} */ value) => ctx.t(key, { date: formatDate(ctx.site.lang, /** @type {string} */ (dayOf(value))) });
  return {
    state,
    texts: [
      ...(state === 'early' ? [dated('catalogs.order_from', from)] : []),
      ...(by === undefined ? [] : [dated('catalogs.order_by', by)]),
      ...(notice === undefined || notice === 0 ? [] : [ctx.t('catalogs.notice', { n: notice, count: notice })]),
    ],
  };
}
