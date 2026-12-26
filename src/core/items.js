/**
 * The items of one folder: the files `{dir}/{slug}.md` and
 * `{dir}/{slug}/index.md`, checked against the field specs of the plugin that
 * has the folder. No item and no problem is left out without a finding.
 *
 * `src/plugins/api.js` exports this, so only modules that are safe in an import
 * cycle may be imported here.
 */

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';

import { IMAGE_EXTENSIONS } from '../images/defaults.js';
import { isRealPathInside } from './config-helpers.js';
import { parseDateValue } from './dates.js';
import { unknownFieldMessage, validateFields } from './fields.js';
import { readFrontMatter } from './front-matter.js';
import { posix } from './output.js';
import { SLUG_RE } from './tags.js';

/** @typedef {import('./fields.js').FieldSpec} FieldSpec */

/**
 * A folder of items, as the plugin that has it describes it.
 *
 * @typedef {object} ItemFolder
 * @property {string} noun What the messages call the owner of the folder, such as `collection`.
 * @property {string} id
 * @property {string} dir Absolute path.
 * @property {readonly string[]} [ignore] Names in the folder that are not items, in lower case, such as `index.md`.
 *   Whoever reads such a file checks its links.
 * @property {readonly FieldSpec[]} specs The field specs of an item. `title` must be a required string.
 * @property {boolean} drafts Whether a production build leaves out the items with `draft: true`.
 * @property {'required' | 'optional' | 'none'} body How the editor treats the text below the front matter. The rule
 *   itself is a part of `problemsOf`.
 * @property {(item: { values: Record<string, unknown>, data: Record<string, unknown>, body: string }) => string[]} [problemsOf]
 *   What is wrong with an item beside its field specs. `values` has only the right values, `data` is the front matter.
 * @property {(slug: string, values: () => Record<string, unknown>) => string} url The address of an item, without the
 *   base path. It may have a fragment. `values` gives the values of the fields that have one.
 */

/**
 * One item as read from disk.
 *
 * @typedef {object} FolderItem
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

/**
 * The Markdown files of the items. A link that leads out of the folder is an error.
 *
 * @param {Pick<ItemFolder, 'noun' | 'dir' | 'ignore'>} folder
 * @param {(path: string, message: string) => void} fail
 * @returns {{ slug: string, kind: 'folder' | 'file', file: string }[]}
 */
