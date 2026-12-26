/**
 * The arithmetic and the texts of the prices of a catalog, the saving of a kit, whether an offer can be ordered, and
 * the lines of a basket (specs/catalogs.md, sections 5.2, 6, 7 and 9.3).
 *
 * The build and the browser use this one file, so they cannot disagree. It therefore imports nothing, and gets the
 * parts of a formatted price and the words from the build.
 *
 * Money is counted in units: whole numbers of the last decimal of a price, so 24.50 with 2 decimals is `2450n`. No
 * amount of money is negative.
 */

/**
 * How the language of the site writes a price. It is plain data.
 *
 * @typedef {object} PriceFormat
 * @property {number} decimals Decimals of a price that is not whole.
 * @property {string} before What is before the number: the symbol and its space, or nothing.
 * @property {string} after
 * @property {{ before: string, between: string, after: string }} range The same for two numbers.
 * @property {string} group The separator of the groups of digits.
 * @property {[number, number]} groupSizes Digits of the last group and of the others.
 * @property {number} groupFrom How many digits a number must have to be divided into groups.
 * @property {string} decimal The separator of the decimals.
 * @property {string[]} digits The digits from 0 to 9.
 */

/**
 * The texts around a price, with names in braces for the values.
 *
 * @typedef {object} PriceWords
 * @property {string} from With `{price}`.
 * @property {string} rate With `{price}`, `{rate}` and `{unit}`.
 * @property {string} agreement The price of an offer without a known price.
 * @property {string} byAgreement The price of a part, such as an extra, without a known price.
 */

/**
 * The price of an offer, in one of the six forms. It is plain data, with the numbers as the author wrote them.
 *
 * @typedef {{ form: 'fixed', price: number }
 *   | { form: 'amount', price: number, rate: number, unit: string, min: number, max: number | null, step: number }
 *   | { form: 'size', sizes: [name: string, price: number][] }
 *   | { form: 'from', price: number }
 *   | { form: 'range', price: number, upTo: number }
 *   | { form: 'agreement' }} Price
 */

/**
 * A sum of money. `units` is the known part, or null when no part is known. An open sum can become more.
 *
 * @typedef {{ units: bigint | null, open: boolean }} Sum
 */

/**
 * A number as its decimal digits, without the error of a binary fraction: 1.25 is 125 with 2 decimals.
 *
 * @param {number} value
 * @returns {{ digits: bigint, decimals: number }}
 */
function exact(value) {
  const [mantissa, exponent = '0'] = String(value).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const digits = BigInt(whole + fraction);
  const decimals = fraction.length - Number(exponent);
  return decimals < 0 ? { digits: digits * 10n ** BigInt(-decimals), decimals: 0 } : { digits, decimals };
}

/** @param {bigint} digits @param {number} from @param {number} to Decimals. @returns {bigint} Half a unit is rounded up. */
function rescale(digits, from, to) {
  if (from <= to) return digits * 10n ** BigInt(to - from);
  const divisor = 10n ** BigInt(from - to);
  return (digits + divisor / 2n) / divisor;
}

/** How many decimals a number has. @param {number} value */
export const decimalsIn = (value) => exact(value).decimals;

/** A written price in units. @param {number} value @param {number} decimals Those of the catalog. */
export function unitsOf(value, decimals) {
  const { digits, decimals: own } = exact(value);
  return rescale(digits, own, decimals);
}

/** `rate × amount` in units, rounded to one. @param {number} rate @param {number} amount @param {number} decimals */
function weighed(rate, amount, decimals) {
  const [a, b] = [exact(rate), exact(amount)];
  return rescale(a.digits * b.digits, a.decimals + b.decimals, decimals);
}

/**
 * The price of one piece of an offer, with what the buyer chose.
 *
 * @param {Price} price
 * @param {{ amount?: number, size?: string }} choice `amount` for the form `amount`, `size` for the form `size`.
 * @param {number} decimals
 * @returns {Sum}
 */
export function priceOfOne(price, { amount, size }, decimals) {
  switch (price.form) {
    case 'agreement':
      return { units: null, open: true };
    case 'amount':
      if (amount === undefined) throw new RangeError('the price needs an amount');
      return { units: unitsOf(price.price, decimals) + weighed(price.rate, amount, decimals), open: false };
    case 'size': {
      const chosen = price.sizes.find(([name]) => name === size);
      if (chosen === undefined) throw new RangeError(`the price has no size "${size}"`);
      return { units: unitsOf(chosen[1], decimals), open: false };
    }
    default:
      return { units: unitsOf(price.price, decimals), open: price.form !== 'fixed' };
  }
}

/** The price of an extra. @param {number | null} price Null is by agreement. @param {number} decimals @returns {Sum} */
export const priceOfExtra = (price, decimals) => (price === null ? { units: null, open: true } : { units: unitsOf(price, decimals), open: false });

