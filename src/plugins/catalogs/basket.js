/** What the build gives the scripts of the basket (specs/catalogs.md, section 9.3). */

import { basePathOf, withBasePath } from '../api.js';
import { availabilityOf } from './availability.js';
import { priceOf } from './prices.js';

/** @typedef {import('./items.js').Item} Item */

/** An offer in the data of a page, with its address. @typedef {import('./assets/order.js').Offer & { url: string }} PageOffer */

/** The id of the control that adds an item. No slug and no id of a heading starts like it. @param {Pick<Item, 'slug'>} item */
export const controlId = ({ slug }) => `basket:${slug}`;

/**
 * Every offer of a catalog with a basket, also one that is not open. An item without a price, or with an incomplete one,
 * is none.
 *
 * @param {any} ctx
 * @param {readonly Item[]} items
 * @param {ReadonlyMap<Item, import('./kits.js').Kit>} kits
 * @returns {Map<string, PageOffer>} By slug, in the order of the catalog.
 */
export function offersOf(ctx, items, kits) {
  /** @type {Map<string, PageOffer>} */
  const offers = new Map();
  if (ctx.instance.options.basket === null) return offers;
  for (const item of items) {
    const { slug, title, url, values } = item;
    const price = priceOf(values);
    if (price === null) continue;
    const kit = kits.get(item);
    const optional = /** @type {Record<string, number | null>} */ (values.optional ?? {});
    offers.set(slug, {
      slug,
      title,
      url: withBasePath(url, basePathOf(ctx.site.baseUrl)),
      price,
      extras: Object.entries(/** @type {Record<string, number | null>} */ (values.extras ?? {})),
      availability: availabilityOf(values, ctx.site.timezone),
      notice: /** @type {number | undefined} */ (values.notice) ?? 0,
      kit: kit
        ? {
            components: kit.components.map((component) => ({ slug: component.item.slug, count: component.count })),
            // A component has the fixed form, so its usual price is its "price".
            optional: kit.optional.map((added) => [added.item.slug, optional[added.item.slug] ?? /** @type {number} */ (added.item.values.price)]),
          }
        : null,
    });
  }
  return offers;
}

/** Data as text that is safe inside a `<script type="application/json">`. @param {unknown} data */
export const pageData = (data) => JSON.stringify(data).replaceAll('<', '\\u003c');

/** The words of the script of every page. @param {(key: string) => string} t */
export const pageWords = (t) => ({
  link: t('catalogs.basket_link'),
  add: t('catalogs.add'),
  addPrice: t('catalogs.add_price'),
  added: t('catalogs.added'),
});

/** The words of the script of the page of the basket. @param {(key: string) => string} t */
export const basketWords = (t) => ({
  gone: t('catalogs.basket_gone'),
  remove: t('catalogs.basket_remove'),
  removeLine: t('catalogs.basket_remove_line'),
  kit: t('catalogs.kit_offer'),
  kits: t('catalogs.kit_offer_many'),
  kitWith: t('catalogs.kit_offer_with'),
  take: t('catalogs.kit_offer_take'),
  takeKit: t('catalogs.kit_offer_take_one'),
  dayEarly: t('catalogs.day_early'),
  dayIncomplete: t('catalogs.day_incomplete'),
  allergensMissing: t('catalogs.allergens_missing'),
  changed: t('catalogs.basket_changed'),
  copied: t('catalogs.copied'),
  copyFailed: t('catalogs.copy_failed'),
});

/** @param {(key: string) => string} t @returns {import('./assets/message.js').MessageWords} */
export const messageWords = (t) => ({
  greeting: t('catalogs.message_greeting'),
  optional: t('catalogs.message_optional'),
  total: t('catalogs.message_total'),
  day: t('catalogs.message_day'),
  delivery: t('catalogs.message_delivery'),
  allergens: t('catalogs.message_allergens'),
  comment: t('catalogs.message_comment'),
});

/**
 * How a language writes a date in each month, with `{day}` and `{year}`. The words around a month can depend on it.
 *
 * @param {string} lang
 * @returns {string[]} From January.
 */
export function dayMonths(lang) {
  // A date field of a browser has the Gregorian calendar.
  const formatter = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', year: 'numeric', calendar: 'gregory', timeZone: 'UTC' });
  return Array.from({ length: 12 }, (_, month) =>
    formatter
      .formatToParts(Date.UTC(2026, month, 1))
      .map(({ type, value }) => (type === 'day' || type === 'year' ? `{${type}}` : value))
      .join(''),
  );
}