export function listItemFiles({ noun, dir, ignore = [] }, fail) {
  const leadsOut = `is a link that leads outside the folder of the ${noun}, or to nothing`;
  /** @type {{ slug: string, kind: 'folder' | 'file', file: string }[]} */
  const found = [];
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('.') || ignore.includes(name.toLowerCase())) continue;
    const path = join(dir, name);
    if (!isRealPathInside(dir, path) || !existsSync(path)) {
      fail(path, leadsOut);
      continue;
    }
    if (statSync(path).isDirectory()) {
      const file = join(path, 'index.md');
      if (!lstatSync(file, { throwIfNoEntry: false })) continue;
      if (!isRealPathInside(dir, file) || !existsSync(file)) fail(file, leadsOut);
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
 * @param {ItemFolder} folder
 * @param {string} item Markdown file of the item.
 * @param {string} value
 * @param {string} type
 */
function fileProblem({ noun, dir }, item, value, type) {
  const file = resolve(dirname(item), value);
  if (!existsSync(file) || !statSync(file).isFile()) return `the file "${value}" does not exist`;
  if (!isRealPathInside(dir, file)) return `the file "${value}" is outside the folder of the ${noun}, or a link in its path leads elsewhere`;
  // A Markdown file can be the source of an item or a post, also of a draft. A download must not publish it.
  if (type === 'file' && extname(realpathSync.native(file)).toLowerCase() === '.md') return `"${value}" is a Markdown file, which is not published as a download`;
  if (type === 'image' && !IMAGE_EXTENSIONS.includes(extname(file).toLowerCase())) return `"${value}" must be one of ${IMAGE_EXTENSIONS.join(', ')}`;
  return undefined;
}

/**
 * What the values of a field name, when they are paths of files.
 *
 * @param {FieldSpec} spec
 * @returns {'image' | 'file' | undefined}
 */
export function fileTypeOf({ type, of }) {
  const kind = type === 'list' ? of : type;
  return kind === 'image' || kind === 'file' ? kind : undefined;
}

/**
 * The fields that name files, with the values of one item.
 *
 * @param {readonly FieldSpec[]} specs
 * @param {Record<string, unknown>} values
 * @returns {{ key: string, type: 'image' | 'file', value: string }[]}
 */
function namedFiles(specs, values) {
  return specs.flatMap((spec) => {
    const { key } = spec;
    const type = fileTypeOf(spec);
    if (type === undefined || values[key] === undefined) return [];
    return [values[key]].flat().map((value) => ({ key, type, value: /** @type {string} */ (value) }));
  });
}

/** The moment of a value of a date field. @param {unknown} value @param {string} timezone @returns {Date | null} */
export function dateOf(value, timezone) {
  if (value === undefined) return null;
  const parsed = parseDateValue(value, timezone);
  return 'error' in parsed ? null : parsed.date;
}

/**
 * Reads and checks every item. Problems are reported; an item with a problem in its front matter is not returned, and
 * the errors fail the build at the end of the phase.
 *
 * @param {any} ctx The context of a hook.
 * @param {ItemFolder} folder
 * @param {{ readText?: (file: string) => string }} [options] `readText` gives the text of a file, when it is not that on disk.
 * @returns {FolderItem[]} Every item, also the drafts and the scheduled ones, in the order of the file names.
 */
export function readItems(ctx, folder, { readText = (file) => readFileSync(file, 'utf8') } = {}) {
  const { configDir, contentDir } = ctx.paths;
  const { timezone } = ctx.site;
  const { noun, id, dir, specs, drafts } = folder;
  const shown = (/** @type {string} */ path) => posix(relative(configDir, path));
  const fail = (/** @type {string} */ path, /** @type {string} */ message) => ctx.report.error(shown(path), message);

  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    fail(dir, `${noun} "${id}": the folder does not exist`);
    return [];
  }
  // The configuration has checked it; a link may have changed since.
  if (!isRealPathInside(contentDir, dir)) {
    fail(dir, `${noun} "${id}": a link leads the folder outside contentDir`);
    return [];
  }

  /** @type {Map<string, string>} */
  const slugs = new Map();
  /** @type {FolderItem[]} */
  const items = [];
  for (const { slug, kind, file } of listItemFiles(folder, fail)) {
    if (!SLUG_RE.test(slug)) {
      fail(file, `slug: "${slug}" (the folder or file name) must be made of letters, digits, ".", "_" and "-"`);
      continue;
    }
    const earlier = slugs.get(slug.toLowerCase());
    if (earlier !== undefined) {
      fail(file, `slug: "${slug}" is already used by ${shown(earlier)}; slugs must be unique within a ${noun}`);
      continue;
    }
    slugs.set(slug.toLowerCase(), file);

    /** @type {string[]} */
    const unread = [];
    const parts = readFrontMatter(shown(file), readText(file), unread);
    for (const line of unread) ctx.report.error(undefined, line);
    if (parts === undefined) continue;
    const { values, problems, unknown } = validateFields(specs, parts.data, { timezone });
    for (const { message } of problems) fail(file, message);
    for (const key of unknown) ctx.report.warning(shown(file), unknownFieldMessage(key));
    for (const message of folder.problemsOf?.({ values, data: parts.data, body: parts.body }) ?? []) fail(file, message);

    const date = dateOf(values.date, timezone);
    const draft = values.draft === true;
    if (problems.length > 0) continue;
    const scheduled = date !== null && date.getTime() > ctx.mode.now.getTime();
    items.push({
      slug,
      kind,
      file,
      url: folder.url(slug, () => values),
      title: /** @type {string} */ (values.title).trim(),
      date,
      draft,
      published: !(draft && drafts) && !scheduled,
      values,
      body: parts.body,
      bodyLine: parts.bodyLine,
    });
  }

  // The files of an item that is not built may still be missing, as the images of a draft post may.
  for (const item of items.filter((each) => each.published || ctx.mode.drafts)) {
    for (const { key, type, value } of namedFiles(specs, item.values)) {
      const problem = fileProblem(folder, item.file, value, type);
      if (problem !== undefined) fail(item.file, `${key}: ${problem}`);
    }
  }
  return items;
}

/**
 * The items by the value of one field, then by slug. An item without a value for the field comes last in both orders.
 *
 * @template {{ slug: string, values: Record<string, unknown> }} T
 * @param {readonly T[]} items
 * @param {{ by: string, order: 'asc' | 'desc' }} sort
 * @param {readonly FieldSpec[]} specs
 * @param {{ lang: string, timezone: string }} site
 * @returns {T[]}
 */
export function sortItems(items, { by, order }, specs, { lang, timezone }) {
  const type = specs.find(({ key }) => key === by)?.type ?? 'string';
  const collator = new Intl.Collator(lang);
  /** @param {T} item @returns {any} */
  const keyOf = (item) => {
    const value = item.values[by];
    if (value === undefined || (type !== 'date' && type !== 'datetime')) return value;
    return dateOf(value, timezone)?.getTime();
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
