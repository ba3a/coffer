/**
 * The phase `pages` of one catalog (specs/catalogs.md, section 9): the index
 * with its cards, the page of every item and the manifest entry.
 */

import { relative } from 'node:path';

import { basePathOf, createFilePublisher, excerptOf, fieldViews, instanceTemplate, itemTextsOnPage, mapHtmlUrls, posix, typesetTitle, withBasePath } from '../api.js';
import { availabilityOf, availabilityView, stateNow } from './availability.js';
import { basketWords, controlId, dayMonths, messageWords, offersOf, pageData, pageWords } from './basket.js';
import { contactLinks } from './contacts.js';
import { discoveredBy, entriesOf } from './discover.js';
import { basketUrl, indexUrl, isSection } from './items.js';
import { isKit, kitOf } from './kits.js';
import { photosOf } from './photos.js';
import { postsAbout, warnWithoutBlog } from './posts.js';
import { componentIdPrefix, componentTextsOf, textsOf } from './prepare.js';
import { createPrices, priceFormat, priceOf, priceWords } from './prices.js';

/** @typedef {import('./items.js').Item} Item */
/** @typedef {import('./config.js').CatalogConfig} CatalogConfig */

/** @typedef {import('./kits.js').Kit} Kit */
/** @typedef {import('./kits.js').Component} Component */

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
 * What the pages of one catalog share.
 *
 * @typedef {object} Shared
 * @property {Prices} prices
 * @property {Map<Item, Kit>} kits
 * @property {Map<string, import('./basket.js').PageOffer>} offers What the basket can hold, by slug; none without a basket.
 * @property {(item: Item) => boolean} canAdd Whether the item has a control that adds it to the basket.
 * @property {(pageUrl: string) => ReturnType<typeof createFilePublisher>} publisherOf The one publisher of the files of a page.
 */

/** @param {any} ctx @returns {Shared} */
function createShared(ctx) {
  const { items } = discoveredBy(ctx);
  /** @type {Map<string, ReturnType<typeof createFilePublisher>>} */
  const publishers = new Map();
  const kits = new Map(items.filter(isKit).map((kit) => [kit, kitOf(ctx.instance.options, kit, items)]));
  const offers = offersOf(ctx, items, kits);
  return {
    prices: createPrices(ctx),
    kits,
    offers,
    canAdd: (item) => offers.has(item.slug) && stateNow(ctx, item) === 'open',
    publisherOf: (pageUrl) => {
      const publisher = publishers.get(pageUrl) ?? createFilePublisher(ctx, pageUrl, 'catalog-file');
      publishers.set(pageUrl, publisher);
      return publisher;
    },
  };
}

/** A component of a kit: `price` is that of all its pieces. @param {Component} component @param {Prices} prices */
const componentView = ({ item, count, units }, prices) => ({ ...summaryOf(item), count, price: prices.moneyView(units) });

/** The saving of a kit, or null for none. @param {Kit} kit @param {Prices} prices */
const savingView = ({ saving }, prices) => (saving > 0n ? prices.moneyView(saving) : null);

/**
 * The kits that always hold an item, each with its other components.
 *
 * @param {Item} item
 * @param {Shared} shared
 */
const kitsWith = (item, { kits, prices, canAdd }) =>
  [...kits].filter(([, kit]) => kit.components.some((component) => component.item === item)).map(([own, kit]) => ({
    ...summaryOf(own),
    price: prices.priceView(own),
    saving: savingView(kit, prices),
    others: kit.components
      .filter((component) => component.item !== item)
      // `control` is the one that adds the other component too, or null.
      .map((component) => ({ ...componentView(component, prices), control: canAdd(item) && canAdd(component.item) ? controlId(item) : null })),
  }));

/**
 * The control that adds an item to the basket, or null when it has none.
 *
 * @param {Item} item
 * @param {Shared} shared
 */
function controlOf(item, { kits, prices, canAdd }) {
  if (!canAdd(item)) return null;
  const price = priceOf(item.values);
  return {
    id: controlId(item),
    slug: item.slug,
    amount: price?.form === 'amount' ? price : null,
    ...prices.optionsView(item),
    optional: (kits.get(item)?.optional ?? []).filter((added) => canAdd(added.item)).map((added) => ({ slug: added.item.slug, title: added.item.title, price: prices.moneyView(added.price) })),
  };
}

