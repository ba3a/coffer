/**
 * The phase `discover` of one collection (specs/plugins.md, sections 6 and 10):
 * its addresses, its items, what links can lead to and what `coffer dev`
 * watches.
 */

import { relative } from 'node:path';

import { BuildError, PAGE_URL_NAME, RESERVED_OUTPUT_NAMES, posix } from '../api.js';
import { readItems, sortItems } from './items.js';

/** @typedef {import('./items.js').Item} Item */

/** The settings that a later version builds. A collection that asks for one must not be built without it in silence. */
const NOT_BUILT = /** @type {const} */ (['feed', 'search', 'nav']);

/** @type {WeakMap<object, Item[]>} By the context of the instance. */
const discovered = new WeakMap();

/** The items that the build writes, in the order of the index. @param {object} ctx */
export const itemsOf = (ctx) => /** @type {Item[]} */ (discovered.get(ctx));

/** @type {WeakMap<object, Date[]>} */
const dated = new WeakMap();

/** The dates of the items that are published once their date comes. @param {object} ctx */
export const rebuildDatesOf = (ctx) => /** @type {Date[]} */ (dated.get(ctx));

/** The address of the index page. @param {{ prefix: string }} collection */
export const indexUrl = (collection) => `/${collection.prefix}/`;

/** @param {any} ctx */
export function discover(ctx) {
  const collection = /** @type {import('./config.js').CollectionConfig} */ (ctx.instance.options);
  const { id, dir, prefix, index, drafts } = collection;
  const shown = (/** @type {string} */ path) => posix(relative(ctx.paths.configDir, path));
  // First: `coffer dev` must see the fix of whatever fails below.
  ctx.dev.watch(dir);
  // Without the letter case: where the file system ignores it, the two would be one folder of the output.
  if (RESERVED_OUTPUT_NAMES.includes(prefix.split('/')[0].toLowerCase())) {
    throw new BuildError(`collection "${id}": the prefix "${prefix}" is a name that coffer writes itself; set another "prefix"`);
  }
  ctx.urls.claimPrefix(indexUrl(collection), { source: shown(dir) });
  for (const key of NOT_BUILT) {
    if (collection[key]) ctx.report.error(shown(dir), `collection "${id}": this version of coffer does not build "${key}" yet; remove it`);
  }

  const items = readItems(ctx);
  const built = items.filter((item) => item.published || ctx.mode.drafts);
  if (index.pageSize !== null) {
    const clash = built.find((item) => item.slug === PAGE_URL_NAME);
    if (clash) {
      ctx.report.error(
        shown(clash.file),
        `slug: "${clash.slug}" is the address of the pages of the paginated index of the collection "${id}" (${indexUrl(collection)}${PAGE_URL_NAME}/2/); rename the item`,
      );
    }
  }
  for (const item of items) {
    ctx.links.target(item.file, item.url, {
      as: item.kind,
      // Every text of an item page is rendered in "prepare". An unbuilt item has no page, and a link to it says why.
      ...(built.includes(item) ? { complete: true } : { unbuilt: item.draft && drafts ? 'draft' : 'scheduled' }),
    });
  }
  discovered.set(ctx, sortItems(built, collection, ctx.site));
  // A draft that production leaves out waits for its author, not for its date.
  dated.set(ctx, items.flatMap((item) => (item.date !== null && !(item.draft && drafts) ? [item.date] : [])));
}
