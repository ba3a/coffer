/**
 * The phase `prepare` of one collection: the Markdown texts of every item page,
 * its pictures among them. They are all of the surface `collection-item`, so a
 * picture of a field is published like a picture of the body.
 */

import { itemMediaLookup, renderItemTexts } from '../api.js';
import { itemsOf } from './discover.js';
import { folderOf } from './items.js';

/** @typedef {import('./items.js').Item} Item */
/** The texts of an item, and what decides the metadata policy of its files. @typedef {import('../api.js').ItemTexts & { page: any }} ItemTexts */

/** @type {WeakMap<object, Map<Item, ItemTexts>>} By the context of the instance. */
const prepared = new WeakMap();

/** @param {object} ctx */
export const textsOf = (ctx) => /** @type {Map<Item, ItemTexts>} */ (prepared.get(ctx));

/** @param {any} ctx */
export async function prepare(ctx) {
  const { fields } = ctx.instance.options.item;
  const folder = folderOf(ctx.instance.options);
  /** @type {Map<Item, ItemTexts>} */
  const texts = new Map();
  for (const item of itemsOf(ctx)) {
    const page = ctx.images.pageImagesOf(item.file);
    const media = ctx.media.forText('collection-item', { lookup: itemMediaLookup(ctx, folder, item.file), pageUrl: item.url, page });
    const own = await renderItemTexts(item, fields, {
      render: (source, options) => ctx.media.renderText('collection-item', source, media, options),
      idPrefix: (key) => (key === null ? '' : `${key}-`),
    });
    texts.set(item, { ...own, page });
  }
  prepared.set(ctx, texts);
}
