/**
 * The items of one collection (specs/plugins.md, sections 10.3 and 10.4), as
 * the shared code of the core reads and edits them.
 */

import { sortItems } from '../api.js';

/** @typedef {import('./config.js').CollectionConfig} CollectionConfig */
/** @typedef {import('../api.js').FolderItem} Item */

/** The field specs that an item is checked against: a title is what a post must have, and so must an item. @param {CollectionConfig} collection */
export const itemSpecs = (collection) => collection.item.fields.map((spec) => (spec.key === 'title' ? { ...spec, required: true } : spec));

/**
 * What is wrong with the text below the front matter of an item.
 *
 * @param {CollectionConfig} collection
 * @param {string} body
 * @returns {string[]}
 */
function bodyProblems(collection, body) {
  const empty = body.trim() === '';
  if (collection.item.body === 'required' && empty) return ['the item has no text below its front matter, and "item.body" is "required"'];
  if (collection.item.body === 'none' && !empty) return ['the item has text below its front matter, and "item.body" is "none"; remove the text'];
  return [];
}

/**
 * The folder of the collection, for the shared code.
 *
 * @param {CollectionConfig} collection
 * @returns {import('../api.js').ItemFolder}
 */
export const folderOf = (collection) => ({
  noun: 'collection',
  id: collection.id,
  dir: collection.dir,
  specs: itemSpecs(collection),
  drafts: collection.drafts,
  body: collection.item.body,
  problemsOf: ({ body }) => bodyProblems(collection, body),
  url: (slug) => `/${collection.prefix}/${slug}/`,
});

/**
 * The items in the order of the index: by the field of `sort`, then by slug.
 *
 * @template {{ slug: string, values: Record<string, unknown> }} T
 * @param {readonly T[]} items
 * @param {CollectionConfig} collection
 * @param {any} site
 * @returns {T[]}
 */
export const inIndexOrder = (items, collection, site) => sortItems(items, collection.sort, collection.item.fields, site);
