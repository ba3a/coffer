/**
 * What an editor kind needs for the items of a folder. An item is read and
 * written only in its own place in the folder: no link leads the editor or
 * Publish to another file.
 *
 * `src/plugins/api.js` exports this, so only modules that are safe in an import
 * cycle may be imported here, and its error classes are used in functions only.
 */

import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { stringify } from 'yaml';

import { basePathOf, withBasePath } from '../base-path.js';
import { ConvertError, convertToFolder } from '../editor/folderize.js';
import { UnsafePathError, assertSafeName } from '../editor/safe-path.js';
import { EditorInputError, NotFoundError } from '../plugins/api.js';
import { Translator, formatDate } from '../render/i18n.js';
import { slugify } from '../slugify.js';
import { authorFlowList, authorFlowMap } from './author-yaml.js';
import { isInsideDir, isMapping, isRealPathInside } from './config-helpers.js';
import { isBlankValue, validateFields } from './fields.js';
import { readFrontMatter } from './front-matter.js';
import { dateOf, fileTypeOf, listItemFiles } from './items.js';
import { posix } from './output.js';
import { SLUG_RE } from './tags.js';

/** @typedef {import('./items.js').ItemFolder} ItemFolder */
/** @typedef {import('../plugins/api.js').EditorContext} EditorContext */

/**
 * An item that the list can show.
 *
 * @typedef {object} ListedItem
 * @property {string} slug
 * @property {string} file Relative to the folder of the configuration file.
 * @property {string} title
 * @property {Date | null} date
 * @property {Record<string, unknown>} values
 */

/** @param {EditorContext} ectx @param {string} path @returns {string} As the list shows it. */
const shown = (ectx, path) => posix(relative(ectx.paths.configDir, path));

/**
 * Why the folder cannot be used. A link may have changed since the
 * configuration was read.
 *
 * @param {EditorContext} ectx
 * @param {ItemFolder} folder
 * @returns {string | undefined}
 */
function folderProblem(ectx, { noun, id, dir }) {
  if (!isRealPathInside(ectx.paths.contentDir, dir)) return `${noun} "${id}": a link leads the folder outside contentDir`;
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return `${noun} "${id}": the folder does not exist`;
  return undefined;
}

/**
 * @param {string} file
 * @param {string} name What the messages call the file.
 * @param {string} text
 * @returns {{ data: Record<string, unknown>, body: string } | { errors: string[] }}
 */
function parse(file, name, text) {
  /** @type {string[]} */
  const errors = [];
  const parts = readFrontMatter(name, text, errors);
  return parts ?? { errors: errors.map((message) => (message.startsWith(`${name}: `) ? message.slice(name.length + 2) : message)) };
}

/**
 * One item of the folder, by its slug. A link in its path is refused, also one
 * that leads to another item: its text and media belong to that item.
 *
 * @param {EditorContext} ectx
 * @param {ItemFolder} folder
 * @param {string} slug
 * @returns {{ slug: string, kind: 'folder' | 'file', file: string, folder: string }} `folder` is where its media are.
 * @throws {NotFoundError | UnsafePathError}
 */
export function findItem(ectx, folder, slug) {
  assertSafeName(slug);
  const problem = folderProblem(ectx, folder);
  if (problem !== undefined) throw new NotFoundError(problem);
  const { dir } = folder;
  /** @type {string[]} */
  const linked = [];
  const found = listItemFiles(folder, (path, message) => {
    const [name] = relative(dir, path).split(/[\\/]/);
    if (name === slug || name === `${slug}.md`) linked.push(`${shown(ectx, path)} ${message}`);
  }).find((item) => item.slug === slug);
  if (found === undefined) {
    if (linked.length > 0) throw new UnsafePathError(linked.join('\n'));
    throw new NotFoundError(`Item "${slug}" not found in ${folder.noun} "${folder.id}".`);
  }
  const root = realpathSync.native(dir);
  const place = found.kind === 'folder' ? join(dir, slug) : dir;
  const own =
    found.kind === 'folder'
      ? realpathSync.native(place) === join(root, slug) && isInsideDir(join(root, slug), realpathSync.native(found.file))
      : realpathSync.native(found.file) === join(root, `${slug}.md`);
  if (!own) throw new UnsafePathError(`"${slug}" is reached through a link, so the editor does not open it.`);
  return { ...found, folder: place };
}

