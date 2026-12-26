/**
 * The message of an order, and the earliest day for it (specs/catalogs.md, section 9.3).
 *
 * The words and the parts of a date come from the build.
 */

import { amountText, fill, priceOfExtra, sumText, totalOf } from './order.js';

/** @typedef {import('./order.js').PriceFormat} PriceFormat */
/** @typedef {import('./order.js').ReadLine} ReadLine */
/** @typedef {import('./order.js').AvailableLine} AvailableLine */

/**
 * The texts of the message, with names in braces for the values.
 *
 * @typedef {object} MessageWords
 * @property {string} greeting
 * @property {string} optional The optional components of a kit, with `{names}`.
 * @property {string} total With `{price}`.
 * @property {string} day With `{day}`.
 * @property {string} delivery With `{delivery}`.
 * @property {string} allergens With `{allergens}`.
 * @property {string} comment With `{comment}`.
 */

/**
 * How the language of the site writes the message. It is plain data.
 *
 * @typedef {object} MessageTexts
 * @property {PriceFormat} format
 * @property {import('./order.js').PriceWords} prices
 * @property {MessageWords} words
 * @property {string[]} months A date in each month, from January, with `{day}` and `{year}`.
 */

/**
 * What the buyer wrote. An empty text is a value that the buyer did not give.
 *
 * @typedef {object} Order
 * @property {readonly ReadLine[]} lines
 * @property {string} other Something that is not in the catalog.
 * @property {string} day `YYYY-MM-DD`
 * @property {string} delivery
 * @property {string} allergens
 * @property {string} comment
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The first day that an order can be for.
 *
 * @param {string} today `YYYY-MM-DD`
 * @param {readonly ReadLine[]} lines One that is not available does not count.
 * @returns {string} `YYYY-MM-DD`
 */
export function earliestDay(today, lines) {
  const notice = Math.max(0, ...lines.map((line) => (line.available ? line.notice : 0)));
  // A calendar day has no time zone, so every day has 24 hours.
  return new Date(Date.parse(`${today}T00:00:00Z`) + notice * DAY_MS).toISOString().split('T')[0];
}

/** A calendar day in the language of the site. @param {string} day `YYYY-MM-DD` @param {Pick<MessageTexts, 'format' | 'months'>} texts */
export function dayText(day, { format, months }) {
  const [year, month, date] = day.split('-').map(Number);
  const written = (/** @type {number} */ value) => String(value).replace(/\d/g, (digit) => format.digits[Number(digit)]);
  return fill(months[month - 1], { day: written(date), year: written(year) });
}

/** One line of the message: a break in a text must not make a line that looks like another part. @param {string} text */
const oneLine = (text) => text.replace(/[\s\u0085]+/gu, ' ').trim();

/**
 * The texts of a line: the page of the basket and the message show the same.
 *
 * @param {AvailableLine} read
 * @param {MessageTexts} texts
 * @returns {{ title: string, choice: string, price: string, additions: string }} `choice` is the amount or the size and
 *   the count, after the title. An empty text is one that the line does not have.
 */
export function lineTexts({ line, offer, sum, extras, optional }, { format, prices, words }) {
  const { price, title } = offer;
  const choice = price.form === 'amount' ? `, ${amountText(/** @type {number} */ (line.amount), format)} ${price.unit}` : price.form === 'size' ? `, ${line.size}` : '';
  const count = line.count > 1 ? ` × ${amountText(line.count, format)}` : '';
  const additions = [
    ...(optional.length > 0 ? [fill(words.optional, { names: optional.map((each) => each.title).join(', ') })] : []),
    ...extras.map(([name, each]) => `${name}: ${sumText(priceOfExtra(each, format.decimals), format, prices)}`),
  ];
  return { title, choice: `${choice}${count}`, price: sumText(sum, format, prices), additions: additions.join('; ') };
}

/** What is ordered, its price and its additions. @param {AvailableLine} read @param {MessageTexts} texts */
function lineText(read, texts) {
  const { title, choice, price, additions } = lineTexts(read, texts);
  return `${title}${choice}: ${price}${additions === '' ? '' : ` (${additions})`}`;
}

/**
 * The message of an order, as plain text. A line that is not available is not in it.
 *
 * @param {Order} order
 * @param {MessageTexts} texts
 * @returns {string} Empty when nothing is ordered.
 */
export function orderMessage({ lines, other, day, delivery, allergens, comment }, texts) {
  const { format, prices, words } = texts;
  const items = lines.flatMap((line) => (line.available ? [lineText(line, texts)] : []));
  const more = oneLine(other);
  if (more !== '') items.push(`${more}: ${prices.byAgreement}`);
  if (items.length === 0) return '';

  const details = [fill(words.total, { price: sumText(totalOf(lines, more), format, prices) })];
  const given = { day: day && dayText(day, texts), delivery, allergens, comment };
  for (const key of /** @type {const} */ (['day', 'delivery', 'allergens', 'comment'])) {
    if (oneLine(given[key]) !== '') details.push(fill(words[key], { [key]: given[key] }));
  }
  const parts = [[words.greeting], items.map((item, index) => `${index + 1}. ${item}`), details];
  return parts.map((part) => part.map(oneLine).join('\n')).join('\n\n');
}
