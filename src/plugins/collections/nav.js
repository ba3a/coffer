/**
 * What one collection adds to the navigation and to the head of every page
 * (specs/plugins.md, section 9.2).
 */

import { feedUrlFor } from '../api.js';
import { indexUrl } from './discover.js';

/** @typedef {import('./config.js').CollectionConfig} CollectionConfig */

/** @param {unknown} _data @param {any} ctx */
export function navEntries(_data, ctx) {
  const collection = /** @type {CollectionConfig} */ (ctx.instance.options);
  return collection.nav ? [{ rank: 50, label: collection.title, url: indexUrl(collection) }] : [];
}

/** @param {unknown} _data @param {any} ctx */
export function feedLinks(_data, ctx) {
  const collection = /** @type {CollectionConfig} */ (ctx.instance.options);
  return collection.feed ? [{ url: feedUrlFor(indexUrl(collection)), title: ctx.t('feeds.blog', { title: collection.title }) }] : [];
}
