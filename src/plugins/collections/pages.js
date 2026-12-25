/**
 * The phase `pages` of one collection (specs/plugins.md, sections 6 and 10.4):
 * the page of every item, the pages of the index and the manifest entry.
 */

import { dirname, relative, resolve } from 'node:path';

import {
  cardPicture,
  createFilePublisher,
  excerptOf,
  feedUrlFor,
  fieldViews,
  firstPageAliases,
  instanceTemplate,
  itemTextsOnPage,
  paginate,
  posix,
  typesetTitle,
} from '../api.js';
import { indexUrl, itemsOf, rebuildDatesOf } from './discover.js';
import { writeFeed } from './feed.js';
import { textsOf } from './prepare.js';

/** @typedef {import('./items.js').Item} Item */
/** @typedef {import('./config.js').CollectionConfig} CollectionConfig */

const STYLES = Object.freeze(['/assets/collections/collections.css']);

/**
 * Writes the page of one item and gives its entry of the manifest and what the feed needs of it.
 *
 * @param {any} ctx
 * @param {Item} item
 */
async function writeItem(ctx, item) {
  const collection = /** @type {CollectionConfig} */ (ctx.instance.options);
  const { site } = ctx;
  const source = posix(relative(ctx.paths.configDir, item.file));
  const texts = /** @type {import('./prepare.js').ItemTexts} */ (textsOf(ctx).get(item));
  ctx.urls.claim(item.url, { source, type: 'collection-item' });

  const publisher = createFilePublisher(ctx, item.url, 'collection-file');
  /** @type {Map<string, { field: string, source: string, url: string, file: string }>} */
  const files = new Map();
  const publish = async (/** @type {string} */ field, /** @type {string} */ value) => {
    const published = await publisher({ file: item.file, page: texts.page }, field, value);
    files.set(published.url, { field, source: published.source, url: published.url, file: published.url.slice(1) });
    return published;
  };
  const [html] = itemTextsOnPage([texts]);
  const fields = await fieldViews({
    fields: collection.item.fields,
    values: item.values,
    html: html.fields,
    publish,
    t: ctx.t,
    timezone: site.timezone,
  });

  const assets = ctx.media.pageAssets(texts.shown);
  const description = texts.body === null ? '' : excerptOf(texts.body.html);
  ctx.output.page({
    url: item.url,
    type: 'collection-item',
    template: instanceTemplate(ctx, 'item', 'collection-item.njk'),
    sitemap: item.published,
    // A preview renders drafts and scheduled items; the index of the search never holds them.
    search: collection.search && item.published,
    modified: item.date,
    // What the page loads is that of its own texts, given in "data".
    assets: false,
    meta: {
      title: item.title,
      description: description || site.description,
      image: ctx.output.card(item.url, { title: item.title }),
      ...(item.date !== null && { type: 'article', published: item.date }),
    },
    data: {
      collection: { id: collection.id, title: collection.title, url: indexUrl(collection) },
      item: { slug: item.slug, url: item.url, title: item.title, date: item.date, draft: item.draft, unpublished: !item.published },
      fields,
      searchable: collection.search && item.published,
      ...assets,
      styles: [...STYLES, ...assets.styles],
      page: {
        title: item.title,
        heading: typesetTitle(item.title, site.resolvedTypography),
        description,
        content: html.body,
      },
    },
  });
  const entry = {
    slug: item.slug,
    url: item.url,
    file: `${item.url.slice(1)}index.html`,
    source,
    title: item.title,
    date: item.date?.toISOString() ?? null,
    draft: item.draft,
    published: item.published,
    files: [...files.values()],
  };
  /** The same texts as a feed reader shows them. @type {import('./feed.js').WrittenItem} */
  const forFeed = {
    item,
    fields: fields.map((field) => (field.html === undefined ? field : { ...field, html: texts.fields.get(field.key)?.feedHtml })),
    body: texts.body?.feedHtml ?? '',
  };
  return { entry, forFeed };
}

/**
 * The picture of the card of an item: that of its first `image` field.
 *
 * @param {any} ctx
 * @param {Item} item
 * @param {string} pageUrl The index page that shows it.
 */
async function pictureOf(ctx, item, pageUrl) {
  const collection = /** @type {CollectionConfig} */ (ctx.instance.options);
  const field = collection.item.fields.find(({ type }) => type === 'image');
  const value = field && /** @type {string | undefined} */ (item.values[field.key]);
  if (value === undefined || value.trim() === '') return null;
  const { page } = /** @type {import('./prepare.js').ItemTexts} */ (textsOf(ctx).get(item));
  return cardPicture(ctx, {
    file: resolve(dirname(item.file), value),
    reference: value,
    alt: item.title,
    page,
    pageUrl,
    notConvertible: 'it is the picture of a card of a collection',
  });
}

/** @param {any} ctx */
export async function pages(ctx) {
  const collection = /** @type {CollectionConfig} */ (ctx.instance.options);
  const { site } = ctx;
  const { title, prefix } = collection;
  const url = indexUrl(collection);
  const items = itemsOf(ctx);

  const written = [];
  for (const item of items) written.push(await writeItem(ctx, item));
  const listed = written.map(({ entry }) => entry);

  const listPages = paginate(items, collection.index.pageSize, url);
  const source = posix(relative(ctx.paths.configDir, collection.dir));
  for (const listPage of listPages) ctx.urls.claim(listPage.url, { source, type: 'collection-index' });
  const aliases = firstPageAliases(url, listPages);
  if (aliases.length > 0) ctx.output.redirectFrom(url, aliases, `collection "${collection.id}"`);
  for (const listPage of listPages) {
    const { pagination } = listPage;
    const cards = [];
    for (const item of listPage.items) {
      cards.push({ url: item.url, title: item.title, date: item.date, picture: await pictureOf(ctx, item, listPage.url) });
    }
    ctx.output.page({
      url: listPage.url,
      type: 'collection-index',
      template: instanceTemplate(ctx, 'index', 'collection-index.njk'),
      title,
      assets: false,
      meta: {
        title: pagination && pagination.page > 1 ? `${title} (${ctx.t('pagination.page', { page: pagination.page, pages: pagination.pages })})` : title,
        description: site.description,
        url: listPage.url,
        image: ctx.output.card(listPage.url, { title }),
      },
      data: {
        collection: { id: collection.id, title, url },
        items: cards,
        pagination,
        pageFeed: collection.feed ? { url: feedUrlFor(url), title: ctx.t('feeds.blog', { title }) } : null,
        styles: [...STYLES],
        page: { title, heading: typesetTitle(title, site.resolvedTypography), description: site.description, content: '' },
      },
    });
  }
  if (collection.feed) writeFeed(ctx, written.map(({ forFeed }) => forFeed));
  ctx.manifest.set('collections', [{ id: collection.id, prefix, url, items: listed }]);

  // An item that waits for its date: the site must be built again then.
  for (const date of rebuildDatesOf(ctx)) ctx.buildInfo.rebuildAt(date);
}