/** @param {readonly Sum[]} parts @returns {Sum} The sum is open when a part is. */
export function sumOf(parts) {
  /** @type {bigint | null} */
  let units = null;
  for (const part of parts) if (part.units !== null) units = (units ?? 0n) + part.units;
  return { units, open: parts.some(({ open }) => open) };
}

/**
 * What the components of a kit cost one by one, and how much less the kit costs. All have the fixed form.
 *
 * @param {number} price The price of the kit.
 * @param {readonly { price: number, count: number }[]} components
 * @param {number} decimals
 * @returns {{ sum: bigint, saving: bigint }} In units. A saving of zero or less is none.
 */
export function kitSaving(price, components, decimals) {
  const sum = components.reduce((total, each) => total + unitsOf(each.price, decimals) * BigInt(each.count), 0n);
  return { sum, saving: sum - unitsOf(price, decimals) };
}

/**
 * When an offer can be ordered, in milliseconds since the epoch. It is plain data, which the build makes in the time
 * zone of the site.
 *
 * @typedef {object} Availability
 * @property {boolean} available
 * @property {number | null} opens The first moment to order.
 * @property {number | null} closes The first moment after the last day to order.
 */

/** @typedef {'open' | 'unavailable' | 'early' | 'closed'} OrderState `early` is before the orders open. */

/** Whether an offer can be ordered, and why not. @param {Availability} availability @param {number} now @returns {OrderState} */
export function orderState({ available, opens, closes }, now) {
  if (!available) return 'unavailable';
  if (closes !== null && now >= closes) return 'closed';
  return opens !== null && now < opens ? 'early' : 'open';
}

/**
 * An offer of a catalog. It is plain data, which the page of the basket holds for every offer, also for one that is not
 * open. An item without a price, or with an incomplete one, is no offer.
 *
 * @typedef {object} Offer
 * @property {string} slug
 * @property {string} title
 * @property {Price} price
 * @property {[name: string, price: number | null][]} extras Null is by agreement.
 * @property {Availability} availability
 * @property {number} notice Whole days needed to make it.
 * @property {OfferKit | null} kit Null for an offer that is no kit.
 */

/**
 * What a kit holds. Its components are offers of the same catalog, and all have the fixed form, as the kit has.
 *
 * @typedef {object} OfferKit
 * @property {{ slug: string, count: number }[]} components Each once.
 * @property {[slug: string, price: number][]} optional The price is that in the kit, also when it is the usual one.
 */

/**
 * A line of a basket, as it is stored. It has no price, and can be older than the offers.
 *
 * @typedef {object} StoredLine
 * @property {string} slug
 * @property {number} [amount] For an offer with the form `amount`.
 * @property {string} [size] For an offer with the form `size`.
 * @property {string[]} extras Names.
 * @property {string[]} optional Slugs of the optional components of a kit.
 * @property {number} count
 */

/**
 * A line that can be ordered. The extras and the optional components are in the order of the offer.
 *
 * @typedef {object} AvailableLine
 * @property {true} available
 * @property {StoredLine} line
 * @property {Offer} offer
 * @property {Sum} sum
 * @property {[name: string, price: number | null][]} extras
 * @property {Offer[]} optional
 * @property {number} notice The largest of the offer and of its chosen optional components.
 */

/**
 * A stored line with the data of today. One that is not available has no price; `offer` is null when it is removed.
 *
 * @typedef {AvailableLine | { available: false, line: StoredLine, offer: Offer | null }} ReadLine
 */

/** @param {number} count */
const isCount = (count) => Number.isSafeInteger(count) && count >= 1;

/** Whether a buyer can order an amount. The steps start at `min`. @param {number} amount @param {{ min: number, max: number | null, step: number }} limits */
function isAmount(amount, { min, max, step }) {
  if (!Number.isFinite(amount) || amount < min || (max !== null && amount > max)) return false;
  const numbers = [amount, min, step].map(exact);
  const decimals = Math.max(...numbers.map((each) => each.decimals));
  const [a, b, c] = numbers.map((each) => rescale(each.digits, each.decimals, decimals));
  return (a - b) % c === 0n;
}

/** Whether a price has what the buyer chose, and nothing is missing. @param {Price} price @param {StoredLine} line */
function hasChoice(price, { amount, size }) {
  if (price.form === 'amount') return size === undefined && amount !== undefined && isAmount(amount, price);
  if (price.form === 'size') return amount === undefined && price.sizes.some(([name]) => name === size);
  return amount === undefined && size === undefined;
}

/**
 * Finds the offer and the price of a stored line. The line is not available when its offer or something that it chose is
 * removed or closed, and when its count or amount cannot be ordered.
 *
 * @param {StoredLine} line
 * @param {readonly Offer[]} offers
 * @param {number} now Milliseconds since the epoch.
 * @param {number} decimals
 * @returns {ReadLine}
 */
