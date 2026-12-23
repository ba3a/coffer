/**
 * The items of one collection (specs/plugins.md, sections 10.3 and 10.4): the
 * files `{dir}/{slug}.md` and `{dir}/{slug}/index.md`, checked against the field
 * specs of the collection. No item and no problem is left out without a finding.
 */

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';

import {
  IMAGE_EXTENSIONS,
  SLUG_RE,
  isRealPathInside,
  parseDateValue,
  posix,
  readFrontMatter,
  unknownFieldMessage,
  validateFields,
} from '../api.js';

/** @typedef {import('./config.js').CollectionConfig} CollectionConfig */

/**
 * One item as read from disk.
 *
 * @typedef {object} Item
 * @property {string} slug
 * @property {'folder' | 'file'} kind
 * @property {string} file Absolute path of the Markdown file.
 * @property {string} url
 * @property {string} title
 * @property {Date | null} date
 * @property {boolean} draft
 * @property {boolean} published Whether a production build has it: not a draft that is left out, and not scheduled.
 * @property {Record<string, unknown>} values The values of the fields that have one.
 * @property {string} body
 * @property {number} bodyLine
 */

/** Why a link is refused. */
const LEADS_OUT = 'is a link that leads outside the folder of the collection, or to nothing';

/**
 * The Markdown files of the items. A link that leads out of the folder is an error.
 *
 * @param {string} dir
 * @param {(path: string, message: string) => void} fail
 * @returns {{ slug: string, kind: 'folder' | 'file', file: string }[]}
 */
export function listItemFiles(dir, fail) {
  /** @type {{ slug: string, kind: 'folder' | 'file', file: string }[]} */
  const found = [];
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(dir, name);
    if (!isRealPathInside(dir, path) || !existsSync(path)) {
      fail(path, LEADS_OUT);
      continue;
    }
    if (statSync(path).isDirectory()) {
      const file = join(path, 'index.md');
      if (!lstatSync(file, { throwIfNoEntry: false })) continue;
      if (!isRealPathInside(dir, file) || !existsSync(file)) fail(file, LEADS_OUT);
      else if (statSync(file).isFile()) found.push({ slug: name, kind: 'folder', file });
    } else if (name.toLowerCase().endsWith('.md')) {
      found.push({ slug: name.slice(0, -'.md'.length), kind: 'file', file: path });
    }
  }
  return found;
}

/**
 * What is wrong with the file that an `image` or `file` field names.
 *
 * @param {string} dir Folder of the collection.
 * @param {string} item Markdown file of the item.
 * @param {string} value
 * @param {string} type
 */
function fileProblem(dir, item, value, type) {
  const file = resolve(dirname(item), value);
  if (!existsSync(file) || !statSync(file).isFile()) return `the file "${value}" does not exist`;
  if (!isRealPathInside(dir, file)) return `the file "${value}" is outside the folder of the collection, or a link in its path leads elsewhere`;
  // A Markdown file can be the source of an item or a post, also of a draft. A download must not publish it.
  if (type === 'file' && extname(realpathSync.native(file)).toLowerCase() === '.md') return `"${value}" is a Markdown file, which is not published as a download`;
  if (type === 'image' && !IMAGE_EXTENSIONS.includes(extname(file).toLowerCase())) return `"${value}" must be one of ${IMAGE_EXTENSIONS.join(', ')}`;
  return undefined;
}

/**
 * The fields of a collection that name files, with the values of one item.
 *
 * @param {CollectionConfig} collection
 * @param {Record<string, unknown>} values
 * @returns {{ key: string, type: 'image' | 'file', value: string }[]}
 */
function namedFiles(collection, values) {
  return collection.item.fields.flatMap(({ key, type, of }) => {
    const kind = type === 'list' ? of : type;
    if ((kind !== 'image' && kind !== 'file') || values[key] === undefined) return [];
    return [values[key]].flat().map((value) => ({ key, type: kind, value: /** @type {string} */ (value) }));
  });
}

/** The field specs that an item is checked against: a title is what a post must have, and so must an item. @param {CollectionConfig} collection */
export const itemSpecs = (collection) => collection.item.fields.map((spec) => (spec.key === 'title' ? { ...spec, required: true } : spec));

/**
 * What is wrong with the text below the front matter of an item.
 *
 * @param {CollectionConfig} collection
 * @param {string} body
 * @returns {string | undefined}
 */
export function bodyProblem(collection, body) {
  const empty = body.trim() === '';
  if (collection.item.body === 'required' && empty) return 'the item has no text below its front matter, and "item.body" is "required"';
  if (collection.item.body === 'none' && !empty) return 'the item has text below its front matter, and "item.body" is "none"; remove the text';
  return undefined;
}

