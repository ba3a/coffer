/** The configuration of one collection (specs/plugins.md, sections 4.4 and 10.2). */

import { join, relative, resolve } from 'node:path';

import {
  checkFieldSpec,
  checkUrlPath,
  isInsideDir,
  isMapping,
  isRealPathInside,
  posix,
  readFlag,
  readList,
  readMapping,
  readString,
  rejectUnknownKeys,
} from '../api.js';

/** @typedef {import('../../core/config-helpers.js').ProblemSink} ProblemSink */
/** @typedef {import('../api.js').FieldSpec} FieldSpec */

/**
 * One collection of a site.
 *
 * @typedef {object} CollectionConfig
 * @property {string} id
 * @property {string} dir Absolute path of the folder of the items, inside the content directory.
 * @property {string} prefix URL prefix without slashes at either end; not empty.
 * @property {string} title Title of the index page and of the nav entry.
 * @property {{ fields: FieldSpec[], body: 'required' | 'optional' | 'none' }} item
 * @property {{ by: string, order: 'asc' | 'desc' }} sort
 * @property {{ pageSize: number | null }} index
 * @property {boolean} feed
 * @property {boolean} search
 * @property {boolean} nav
 * @property {boolean} drafts Whether production builds leave out the items with `draft: true`.
 */

const KEYS = ['id', 'dir', 'prefix', 'title', 'item', 'sort', 'index', 'feed', 'search', 'nav', 'drafts'];
const BODIES = ['required', 'optional', 'none'];
const ORDERS = ['asc', 'desc'];
const SORT_TYPES = ['string', 'date', 'datetime', 'number'];
const DATE_TYPES = ['date', 'datetime'];

/** The keys that mean what they mean for posts, with the types a field of that key can have. */
const POST_MEANINGS = new Map([
  ['title', ['string']],
  ['date', DATE_TYPES],
  ['draft', ['boolean']],
  ['slug', ['string']],
]);

/**
 * Reads `item.fields`. A field with a problem is left out of the result.
 *
 * @param {Record<string, unknown>} item
 * @param {ProblemSink} problems
 * @returns {{ fields: FieldSpec[], keys: Set<unknown> }} `keys` holds every key that was written, also of a wrong field.
 */
function readFields(item, problems) {
  /** @type {FieldSpec[]} */
  const fields = [];
  const written = item.fields;
  /** @type {Set<unknown>} */
  const keys = new Set();
  if (written === undefined || written === null) {
    problems.add('item.fields', 'is required');
    return { fields, keys };
  }
  const list = readList(item, 'fields', 'item', problems);
  list.forEach((spec, index) => {
    const here = `item.fields[${index}]`;
    const key = isMapping(spec) ? spec.key : undefined;
    const repeated = typeof key === 'string' && keys.has(key);
    keys.add(key);
    const wrong = checkFieldSpec(spec);
    if (wrong) {
      problems.add(wrong.member === '' ? here : `${here}.${wrong.member}`, wrong.message);
      return;
    }
    const field = /** @type {FieldSpec} */ (spec);
    const types = POST_MEANINGS.get(field.key);
    if (repeated) problems.add(`${here}.key`, `the field "${field.key}" is listed twice`);
    // The editor keeps `more` for the rest of the front matter.
    else if (field.key === 'more') problems.add(`${here}.key`, '"more" is taken by the editor');
    else if (types && !types.includes(field.type)) problems.add(`${here}.type`, `the field "${field.key}" must be of type ${types.join(' or ')}`);
    else fields.push(structuredClone(field));
  });
  if (Array.isArray(written) && !keys.has('title')) problems.add('item.fields', 'must have the field "title" of type string');
  return { fields, keys };
}

/**
 * @param {Record<string, unknown>} entry
 * @param {ProblemSink} problems
 * @returns {{ item: CollectionConfig['item'], keys: Set<unknown> }}
 */
function readItem(entry, problems) {
  /** @type {CollectionConfig['item']} */
  const item = { fields: [], body: 'optional' };
  if (entry.item === undefined || entry.item === null) {
    problems.add('item', 'is required');
    return { item, keys: new Set() };
  }
  const raw = readMapping(entry, 'item', '', problems);
  if (!raw) return { item, keys: new Set() };
  rejectUnknownKeys(raw, ['fields', 'body'], 'item', problems);
  const { fields, keys } = readFields(raw, problems);
  item.fields = fields;
  const body = readString(raw, 'body', 'item', problems, { fallback: 'optional' });
  if (body !== undefined) {
    if (BODIES.includes(body)) item.body = /** @type {CollectionConfig['item']['body']} */ (body);
    else problems.add('item.body', `must be one of: ${BODIES.join(', ')}`);
  }
  return { item, keys };
}

/**
 * Reads `sort`. Its field is checked against `item.fields`; a key whose field is wrong has its problem already.
 *
 * @param {Record<string, unknown>} entry
 * @param {FieldSpec[]} fields
 * @param {Set<unknown>} keys
 * @param {ProblemSink} problems
 * @returns {CollectionConfig['sort']}
 */
