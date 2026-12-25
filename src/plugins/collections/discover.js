/**
 * The phase `discover` of one collection (specs/plugins.md, sections 6 and 10):
 * its addresses, its items, what links can lead to and what `coffer dev`
 * watches.
 */

import { relative } from 'node:path';

import { BuildError, FEED_FILE_NAME, PAGE_URL_NAME, RESERVED_OUTPUT_NAMES, feedUrlFor, parseDateValue, posix, readItems } from '../api.js';
import { folderOf, inIndexOrder } from './items.js';

/** @typedef {import('./items.js').Item} Item */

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

/**
 * The moment that dates an item in the feed: its value of the field of `sort`. Null without one.
 *
 * @param {any} ctx
 * @param {Item} item
 */
export function feedDateOf(ctx, item) {
  const value = item.values[ctx.instance.options.sort.by];
  if (value === undefined) return null;
  const parsed = parseDateValue(value, ctx.site.timezone);
  return 'error' in parsed ? null : parsed.date;
}

/**
 * Fails for an item that the feed cannot hold: its page would take the address of the feed, or it has no date.
 *
 * @param {any} ctx
 * @param {Item[]} built
 * @param {(path: string) => string} shown
 */
function checkFeed(ctx, built, shown) {
  const collection = ctx.instance.options;
  const { id, sort } = collection;
  for (const item of built) {
    // Without the letter case: where the file system ignores it, the two would be one name of the output.
    if (item.slug.toLowerCase() === FEED_FILE_NAME) {
      ctx.report.error(shown(item.file), `slug: "${item.slug}" is the address of the feed of the collection "${id}" (${feedUrlFor(indexUrl(collection))}); rename the item`);
    }
    if (item.published && feedDateOf(ctx, item) === null) {
      ctx.report.error(shown(item.file), `collection "${id}": the item has no "${sort.by}", which dates it in the feed; add it, or set "feed: false"`);
    }
  }
}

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
  const items = readItems(ctx, folderOf(collection));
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
  if (collection.feed) checkFeed(ctx, built, shown);
  for (const item of items) {
    ctx.links.target(item.file, item.url, {
      as: item.kind,
      // Every text of an item page is rendered in "prepare". An unbuilt item has no page, and a link to it says why.
      ...(built.includes(item) ? { complete: true } : { unbuilt: item.draft && drafts ? 'draft' : 'scheduled' }),
    });
  }
  discovered.set(ctx, inIndexOrder(built, collection, ctx.site));
  // A draft that production leaves out waits for its author, not for its date.
  dated.set(ctx, items.flatMap((item) => (item.date !== null && !(item.draft && drafts) ? [item.date] : [])));
}
