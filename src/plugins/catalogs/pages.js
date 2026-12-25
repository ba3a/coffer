/**
 * The phase `pages` of one catalog (specs/catalogs.md, section 9): the index
 * with its cards, the page of every item and the manifest entry.
 */

import { relative } from 'node:path';

import { createFilePublisher, excerptOf, fieldViews, instanceTemplate, itemTextsOnPage, posix, typesetTitle } from '../api.js';
import { contactLinks } from './contacts.js';
import { discoveredBy, entriesOf } from './discover.js';
import { indexUrl, isSection } from './items.js';
import { photosOf } from './photos.js';
import { postsAbout, warnWithoutBlog } from './posts.js';
import { textsOf } from './prepare.js';
import { createPrices, priceOf } from './prices.js';

/** @typedef {import('./items.js').Item} Item */
/** @typedef {import('./config.js').CatalogConfig} CatalogConfig */

/** The prices of the catalog, as the templates show them. @typedef {ReturnType<typeof createPrices>} Prices */

const STYLES = Object.freeze(['/assets/catalogs/catalogs.css']);

/** How many entries a card lists. */
const MAX_LISTED = 6;

/** The contacts, with a text that names what the page shows. @param {any} ctx @param {string} title */
const contactsFor = (ctx, title) => contactLinks(ctx.instance.options.contacts, { title, text: ctx.t('catalogs.contact_text', { title }) });

/** The parts of an item that every list of items shows. @param {Item} item */
const summaryOf = (item) => ({ slug: item.slug, url: item.url, title: item.title, summary: item.values.summary ?? '' });

/** What the banner of a preview needs. @param {Item} item */
const stateOf = (item) => {
  const { date, draft } = item.waitsFor ?? item;
  return { date, draft, unpublished: !item.published };
};

/**
 * Writes the page of an item, with the entries that are sections of it.
 *
 * @param {any} ctx
 * @param {Item} item
 * @param {Prices} prices
 * @returns {Promise<Record<string, unknown>[]>} The manifest entries of the items on the page.
 */
async function writeItem(ctx, item, prices) {
  const catalog = /** @type {CatalogConfig} */ (ctx.instance.options);
  const { site } = ctx;
  const entries = entriesOf(discoveredBy(ctx).items, item);
  const onPage = [item, ...(catalog.entryPages ? [] : entries)];
  const texts = onPage.map((each) => textsOf(ctx, each));
  const html = itemTextsOnPage(texts);
  const publisher = createFilePublisher(ctx, item.pageUrl, 'catalog-file');
  const shown = [];
  const listed = [];
  for (const [index, each] of onPage.entries()) {
    const { page } = texts[index];
    /** @type {Map<string, { field: string, source: string, url: string, file: string }>} */
    const files = new Map();
    const fields = await fieldViews({
      fields: catalog.fields,
      values: each.values,
      html: html[index].fields,
      publish: async (field, value) => {
        const published = await publisher({ file: each.file, page }, field, value);
        files.set(published.url, { field, source: published.source, url: published.url, file: published.url.slice(1) });
        return published;
      },
      t: ctx.t,
      timezone: site.timezone,
    });
    shown.push({
      ...summaryOf(each),
      ...stateOf(each),
      heading: typesetTitle(each.title, site.resolvedTypography),
      price: prices.priceView(each),
      content: html[index].body,
      fields,
      ...prices.optionsView(each),
    });
    listed.push({
      slug: each.slug,
      in: each.card?.slug ?? null,
      url: each.url,
      file: `${item.pageUrl.slice(1)}index.html`,
      source: posix(relative(ctx.paths.configDir, each.file)),
      title: each.title,
      date: each.date?.toISOString() ?? null,
      draft: each.draft,
      published: each.published,
      priceForm: priceOf(each.values)?.form ?? null,
      files: [...files.values()],
    });
  }

  const [own, ...sections] = shown;
  const assets = ctx.media.pageAssets(texts.flatMap((each) => each.shown));
  const summary = /** @type {string | undefined} */ (item.values.summary);
  const description = summary || excerptOf(texts[0].body?.html ?? '');
  const searchable = catalog.search && item.published;
  ctx.output.page({
    url: item.pageUrl,
    type: 'catalog-item',
    template: instanceTemplate(ctx, 'item', 'catalog-item.njk'),
    sitemap: item.published,
    // A preview renders drafts and scheduled items; the index of the search never holds them.
    // The template keeps those that a published card shows out of it.
    search: searchable,
    modified: item.date,
    // What the page loads is that of its own texts, given in "data".
    assets: false,
    meta: {
      title: item.title,
      description: description || site.description,
      image: ctx.output.card(item.pageUrl, { title: item.title }),
    },
    data: {
      catalog: { id: catalog.id, title: catalog.title, url: indexUrl(catalog) },
      item: own,
      card: item.card && summaryOf(item.card),
      fields: own.fields,
      sections,
      entries: catalog.entryPages ? entries.map((entry) => ({ ...summaryOf(entry), price: prices.priceView(entry), unpublished: !entry.published })) : [],
      contacts: contactsFor(ctx, item.title),
      ...postsAbout(ctx, item),
      searchable,
      ...assets,
      styles: [...STYLES, ...assets.styles],
      page: { title: item.title, heading: own.heading, description, content: own.content },
    },
  });
  return listed;
}

