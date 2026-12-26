/**
 * The items of one catalog (specs/catalogs.md, section 4): the cards, the
 * entries that belong to them, and the introduction, `{dir}/index.md`.
 */

import { readFileSync, statSync } from 'node:fs';
import { basename, dirname, relative } from 'node:path';

import { listItemFiles, normalizeTag, posix, readFrontMatter, readItems, refusedTagMessage, sortItems, unknownFieldMessage, validateFields } from '../api.js';
import { AVAILABILITY_FIELDS, checkAvailability } from './availability.js';
import { KIT_FIELDS, checkKit, kitWarnings } from './kits.js';
import { PRICE_FIELDS, checkPrice, isWithoutPrice } from './prices.js';

/** @typedef {import('./config.js').CatalogConfig} CatalogConfig */
/** @typedef {import('../api.js').FolderItem} FolderItem */
/** @typedef {import('../api.js').FieldSpec} FieldSpec */

/**
 * One card or entry.
 *
 * @typedef {FolderItem & { card: Item | null, pageUrl: string, waitsFor: FolderItem | null }} Item `card` is null for a
 *   card. `pageUrl` is the address of the page that shows the item. `waitsFor` is the draft or the scheduled item that
 *   keeps it from being published: itself, or the card of an entry.
 */

/** The introduction of a catalog: like an item without a page. @typedef {FolderItem} Introduction */

/** @type {readonly FieldSpec[]} */
export const ITEM_FIELDS = Object.freeze([
  { key: 'title', type: 'string', required: true },
  { key: 'in', type: 'string' },
  { key: 'summary', type: 'string' },
  { key: 'order', type: 'number' },
  { key: 'listed', type: 'boolean' },
  { key: 'tags', type: 'list' },
  { key: 'draft', type: 'boolean' },
  { key: 'date', type: 'datetime' },
  ...PRICE_FIELDS,
  ...KIT_FIELDS,
  ...AVAILABILITY_FIELDS,
]);

/** Every front-matter key of an item: a field must not take one. */
export const RESERVED_KEYS = Object.freeze(ITEM_FIELDS.map(({ key }) => key));

const INTRODUCTION = 'index.md';

/** The ids that the theme gives every page. */
const PAGE_IDS = ['main', 'coffer-viewer'];

/** The address of the index page. @param {Pick<CatalogConfig, 'prefix'>} catalog */
export const indexUrl = ({ prefix }) => (prefix === '' ? '/' : `/${prefix}/`);

/** The last part of the address of the basket: no item has this slug when there is one. */
const BASKET_SLUG = 'basket';

/** Whether a slug is the address of the basket. Without the letter case: where the file system ignores it, the two would be one folder of the output. @param {CatalogConfig} catalog @param {string} slug */
export const isBasketSlug = (catalog, slug) => catalog.basket !== null && slug.toLowerCase() === BASKET_SLUG;

/** Whether an entry that is a section cannot have a slug, because every page has it as an id. @param {string} slug */
export const isPageId = (slug) => PAGE_IDS.includes(slug);

/** The address of the page of the basket. @param {Pick<CatalogConfig, 'prefix'>} catalog */
export const basketUrl = (catalog) => `${indexUrl(catalog)}${BASKET_SLUG}/`;

/** Whether an entry is a section of the page of its card. @param {CatalogConfig} catalog @param {Pick<Item, 'card'>} item */
export const isSection = (catalog, item) => item.card !== null && !catalog.entryPages;

/**
 * What is wrong with the tags of an item (section 8).
 *
 * @param {CatalogConfig} catalog
 * @param {Record<string, unknown>} values
 * @returns {string[]}
 */
function checkTags(catalog, values) {
  const tags = /** @type {string[]} */ (values.tags ?? []);
  if (tags.length > 0 && values.in !== undefined && !catalog.entryPages) return ['tags: the item has no page, because "entryPages" is false'];
  return tags.flatMap((tag, index) => (normalizeTag(tag) === undefined ? [`tags[${index}]: ${refusedTagMessage(tag)}`] : []));
}

