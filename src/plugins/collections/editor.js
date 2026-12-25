/**
 * The editor kind `item` of a collection (specs/plugins.md, sections 11.3 and
 * 11.6), made of the shared code for the items of a folder.
 */

import { PAGE_URL_NAME, convertItem, createItem, fileTypeOf, itemPublishChecks, listItems, locateItem } from '../api.js';
import { folderOf, inIndexOrder, itemSpecs } from './items.js';

/** @typedef {import('./config.js').CollectionConfig} CollectionConfig */
/** @typedef {import('../api.js').EditorContext} EditorContext */

/** @param {EditorContext} ectx */
const collectionOf = (ectx) => /** @type {CollectionConfig} */ (ectx.instance.options);

/**
 * The fields of the collection as the form takes them. As in the form of a post,
 * only a checkbox needs its default: it writes `false` over a default of `true`.
 *
 * @type {(ectx: EditorContext) => import('../api.js').EditorField[]}
 */
function fields(ectx) {
  return itemSpecs(collectionOf(ectx)).map(({ default: fallback, required, ...spec }) => ({
    ...spec,
    // A field with a default needs no value in the file.
    ...(required !== undefined && { required: required && fallback === undefined }),
    ...(spec.type === 'boolean' && fallback !== undefined && { default: fallback }),
  }));
}

/**
 * The required fields beside the title. A field with a default needs no value,
 * and a file is added on the page of the item: one that does not exist has none.
 *
 * @type {(ectx: EditorContext) => import('../api.js').CreateField[]}
 */
function createFields(ectx) {
  return collectionOf(ectx)
    .item.fields.filter((spec) => !['title', 'draft'].includes(spec.key) && spec.required === true && spec.default === undefined && fileTypeOf(spec) === undefined)
    .map((spec) => ({ ...spec }));
}

/** @type {NonNullable<import('../api.js').EditorKind['create']>} */
function create(ectx, input) {
  const collection = collectionOf(ectx);
  return createItem(ectx, folderOf(collection), input, {
    // As a new post: an unfinished item is not published. Without "drafts" the key would do nothing.
    extra: collection.drafts ? { draft: true } : {},
    slugProblem: (slug) =>
      collection.index.pageSize !== null && slug === PAGE_URL_NAME ? `"${slug}" is the address of the pages of the index of "${collection.id}"; use another title` : undefined,
  });
}

/**
 * The cover of an item is its first field of type `image`.
 *
 * @param {EditorContext} ectx
 */
function cover(ectx) {
  const field = collectionOf(ectx).item.fields.find(({ type }) => type === 'image');
  return field === undefined ? undefined : { field: field.key };
}

/** @type {import('../api.js').EditorKind} */
export const itemKind = {
  label: 'collections.kind',
  list: (ectx) => listItems(ectx, folderOf(collectionOf(ectx)), (items) => inIndexOrder(items, collectionOf(ectx), ectx.site)),
  locate: (ectx, id) => locateItem(ectx, folderOf(collectionOf(ectx)), id, 'collection-item'),
  fields,
  create,
  createFields,
  cover,
  convert: (ectx, id) => convertItem(ectx, folderOf(collectionOf(ectx)), id),
  publishChecks: (ectx, id) => itemPublishChecks(ectx, folderOf(collectionOf(ectx)), id),
};
