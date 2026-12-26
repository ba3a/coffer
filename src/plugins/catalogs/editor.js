/**
 * The editor kind `item` of a catalog (specs/catalogs.md, section 11): its
 * cards and entries. The introduction, `{dir}/index.md`, is not one of them.
 */

import { readFileSync } from 'node:fs';
import { relative } from 'node:path';

import {
  RESERVED_OUTPUT_NAMES,
  convertItem,
  createItem,
  itemCreateFields,
  itemFormFields,
  itemPublishChecks,
  listItems,
  locateItem,
  normalizeTag,
  posix,
} from '../api.js';
import { ITEM_FIELDS, folderOf, inOrder, isBasketSlug, isPageId, readCatalog } from './items.js';
import { fixedPriceOf, isKit } from './kits.js';

/** @typedef {import('./config.js').CatalogConfig} CatalogConfig */
/** @typedef {import('../api.js').EditorContext} EditorContext */
/** @typedef {import('../api.js').EditorField} EditorField */
/** @typedef {import('../api.js').ListedItem} ListedItem */

/** @param {EditorContext} ectx */
const catalogOf = (ectx) => /** @type {CatalogConfig} */ (ectx.instance.options);

/** The keys of the form that are not under **More fields**, in this order; the configured fields come after them. */
const MAIN = ['title', 'in', 'summary', 'price', 'sizes', 'extras', 'components', 'optional', 'tags', 'draft'];

/** What the form shows in another way than the check of the build. @type {Readonly<Record<string, Partial<EditorField>>>} */
const SHOWN = {
  // Both are on without the key.
  listed: { default: true },
  available: { default: true },
  // A repeated component counts twice.
  components: { repeat: true },
};

/**
 * The items as the list has them, also those with a wrong value.
 *
 * @param {EditorContext} ectx
 * @returns {ListedItem[]} In the order of the catalog.
 */
function itemsOf(ectx) {
  /** @type {ListedItem[]} */
  let items = [];
  listItems(ectx, folderOf(catalogOf(ectx)), (found) => (items = inOrder(found, ectx.site)));
  return items;
}

/** @param {Pick<ListedItem, 'values'>} item */
const isCard = ({ values }) => values.in === undefined;

/**
 * The choice of a card.
 *
 * @param {EditorContext} ectx
 * @param {string} [id] The item that chooses: it cannot belong to itself.
 * @returns {string[]}
 */
const cardSlugs = (ectx, id) =>
  itemsOf(ectx)
    .filter((item) => isCard(item) && item.slug !== id)
    .map(({ slug }) => slug);

/**
 * Each card, then its entries. An entry whose card is not there comes last, so that its form can mend it.
 *
 * @param {readonly ListedItem[]} items In the order of the catalog.
 * @returns {ListedItem[]}
 */
function byCard(items) {
  const cards = items.filter(isCard);
  const slugs = new Set(cards.map(({ slug }) => slug));
  const entries = items.filter((item) => !isCard(item));
  const under = (/** @type {string} */ card, /** @type {ListedItem} */ entry) => ({ ...entry, title: `${card} / ${entry.title}` });
  return [
    ...cards.flatMap((card) => [card, ...entries.filter(({ values }) => values.in === card.slug).map((entry) => under(card.title, entry))]),
    ...entries.filter(({ values }) => !slugs.has(String(values.in))).map((entry) => under(String(entry.values.in), entry)),
  ];
}

/** @type {import('../api.js').EditorKind['fields']} */
function fields(ectx, id) {
  const cards = cardSlugs(ectx, id);
  const own = itemFormFields(ITEM_FIELDS).map((field) => ({
    ...field,
    label: `catalogs.field.${field.key}`,
    ...SHOWN[field.key],
    // A choice needs a value, so without another card the slug is typed.
    ...(field.key === 'in' && cards.length > 0 && { type: /** @type {const} */ ('enum'), values: cards }),
    ...(!MAIN.includes(field.key) && { extra: true }),
  }));
  const main = own.filter(({ key }) => MAIN.includes(key)).sort((a, b) => MAIN.indexOf(a.key) - MAIN.indexOf(b.key));
  return [...main, ...itemFormFields(catalogOf(ectx).fields), ...own.filter(({ key }) => !MAIN.includes(key))];
}