/**
 * The folder of the catalog, for the shared code.
 *
 * @param {CatalogConfig} catalog
 * @returns {import('../api.js').ItemFolder}
 */
export const folderOf = (catalog) => ({
  noun: 'catalog',
  id: catalog.id,
  dir: catalog.dir,
  ignore: [INTRODUCTION],
  specs: [...ITEM_FIELDS, ...catalog.fields],
  drafts: true,
  body: 'optional',
  problemsOf: ({ values, data }) => [...checkTags(catalog, values), ...checkPrice(data, catalog.decimals).errors, ...checkAvailability(values)],
  url: (slug, values) => {
    const { in: card } = values();
    return card === undefined || catalog.entryPages ? `${indexUrl(catalog)}${slug}/` : `${indexUrl(catalog)}${card}/#${slug}`;
  },
});

/**
 * Why a production build has no page of an item, or undefined when it has one.
 *
 * @param {Pick<Item, 'waitsFor'>} item
 * @returns {'draft' | 'scheduled' | undefined}
 */
export const unbuiltReason = ({ waitsFor }) => (waitsFor === null ? undefined : waitsFor.draft ? 'draft' : 'scheduled');

/**
 * Reads and checks the items. A problem is reported, and an item with one is not returned.
 *
 * @param {any} ctx
 * @param {Parameters<typeof readItems>[2]} [options]
 * @returns {Item[]} Also the drafts and the scheduled ones, in the order of the catalog.
 */
export function readCatalog(ctx, options) {
  const catalog = /** @type {CatalogConfig} */ (ctx.instance.options);
  const folder = folderOf(catalog);
  const shown = (/** @type {string} */ path) => posix(relative(ctx.paths.configDir, path));
  const read = readItems(ctx, folder, options);
  if (read.length === 0) return [];
  for (const { slug, file } of read) if (isBasketSlug(catalog, slug)) ctx.report.error(shown(file), `slug: "${slug}" is the address of the basket; rename the item`);
  const found = read.filter(({ slug }) => !isBasketSlug(catalog, slug));
  for (const { file, values } of found) {
    for (const message of checkPrice(values, catalog.decimals).warnings) ctx.report.warning(shown(file), message);
  }
  const bySlug = new Map(found.map((item) => [item.slug, item]));
  // A card with a problem of its own is there, and its entries say nothing about it.
  const written = new Set(listItemFiles(folder, () => {}).map(({ slug }) => slug));

  if (catalog.basket !== null) {
    const withEntries = new Set(found.map(({ values }) => values.in));
    for (const { slug, file, values } of found) {
      // An entry with a problem of its own does not say its card, so a card can seem to have none.
      const isOffer = values.in !== undefined || (!withEntries.has(slug) && written.size === found.length);
      if (!isOffer || !isWithoutPrice(values)) continue;
      // A draft is not finished: a new one has no price yet, and must not stop the build of the site.
      if (values.draft === true) ctx.report.warning(shown(file), 'the item has no price; write one, or "ask: true", before you publish it');
      else ctx.report.error(shown(file), 'the item has no price; write one, or "ask: true"');
    }
  }

  /** @type {Map<string, Item>} */
  const cards = new Map();
  for (const item of found) {
    if (item.values.in === undefined) cards.set(item.slug, { ...item, card: null, pageUrl: item.url, waitsFor: item.published ? null : item });
  }
  /** @type {Item[]} */
  const items = [...cards.values()];
  for (const item of found) {
    const slug = /** @type {string | undefined} */ (item.values.in);
    if (slug === undefined) continue;
    const card = cards.get(slug);
    if (card === undefined) {
      if (bySlug.has(slug)) ctx.report.error(shown(item.file), `in: "${slug}" is an entry itself; name a card`);
      else if (!written.has(slug)) ctx.report.error(shown(item.file), `in: no card "${slug}" in the catalog "${catalog.id}"`);
      continue;
    }
    if (!catalog.entryPages && isPageId(item.slug)) {
      ctx.report.error(shown(item.file), `slug: "${item.slug}" is an id that every page has, and the entry is a section with that id; rename the item`);
      continue;
    }
    const reason = unbuiltReason(card);
    if (item.published && reason !== undefined) {
      ctx.report.warning(shown(item.file), `in: the card "${slug}" is ${reason === 'draft' ? 'a draft' : 'scheduled'}, so the entry is not published either`);
    }
    const waitsFor = item.published ? card.waitsFor : item;
    items.push({ ...item, card, pageUrl: catalog.entryPages ? item.url : card.url, waitsFor, published: waitsFor === null });
  }

  const readable = new Map(items.map((item) => [item.slug, item]));
  for (const item of items) {
    // An item with a problem of its own is there, and the kit says nothing about it.
    const errors = checkKit(catalog, item, (slug) => readable.get(slug) ?? (written.has(slug) ? null : undefined));
    for (const message of errors) ctx.report.error(shown(item.file), message);
    if (errors.length === 0) for (const message of kitWarnings(ctx, item, readable)) ctx.report.warning(shown(item.file), message);
  }
  return inOrder(items, ctx.site);
}

