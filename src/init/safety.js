// Why `coffer init` must not write into a directory. This module only reads.
import { existsSync, lstatSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { CONFIG_FILE_NAME } from '../config.js';

const REASONS = {
  'inside-project': `The directory or a parent of it already has a ${CONFIG_FILE_NAME}`,
  'contains-project': `A directory below it has a ${CONFIG_FILE_NAME}`,
  'file-exists': 'A name that init would write is already taken',
  'not-a-directory': 'A file is where the directory must be',
  'symbolic-link': 'init does not write through a symbolic link or junction',
};

/** Directories that hold other people's files, not projects of the site. */
const NOT_SEARCHED = new Set(['node_modules', '.git']);

/** @typedef {keyof typeof REASONS} RefusalCode */

/**
 * @typedef {object} Refusal
 * @property {RefusalCode} code
 * @property {string} reason
 * @property {string[]} paths Absolute, sorted, with the names as they are on disk.
 */

/**
 * Runs every check, so that the author can solve all problems at once.
 *
 * @param {string} dir The directory of the new site. It need not exist.
 * @param {string[]} targets Files that init would write, relative to `dir`, with forward slashes.
 * @returns {Refusal[]} Empty if init may write.
 */
export function findRefusals(dir, targets) {
  const root = resolve(dir);
  /** @type {Map<RefusalCode, Set<string>>} */
  const found = new Map();
  /** @type {Report} */
  const report = (code, path) => {
    const paths = found.get(code) ?? new Set();
    found.set(code, paths.add(path));
  };

  checkUpwards(root, report);
  checkBelow(root, report);
  for (const target of targets) checkTarget(root, target.split('/'), report);
  checkIsDirectory(root, report);
  if (isLink(root)) report('symbolic-link', root);

  return /** @type {RefusalCode[]} */ (Object.keys(REASONS))
    .filter((code) => found.has(code))
    .map((code) => ({ code, reason: REASONS[code], paths: [...(found.get(code) ?? [])].sort() }));
}

/** @typedef {(code: RefusalCode, path: string) => void} Report */

/**
 * @param {string} root
 * @param {Report} report
 */
function checkUpwards(root, report) {
  for (let current = root; ; current = dirname(current)) {
    try {
      for (const entry of list(current)) {
        if (isConfigName(entry.name)) report('inside-project', join(current, entry.name));
      }
    } catch (error) {
      if (!hasCode(error, 'EACCES', 'EPERM')) throw error;
      // A parent may allow access to a known name but no listing.
      const config = join(current, CONFIG_FILE_NAME);
      if (existsSync(config)) report('inside-project', config);
    }
    if (dirname(current) === current) return;
  }
}

/**
 * Links are not followed: a link is not a directory in a listing.
 *
 * @param {string} root
 * @param {Report} report
 */
function checkBelow(root, report) {
  if (isLink(root)) return;
  const pending = [root];
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    for (const entry of list(current)) {
      if (current !== root && isConfigName(entry.name)) report('contains-project', join(current, entry.name));
      if (entry.isDirectory() && !NOT_SEARCHED.has(entry.name)) pending.push(join(current, entry.name));
    }
  }
}

/**
 * Follows one path to be written through every name that matches it without
 * regard to letter case, because some file systems treat those as the same.
 *
 * @param {string} parent
 * @param {string[]} segments
 * @param {Report} report
 */
function checkTarget(parent, segments, report) {
  const [segment, ...rest] = segments;
  for (const entry of list(parent)) {
    if (entry.name.toLowerCase() !== segment.toLowerCase()) continue;
    const path = join(parent, entry.name);
    const stats = lstatSync(path);
    if (stats.isSymbolicLink()) report('symbolic-link', path);
    if (rest.length === 0) report('file-exists', path);
    else if (stats.isDirectory()) checkTarget(path, rest, report);
    else if (!stats.isSymbolicLink()) report('file-exists', path);
  }
}

/**
 * Reports the nearest existing part of the path if it is not a directory.
 *
 * @param {string} root
 * @param {Report} report
 */
function checkIsDirectory(root, report) {
  for (let current = root; ; current = dirname(current)) {
    try {
      if (!statSync(current).isDirectory()) report('not-a-directory', current);
      return;
    } catch (error) {
      if (!isAbsent(error)) throw error;
    }
    if (dirname(current) === current) return;
  }
}

/**
 * @param {string} dir
 * @returns {import('node:fs').Dirent[]} Empty if there is no directory to list.
 */
function list(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (isAbsent(error)) return [];
    throw error;
  }
}

/** @param {string} path */
function isLink(path) {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch (error) {
    if (isAbsent(error)) return false;
    throw error;
  }
}

/** @param {string} name */
function isConfigName(name) {
  return name.toLowerCase() === CONFIG_FILE_NAME;
}

/**
 * @param {unknown} error
 * @returns {boolean} Whether the error only says that nothing can be there.
 */
function isAbsent(error) {
  return hasCode(error, 'ENOENT', 'ENOTDIR', 'ELOOP');
}

/**
 * @param {unknown} error
 * @param {...string} codes
 */
function hasCode(error, ...codes) {
  return codes.includes(/** @type {NodeJS.ErrnoException} */ (error).code ?? '');
}