function readSort(entry, fields, keys, problems) {
  /** @type {CollectionConfig['sort']} */
  const sort = { by: 'title', order: 'asc' };
  const raw = readMapping(entry, 'sort', '', problems);
  if (!raw) return sort;
  rejectUnknownKeys(raw, ['by', 'order'], 'sort', problems);
  const order = readString(raw, 'order', 'sort', problems, { fallback: 'asc' });
  if (order !== undefined) {
    if (ORDERS.includes(order)) sort.order = /** @type {CollectionConfig['sort']['order']} */ (order);
    else problems.add('sort.order', `must be one of: ${ORDERS.join(', ')}`);
  }
  const by = readString(raw, 'by', 'sort', problems);
  if (by === undefined) return sort;
  sort.by = by;
  const field = fields.find(({ key }) => key === by);
  if (!keys.has(by)) problems.add('sort.by', `"${by}" is not a field of "item.fields"`);
  else if (field && !SORT_TYPES.includes(field.type)) {
    problems.add('sort.by', `must name a field of type string, date, datetime or number; "${by}" is of type ${field.type}`);
  }
  return sort;
}

/**
 * @param {Record<string, unknown>} entry
 * @param {ProblemSink} problems
 * @returns {CollectionConfig['index']}
 */
function readIndex(entry, problems) {
  const raw = readMapping(entry, 'index', '', problems);
  if (!raw) return { pageSize: null };
  rejectUnknownKeys(raw, ['pageSize'], 'index', problems);
  const { pageSize } = raw;
  if (pageSize === undefined || pageSize === null) return { pageSize: null };
  if (typeof pageSize !== 'number' || !Number.isInteger(pageSize) || pageSize < 1) {
    problems.add('index.pageSize', 'must be a positive whole number');
    return { pageSize: null };
  }
  return { pageSize };
}

/**
 * The folder of the items: `{contentDir}/{id}`, or `dir` relative to the
 * configuration file. It must be inside the content directory as written, and
 * also with every link followed, so that a link cannot publish other files.
 *
 * @param {Record<string, unknown>} entry
 * @param {string | undefined} id
 * @param {{ configDir: string, contentDir: string }} paths
 * @param {ProblemSink} problems
 * @returns {string | undefined}
 */
function readDir(entry, id, paths, problems) {
  const value = readString(entry, 'dir', '', problems);
  /** @type {string} */
  let dir;
  if (value !== undefined) dir = resolve(paths.configDir, value);
  // A written value that is wrong has its problem, and so has an entry without an `id`.
  else if ((entry.dir === undefined || entry.dir === null) && id !== undefined) dir = join(paths.contentDir, id);
  else return undefined;
  const shown = `"${posix(relative(paths.configDir, dir)) || '.'}"`;
  if (!isInsideDir(paths.contentDir, dir)) problems.add('dir', `must be a folder inside contentDir, which ${shown} is not`);
  else if (!isRealPathInside(paths.contentDir, dir)) {
    problems.add('dir', `must be a folder inside contentDir, but a link in ${shown} leads elsewhere`);
  }
  return dir;
}

/**
 * The options of one collection. The core has checked that the entry is a
 * mapping, and checks its `id`. After a problem, the core does not use the
 * result. Every problem names the collection.
 *
 * @param {Record<string, unknown>} entry
 * @param {any} ctx
 * @returns {CollectionConfig}
 */
export function config(entry, ctx) {
  const id = typeof entry.id === 'string' && entry.id.trim() !== '' ? entry.id.trim() : undefined;
  const named = id === undefined ? 'the collection' : `collection "${id}"`;
  /** @type {ProblemSink} */
  const problems = {
    add: (path, message) => ctx.problems.add(path, `${message} (${named})`),
    addKey: (path, key, message) => ctx.problems.addKey(path, key, `${message} (${named})`),
  };
  rejectUnknownKeys(entry, KEYS, '', problems);
  ctx.reportId();

  const dir = readDir(entry, id, ctx.paths, problems);

  /** @type {string | undefined} */
  let prefix;
  const rawPrefix = entry.prefix ?? id;
  if (rawPrefix !== undefined && typeof rawPrefix !== 'string') {
    problems.add('prefix', 'must be a string');
  } else if (rawPrefix !== undefined) {
    const trimmed = rawPrefix.trim();
    const problem = checkUrlPath(trimmed, false);
    if (problem === undefined) prefix = trimmed;
    else problems.add('prefix', problem);
  }
  if (prefix !== undefined) {
    // Without the letter case: where the file system ignores it, the two would be one folder of the output.
    const first = ctx.earlier.find((/** @type {any} */ other) => other.options?.prefix?.toLowerCase() === prefix?.toLowerCase());
    if (first) problems.add('prefix', `duplicates ${first.path}.prefix`);
  }

  const title = readString(entry, 'title', '', problems, { fallback: id });
  const { item, keys } = readItem(entry, problems);
  const sort = readSort(entry, item.fields, keys, problems);
  const index = readIndex(entry, problems);
  const feed = readFlag(entry, 'feed', '', problems);
  const sortType = item.fields.find(({ key }) => key === sort.by)?.type;
  // Without a type, the sort has its own problem.
  if (feed && sortType !== undefined && !DATE_TYPES.includes(sortType)) {
    problems.add('feed', 'needs a "sort.by" field of type date or datetime');
  }
  const search = readFlag(entry, 'search', '', problems);
  const nav = readFlag(entry, 'nav', '', problems);
  const drafts = entry.drafts === undefined || entry.drafts === null ? true : readFlag(entry, 'drafts', '', problems);

  return {
    id: /** @type {string} */ (id),
    dir: /** @type {string} */ (dir),
    prefix: /** @type {string} */ (prefix),
    title: /** @type {string} */ (title),
    item,
    sort,
    index,
    feed,
    search,
    nav,
    drafts,
  };
}