/**
 * Reads and checks every item. Problems are reported; an item with a problem in its front matter is not returned, and
 * the errors fail the build at the end of the phase.
 *
 * @param {any} ctx
 * @returns {Item[]} Every item, also the drafts and the scheduled ones, in the order of the file names.
 */
export function readItems(ctx) {
  const collection = /** @type {CollectionConfig} */ (ctx.instance.options);
  const { configDir, contentDir } = ctx.paths;
  const { timezone } = ctx.site;
  const { id, dir } = collection;
  const shown = (/** @type {string} */ path) => posix(relative(configDir, path));
  const fail = (/** @type {string} */ path, /** @type {string} */ message) => ctx.report.error(shown(path), message);

  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    fail(dir, `collection "${id}": the folder does not exist`);
    return [];
  }
  // The configuration has checked it; a link may have changed since.
  if (!isRealPathInside(contentDir, dir)) {
    fail(dir, `collection "${id}": a link leads the folder outside contentDir`);
    return [];
  }

  const specs = itemSpecs(collection);
  /** @type {Map<string, string>} */
  const slugs = new Map();
  /** @type {Item[]} */
  const items = [];
  for (const { slug, kind, file } of listItemFiles(dir, fail)) {
    if (!SLUG_RE.test(slug)) {
      fail(file, `slug: "${slug}" (the folder or file name) must be made of letters, digits, ".", "_" and "-"`);
      continue;
    }
    const earlier = slugs.get(slug.toLowerCase());
    if (earlier !== undefined) {
      fail(file, `slug: "${slug}" is already used by ${shown(earlier)}; slugs must be unique within a collection`);
      continue;
    }
    slugs.set(slug.toLowerCase(), file);

    /** @type {string[]} */
    const unread = [];
    const parts = readFrontMatter(shown(file), readFileSync(file, 'utf8'), unread);
    for (const line of unread) ctx.report.error(undefined, line);
    if (parts === undefined) continue;
    const { values, problems, unknown } = validateFields(specs, parts.data, { timezone });
    for (const { message } of problems) fail(file, message);
    for (const key of unknown) ctx.report.warning(shown(file), unknownFieldMessage(key));
    const wrongBody = bodyProblem(collection, parts.body);
    if (wrongBody !== undefined) fail(file, wrongBody);

    const parsed = values.date === undefined ? undefined : parseDateValue(values.date, timezone);
    const date = parsed === undefined || 'error' in parsed ? null : parsed.date;
    const draft = values.draft === true;
    if (problems.length > 0) continue;
    const scheduled = date !== null && date.getTime() > ctx.mode.now.getTime();
    items.push({
      slug,
      kind,
      file,
      url: `/${collection.prefix}/${slug}/`,
      title: /** @type {string} */ (values.title).trim(),
      date,
      draft,
      published: !(draft && collection.drafts) && !scheduled,
      values,
      body: parts.body,
      bodyLine: parts.bodyLine,
    });
  }

  // The files of an item that is not built may still be missing, as the images of a draft post may.
  for (const item of items.filter((each) => each.published || ctx.mode.drafts)) {
    for (const { key, type, value } of namedFiles(collection, item.values)) {
      const problem = fileProblem(dir, item.file, value, type);
      if (problem !== undefined) fail(item.file, `${key}: ${problem}`);
    }
  }
  return items;
}

/**
 * The items in the order of the index: by the field of `sort`, then by slug. An item without a value for the field
 * comes last in both orders.
 *
 * @param {Item[]} items
 * @param {CollectionConfig} collection
 * @param {{ lang: string, timezone: string }} site
 * @returns {Item[]}
 */
export function sortItems(items, collection, { lang, timezone }) {
  const { by, order } = collection.sort;
  const type = collection.item.fields.find(({ key }) => key === by)?.type ?? 'string';
  const collator = new Intl.Collator(lang);
  /** @param {Item} item @returns {any} */
  const keyOf = (item) => {
    const value = item.values[by];
    if (value === undefined || (type !== 'date' && type !== 'datetime')) return value;
    const parsed = parseDateValue(value, timezone);
    return 'error' in parsed ? undefined : parsed.date.getTime();
  };
  const direction = order === 'desc' ? -1 : 1;
  return [...items].sort((a, b) => {
    const [x, y] = [keyOf(a), keyOf(b)];
    let result = 0;
    if (x === undefined || y === undefined) result = Number(x === undefined) - Number(y === undefined);
    else result = direction * (typeof x === 'string' ? collator.compare(x, y) : x - y);
    return result || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
  });
}
