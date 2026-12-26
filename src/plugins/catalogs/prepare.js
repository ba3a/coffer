/**
 * The phase `prepare` of one catalog: the Markdown texts of every page. They
 * are all of the surface `catalog-item`.
 */

import { relative } from 'node:path';

import { itemMediaLookup, posix, renderItemTexts } from '../api.js';
import { discoveredBy, entriesOf } from './discover.js';
import { folderOf, indexUrl, isSection } from './items.js';
import { isKit, kitOf } from './kits.js';

/** @typedef {import('./items.js').Item} Item */
/** The texts of an item, and what decides the metadata policy of its files. @typedef {import('../api.js').ItemTexts & { page: any }} ItemTexts */

/** @type {WeakMap<object, Map<Item | import('./items.js').Introduction, ItemTexts>>} By the context of the instance. */
const prepared = new WeakMap();

/** @type {WeakMap<object, Map<Item, ItemTexts[]>>} By the context of the instance. */
const preparedComponents = new WeakMap();

/**
 * What the ids of the fields of a component start with on the page of a kit. That page can have two kits with the same
 * component, and the component itself.
 *
 * @param {Item} kit
 * @param {Item} component
 */
export const componentIdPrefix = (kit, component) => `${kit.slug}:${component.slug}:`;

/** The texts of the fields of each component, for the page of the kit. @param {object} ctx @param {Item} item @returns {ItemTexts[]} None for an item that is no kit. */
export const componentTextsOf = (ctx, item) => preparedComponents.get(ctx)?.get(item) ?? [];

/** @param {object} ctx @param {Item | import('./items.js').Introduction} item */
export const textsOf = (ctx, item) => /** @type {ItemTexts} */ (prepared.get(ctx)?.get(item));

/** @param {any} ctx */
export async function prepare(ctx) {
  const catalog = /** @type {import('./config.js').CatalogConfig} */ (ctx.instance.options);
  const { introduction, items } = discoveredBy(ctx);
  const folder = folderOf(catalog);
  /** @type {Map<Item | import('./items.js').Introduction, ItemTexts>} */
  const texts = new Map();

  /**
   * Renders the texts of an item that its page shows after the pictures of `before`.
   *
   * @param {Item | import('./items.js').Introduction} item
   * @param {string} pageUrl
   * @param {{ section?: boolean, pictured?: boolean }} [options] `pictured`: the page has a picture that comes first, so
   *   every picture of the item is lazy.
   * @returns {Promise<boolean>} Whether the page has a picture now.
   */
  const render = async (item, pageUrl, { section = false, pictured = false } = {}) => {
    const page = ctx.images.pageImagesOf(item.file);
    const media = ctx.media.forText('catalog-item', { lookup: itemMediaLookup(ctx, folder, item.file), pageUrl, page });
    // No slug, key or id of a heading has a ":", so no two texts of the page have an id in common.
    const start = section ? `${item.slug}:` : '';
    const own = await renderItemTexts(item, catalog.fields, {
      bodyFirst: true,
      idPrefix: (key) => (key === null ? start : `${start}:${key}:`),
      render: async (source, options) => {
        const rendered = await ctx.media.renderText('catalog-item', source, media, {
          ...options,
          leadingImage: pictured,
          // The title of an entry is a heading of the page of its card.
          ...(section && { headingShift: 1 }),
        });
        pictured ||= rendered.images.length > 0;
        return rendered;
      },
    });
    texts.set(item, { ...own, page });
    return pictured;
  };

  // Only the first photo of the first card may load at once.
  if (introduction !== null) await render(introduction, indexUrl(catalog), { pictured: true });
  for (const item of items) {
    if (isSection(catalog, item)) continue;
    let pictured = await render(item, item.pageUrl);
    const sections = catalog.entryPages ? [] : entriesOf(items, item);
    // The id of a section is its address, so a heading of the card cannot have it.
    const own = new Set(texts.get(item)?.body?.ids);
    for (const entry of sections) {
      if (own.has(entry.slug)) {
        ctx.report.error(posix(relative(ctx.paths.configDir, item.file)), `the text has the id "${entry.slug}", which is the address of the entry "${entry.slug}" on this page; change the heading`);
      }
      pictured = await render(entry, item.pageUrl, { section: true, pictured });
    }
  }
  prepared.set(ctx, texts);

  // The page of a kit shows the fields of its components too. They come after every text, which has the link check.
  /** @type {Map<Item, ItemTexts[]>} */
  const ofComponents = new Map();
  for (const kit of items.filter(isKit)) {
    const rendered = [];
    for (const { item } of kitOf(catalog, kit, items).components) {
      const { page } = /** @type {ItemTexts} */ (texts.get(item));
      const media = ctx.media.forText('catalog-item', { lookup: itemMediaLookup(ctx, folder, item.file), pageUrl: kit.pageUrl, page });
      const own = await renderItemTexts({ ...item, body: '' }, catalog.fields, {
        idPrefix: (key) => `${componentIdPrefix(kit, item)}${key}:`,
        render: (source, options) => ctx.media.renderText('catalog-item', source, media, { ...options, leadingImage: true, headingShift: 1, linkCheck: false }),
      });
      rendered.push({ ...own, page });
    }
    ofComponents.set(kit, rendered);
  }
  preparedComponents.set(ctx, ofComponents);
}