/**
 * By `order`, then by title. An item without `order` comes last.
 *
 * @template {{ slug: string, values: Record<string, unknown> }} T
 * @param {readonly T[]} items
 * @param {any} site
 * @returns {T[]}
 */
export function inOrder(items, site) {
  const orderOf = (/** @type {T} */ item) => /** @type {number | undefined} */ (item.values.order) ?? Infinity;
  const byTitle = sortItems(items, { by: 'title', order: 'asc' }, ITEM_FIELDS, site);
  // The sort is stable; two items without "order" are equal, and their difference is not a number.
  return byTitle.sort((a, b) => orderOf(a) - orderOf(b) || 0);
}

/**
 * Reads the introduction, `{dir}/index.md`, when there is one.
 *
 * @param {any} ctx
 * @returns {Introduction | null}
 */
export function readIntroduction(ctx) {
  const catalog = /** @type {CatalogConfig} */ (ctx.instance.options);
  const { dir } = catalog;
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return null;
  const shown = (/** @type {string} */ path) => posix(relative(ctx.paths.configDir, path));
  const isIntroduction = (/** @type {string} */ path) => dirname(path) === dir && basename(path).toLowerCase() === INTRODUCTION;
  // The files as the shared code finds them, so that a link out of the folder is an error here too.
  const [introduction, second] = listItemFiles({ noun: 'catalog', dir }, (path, message) => {
    if (isIntroduction(path)) ctx.report.error(shown(path), message);
  }).filter(({ file }) => isIntroduction(file));
  if (introduction === undefined) return null;
  const { file } = introduction;
  if (second !== undefined) ctx.report.error(shown(second.file), `the catalog "${catalog.id}" has another introduction, ${shown(file)}; remove one`);

  /** @type {string[]} */
  const unread = [];
  const parts = readFrontMatter(shown(file), readFileSync(file, 'utf8'), unread);
  for (const line of unread) ctx.report.error(undefined, line);
  if (parts === undefined) return null;
  const { values, problems } = validateFields([{ key: 'title', type: 'string' }], { title: parts.data.title }, { timezone: ctx.site.timezone });
  for (const { message } of problems) ctx.report.error(shown(file), message);
  // It has only a title: "draft" and "slug", which every item may have, mean nothing here.
  for (const key of Object.keys(parts.data)) if (key !== 'title') ctx.report.warning(shown(file), unknownFieldMessage(key));
  const title = typeof values.title === 'string' ? values.title.trim() : '';
  return {
    slug: 'index',
    kind: 'file',
    file,
    url: indexUrl(catalog),
    title: title === '' ? catalog.title : title,
    date: null,
    draft: false,
    published: true,
    values,
    body: parts.body,
    bodyLine: parts.bodyLine,
  };
}
