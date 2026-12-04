// Whether the installed packages of a site match its package.json and lock file.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const LOCK_FILE = 'package-lock.json';

/**
 * @param {string} text
 * @returns {any} The parsed value, or null when the text is not JSON.
 */
export function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** @param {string} path */
const readJson = (path) => (existsSync(path) ? parseJson(readFileSync(path, 'utf8')) : null);

/**
 * @param {any} manifest A package.json, or the root entry of a lock file.
 * @returns {string | undefined} What it depends on as coffer.
 */
export function cofferSpec(manifest) {
  return manifest?.dependencies?.coffer ?? manifest?.devDependencies?.coffer;
}

/**
 * @param {Record<string, any>} locked `packages` of the lock file.
 * @param {Record<string, any>} installed `packages` of node_modules/.package-lock.json.
 * @returns {boolean}
 */
function sameEntries(locked, installed) {
  if (Object.keys(installed).some((path) => !Object.hasOwn(locked, path))) return false;
  return Object.entries(locked).every(([path, entry]) => {
    if (path === '') return true;
    const found = installed[path];
    // npm leaves out optional packages made for another system.
    if (!found) return Boolean(entry.optional || entry.devOptional);
    return ['version', 'resolved', 'integrity'].every((key) => found[key] === entry[key]);
  });
}

/**
 * @param {string} dir The site folder.
 * @returns {string | null} Why `npm install` is needed, or null when it is not.
 */
export function installReason(dir) {
  const modules = join(dir, 'node_modules');
  if (!existsSync(modules)) return 'node_modules is missing';
  const spec = cofferSpec(readJson(join(dir, 'package.json')));
  const locked = readJson(join(dir, LOCK_FILE))?.packages;
  if (!locked) return `${LOCK_FILE} is missing or unreadable`;
  if (cofferSpec(locked['']) !== spec) return `${LOCK_FILE} does not match the coffer pin in package.json`;
  const installed = readJson(join(modules, '.package-lock.json'))?.packages;
  if (!installed || !sameEntries(locked, installed)) return `node_modules does not match ${LOCK_FILE}`;
  const pinned = /#v(\d[^#]*)$/.exec(spec ?? '')?.[1];
  if (pinned && readJson(join(modules, 'coffer', 'package.json'))?.version !== pinned) {
    return `the installed coffer is not version ${pinned}`;
  }
  return null;
}
