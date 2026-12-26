/**
 * The phase `discover` of one catalog (specs/catalogs.md, sections 3 and 4):
 * its addresses, its items, what links can lead to and what `coffer dev`
 * watches.
 */

import { relative } from 'node:path';

import { BuildError, RESERVED_OUTPUT_NAMES, posix } from '../api.js';
import { orderMoments } from './availability.js';
import { basketUrl, indexUrl, isSection, readCatalog, readIntroduction, unbuiltReason } from './items.js';

/** @typedef {import('./items.js').Item} Item */

/**
 * @typedef {object} Discovered
 * @property {import('./items.js').Introduction | null} introduction
 * @property {Item[]} items The items that the build writes, in the order of the catalog.
 * @property {Date[]} rebuildAt The dates of the items that are published once their date comes, and the moments when the
 *   orders of the published ones open and close.
 */

/** @type {WeakMap<object, Discovered>} By the context of the instance. */
const discovered = new WeakMap();

/** @param {object} ctx */
export const discoveredBy = (ctx) => /** @type {Discovered} */ (discovered.get(ctx));

/** The entries of a card. @param {readonly Item[]} items @param {Item} card */
export const entriesOf = (items, card) => items.filter((item) => item.card === card);

/** @param {any} ctx */
export function discover(ctx) {
  const catalog = /** @type {import('./config.js').CatalogConfig} */ (ctx.instance.options);
  const { id, dir, prefix } = catalog;
  const shown = (/** @type {string} */ path) => posix(relative(ctx.paths.configDir, path));
  // Without the letter case: where the file system ignores it, the two would be one folder of the output.
  const isReserved = (/** @type {string} */ name) => RESERVED_OUTPUT_NAMES.includes(name.toLowerCase());
  // First: `coffer dev` must see the fix of whatever fails below.
  ctx.dev.watch(dir);
  if (isReserved(prefix.split('/')[0])) {
    throw new BuildError(`catalog "${id}": the prefix "${prefix}" is a name that coffer writes itself; set another "prefix"`);
  }
  const url = indexUrl(catalog);
  if (prefix !== '') ctx.urls.claimPrefix(url, { source: shown(dir) });
  ctx.urls.claim(url, { source: shown(dir), type: 'catalog-index' });

  if (catalog.basket !== null) ctx.urls.claim(basketUrl(catalog), { source: shown(dir), type: 'catalog-basket' });

  const introduction = readIntroduction(ctx);
  const items = readCatalog(ctx);
  const built = items.filter((item) => item.published || ctx.mode.drafts);
  for (const item of built) {
    if (isSection(catalog, item)) continue;
    if (prefix === '' && isReserved(item.slug)) {
      ctx.report.error(shown(item.file), `slug: "${item.slug}" is a name that coffer writes itself; rename the item`);
      continue;
    }
    ctx.urls.claim(item.url, { source: shown(item.file), type: 'catalog-item' });
  }

  // Every text of a page is rendered in "prepare". An unbuilt item has no page, and a link to it says why.
  if (introduction !== null) ctx.links.target(introduction.file, url, { as: 'folder', complete: true });
  for (const item of items) {
    ctx.links.target(item.file, item.url, { as: item.kind, ...(built.includes(item) ? { complete: true } : { unbuilt: unbuiltReason(item) }) });
  }
  discovered.set(ctx, {
    introduction,
    items: built,
    // A draft waits for its author, not for its date, and so does an entry of a draft.
    rebuildAt: items.flatMap((item) => [
      ...(item.date !== null && !item.draft && item.card?.draft !== true ? [item.date] : []),
      ...(item.published ? orderMoments(item, ctx.site.timezone) : []),
    ]),
  });
}