/** @type {NonNullable<import('../api.js').EditorKind['createFields']>} */
function createFields(ectx) {
  const cards = cardSlugs(ectx);
  return [
    ...(cards.length === 0 ? [] : [{ key: 'in', type: /** @type {const} */ ('enum'), values: cards, label: 'catalogs.field.in_new' }]),
    ...itemCreateFields(catalogOf(ectx).fields),
  ];
}

/** @type {NonNullable<import('../api.js').EditorKind['create']>} */
function create(ectx, input) {
  const catalog = catalogOf(ectx);
  const isSection = !catalog.entryPages && Boolean(input.values.in);
  /** The slug of an item cannot be changed here, so one that the build refuses is not made. @param {string} slug */
  const refusal = (slug) => {
    if (isBasketSlug(catalog, slug)) return 'is the address of the basket';
    if (isSection) return isPageId(slug) ? 'is an id that every page has' : undefined;
    return catalog.prefix === '' && RESERVED_OUTPUT_NAMES.includes(slug) ? 'is a name that coffer writes itself' : undefined;
  };
  return createItem(ectx, folderOf(catalog), input, {
    // As a new post: an unfinished item is not published.
    extra: { draft: true },
    slugProblem: (slug) => {
      const reason = refusal(slug);
      return reason && `"${slug}" ${reason}; use another title`;
    },
  });
}

/**
 * What the build says about one item when its file has another text.
 *
 * @param {EditorContext} ectx
 * @param {string} file
 * @param {string} text
 */
function reportOf(ectx, file, text) {
  /** @type {string[]} */
  const errors = [];
  /** @type {string[]} */
  const warnings = [];
  const shown = posix(relative(ectx.paths.configDir, file));
  /** @param {string[]} messages */
  const keep = (messages) => (/** @type {string | undefined} */ at, /** @type {string} */ message) => {
    if (at === shown) messages.push(message);
  };
  const readText = (/** @type {string} */ path) => (path === file ? text : readFileSync(path, 'utf8'));
  readCatalog({ ...ectx, report: { error: keep(errors), warning: keep(warnings) } }, { readText });
  return { errors, warnings };
}

/** @type {import('../api.js').EditorKind['locate']} */
function locate(ectx, id) {
  const document = locateItem(ectx, folderOf(catalogOf(ectx)), id, 'catalog-item');
  const { file } = document;
  return {
    ...document,
    // The checks of the text alone come first: they also work for a file that is gone.
    check: (text) => [...new Set([...(document.check?.(text) ?? []), ...reportOf(ectx, file, text).errors])],
    warnings: (text) => reportOf(ectx, file, text).warnings,
  };
}

/** @type {NonNullable<import('../api.js').EditorKind['suggestions']>} */
function suggestions(ectx, id) {
  const items = itemsOf(ectx);
  const tags = items.flatMap(({ values }) => /** @type {string[]} */ (values.tags ?? [])).filter((tag) => normalizeTag(tag) !== undefined);
  return {
    tags: [...new Set(tags.map((tag) => tag.trim()))].sort(),
    // What a kit can hold.
    components: items.filter((item) => item.slug !== id && !isKit(item) && fixedPriceOf(item) !== null).map(({ slug, title }) => ({ value: slug, label: title })),
  };
}

/** @type {import('../api.js').EditorKind} */
export const itemKind = {
  label: 'catalogs.kind',
  list: (ectx) => listItems(ectx, folderOf(catalogOf(ectx)), (items) => byCard(inOrder(items, ectx.site))),
  locate,
  fields,
  suggestions,
  create,
  createFields,
  convert: (ectx, id) => convertItem(ectx, folderOf(catalogOf(ectx)), id),
  publishChecks: (ectx, id) => itemPublishChecks(ectx, folderOf(catalogOf(ectx)), id),
};
