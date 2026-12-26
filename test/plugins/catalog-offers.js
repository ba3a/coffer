/** Offers and lines of a basket, for the tests of the catalogs. */

/** @typedef {import('../../src/plugins/catalogs/assets/order.js').Offer} Offer */
/** @typedef {import('../../src/plugins/catalogs/assets/order.js').StoredLine} StoredLine */

export const NOW = Date.UTC(2026, 11, 1);

/** An offer whose orders closed. */
export const CLOSED = Object.freeze({ available: true, opens: null, closes: NOW });

/** @param {string} slug @param {number | Offer['price']} price A number is a fixed price. @param {Partial<Offer>} [more] @returns {Offer} */
export const offer = (slug, price, more = {}) => ({
  slug,
  title: slug,
  price: typeof price === 'number' ? { form: 'fixed', price } : price,
  extras: [],
  availability: { available: true, opens: null, closes: null },
  notice: 0,
  kit: null,
  ...more,
});

/**
 * @param {string} slug
 * @param {number} price
 * @param {Record<string, number>} components The count of each.
 * @param {Record<string, number>} [optional] The price of each.
 * @param {Partial<Offer>} [more]
 */
export const kit = (slug, price, components, optional = {}, more = {}) =>
  offer(slug, price, { kit: { components: Object.entries(components).map(([each, count]) => ({ slug: each, count })), optional: Object.entries(optional) }, ...more });

/** @param {string} slug @param {number} [count] @param {Partial<StoredLine>} [choice] @returns {StoredLine} */
export const line = (slug, count = 1, choice = {}) => ({ slug, extras: [], optional: [], count, ...choice });
