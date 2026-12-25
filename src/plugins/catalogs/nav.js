/** What one catalog adds to the navigation (specs/catalogs.md, section 3). */

import { indexUrl } from './items.js';

/** @param {unknown} _data @param {any} ctx */
export function navEntries(_data, ctx) {
  const catalog = /** @type {import('./config.js').CatalogConfig} */ (ctx.instance.options);
  return catalog.nav ? [{ rank: 50, label: catalog.title, url: indexUrl(catalog) }] : [];
}