export function readLine(line, offers, now, decimals) {
  const find = (/** @type {string} */ slug) => offers.find((offer) => offer.slug === slug);
  const isOpen = (/** @type {Offer | undefined} */ offer) => offer !== undefined && orderState(offer.availability, now) === 'open';
  const offer = find(line.slug);
  if (offer === undefined) return { available: false, line, offer: null };
  const extras = offer.extras.filter(([name]) => line.extras.includes(name));
  const optional = (offer.kit?.optional ?? []).filter(([slug]) => line.optional.includes(slug) && isOpen(find(slug)));
  const isWhole = extras.length === new Set(line.extras).size && optional.length === new Set(line.optional).size;
  if (!isOpen(offer) || !isWhole || !isCount(line.count) || !hasChoice(offer.price, line)) return { available: false, line, offer };

  const one = sumOf([priceOfOne(offer.price, line, decimals), ...[...extras, ...optional].map(([, price]) => priceOfExtra(price, decimals))]);
  const added = optional.map(([slug]) => /** @type {Offer} */ (find(slug)));
  return {
    available: true,
    line,
    offer,
    sum: { units: one.units === null ? null : one.units * BigInt(line.count), open: one.open },
    extras,
    optional: added,
    notice: Math.max(offer.notice, ...added.map(({ notice }) => notice)),
  };
}

/**
 * The approximate total of a basket.
 *
 * @param {readonly ReadLine[]} lines One that is not available is not in the total.
 * @param {string} [other] Something that is not in the catalog. Its price is not known.
 */
export const totalOf = (lines, other = '') =>
  sumOf([...lines.flatMap((line) => (line.available ? [line.sum] : [])), ...(other.trim() === '' ? [] : [priceOfExtra(null, 0)])]);

/** What two lines have in common when they are the same choice. @param {StoredLine} line */
const choiceOf = ({ slug, amount, size, extras, optional }) => JSON.stringify([slug, amount, size, ...[extras, optional].map((names) => [...new Set(names)].sort())]);

/**
 * Adds a line to a basket. The same offer with the same choices is one line.
 *
 * @param {readonly StoredLine[]} lines They do not change.
 * @param {StoredLine} added
 * @returns {StoredLine[]}
 */
export function addLine(lines, added) {
  // A wrong count of an old line must not spoil the new one.
  const index = lines.findIndex((line) => isCount(line.count) && choiceOf(line) === choiceOf(added));
  if (index === -1) return [...lines, added];
  return lines.map((line, at) => (at === index ? { ...line, count: line.count + added.count } : line));
}

/** The lowest price of one piece in units, or null when it is not known. @param {Price} price @param {number} decimals */
export function lowestOf(price, decimals) {
  if (price.form === 'amount') return priceOfOne(price, { amount: price.min }, decimals).units;
  if (price.form === 'size') return price.sizes.map(([, each]) => unitsOf(each, decimals)).reduce((a, b) => (b < a ? b : a));
  return priceOfOne(price, {}, decimals).units;
}

/** A number without its symbol. A whole one has no decimals. @param {bigint} units @param {PriceFormat} format */
function numberText(units, { decimals, group, groupSizes: [last, other], groupFrom, decimal, digits }) {
  const one = 10n ** BigInt(decimals);
  let rest = String(units / one);
  let text = '';
  if (rest.length >= groupFrom) {
    for (let size = last; rest.length > size; size = other) {
      text = `${group}${rest.slice(-size)}${text}`;
      rest = rest.slice(0, -size);
    }
  }
  const fraction = units % one === 0n ? '' : `${decimal}${String(units % one).padStart(decimals, '0')}`;
  return `${rest}${text}${fraction}`.replace(/\d/g, (digit) => digits[Number(digit)]);
}

/** An amount or a count, with all its decimals. @param {number} value @param {PriceFormat} format */
export function amountText(value, format) {
  const { digits, decimals } = exact(value);
  return numberText(digits, { ...format, decimals });
}

/** @param {bigint} units @param {PriceFormat} format */
export const moneyText = (units, format) => `${format.before}${numberText(units, format)}${format.after}`;

/** Puts values in the place of their names in braces. @param {string} text @param {Record<string, string>} values */
export const fill = (text, values) => text.replace(/\{(\w+)\}/g, (whole, name) => values[name] ?? whole);

/** @param {Sum} sum @param {PriceFormat} format @param {PriceWords} words */
export function sumText({ units, open }, format, words) {
  if (units === null) return words.byAgreement;
  const price = moneyText(units, format);
  return open ? fill(words.from, { price }) : price;
}

/** The price of an offer before the buyer chose anything. @param {Price} price @param {PriceFormat} format @param {PriceWords} words */
export function priceText(price, format, words) {
  const { decimals, range } = format;
  const lowest = lowestOf(price, decimals);
  if (lowest === null) return words.agreement;
  const text = moneyText(lowest, format);
  switch (price.form) {
    case 'fixed':
      return text;
    case 'amount':
      return fill(words.rate, { price: text, rate: moneyText(unitsOf(price.rate, decimals), format), unit: price.unit });
    case 'range':
      return `${range.before}${numberText(lowest, format)}${range.between}${numberText(unitsOf(price.upTo, decimals), format)}${range.after}`;
    default:
      return fill(words.from, { price: text });
  }
}
