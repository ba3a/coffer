/**
 * The feed of one collection (specs/plugins.md, section 10.2). It lists the
 * published items only, so a draft or a scheduled item that a preview build
 * renders never reaches it.
 */

import { relative } from 'node:path';

import { excerptOf, feedUrlFor, posix } from '../api.js';
import { feedDateOf, indexUrl } from './discover.js';

/**
 * What the feed needs of the page of one item.
 *
 * @typedef {object} WrittenItem
 * @property {import('./items.js').Item} item
 * @property {import('./views.js').FieldView[]} fields The fields, their texts as a feed reader shows them.
 * @property {string} body The body, as a feed reader shows it.
 */

/** @param {any} ctx @param {WrittenItem[]} written */
export function writeFeed(ctx, written) {
  const collection = /** @type {import('./config.js').CollectionConfig} */ (ctx.instance.options);
  const { site } = ctx;
  const page = indexUrl(collection);
  const url = feedUrlFor(page);
  ctx.urls.claim(url, { source: posix(relative(ctx.paths.configDir, collection.dir)), type: 'collection' });
  ctx.output.feed(url, {
    page,
    title: collection.title === site.title ? site.title : `${collection.title} | ${site.title}`,
    subtitle: site.description,
    entries: written
      .filter(({ item }) => item.published)
      .map(({ item, fields, body }) => ({
        url: item.url,
        title: item.title,
        date: feedDateOf(ctx, item),
        summary: excerptOf(body) || null,
        html: ctx.templates.render('collection-feed-entry.njk', { fields, body }),
      })),
  });
}
