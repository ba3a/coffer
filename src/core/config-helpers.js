/**
 * What the core and the plugins check the configuration with (specs/plugins.md,
 * section 4.4): the problem readers, and the checks of an address, a language
 * tag, a link and a folder.
 */

import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

/**
 * Where a reader reports a problem.
 *
 * @typedef {object} ProblemSink
 * @property {(path: string, message: string) => void} add `path` is a key path such as `sites[1].baseUrl`; empty for the whole.
 * @property {(path: string, key: string, message: string) => void} [addKey] For a key that the author wrote, which a sink
 *   that reads a meaning into a path must take as a name only.
 */

const SEGMENT_RE = /^[a-z0-9][a-z0-9._-]*$/i;

/**
 * @param {string} path Path of the mapping; may be empty.
 * @param {string} key
 */
const keyPath = (path, key) => (path === '' ? key : `${path}.${key}`);

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isMapping(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reports keys of `mapping` that are not in `allowed`.
 *
 * @param {Record<string, unknown>} mapping
 * @param {readonly string[]} allowed
 * @param {string} path
 * @param {ProblemSink} problems
 */
export function rejectUnknownKeys(mapping, allowed, path, problems) {
  for (const key of Object.keys(mapping)) {
    if (!allowed.includes(key)) {
      const message = `unknown key (expected one of: ${allowed.join(', ')})`;
      if (problems.addKey) problems.addKey(path, key, message);
      else problems.add(keyPath(path, key), message);
    }
  }
}

/**
 * Reads a non-empty string. Returns `undefined` after reporting a problem, and
 * `fallback` when the key is absent and not required.
 *
 * @param {Record<string, unknown>} mapping
 * @param {string} key
 * @param {string} path Path of `mapping`.
 * @param {ProblemSink} problems
 * @param {{ required?: boolean, fallback?: string }} [options]
 * @returns {string | undefined}
 */
export function readString(mapping, key, path, problems, options = {}) {
  const here = keyPath(path, key);
  const value = mapping[key];
  if (value === undefined || value === null) {
    if (options.required) {
      problems.add(here, 'is required');
      return undefined;
    }
    return options.fallback;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    problems.add(here, 'must be a non-empty string');
    return undefined;
  }
  return value.trim();
}

/**
 * Reads a yes/no switch. An absent key is `false`; a value that is not a
 * boolean is reported and counts as `false`.
 *
 * @param {Record<string, unknown>} mapping
 * @param {string} key
 * @param {string} path Path of `mapping`.
 * @param {ProblemSink} problems
 * @returns {boolean}
 */
export function readFlag(mapping, key, path, problems) {
  const value = mapping[key];
  if (value === undefined || value === null) return false;
  if (typeof value !== 'boolean') {
    problems.add(keyPath(path, key), 'must be true or false');
    return false;
  }
  return value;
}

/**
 * Reads a string that may be empty (descriptions, license text).
 *
 * @param {Record<string, unknown>} mapping
 * @param {string} key
 * @param {string} path
 * @param {ProblemSink} problems
 * @returns {string}
 */
export function readText(mapping, key, path, problems) {
  const value = mapping[key];
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    problems.add(keyPath(path, key), 'must be a string');
    return '';
  }
  return value.trim();
}

/**
 * Reads a mapping, or `undefined` when the key is absent.
 *
 * @param {Record<string, unknown>} mapping
 * @param {string} key
 * @param {string} path
 * @param {ProblemSink} problems
 * @returns {Record<string, unknown> | undefined}
 */
export function readMapping(mapping, key, path, problems) {
  const value = mapping[key];
  if (value === undefined || value === null) return undefined;
  if (!isMapping(value)) {
    problems.add(keyPath(path, key), 'must be a mapping');
    return undefined;
  }
  return value;
}