/**
 * The links in an item folder that lead out of it. git would commit the files
 * behind such a link with the item.
 *
 * @param {string} folder Real path of the item folder.
 * @param {string} [below]
 * @returns {string[]} Paths below the folder, with "/".
 */
function linksOut(folder, below = '') {
  return readdirSync(join(folder, below)).flatMap((name) => {
    const path = below === '' ? name : `${below}/${name}`;
    const stat = lstatSync(join(folder, path));
    if (stat.isSymbolicLink()) {
      return isRealPathInside(folder, join(folder, path)) && existsSync(join(folder, path)) ? [] : [path];
    }
    return stat.isDirectory() ? linksOut(folder, path) : [];
  });
}

/**
 * The words of the badges, those of posts.
 *
 * @param {EditorContext} ectx
 */
function badgeOf(ectx) {
  const { lang, theme, timezone } = ectx.site;
  /** @type {Translator | undefined} */
  let words;
  return (/** @type {boolean} */ draft, /** @type {Date | null} */ date) => {
    const scheduled = date !== null && date.getTime() > ectx.mode.now.getTime();
    if (!draft && !scheduled) return null;
    words ??= new Translator({ lang, themeDir: theme ?? null });
    return draft ? words.t('post.banner_draft') : words.t('post.banner_scheduled', { date: formatDate(lang, /** @type {Date} */ (date), 'medium', timezone) });
  };
}

/**
 * Every item, as `arrange` orders them, then those that cannot be read. A value
 * that is wrong does not hide its item: the form is the place to mend it.
 *
 * @param {EditorContext} ectx
 * @param {ItemFolder} folder
 * @param {(items: ListedItem[]) => ListedItem[]} arrange Gives the order of the list. It must return every item, and may give one another title.
 * @returns {import('../plugins/api.js').EditorEntry[]}
 */