/**
 * The basket as every page of the catalog shows it, or null without one.
 *
 * @param {any} ctx
 * @param {readonly unknown[]} [offers] Those that the page can add.
 * @param {object} [more] More data for the script of the page.
 */
function basketOnPage(ctx, offers = [], more = {}) {
  const catalog = /** @type {CatalogConfig} */ (ctx.instance.options);
  if (catalog.basket === null) return null;
  const data = {
    key: `coffer-catalog-${ctx.site.id}-${catalog.id}`,
    format: priceFormat(ctx.site.lang, catalog.currency, catalog.decimals),
    prices: priceWords(ctx.t),
    words: pageWords(ctx.t),
    offers,
    ...more,
  };
  return { url: basketUrl(catalog), data: pageData(data) };
}

/** What the manifest says about the orders of an item. @param {any} ctx @param {Item} item */
function ordersOf(ctx, item) {
  const { opens, closes } = availabilityOf(item.values, ctx.site.timezone);
  const text = (/** @type {number | null} */ moment) => (moment === null ? null : new Date(moment).toISOString());
  return { state: stateNow(ctx, item), opens: text(opens), closes: text(closes), notice: item.values.notice ?? null };
}

/**
 * Writes the page of an item, with the entries that are sections of it.
 *
 * @param {any} ctx
 * @param {Item} item
 * @param {Shared} shared
 * @returns {Promise<Record<string, unknown>[]>} The manifest entries of the items on the page.
 */
async function writeItem(ctx, item, shared) {
  const catalog = /** @type {CatalogConfig} */ (ctx.instance.options);
  const { site } = ctx;
  const { prices, kits, offers, publisherOf } = shared;
  const entries = entriesOf(discoveredBy(ctx).items, item);
  const onPage = [item, ...(catalog.entryPages ? [] : entries)];
  // The components of a kit are below its own fields.
  const texts = onPage.flatMap((each) => [textsOf(ctx, each), ...componentTextsOf(ctx, each)]);
  const rendered = itemTextsOnPage(texts);
  const htmlOf = new Map(texts.map((each, index) => [each, rendered[index]]));
  const fieldsHtml = (/** @type {typeof texts[number]} */ own) => /** @type {Map<string, string>} */ (htmlOf.get(own)?.fields);

  /**
   * The fields of an item. Its files are beside its own page, also when the page of a kit links to them.
   *
   * @param {Item} each
   * @param {Map<string, string>} html Its rendered fields on this page.
   * @param {(field: string, published: { url: string, source: string }) => void} [onFile]
   */
  const fieldsOf = (each, html, onFile = () => {}) =>
    fieldViews({
      fields: catalog.fields,
      values: each.values,
      html,
      publish: async (field, value) => {
        const published = await publisherOf(each.pageUrl)({ file: each.file, page: textsOf(ctx, each).page }, field, value);
        onFile(field, published);
        return published;
      },
      t: ctx.t,
      timezone: site.timezone,
    });

  /** The table of a kit, or null for an item that is none. @param {Item} each */
  const kitView = async (each) => {
    const kit = kits.get(each);
    if (kit === undefined) return null;
    const own = componentTextsOf(ctx, each);
    const components = [];
    for (const [index, component] of kit.components.entries()) {
      const { item: part } = component;
      // A link to an id that the fields do not have leads to the page of the component.
      const inKit = (/** @type {string} */ url) =>
        url.startsWith('#') && !url.startsWith(`#${componentIdPrefix(each, part)}`) ? withBasePath(`${part.pageUrl}${url}`, basePathOf(site.baseUrl)) : url;
      const html = new Map([...fieldsHtml(own[index])].map(([key, text]) => [key, mapHtmlUrls(text, inKit)]));
      components.push({ ...componentView(component, prices), fields: await fieldsOf(part, html) });
    }
    return {
      components,
      sum: prices.moneyView(kit.sum),
      price: prices.moneyView(kit.price),
      saving: savingView(kit, prices),
      optional: kit.optional.map(({ item: added, price, usual }) => ({
        ...summaryOf(added),
        price: prices.moneyView(price),
        usual: usual > price ? prices.moneyView(usual) : null,
      })),
    };
  };

  const shown = [];
  const listed = [];
  for (const each of onPage) {
    const own = textsOf(ctx, each);
    const kit = kits.get(each);
    /** @type {Map<string, { field: string, source: string, url: string, file: string }>} */
    const files = new Map();
    const fields = await fieldsOf(each, fieldsHtml(own), (field, { source, url }) => files.set(url, { field, source, url, file: url.slice(1) }));
    shown.push({
      ...summaryOf(each),
      ...stateOf(each),
      heading: typesetTitle(each.title, site.resolvedTypography),
      price: prices.priceView(each),
      availability: availabilityView(ctx, each),
      content: htmlOf.get(own)?.body ?? '',
      fields,
      kit: await kitView(each),
      kits: kitsWith(each, shared),
      control: controlOf(each, shared),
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
      kit: kit
        ? { components: kit.components.map((component) => ({ slug: component.item.slug, count: component.count })), optional: kit.optional.map((added) => added.item.slug) }
        : null,
      orders: ordersOf(ctx, each),
      files: [...files.values()],
    });
  }

  const [own, ...sections] = shown;
  // Also what the controls can add to the item.
  const addable = shown.flatMap(({ slug, control, kits: around }) =>
    control === null ? [] : [slug, ...control.optional.map((added) => added.slug), ...around.flatMap(({ others }) => others.filter((other) => other.control !== null).map((other) => other.slug))],
  );
  const assets = ctx.media.pageAssets(texts.flatMap((each) => each.shown));
  const summary = /** @type {string | undefined} */ (item.values.summary);
  const description = summary || excerptOf(textsOf(ctx, item).body?.html ?? '');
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
      basket: basketOnPage(ctx, [...new Set(addable)].map((slug) => offers.get(slug))),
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
      basket: basketOnPage(ctx),
      ...assets,
      styles: [...STYLES, ...assets.styles],
      page: { title, heading: typesetTitle(title, site.resolvedTypography), description, content: body?.html ?? '' },
    },
  });
}

