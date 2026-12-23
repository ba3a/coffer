/**
 * New books, for the command, the dev route and the editor. A file that is
 * there is never overwritten.
 */

import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { ListedError, isMapping, isRealPathInside, slugify } from 'coffer/plugin';

import { readBook } from './books.js';

/** The keys of a new book: the fields of its front matter, and `text` below it. */
const KEYS = ['title', 'author', 'added', 'draft', 'text'];

/** Whether the folder has a book or a folder of this name, in any letter case. @param {string} dir @param {string} slug */
function taken(dir, slug) {
  let names;
  try {
    names = readdirSync(dir);
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return false;
    throw error;
  }
  return names.some((name) => [slug.toLowerCase(), `${slug.toLowerCase()}.md`].includes(name.toLowerCase()));
}

/**
 * The files of new books. It writes nothing. A key that a book cannot have is a
 * problem, so that no data is dropped.
 *
 * @param {readonly unknown[]} items
 * @param {{ dir: string, contentDir: string, timezone: string }} target
 * @returns {{ books: { slug: string, file: string, text: string }[], problems: string[], conflict: boolean }}
 *   `conflict` when a problem is a book that is there already.
 */
export function prepareBooks(items, { dir, contentDir, timezone }) {
  /** @type {{ slug: string, file: string, text: string }[]} */
  const books = [];
  /** @type {string[]} */
  const problems = [];
  let conflict = false;
  if (!isRealPathInside(contentDir, dir)) problems.push('a link leads the folder of the books outside contentDir');
  const slugs = new Set();
  items.forEach((item, index) => {
    const fail = (/** @type {string} */ problem) => problems.push(`book ${index + 1}: ${problem}`);
    if (!isMapping(item)) return fail('must be a mapping of keys to values');
    const unknown = Object.keys(item).filter((key) => !KEYS.includes(key));
    if (unknown.length > 0) return fail(`unknown key ${unknown.map((key) => `"${key}"`).join(', ')}; the keys are ${KEYS.join(', ')}`);
    const { text: body = '', ...data } = item;
    if (typeof body !== 'string') return fail('"text" must be a text');
    const title = typeof data.title === 'string' ? data.title.trim() : '';
    const slug = slugify(title);
    if (slug === '') return fail('needs a "title" with Latin or Cyrillic letters or digits');
    if (slugs.has(slug)) return fail(`two books have the slug "${slug}"`);
    slugs.add(slug);

    const lines = Object.entries(Object.assign({ title }, data, { title }))
      .filter(([, value]) => value !== undefined && value !== null && value !== '')
      // A JSON value is a YAML value.
      .map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
    const text = ['---', ...lines, '---', '', ...(body === '' ? [] : [body.replace(/\n*$/, ''), ''])].join('\n');
    const wrong = readBook(text, timezone).problems;
    if (wrong.length > 0) return wrong.forEach(fail);
    if (taken(dir, slug)) {
      conflict = true;
      return fail(`a book with the slug "${slug}" already exists`);
    }
    books.push({ slug, file: join(dir, `${slug}.md`), text });
  });
  return { books, problems, conflict };
}

/**
 * @param {string} dir
 * @param {ReturnType<typeof prepareBooks>['books']} books
 * @throws {ListedError} When a file cannot be written; it names the files that were.
 */
export function writeBooks(dir, books) {
  mkdirSync(dir, { recursive: true });
  /** @type {string[]} */
  const written = [];
  for (const { file, text } of books) {
    try {
      writeFileSync(file, text, { flag: 'wx' });
    } catch (error) {
      throw new ListedError([`cannot write ${file}: ${/** @type {Error} */ (error).message}`, ...written.map((path) => `written before it: ${path}`)]);
    }
    written.push(file);
  }
}
