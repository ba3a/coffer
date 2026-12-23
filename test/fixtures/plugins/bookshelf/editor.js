/**
 * The editor kind `book`. A book is `{dir}/{slug}.md`; the pictures that the
 * editor uploads for it go to `{dir}/{slug}/`. The editor follows no link to
 * either of them.
 */

import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';

import {
  EditorInputError,
  NotFoundError,
  SLUG_RE,
  UnsafePathError,
  assertSafeName,
  basePathOf,
  isRealPathInside,
  parseDateValue,
  posix,
  withBasePath,
} from 'coffer/plugin';

import { BOOK_FIELDS, readBook, scanBooks } from './books.js';
import { prepareBooks, writeBooks } from './write.js';

/** @typedef {import('coffer/plugin').EditorContext} EditorContext */

/** @param {EditorContext} ectx @param {string} path As the list shows it. */
const shown = (ectx, path) => posix(relative(ectx.paths.configDir, path));

/** @param {string} path */
const statOf = (path) => lstatSync(path, { throwIfNoEntry: false });

/**
 * The folder of the books. A link may have changed since the configuration was
 * read.
 *
 * @param {EditorContext} ectx
 * @returns {{ dir: string, problem: string | undefined }}
 */
function folder(ectx) {
  const { dir } = ectx.instance.options;
  const inside = isRealPathInside(ectx.paths.contentDir, dir);
  const problem = !inside ? 'a link leads the folder of the books outside contentDir' : statOf(dir) ? undefined : 'the folder of the books does not exist';
  return { dir, problem };
}

/**
 * The file of one book and the folder of its pictures.
 *
 * @param {EditorContext} ectx
 * @param {string} id
 */
function find(ectx, id) {
  assertSafeName(id);
  const { dir, problem } = folder(ectx);
  if (problem !== undefined) throw new NotFoundError(problem);
  // By its exact name, also where the file system ignores the letter case.
  if (!SLUG_RE.test(id) || !readdirSync(dir).includes(`${id}.md`)) throw new NotFoundError(`Book "${id}" not found.`);
  const file = join(dir, `${id}.md`);
  if (!statOf(file)?.isFile()) throw new UnsafePathError(`"${id}.md" is a link or a folder, so the editor does not open it.`);
  const media = join(dir, id);
  const stat = statOf(media);
  if (stat !== undefined && !(stat.isDirectory() && realpathSync.native(media) === join(realpathSync.native(dir), id))) {
    throw new UnsafePathError(`"${id}" is not a folder of this book (a link, a file or another letter case), so the editor does not open the book.`);
  }
  return { file, media, hasMedia: stat !== undefined };
}

/** @type {(ectx: EditorContext) => import('coffer/plugin').EditorEntry[]} */
function list(ectx) {
  const { dir, problem } = folder(ectx);
  if (problem !== undefined) return [{ id: '', file: shown(ectx, dir), error: problem }];
  return scanBooks(dir, ectx.site.timezone).map(({ slug, path, problems, values }) => {
    const file = shown(ectx, path);
    // A wrong value is mended in the form, so a book with a title can be opened.
    if (typeof values?.title !== 'string' || !statOf(path)?.isFile()) {
      return { id: slug, file, error: problems.join('\n') || 'is a link, which the editor does not open' };
    }
    const added = parseDateValue(values.added, ectx.site.timezone);
    const date = 'error' in added ? undefined : added.date;
    const badge = values.draft === true ? 'Draft' : date !== undefined && date > ectx.mode.now ? 'Scheduled' : null;
    return { id: slug, title: values.title, badge, file, ...(date && { updated: date.toISOString() }) };
  });
}

/** @type {(ectx: EditorContext, id: string) => import('coffer/plugin').EditorDocument} */
function locate(ectx, id) {
  const { file, media, hasMedia } = find(ectx, id);
  return {
    file,
    mediaDir: media,
    pageUrl: withBasePath(`/${ectx.instance.options.prefix}/${id}/`, basePathOf(ectx.site.baseUrl)),
    surface: 'book',
    body: 'optional',
    files: () => (hasMedia ? [file, media] : [file]),
  };
}

/** @type {() => import('coffer/plugin').EditorField[]} */
const fields = () => [...BOOK_FIELDS, { key: 'draft', type: 'boolean' }];

/** @type {() => import('coffer/plugin').CreateField[]} */
const createFields = () => [
  { key: 'author', type: 'string' },
  { key: 'added', type: 'date', required: true, placeholder: 'YYYY-MM-DD' },
];

/** @type {(ectx: EditorContext, input: { title: string, values: Record<string, unknown> }) => { id: string }} */
function create(ectx, { title, values }) {
  const { dir, problem } = folder(ectx);
  if (problem !== undefined) throw new EditorInputError([problem]);
  const { books, problems, conflict } = prepareBooks([{ ...values, title, draft: true }], {
    dir,
    contentDir: ectx.paths.contentDir,
    timezone: ectx.site.timezone,
  });
  if (problems.length > 0) throw new EditorInputError(problems, { conflict });
  writeBooks(dir, books);
  return { id: books[0].slug };
}

/** The links below a folder: git would commit what is behind them. @param {string} dir @returns {string[]} */
const linksBelow = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) return [path];
    return entry.isDirectory() ? linksBelow(path) : [];
  });

/** @type {(ectx: EditorContext, id: string) => import('coffer/plugin').PublishCheck[]} */
function publishChecks(ectx, id) {
  const { file, media, hasMedia } = find(ectx, id);
  const checks = (hasMedia ? linksBelow(media) : []).map((path) => ({
    refuse: `"${shown(ectx, path)}" is a link. Remove it, or publish from a terminal.`,
  }));
  const { values } = readBook(readFileSync(file, 'utf8'), ectx.site.timezone);
  if (values === undefined) return checks;
  const added = parseDateValue(values.added, ectx.site.timezone);
  return [
    ...checks,
    {
      ...(typeof values.title === 'string' && { title: values.title }),
      draft: values.draft === true,
      ...(!('error' in added) && { date: added.date.toISOString() }),
    },
  ];
}

/** @type {import('coffer/plugin').EditorKind} */
export const bookKind = { label: 'bookshelf.kind', list, locate, fields, create, createFields, publishChecks };