/**
 * Writes the page of the basket. It holds the data of every offer, so an old basket shows the prices of today.
 *
 * @param {any} ctx
 * @param {import('./config.js').BasketConfig} basket
 * @param {Shared} shared
 */
function writeBasket(ctx, { send, delivery, allergens }, { offers }) {
  const catalog = /** @type {CatalogConfig} */ (ctx.instance.options);
  const url = basketUrl(catalog);
  const title = ctx.t('catalogs.basket');
  ctx.output.page({
    url,
    type: 'catalog-basket',
    template: instanceTemplate(ctx, 'basket', 'catalog-basket.njk'),
    sitemap: false,
    assets: false,
    meta: { title, description: ctx.site.description },
    data: {
      catalog: { id: catalog.id, title: catalog.title, url: indexUrl(catalog) },
      basket: basketOnPage(ctx, [...offers.values()], {
        basketWords: basketWords(ctx.t),
        message: messageWords(ctx.t),
        months: dayMonths(ctx.site.lang),
        timezone: ctx.site.timezone,
        // The subject of a letter.
        title: catalog.title,
        send: Object.fromEntries(send.map((kind) => [kind, catalog.contacts[kind]])),
      }),
      send,
      delivery,
      allergens,
      contacts: contactsFor(ctx, catalog.title),
      styles: STYLES,
      page: { title, description: ctx.site.description, content: '' },
    },
  });
}

/** @param {any} ctx */
export async function pages(ctx) {
  const catalog = /** @type {CatalogConfig} */ (ctx.instance.options);
  const { items, rebuildAt } = discoveredBy(ctx);
  /** @type {Map<unknown, Record<string, unknown>>} */
  const written = new Map();
  const shared = createShared(ctx);
  warnWithoutBlog(ctx, items);
  for (const item of items) {
    if (isSection(catalog, item)) continue;
    for (const entry of await writeItem(ctx, item, shared)) written.set(entry.slug, entry);
  }
  await writeIndex(ctx, shared.prices);
  if (catalog.basket !== null) writeBasket(ctx, catalog.basket, shared);
  ctx.manifest.set('catalogs', [{ id: catalog.id, prefix: catalog.prefix, url: indexUrl(catalog), basket: catalog.basket && basketUrl(catalog), items: items.map(({ slug }) => written.get(slug)) }]);

  // An item waits for its date, or its orders open or close: the site must be built again then.
  for (const date of rebuildAt) ctx.buildInfo.rebuildAt(date);
}
