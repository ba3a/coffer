/**
 * Kits (specs/catalogs.md, section 6): the front-matter keys, their checks, and
 * the components of a kit with their prices.
 */

import { kitSaving, moneyText, unitsOf } from './assets/order.js';
import { stateNow } from './availability.js';
import { priceFormat, priceOf } from './prices.js';

/** @typedef {import('./items.js').Item} Item */
/** @typedef {import('./config.js').CatalogConfig} CatalogConfig */

/** @type {readonly import('../api.js').FieldSpec[]} */
export const KIT_FIELDS = Object.freeze([
  { key: 'components', type: 'list' },
  { key: 'optional', type: 'amounts' },
]);

/** A component that a kit always holds. `units` is the price of all its pieces. @typedef {{ item: Item, count: number, units: bigint }} Component */

/**
 * A kit without errors. The prices are in units.
 *
 * @typedef {object} Kit
 * @property {Component[]} components Each once, in the order of the front matter.
 * @property {{ item: Item, price: bigint, usual: bigint }[]} optional `price` is that in the kit.
 * @property {bigint} price
 * @property {bigint} sum What the components cost one by one.
 * @property {bigint} saving Zero or less for none.
 */

/** The slugs of the components, as written. @param {Pick<Item, 'values'>} item */
const componentsOf = ({ values }) => /** @type {string[]} */ (values.components ?? []);

/** @param {Pick<Item, 'values'>} item */
const optionalOf = ({ values }) => /** @type {Record<string, number | null>} */ (values.optional ?? {});

/** @param {Pick<Item, 'values'>} item */
export const isKit = (item) => componentsOf(item).length > 0;

/** The fixed price of an item, or null when it has none. @param {Pick<Item, 'values'>} item */
export function fixedPriceOf({ values }) {
  const price = priceOf(values);
  return price?.form === 'fixed' ? price.price : null;
}

/**
 * Checks what a kit names.
 *
 * @param {Pick<CatalogConfig, 'id'>} catalog
 * @param {Pick<Item, 'values' | 'published'>} kit Any item; one that is no kit has no error.
 * @param {(slug: string) => Pick<Item, 'values' | 'published'> | null | undefined} find An item of the catalog, or null
 *   for one with a problem of its own.
 * @returns {string[]}
 */
export function checkKit({ id }, kit, find) {
  if (!isKit(kit)) return [];
  const errors = fixedPriceOf(kit) === null ? ['components: the kit itself needs a fixed price'] : [];
  for (const [key, slugs] of [['components', new Set(componentsOf(kit))], ['optional', Object.keys(optionalOf(kit))]]) {
    for (const slug of slugs) {
      const item = find(slug);
      if (item === undefined) errors.push(`${key}: no item "${slug}" in the catalog "${id}"`);
      else if (item === null) continue;
      else if (isKit(item)) errors.push(`${key}: "${slug}" is a kit itself`);
      else if (fixedPriceOf(item) === null) errors.push(`${key}: "${slug}" needs a fixed price`);
      else if (kit.published && !item.published) errors.push(`${key}: "${slug}" is a draft or scheduled, and the kit is published`);
    }
  }
  return errors;
}

/**
 * The components of a kit without errors, with their prices.
 *
 * @param {Pick<CatalogConfig, 'decimals'>} catalog
 * @param {Item} kit
 * @param {readonly Item[]} items Those of the catalog.
 * @returns {Kit}
 */
export function kitOf({ decimals }, kit, items) {
  const bySlug = new Map(items.map((item) => [item.slug, item]));
  const find = (/** @type {string} */ slug) => /** @type {Item} */ (bySlug.get(slug));
  const priced = (/** @type {Item} */ item) => /** @type {number} */ (fixedPriceOf(item));
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const slug of componentsOf(kit)) counts.set(slug, (counts.get(slug) ?? 0) + 1);
  const components = [...counts].map(([slug, count]) => ({ item: find(slug), count, price: priced(find(slug)) }));
  return {
    components: components.map(({ item, count, price }) => ({ item, count, units: unitsOf(price, decimals) * BigInt(count) })),
    optional: Object.entries(optionalOf(kit)).map(([slug, price]) => {
      const usual = priced(find(slug));
      return { item: find(slug), price: unitsOf(price ?? usual, decimals), usual: unitsOf(usual, decimals) };
    }),
    price: unitsOf(priced(kit), decimals),
    ...kitSaving(priced(kit), components, decimals),
  };
}

/** Why a component cannot be ordered. */
const NOT_OPEN = Object.freeze({ unavailable: 'it is not available now', early: 'its orders are not open yet', closed: 'its orders are closed' });

/**
 * The warnings of an item that {@link checkKit} accepts.
 *
 * @param {any} ctx
 * @param {Item} item
 * @param {ReadonlyMap<string, Item>} bySlug
 * @returns {string[]}
 */
export function kitWarnings(ctx, item, bySlug) {
  if (!isKit(item)) return Object.keys(optionalOf(item)).length > 0 ? ['optional: has no effect without "components"'] : [];
  const catalog = /** @type {CatalogConfig} */ (ctx.instance.options);
  // The build fails for a component with a problem of its own, which has no price here.
  if ([...componentsOf(item), ...Object.keys(optionalOf(item))].some((slug) => !bySlug.has(slug))) return [];
  const { components, price, sum, saving } = kitOf(catalog, item, [...bySlug.values()]);
  const warnings = [];
  if (saving <= 0n) {
    const format = priceFormat(ctx.site.lang, catalog.currency, catalog.decimals);
    warnings.push(`the kit costs ${moneyText(price, format)}, and its components ${moneyText(sum, format)}: there is no saving`);
  }
  if (item.published && stateNow(ctx, item) === 'open') {
    for (const component of components) {
      const state = stateNow(ctx, component.item);
      if (state !== 'open') warnings.push(`components: the kit can be ordered, but its component "${component.item.slug}" cannot: ${NOT_OPEN[state]}`);
    }
  }
  return warnings;
}