export function listItems(ectx, folder, arrange) {
  const { dir, specs } = folder;
  const { timezone } = ectx.site;
  const problem = folderProblem(ectx, folder);
  if (problem !== undefined) return [{ id: '', file: shown(ectx, dir), error: problem }];

  const badge = badgeOf(ectx);
  /** @type {import('../plugins/api.js').EditorEntry[]} */
  const broken = [];
  /** @type {ListedItem[]} */
  const good = [];
  /** @type {Set<string>} */
  const slugs = new Set();
  const files = listItemFiles(folder, (path, message) => {
    const [name] = relative(dir, path).split(/[\\/]/);
    broken.push({ id: name.replace(/\.md$/i, ''), file: shown(ectx, path), error: message });
  });
  for (const { slug, file } of files) {
    const name = shown(ectx, file);
    const fail = (/** @type {string} */ error) => broken.push({ id: slug, file: name, error });
    if (!SLUG_RE.test(slug)) {
      fail(`slug: "${slug}" (the folder or file name) must be made of letters, digits, ".", "_" and "-"`);
      continue;
    }
    if (slugs.has(slug.toLowerCase())) {
      fail(`slug: "${slug}" is used by two items; rename one of them`);
      continue;
    }
    slugs.add(slug.toLowerCase());
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch (error) {
      fail(`cannot be read: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    const parts = parse(file, name, text);
    if ('errors' in parts) {
      fail(parts.errors.join('\n'));
      continue;
    }
    const { values, problems } = validateFields(specs, parts.data, { timezone });
    if (values.title === undefined) {
      fail(problems.map(({ message }) => message).join('\n'));
      continue;
    }
    good.push({ slug, file: name, values, title: String(values.title).trim(), date: dateOf(values.date, timezone) });
  }

  const entries = arrange(good).map(({ slug, file, values, title, date }) => ({
    id: slug,
    title,
    badge: badge(values.draft === true, date),
    ...(date === null ? {} : { updated: date.toISOString() }),
    file,
  }));
  return [...entries, ...broken];
}

/**
 * The fields of an item as the form takes them. As in the form of a post, only
 * a checkbox needs its default: it writes `false` over a default of `true`.
 *
 * @param {readonly import('./fields.js').FieldSpec[]} specs
 * @returns {import('../plugins/api.js').EditorField[]}
 */
export function itemFormFields(specs) {
  return specs.map(({ default: fallback, required, ...spec }) => ({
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
 * @param {readonly import('./fields.js').FieldSpec[]} specs
 * @returns {import('../plugins/api.js').CreateField[]}
 */
export function itemCreateFields(specs) {
  return specs
    .filter((spec) => !['title', 'draft'].includes(spec.key) && spec.required === true && spec.default === undefined && fileTypeOf(spec) === undefined)
    .map((spec) => ({ ...spec }));
}

/**
 * The document of one item.
 *
 * @param {EditorContext} ectx
 * @param {ItemFolder} folder
 * @param {string} id
 * @param {string} surface The surface of its texts.
 * @returns {import('../plugins/api.js').EditorDocument}
 * @throws {NotFoundError | UnsafePathError}
 */
export function locateItem(ectx, folder, id, surface) {
  const { site } = ectx;
  const { timezone } = site;
  const { kind, file, folder: place } = findItem(ectx, folder, id);
  const values = () => {
    const parts = parse(file, file, readFileSync(file, 'utf8'));
    return 'errors' in parts ? {} : validateFields(folder.specs, parts.data, { timezone }).values;
  };
  return {
    file,
    mediaDir: place,
    flat: kind === 'file',
    pageUrl: withBasePath(folder.url(id, values), basePathOf(site.baseUrl)),
    surface,
    body: folder.body,
    // It also checks the text of a file that is gone, so it reads nothing.
    check: (text) => {
      const parts = parse(file, file, text);
      if ('errors' in parts) return parts.errors;
      const checked = validateFields(folder.specs, parts.data, { timezone });
      return [...checked.problems.map(({ message }) => message), ...(folder.problemsOf?.({ values: checked.values, data: parts.data, body: parts.body }) ?? [])];
    },
    files: () => [kind === 'folder' ? place : file],
  };
}

/** @param {string} key @param {unknown} value @returns {string} The line of one key of the front matter. */
function frontMatterLine(key, value) {
  if (isMapping(value)) return `${key}: ${authorFlowMap(Object.entries(value))}`;
  if (!Array.isArray(value)) return stringify({ [key]: value }, { lineWidth: 0 }).trimEnd();
  return `${key}: ${authorFlowList(value)}`;
}

/**
 * Writes `{dir}/{slug}/index.md`, so that the media of the item have a folder.
 * Nothing that is there is overwritten.
 *
 * @param {EditorContext} ectx
 * @param {ItemFolder} folder
 * @param {{ title: string, values: Record<string, unknown> }} input The values are written in the order of the specs.
 * @param {{ extra?: Record<string, unknown>, slugProblem?: (slug: string) => string | undefined }} [options] `extra` has
 *   keys that are written beside the input; `slugProblem` says why the slug cannot be used.
 * @returns {{ id: string }}
 * @throws {EditorInputError}
 */
export function createItem(ectx, folder, { title: given, values }, { extra = {}, slugProblem } = {}) {
  const { noun, id, dir, specs } = folder;
  const title = given.trim();
  if (title === '') throw new EditorInputError(['the title must not be empty']);
  const slug = slugify(title);
  if (slug === '') throw new EditorInputError([`cannot make a slug from "${title}"; use a title with Latin or Cyrillic letters or digits`]);
  const refused = slugProblem?.(slug);
  if (refused !== undefined) throw new EditorInputError([refused]);

  /** @type {Record<string, unknown>} */
  const data = { title };
  for (const spec of specs) {
    const { key } = spec;
    const value = values[key];
    if (key === 'title' || value === undefined || value === null || value === '' || (typeof value !== 'string' && isBlankValue(spec, value))) continue;
    data[key] = value;
  }
  Object.assign(data, extra);
  const text = ['---', ...Object.entries(data).map(([key, value]) => frontMatterLine(key, value)), '---', ''].join('\n');

  // What is written must read back as the values of an item. Fields without a value are mended on its page.
  const place = join(dir, slug);
  const file = join(place, 'index.md');
  const parts = parse(file, file, text);
  if ('errors' in parts) throw new EditorInputError(parts.errors);
  const written = specs.filter(({ key }) => Object.hasOwn(data, key));
  const { problems } = validateFields(written, parts.data, { timezone: ectx.site.timezone });
  if (problems.length > 0) throw new EditorInputError(problems.map(({ message }) => message));

  if (!isRealPathInside(ectx.paths.contentDir, dir)) throw new EditorInputError([`${noun} "${id}": a link leads the folder outside contentDir`]);
  const exists = () => new EditorInputError([`an item with the slug "${slug}" already exists in "${id}"`], { conflict: true });
  mkdirSync(dir, { recursive: true });
  // Without the letter case, as the slugs of a folder are unique. A name that is not an item takes no slug.
  const names = readdirSync(dir).map((name) => name.toLowerCase());
  if (names.some((name) => [slug, `${slug}.md`].includes(name) && !folder.ignore?.includes(name))) throw exists();
  try {
    mkdirSync(place);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') throw exists();
    throw error;
  }
  try {
    writeFileSync(file, text, { flag: 'wx' });
  } catch (error) {
    rmdirSync(place);
    throw error;
  }
  return { id: slug };
}

/**
 * Moves `{slug}.md` to `{slug}/index.md`, so that the media of the item have a
 * folder. The files that the item uses stay where they are.
 *
 * @param {EditorContext} ectx
 * @param {ItemFolder} folder
 * @param {string} id
 * @returns {{ id: string }}
 * @throws {ConvertError} When a reference would not point at the same file after the move.
 */
export function convertItem(ectx, folder, id) {
  const { kind, file } = findItem(ectx, folder, id);
  const named = folder.specs.filter((spec) => fileTypeOf(spec) !== undefined);
  if (kind === 'file') {
    // A default is not in the file, so it cannot be moved up with the other paths.
    const parts = parse(file, file, readFileSync(file, 'utf8'));
    // A text with errors is refused by the conversion itself.
    const data = 'errors' in parts ? undefined : parts.data;
    for (const { key, default: fallback } of named) {
      if (fallback === undefined || data === undefined || Object.hasOwn(data, key)) continue;
      for (const value of [fallback].flat()) {
        if (!existsSync(resolve(dirname(file), String(value)))) continue;
        throw new ConvertError(409, `Cannot convert: "${key}" takes its default file "${value}", which the new folder would not find. Write "${key}" in the front matter first.`);
      }
    }
  }
  convertToFolder({ file, name: id, noun: 'item', fields: named.map(({ key }) => key) });
  return { id };
}

/**
 * The checks of an item before Publish: no link leads out of its folder. They
 * also give its title, its date and whether it is a draft.
 *
 * @param {EditorContext} ectx
 * @param {ItemFolder} folder
 * @param {string} id
 * @returns {import('../plugins/api.js').PublishCheck[]}
 */
export function itemPublishChecks(ectx, folder, id) {
  const { timezone } = ectx.site;
  const { kind, file, folder: place } = findItem(ectx, folder, id);
  /** @type {import('../plugins/api.js').PublishCheck[]} */
  const checks = [];
  if (kind === 'folder') {
    for (const path of linksOut(realpathSync.native(place))) {
      checks.push({
        refuse: `"${shown(ectx, join(place, path))}" is a link that leads outside the folder of the item, or to nothing, so Publish would commit files that are not of this item. Remove the link, or publish from a terminal.`,
      });
    }
  }
  const parts = parse(file, file, readFileSync(file, 'utf8'));
  // The build of the editor reports a text that cannot be read.
  if ('errors' in parts) return checks;
  const { values } = validateFields(folder.specs, parts.data, { timezone });
  const date = dateOf(values.date, timezone);
  const spec = folder.specs.find(({ key }) => key === 'draft');
  checks.push({
    ...(typeof values.title === 'string' && { title: values.title.trim() }),
    // Removing the key must publish the item: not so when the field needs a value, or is true without one.
    draft: values.draft === true && spec?.default !== true && !(spec?.required === true && spec.default === undefined),
    ...(date !== null && { date: date.toISOString() }),
  });
  return checks;
}