/**
 * What a card says about prices (section 5.3): its own price, else its entries with theirs, else the lowest of them.
 *
 * @param {CatalogConfig} catalog
 * @param {Item} card
 * @param {readonly Item[]} entries
 * @param {Prices} prices
 */
function pricesOnCard({ entryPages }, card, entries, prices) {
  const price = prices.priceView(card);
  if (price !== null || !entryPages) return { price: price ?? prices.lowestView(entries), entries: [], more: 0 };
  const listed = entries.filter(({ values }) => values.listed !== false);
  return {
    price,
    entries: listed.slice(0, MAX_LISTED).map((entry) => ({ ...summaryOf(entry), price: prices.priceView(entry) })),
    more: Math.max(0, listed.length - MAX_LISTED),
  };
}

/** @param {any} ctx @param {Prices} prices */
async function writeIndex(ctx, prices) {
  const catalog = /** @type {CatalogConfig} */ (ctx.instance.options);
  const { site } = ctx;
  const { introduction, items } = discoveredBy(ctx);
  const url = indexUrl(catalog);
  const title = introduction?.title ?? catalog.title;
  const body = introduction && textsOf(ctx, introduction).body;
  const cards = [];
  for (const card of items.filter((item) => item.card === null)) {
    cards.push({ ...summaryOf(card), ...pricesOnCard(catalog, card, entriesOf(items, card), prices), photos: await photosOf(ctx, card, url) });
  }
  const assets = ctx.media.pageAssets(body ? [body] : []);
  const description = excerptOf(body?.html ?? '') || site.description;
  ctx.output.page({
    url,
    type: 'catalog-index',
    template: instanceTemplate(ctx, 'index', 'catalog-index.njk'),
    assets: false,
    meta: { title, description, image: ctx.output.card(url, { title }) },
    data: {
      catalog: { id: catalog.id, title: catalog.title, url },
      cards,
      contacts: contactsFor(ctx, title),
      ...assets,
      styles: [...STYLES, ...assets.styles],
      page: { title, heading: typesetTitle(title, site.resolvedTypography), description, content: body?.html ?? '' },
    },
  });
}

/** @param {any} ctx */
export async function pages(ctx) {
  const catalog = /** @type {CatalogConfig} */ (ctx.instance.options);
  const { items, rebuildAt } = discoveredBy(ctx);
  /** @type {Map<unknown, Record<string, unknown>>} */
  const written = new Map();
  const prices = createPrices(ctx);
  warnWithoutBlog(ctx, items);
  for (const item of items) {
    if (isSection(catalog, item)) continue;
    for (const entry of await writeItem(ctx, item, prices)) written.set(entry.slug, entry);
  }
  await writeIndex(ctx, prices);
  ctx.manifest.set('catalogs', [{ id: catalog.id, prefix: catalog.prefix, url: indexUrl(catalog), items: items.map(({ slug }) => written.get(slug)) }]);

  // An item that waits for its date: the site must be built again then.
  for (const date of rebuildAt) ctx.buildInfo.rebuildAt(date);
}
