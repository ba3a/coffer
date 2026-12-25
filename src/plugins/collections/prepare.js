/**
 * The phase `prepare` of one collection: the Markdown texts of every item page,
 * its pictures among them. They are all of the surface `collection-item`, so a
 * picture of a field is published like a picture of the body.
 */

import { itemMediaLookup } from '../api.js';
import { itemsOf } from './discover.js';
import { folderOf } from './items.js';

/** @typedef {import('./items.js').Item} Item */
/** A rendered text, with its form for feeds. @typedef {import('../../markdown/render.js').RenderResult & { feedHtml: string }} Rendered */

/**
 * @typedef {object} ItemTexts
 * @property {any} page What decides the metadata policy of the files of the item.
 * @property {Map<string, Rendered>} fields The rendered `markdown` and `image` fields, by key.
 * @property {Rendered | null} body
 * @property {Rendered[]} shown The texts in the order of the page: the fields in field order, then the body.
 */

/** @type {WeakMap<object, Map<Item, ItemTexts>>} By the context of the instance. */
const prepared = new WeakMap();

/** @param {object} ctx */
export const textsOf = (ctx) => /** @type {Map<Item, ItemTexts>} */ (prepared.get(ctx));

/** A path of a file as the destination of a Markdown image. @param {string} path */
const destination = (path) => path.split(/[\\/]/).map(encodeURIComponent).join('/');

/** @param {any} ctx */
export async function prepare(ctx) {
  const { fields } = ctx.instance.options.item;
  const folder = folderOf(ctx.instance.options);
  /** @type {Map<Item, ItemTexts>} */
  const texts = new Map();
  for (const item of itemsOf(ctx)) {
    const page = ctx.images.pageImagesOf(item.file);
    const media = ctx.media.forText('collection-item', { lookup: itemMediaLookup(ctx, folder, item.file), pageUrl: item.url, page });
    /** @type {ItemTexts} */
    const own = { page, fields: new Map(), body: null, shown: [] };
    for (const { key, type } of fields) {
      const value = /** @type {string | undefined} */ (item.values[key]);
      if ((type !== 'markdown' && type !== 'image') || value === undefined || value.trim() === '') continue;
      const alt = item.title.replace(/\s+/g, ' ').replace(/[[\]\\]/g, '\\$&');
      const source = type === 'markdown' ? value : `![${alt}](<${destination(value)}>)`;
      // The ids of two texts of one page must differ.
      const rendered = await ctx.media.renderText('collection-item', source, media, { file: item.file, field: key, idPrefix: `${key}-` });
      own.fields.set(key, rendered);
      own.shown.push(rendered);
    }
    if (item.body.trim() !== '') {
      const body = await ctx.media.renderText('collection-item', item.body, media, { file: item.file, startLine: item.bodyLine });
      own.body = body;
      own.shown.push(body);
    }
    texts.set(item, own);
  }
  prepared.set(ctx, texts);
}
