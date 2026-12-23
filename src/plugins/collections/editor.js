/**
 * The editor kind `item` of a collection (specs/plugins.md, sections 11.3 and
 * 11.6). An item is read and written only in its own place in the folder of the
 * collection: no link leads the editor or Publish to another file.
 */

import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { stringify } from 'yaml';

import {
  ConvertError,
  EditorInputError,
  NotFoundError,
  PAGE_URL_NAME,
  SLUG_RE,
  Translator,
  UnsafePathError,
  assertSafeName,
  authorFlowList,
  basePathOf,
  convertToFolder,
  formatDate,
  isInsideDir,
  isRealPathInside,
  parseDateValue,
  posix,
  readFrontMatter,
  slugify,
  validateFields,
  withBasePath,
} from '../api.js';
import { bodyProblem, itemSpecs, listItemFiles, sortItems } from './items.js';

/** @typedef {import('./config.js').CollectionConfig} CollectionConfig */
/** @typedef {import('../api.js').EditorContext} EditorContext */

/** @param {EditorContext} ectx */
const collectionOf = (ectx) => /** @type {CollectionConfig} */ (ectx.instance.options);

/** @param {EditorContext} ectx @param {string} path @returns {string} As the list shows it. */
const shown = (ectx, path) => posix(relative(ectx.paths.configDir, path));

/**
 * Why the folder of the collection cannot be used. A link may have changed
 * since the configuration was read.
 *
 * @param {EditorContext} ectx
 * @returns {string | undefined}
 */
