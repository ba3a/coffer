/**
 * The books: the files `{dir}/{slug}.md`, read in `discover`, and what the
 * bookshelf adds to the posts about them.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

import {
  SLUG_RE,
  isRealPathInside,
  parseDateValue,
  posix,
  readFrontMatter,
  unknownFieldMessage,
  validateFields,
} from 'coffer/plugin';

/** @typedef {import('coffer/plugin').FieldSpec} FieldSpec */

/**
 * @typedef {object} Book
 * @property {string} slug
 * @property {string} file Absolute path.
 * @property {string} source The file, relative to the configuration file.
 * @property {string} url
 * @property {string} title
 * @property {string | undefined} author
 * @property {Date} added
 * @property {boolean} draft
 * @property {boolean} published
 * @property {string} body
 * @property {number} bodyLine
 */

/** @type {readonly FieldSpec[]} */
export const BOOK_FIELDS = [
  { key: 'title', type: 'string', required: true },
  { key: 'author', type: 'string' },
  { key: 'added', type: 'date', required: true },
];

/** @type {WeakMap<object, Book[]>} By the context of the instance. */
const found = new WeakMap();

/** @type {WeakMap<object, Date[]>} */
const dated = new WeakMap();

/** The dates of the books that are no drafts. @param {object} ctx */
export const datesOf = (ctx) => /** @type {Date[]} */ (dated.get(ctx));

/** The books that the build writes, newest first. @param {object} ctx */
export const booksOf = (ctx) => /** @type {Book[]} */ (found.get(ctx));

/** The address of the list of the books. @param {any} ctx */
export const indexUrl = (ctx) => `/${ctx.instance.options.prefix}/`;

/** The posts that the build writes and that name a book, newest first. @param {any} ctx @param {string} slug */
export const postsAbout = (ctx, slug) =>
  ctx.services
    .all('posts')
    .flatMap((/** @type {any} */ blog) => blog.all())
    .filter((/** @type {any} */ post) => post.extra.book === slug);

/** @param {any} ctx @returns {Book[]} Every book, also drafts and those of a later date. */
function readBooks(ctx) {
  const { dir } = ctx.instance.options;
  const shown = (/** @type {string} */ path) => posix(relative(ctx.paths.configDir, path));
  /** @type {Book[]} */
  const books = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const file = join(dir, entry.name);
    if (entry.name.startsWith('.')) continue;
    // Other folders hold pictures.
    if (entry.isDirectory()) {
      if (existsSync(join(file, 'index.md'))) ctx.report.error(shown(file), 'a book is a file "{slug}.md", not a folder; move the file');
      continue;
    }
    if (!entry.name.endsWith('.md')) continue;
    const slug = entry.name.slice(0, -'.md'.length);
    if (!SLUG_RE.test(slug)) {
      ctx.report.error(shown(file), `"${slug}" (the file name) must be made of letters, digits, ".", "_" and "-"`);
      continue;
    }
    if (!isRealPathInside(dir, file)) {
      ctx.report.error(shown(file), 'is a link that leads outside the folder of the books, or to nothing');
      continue;
    }
    /** @type {string[]} */
    const unread = [];
    const parts = readFrontMatter(shown(file), readFileSync(file, 'utf8'), unread);
    for (const message of unread) ctx.report.error(undefined, message);
    if (parts === undefined) continue;
    const { values, problems, unknown } = validateFields(BOOK_FIELDS, parts.data, { timezone: ctx.site.timezone });
    for (const { message } of problems) ctx.report.error(shown(file), message);
    for (const key of unknown) ctx.report.warning(shown(file), unknownFieldMessage(key));
    const added = parseDateValue(values.added, ctx.site.timezone);
    if (problems.length > 0 || 'error' in added) continue;
    const draft = values.draft === true;
    books.push({
      slug,
      file,
      source: shown(file),
      url: `${indexUrl(ctx)}${slug}/`,
      title: /** @type {string} */ (values.title),
      author: /** @type {string | undefined} */ (values.author),
      added: added.date,
      draft,
      published: !draft && added.date <= ctx.mode.now,
      body: parts.body,
      bodyLine: parts.bodyLine,
    });
  }
  return books;
}

/** @param {any} ctx */
export function discover(ctx) {
  const { dir } = ctx.instance.options;
  // First: `coffer dev` must see the fix of whatever fails below.
  ctx.dev.watch(dir);
  ctx.urls.claimPrefix(indexUrl(ctx), { source: posix(relative(ctx.paths.configDir, dir)) });

  const books = readBooks(ctx);
  const built = books.filter((book) => book.published || ctx.mode.drafts);
  for (const book of books) {
    ctx.links.target(book.file, book.url, {
      as: 'file',
      ...(built.includes(book) ? { complete: true } : { unbuilt: book.draft ? 'draft' : 'scheduled' }),
    });
  }
  found.set(ctx, built.sort((a, b) => b.added.getTime() - a.added.getTime() || (a.slug < b.slug ? -1 : 1)));
  // A book of a later date needs a new build on its day.
  dated.set(ctx, books.flatMap((book) => (book.draft ? [] : [book.added])));

  for (const posts of ctx.services.extend('posts')) {
    posts.frontMatter.add({
      key: 'book',
      type: 'string',
      label: 'bookshelf.field',
      validate: (/** @type {unknown} */ value) =>
        typeof value === 'string' && !books.some((book) => book.slug === value) ? `there is no book "${value}"` : undefined,
    });
  }
}

/** @type {WeakMap<object, Map<string, any>>} The posts by address; by the context of the instance. */
const byUrl = new WeakMap();

/** One map for all post pages, so that a page does not search every post. @param {any} ctx */
function postsByUrl(ctx) {
  let posts = byUrl.get(ctx);
  if (posts === undefined) {
    posts = new Map(ctx.services.all('posts').flatMap((/** @type {any} */ blog) => blog.all().map((/** @type {any} */ post) => [post.url, post])));
    byUrl.set(ctx, /** @type {Map<string, any>} */ (posts));
  }
  return /** @type {Map<string, any>} */ (posts);
}

/**
 * The slot `post.after-body`: the book that the post is about.
 *
 * @param {{ url: string }} data
 * @param {any} ctx
 */
export function afterPost({ url }, ctx) {
  const post = postsByUrl(ctx).get(url);
  const book = post && booksOf(ctx).find(({ slug }) => slug === post.extra.book);
  return book ? ctx.templates.render('bookshelf/after-post.njk', { book }) : '';
}
