/**
 * The old places of renamed documents. git still has them after a rename, so
 * the next Publish of the document commits their removal; else the pushed site
 * would have the document twice. They are kept in `.cache`, so that they
 * survive a restart of `coffer dev`.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

/** @param {string} root */
const storeOf = (root) => join(root, '.cache', 'editor-renames.json');

/** @param {string} root @param {string} path */
const shown = (root, path) => relative(root, path).split(sep).join('/');

/**
 * @param {string} root
 * @returns {Map<string, string[]>} By the file of a document: its old paths, all relative to `root`.
 */
function read(root) {
  try {
    const data = JSON.parse(readFileSync(storeOf(root), 'utf8'));
    return new Map(Object.entries(data).filter(([, paths]) => Array.isArray(paths) && paths.every((path) => typeof path === 'string')));
  } catch {
    // No rename yet, or a cache that is damaged.
    return new Map();
  }
}

/** @param {string} root @param {Map<string, string[]>} moves */
function write(root, moves) {
  mkdirSync(dirname(storeOf(root)), { recursive: true });
  writeFileSync(storeOf(root), `${JSON.stringify(Object.fromEntries(moves), null, 2)}\n`);
}

/**
 * The names under which a document may be recorded: a flat document that was
 * renamed can have been converted to a folder since.
 *
 * @param {string} root
 * @param {string} file
 */
function keysOf(root, file) {
  return [file, ...(basename(file) === 'index.md' ? [`${dirname(file)}.md`] : [])].map((path) => shown(root, path));
}

/**
 * @param {string} root Folder of the configuration file.
 * @param {string} file The document.
 * @returns {string[]} The absolute paths of the files and folders that it had.
 */
export function formerPaths(root, file) {
  const moves = read(root);
  return keysOf(root, file).flatMap((key) => moves.get(key) ?? []).map((path) => resolve(root, path));
}

/**
 * @param {string} root
 * @param {string} from The file before the rename.
 * @param {string} to The file after it.
 */
export function recordRename(root, from, to) {
  const moves = read(root);
  const own = basename(from) === 'index.md' ? [dirname(from), `${dirname(from)}.md`] : [from];
  const old = [...formerPaths(root, from), ...own].map((path) => shown(root, path));
  for (const key of keysOf(root, from)) moves.delete(key);
  moves.set(shown(root, to), [...new Set(old)]);
  write(root, moves);
}

/**
 * Forgets the old paths of a document, once their removal is committed.
 *
 * @param {string} root
 * @param {string} file
 */
export function forgetRenames(root, file) {
  const moves = read(root);
  const known = keysOf(root, file).filter((key) => moves.delete(key));
  if (known.length > 0) write(root, moves);
}