function folderProblem(ectx) {
  const { id, dir } = collectionOf(ectx);
  if (!isRealPathInside(ectx.paths.contentDir, dir)) return `collection "${id}": a link leads the folder outside contentDir`;
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return `collection "${id}": the folder does not exist`;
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
 * @param {string} id
 */
function findItem(ectx, id) {
  assertSafeName(id);
  const collection = collectionOf(ectx);
  const problem = folderProblem(ectx);
  if (problem !== undefined) throw new NotFoundError(problem);
  const { dir } = collection;
  /** @type {string[]} */
  const linked = [];
  const found = listItemFiles(dir, (path, message) => {
    const [name] = relative(dir, path).split(/[\\/]/);
    if (name === id || name === `${id}.md`) linked.push(`${shown(ectx, path)} ${message}`);
  }).find(({ slug }) => slug === id);
  if (found === undefined) {
    if (linked.length > 0) throw new UnsafePathError(linked.join('\n'));
    throw new NotFoundError(`Item "${id}" not found in collection "${collection.id}".`);
  }
  const root = realpathSync.native(dir);
  const folder = found.kind === 'folder' ? join(dir, id) : dir;
  const own =
    found.kind === 'folder'
      ? realpathSync.native(folder) === join(root, id) && isInsideDir(join(root, id), realpathSync.native(found.file))
      : realpathSync.native(found.file) === join(root, `${id}.md`);
  if (!own) throw new UnsafePathError(`"${id}" is reached through a link, so the editor does not open it.`);
  return { ...found, folder };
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

/** @param {unknown} value @param {string} timezone @returns {Date | null} */
function dateOf(value, timezone) {
  if (value === undefined) return null;
  const parsed = parseDateValue(value, timezone);
  return 'error' in parsed ? null : parsed.date;
}

/**
 * Every item, in the order of the index of the collection, then those that
 * cannot be read. A value that is wrong does not hide its item: the form is the
 * place to mend it.
 *
 * @param {EditorContext} ectx
 * @returns {import('../api.js').EditorEntry[]}
 */
function list(ectx) {
  const collection = collectionOf(ectx);
  const { dir } = collection;
  const { timezone } = ectx.site;
  const problem = folderProblem(ectx);
  if (problem !== undefined) return [{ id: '', file: shown(ectx, dir), error: problem }];

  const badge = badgeOf(ectx);
  const specs = itemSpecs(collection);
  /** @type {import('../api.js').EditorEntry[]} */
  const broken = [];
  /** @type {any[]} */
  const good = [];
  /** @type {Set<string>} */
  const slugs = new Set();
  const files = listItemFiles(dir, (path, message) => {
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
    good.push({ slug, name, values, title: String(values.title).trim(), date: dateOf(values.date, timezone) });
  }

  const entries = sortItems(good, collection, /** @type {{ lang: string, timezone: string }} */ (ectx.site)).map((/** @type {any} */ { slug, name, values, title, date }) => ({
    id: slug,
    title,
    badge: badge(values.draft === true, date),
    ...(date === null ? {} : { updated: date.toISOString() }),
    file: name,
  }));
  return [...entries, ...broken];
}

/** @type {(ectx: EditorContext, id: string) => import('../api.js').EditorDocument} */
function locate(ectx, id) {
  const collection = collectionOf(ectx);
  const { site } = ectx;
  const { kind, file, folder } = findItem(ectx, id);
  return {
    file,
    mediaDir: folder,
    flat: kind === 'file',
    pageUrl: withBasePath(`/${collection.prefix}/${id}/`, basePathOf(site.baseUrl)),
    surface: 'collection-item',
    body: collection.item.body,
    // It also checks the text of a file that is gone, so it reads nothing.
    check: (text) => {
      const parts = parse(file, file, text);
      if ('errors' in parts) return parts.errors;
      const problems = validateFields(itemSpecs(collection), parts.data, { timezone: site.timezone }).problems.map(({ message }) => message);
      const wrongBody = bodyProblem(collection, parts.body);
      return wrongBody === undefined ? problems : [...problems, wrongBody];
    },
    files: () => [kind === 'folder' ? folder : file],
  };
}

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

/** @param {import('../api.js').FieldSpec} spec Whether it names files, which an item that does not exist cannot have. */
const namesFiles = ({ type, of }) => ['image', 'file'].includes(type === 'list' ? (of ?? 'string') : type);

/**
 * The required fields beside the title. A field with a default needs no value,
 * and a file is added on the page of the item.
 *
 * @type {(ectx: EditorContext) => import('../api.js').CreateField[]}
 */
function createFields(ectx) {
  return collectionOf(ectx)
    .item.fields.filter((spec) => !['title', 'draft'].includes(spec.key) && spec.required === true && spec.default === undefined && !namesFiles(spec))
    .map((spec) => ({
      ...spec,
      ...(spec.type === 'date' && { placeholder: 'YYYY-MM-DD' }),
      ...(spec.type === 'datetime' && { placeholder: 'YYYY-MM-DD HH:mm' }),
    }));
}

/** @param {string} key @param {unknown} value @returns {string} The line of one key of the front matter. */
function frontMatterLine(key, value) {
  if (!Array.isArray(value)) return stringify({ [key]: value }, { lineWidth: 0 }).trimEnd();
  return `${key}: ${authorFlowList(value)}`;
}

/**
 * Writes `{dir}/{slug}/index.md`, so that the media of the item have a folder.
 * Nothing that is there is overwritten.
 *
 * @param {EditorContext} ectx
 * @param {{ title: string, values: Record<string, unknown> }} input
 * @returns {{ id: string }}
 * @throws {EditorInputError}
 */
function create(ectx, { title: given, values }) {
  const collection = collectionOf(ectx);
  const { id, dir } = collection;
  const title = given.trim();
  if (title === '') throw new EditorInputError(['the title must not be empty']);
  const slug = slugify(title);
  if (slug === '') throw new EditorInputError([`cannot make a slug from "${title}"; use a title with Latin or Cyrillic letters or digits`]);
  if (collection.index.pageSize !== null && slug === PAGE_URL_NAME) {
    throw new EditorInputError([`"${slug}" is the address of the pages of the index of "${id}"; use another title`]);
  }

  /** @type {Record<string, unknown>} */
  const data = { title };
  for (const { key } of collection.item.fields) {
    const value = values[key];
    if (key === 'title' || value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) continue;
    data[key] = value;
  }
  // As a new post: an unfinished item is not published. Without "drafts" the key would do nothing.
  if (collection.drafts) data.draft = true;
  const text = ['---', ...Object.entries(data).map(([key, value]) => frontMatterLine(key, value)), '---', ''].join('\n');

  // What is written must read back as the values of an item. Fields without a value are mended on its page.
  const folder = join(dir, slug);
  const file = join(folder, 'index.md');
  const parts = parse(file, file, text);
  if ('errors' in parts) throw new EditorInputError(parts.errors);
  const written = itemSpecs(collection).filter(({ key }) => Object.hasOwn(data, key));
  const { problems } = validateFields(written, parts.data, { timezone: ectx.site.timezone });
  if (problems.length > 0) throw new EditorInputError(problems.map(({ message }) => message));

  if (!isRealPathInside(ectx.paths.contentDir, dir)) throw new EditorInputError([`collection "${id}": a link leads the folder outside contentDir`]);
  const exists = () => new EditorInputError([`an item with the slug "${slug}" already exists in "${id}"`], { conflict: true });
  mkdirSync(dir, { recursive: true });
  // Without the letter case, as the slugs of a collection are unique.
  if (readdirSync(dir).some((name) => [slug, `${slug}.md`].includes(name.toLowerCase()))) throw exists();
  try {
    mkdirSync(folder);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') throw exists();
    throw error;
  }
  try {
    writeFileSync(file, text, { flag: 'wx' });
  } catch (error) {
    rmdirSync(folder);
    throw error;
  }
  return { id: slug };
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

/**
 * Moves `{slug}.md` to `{slug}/index.md`, so that the media of the item have a
 * folder. The files that the item uses stay where they are.
 *
 * @param {EditorContext} ectx
 * @param {string} id
 * @returns {{ id: string }}
 * @throws {ConvertError} When a reference would not point at the same file after the move.
 */
function convert(ectx, id) {
  const collection = collectionOf(ectx);
  const { kind, file } = findItem(ectx, id);
  const named = collection.item.fields.filter(namesFiles);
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

/** @type {(ectx: EditorContext, id: string) => import('../api.js').PublishCheck[]} */
function publishChecks(ectx, id) {
  const collection = collectionOf(ectx);
  const { timezone } = ectx.site;
  const { kind, file, folder } = findItem(ectx, id);
  /** @type {import('../api.js').PublishCheck[]} */
  const checks = [];
  if (kind === 'folder') {
    for (const path of linksOut(realpathSync.native(folder))) {
      checks.push({
        refuse: `"${shown(ectx, join(folder, path))}" is a link that leads outside the folder of the item, or to nothing, so Publish would commit files that are not of this item. Remove the link, or publish from a terminal.`,
      });
    }
  }
  const parts = parse(file, file, readFileSync(file, 'utf8'));
  // The build of the editor reports a text that cannot be read.
  if ('errors' in parts) return checks;
  const { values } = validateFields(itemSpecs(collection), parts.data, { timezone });
  const date = dateOf(values.date, timezone);
  const spec = collection.item.fields.find(({ key }) => key === 'draft');
  checks.push({
    ...(typeof values.title === 'string' && { title: values.title.trim() }),
    // Removing the key must publish the item: not so when the field needs a value, or is true without one.
    draft: values.draft === true && spec?.default !== true && !(spec?.required === true && spec.default === undefined),
    ...(date !== null && { date: date.toISOString() }),
  });
  return checks;
}

/** @type {import('../api.js').EditorKind} */
export const itemKind = {
  label: 'collections.kind',
  list,
  locate,
  fields,
  create,
  createFields,
  cover,
  convert,
  publishChecks,
};
