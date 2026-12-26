/**
 * The kits that can replace separate lines of a basket (specs/catalogs.md, section 9.3).
 *
 * Kits can need the same pieces. Every kit that fits has an offer, and the buyer chooses.
 */

import { addLine, kitSaving, orderState, readLine, unitsOf } from './order.js';

/** @typedef {import('./order.js').Offer} Offer */
/** @typedef {import('./order.js').StoredLine} StoredLine */

/**
 * An offer to replace separate lines by a kit.
 *
 * @typedef {object} KitOffer
 * @property {string} slug That of the kit.
 * @property {string} title
 * @property {number} n How many kits the pieces fill.
 * @property {bigint} saving For all kits, in units.
 * @property {{ slug: string, title: string }[]} optional The optional components that each kit gets.
 * @property {{ slug: string, count: number }[]} pieces What all kits take from the lines, each slug once.
 */

/** How many pieces a line gives. @param {StoredLine} line @param {readonly Offer[]} offers @param {number} now @param {number} decimals */
function piecesOf(line, offers, now, decimals) {
  const read = readLine(line, offers, now, decimals);
  return read.available && read.offer.kit === null && read.extras.length === 0 ? line.count : 0;
}

/** The written price of an offer with the fixed form, which kits and components have. @param {Offer} offer */
function fixedPriceOf({ slug, price }) {
  if (price.form !== 'fixed') throw new RangeError(`"${slug}" needs a fixed price`);
  return price.price;
}

/**
 * The kits that the separate lines fill.
 *
 * @param {readonly StoredLine[]} lines
 * @param {readonly Offer[]} offers Those of the catalog, in its order.
 * @param {number} now Milliseconds since the epoch.
 * @param {number} decimals
 * @returns {KitOffer[]} The largest saving first, then in the order of the catalog.
 */
export function kitOffers(lines, offers, now, decimals) {
  /** @type {Map<string, number>} */
  const pieces = new Map();
  for (const line of lines) pieces.set(line.slug, (pieces.get(line.slug) ?? 0) + piecesOf(line, offers, now, decimals));
  const has = (/** @type {string} */ slug) => pieces.get(slug) ?? 0;
  // A component with pieces is among the offers.
  const find = (/** @type {string} */ slug) => /** @type {Offer} */ (offers.find((offer) => offer.slug === slug));

  /** @type {KitOffer[]} */
  const found = [];
  for (const offer of offers) {
    const { slug, title, kit } = offer;
    if (kit === null || orderState(offer.availability, now) !== 'open') continue;
    const n = Math.min(...kit.components.map((component) => Math.floor(has(component.slug) / component.count)));
    if (n < 1) continue;
    const components = kit.components.map((component) => ({ price: fixedPriceOf(find(component.slug)), count: component.count }));
    let { saving } = kitSaving(fixedPriceOf(offer), components, decimals);
    if (saving <= 0n) continue;

    const taken = new Map(kit.components.map((component) => [component.slug, component.count * n]));
    const optional = [];
    for (const [added, price] of kit.optional) {
      const used = taken.get(added) ?? 0;
      if (has(added) - used < n) continue;
      const component = find(added);
      const less = unitsOf(fixedPriceOf(component), decimals) - unitsOf(price, decimals);
      if (less < 0n) continue;
      saving += less;
      taken.set(added, used + n);
      optional.push({ slug: added, title: component.title });
    }
    found.push({ slug, title, n, saving: saving * BigInt(n), optional, pieces: [...taken].map(([each, count]) => ({ slug: each, count })) });
  }
  // The sort is stable.
  return found.sort((a, b) => (a.saving === b.saving ? 0 : a.saving < b.saving ? 1 : -1));
}

/**
 * The lines after the buyer chose an offer. The offers must then be calculated again.
 *
 * @param {readonly StoredLine[]} lines Those that gave the offer. They do not change.
 * @param {KitOffer} chosen
 * @param {readonly Offer[]} offers
 * @param {number} now
 * @param {number} decimals
 * @returns {StoredLine[]}
 * @throws {RangeError} When the lines do not have the pieces of the offer.
 */
export function applyKitOffer(lines, chosen, offers, now, decimals) {
  const needed = new Map(chosen.pieces.map(({ slug, count }) => [slug, count]));
  /** @type {StoredLine[]} */
  const left = [];
  for (const line of lines) {
    const taken = Math.min(needed.get(line.slug) ?? 0, piecesOf(line, offers, now, decimals));
    if (taken === 0) {
      left.push(line);
      continue;
    }
    needed.set(line.slug, /** @type {number} */ (needed.get(line.slug)) - taken);
    if (line.count > taken) left.push({ ...line, count: line.count - taken });
  }
  for (const [slug, count] of needed) if (count > 0) throw new RangeError(`the basket has too few pieces of "${slug}"`);
  return addLine(left, { slug: chosen.slug, extras: [], optional: chosen.optional.map(({ slug }) => slug), count: chosen.n });
}