/**
 * Reads a list, or an empty list when the key is absent.
 *
 * @param {Record<string, unknown>} mapping
 * @param {string} key
 * @param {string} path
 * @param {ProblemSink} problems
 * @returns {unknown[]}
 */
export function readList(mapping, key, path, problems) {
  const value = mapping[key];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    problems.add(keyPath(path, key), 'must be a list');
    return [];
  }
  return value;
}

/**
 * Reads a file or folder, relative to `baseDir`.
 *
 * @param {Record<string, unknown>} mapping
 * @param {string} key
 * @param {string} path
 * @param {string} baseDir
 * @param {ProblemSink} problems
 * @param {{ required?: boolean, fallback?: string | null }} [options]
 * @returns {string | null | undefined} Absolute path.
 */
export function readPath(mapping, key, path, baseDir, problems, options = {}) {
  const value = readString(mapping, key, path, problems, {
    required: options.required,
  });
  if (value !== undefined) return resolve(baseDir, value);
  // Absent, or invalid (already reported): the fallback keeps later checks quiet.
  const { fallback } = options;
  return fallback === undefined || fallback === null
    ? fallback
    : resolve(baseDir, fallback);
}

/**
 * Checks a URL path made of segments such as `made` or `notes/2024`.
 *
 * @param {string} value
 * @param {boolean} allowEmpty
 * @returns {string | undefined} A problem description, or undefined when valid.
 */
export function checkUrlPath(value, allowEmpty) {
  if (value === '') {
    return allowEmpty ? undefined : 'must not be empty';
  }
  if (value.startsWith('/') || value.endsWith('/')) {
    return 'must not start or end with a slash';
  }
  if (!value.split('/').every((segment) => SEGMENT_RE.test(segment))) {
    return 'must be made of letters, digits, ".", "_" and "-", separated by single slashes';
  }
  return undefined;
}

/**
 * Checks a BCP 47 language tag.
 *
 * @param {string} value
 * @returns {string | undefined} The canonical tag, or undefined when invalid.
 */
export function canonicalLang(value) {
  try {
    return Intl.getCanonicalLocales(value)[0];
  } catch {
    return undefined;
  }
}

/**
 * Whether a link target is an http(s) or `mailto:` URL, or a site-relative
 * path starting with a single `/`.
 *
 * @param {string} value
 * @returns {boolean}
 */
export function isValidLinkUrl(value) {
  if (value.startsWith('/')) return !value.startsWith('//');
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'mailto:') return parsed.pathname !== '';
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      parsed.hostname !== ''
    );
  } catch {
    return false;
  }
}

/**
 * Whether `path` lies inside the folder `dir`; the folder itself does not.
 *
 * @param {string} dir Absolute path.
 * @param {string} path Absolute path.
 * @returns {boolean}
 */
export function isInsideDir(dir, path) {
  const inside = relative(dir, path);
  return !(inside === '' || inside.startsWith('..') || isAbsolute(inside));
}

/**
 * Whether `path` is inside the folder `dir` with every link (and junction)
 * followed. A path that is not there yet is judged by the nearest folder that
 * is. A link that leads nowhere, or a path that cannot be read, is not inside.
 *
 * @param {string} dir Absolute path.
 * @param {string} path Absolute path.
 * @returns {boolean}
 */
export function isRealPathInside(dir, path) {
  const [root, real] = [realPathOf(dir), realPathOf(path)];
  return root !== undefined && real !== undefined && isInsideDir(root, real);
}

/**
 * @param {string} path Absolute path.
 * @returns {string | undefined} Undefined when it cannot be said where the path leads.
 */
function realPathOf(path) {
  try {
    return realpathSync.native(path);
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') return undefined;
  }
  // There, but with no real path: a link to nothing, which may get a target anywhere.
  if (lstatSync(path, { throwIfNoEntry: false })) return undefined;
  const parent = dirname(path);
  if (parent === path) return path;
  const real = realPathOf(parent);
  return real === undefined ? undefined : join(real, basename(path));
}
