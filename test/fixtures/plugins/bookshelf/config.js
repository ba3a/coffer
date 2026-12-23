/** The settings of the site key `bookshelf`. */

import { statSync } from 'node:fs';
import { join } from 'node:path';

import { checkUrlPath, isRealPathInside, readFlag, readPath, readString, rejectUnknownKeys } from 'coffer/plugin';

/**
 * @typedef {object} ShelfConfig
 * @property {string} dir The folder of the books, inside the content directory.
 * @property {string} prefix
 * @property {string | undefined} title Without one, the UI string `bookshelf.nav`.
 * @property {boolean} nav Whether the navigation has an entry.
 */

/**
 * @param {Record<string, unknown> | undefined} raw
 * @param {any} ctx
 * @returns {ShelfConfig}
 */
export function config(raw, ctx) {
  const entry = raw ?? {};
  const { problems, paths } = ctx;
  rejectUnknownKeys(entry, ['dir', 'prefix', 'title', 'nav'], '', problems);
  const dir = readPath(entry, 'dir', '', paths.configDir, problems) ?? join(paths.contentDir, 'books');
  if (!ctx.isInsideContent(dir) || !isRealPathInside(paths.contentDir, dir)) problems.add('dir', 'must be a folder inside contentDir');
  const prefix = readString(entry, 'prefix', '', problems, { fallback: 'books' }) ?? 'books';
  const wrong = checkUrlPath(prefix, false);
  if (wrong !== undefined) problems.add('prefix', wrong);
  return { dir, prefix, title: readString(entry, 'title', '', problems), nav: readFlag(entry, 'nav', '', problems) };
}

/**
 * Runs once every entry is valid.
 *
 * @param {{ options: ShelfConfig }[]} entries
 * @param {any} ctx
 */
export function configAll(entries, ctx) {
  for (const { options } of entries) {
    if (!statSync(options.dir, { throwIfNoEntry: false })?.isDirectory()) ctx.problems.add('dir', 'the folder of the books does not exist');
  }
}
