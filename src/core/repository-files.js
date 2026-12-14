/**
 * The files of a repository that a text names. The files are untrusted: every
 * one is reached through {@link resolveInside}.
 */

import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, posix, relative, resolve, sep } from 'node:path';

import { IMAGE_EXTENSIONS } from '../images/defaults.js';

/** The longest path or pattern a guide can name. */
export const MAX_GUIDE_PATH_LENGTH = 200;

/**
 * @param {string} inside The result of `relative(root, target)`.
 * @returns {boolean} Whether the target is inside the root (or is the root itself).
 */
export function isInside(inside) {
  return inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside);
}

/**
 * Checks a path that must stay inside a folder and normalizes it: `/` as the
 * separator, no empty or `.` segments, no trailing slash. `.` alone is the
 * folder itself.
 *
 * @param {unknown} value
 * @param {{ allowRoot?: boolean }} [options] Whether `.` (the folder itself) is accepted.
 * @returns {{ value: string } | { problem: string }}
 */
export function cleanRelativePath(value, { allowRoot = false } = {}) {
  if (typeof value !== 'string' || value.trim() === '') return { problem: 'must be a non-empty path' };
  const text = value.trim();
  if (text.length > MAX_GUIDE_PATH_LENGTH) return { problem: `must be at most ${MAX_GUIDE_PATH_LENGTH} characters` };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(text)) return { problem: 'must not contain control characters' };
  if (text.includes('\\')) return { problem: 'must use "/" as the separator' };
  if (text.startsWith('/') || /^[A-Za-z]:/.test(text)) return { problem: 'must be relative to the repository, not absolute' };
  const segments = text.split('/').filter((segment) => segment !== '' && segment !== '.');
  if (segments.includes('..')) return { problem: 'must stay inside the repository (no "..")' };
  if (segments.length === 0) return allowRoot ? { value: '.' } : { problem: 'must name a file' };
  return { value: segments.join('/') };
}

/**
 * Where a relative path of a source leads, with symbolic links followed.
 *
 * @typedef {{ ok: true, path: string } | { ok: false, reason: 'invalid' | 'outside' | 'missing', message: string }} InsideResult
 */

/**
 * Resolves a path inside a folder, for reading a file of a source that may not
 * be the author's own. The path is checked lexically (see
 * {@link cleanRelativePath}), must exist, and must still be inside the folder
 * once symbolic links are followed: a link in a repository that points at
 * `/etc` or at `../..` leads out of it and is refused, so a guide can never
 * read a file outside the repository.
 *
 * @param {string} root Absolute path of the folder.
 * @param {string} rel The path inside it, with `/`; `.` or an empty string is the folder itself.
 * @returns {InsideResult} The real path of the target.
 */
export function resolveInside(root, rel) {
  const cleaned = cleanRelativePath(rel === '' ? '.' : rel, { allowRoot: true });
  if ('problem' in cleaned) return { ok: false, reason: 'invalid', message: `"${rel}" ${cleaned.problem}` };
  let realRoot;
  try {
    realRoot = realpathSync(root);
  } catch {
    return { ok: false, reason: 'missing', message: `the folder "${root}" does not exist` };
  }
  const target = resolve(realRoot, ...cleaned.value.split('/'));
  if (!isInside(relative(realRoot, target))) return { ok: false, reason: 'outside', message: `"${rel}" leads out of the repository` };
  let real;
  try {
    real = realpathSync(target);
  } catch {
    return { ok: false, reason: 'missing', message: `"${rel}" does not exist` };
  }
  if (!isInside(relative(realRoot, real))) {
    return { ok: false, reason: 'outside', message: `"${rel}" leads out of the repository (a symbolic link points outside it)` };
  }
  return { ok: true, path: real };
}

/** The links a guide can have besides links to files: these schemes only. */
export const ALLOWED_SCHEMES = new Set(['http', 'https', 'mailto']);

/**
 * @param {string} text
 * @returns {string}
 */
export function decodeSafe(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;

/**
 * The URL as a browser reads it for its scheme: white space and control
 * characters inside it are ignored (`java\tscript:` is `javascript:`).
 *
 * @param {string} url
 * @returns {string}
 */
export function compact(url) {
  // eslint-disable-next-line no-control-regex
  return url.replace(/[\u0000- \u007f-\u009f]/g, '');
}

/**
 * @param {string} url
 * @returns {string | null} The lower-case scheme of the URL, or null when it has none.
 */
export function schemeOf(url) {
  const match = SCHEME.exec(compact(url));
  return match ? match[1].toLowerCase() : null;
}

/**
 * Finds the file an image of a guide names, for the image pipeline.
 *
 * The address is read from the folder of the page (`/path` from the root of the
 * repository, as on GitHub); remote images (`http:`, `https:`) are left as they
 * are; other schemes (`data:`, `javascript:`) are refused. The file has to
 * exist inside the repository, as a JPEG, PNG, WebP, GIF or HEIC picture. SVG is not
 * published from a guide: it can carry script and its text cannot be turned into
 * the variants the pipeline makes, so the author converts it to a raster picture.
 *
 * @param {string} root
 * @param {string} pageRel Path of the page that holds the image, from the root, with `/`.
 * @param {string} src The address as written.
 * @returns {{ file: string } | { error: string } | null} Null for a remote image, which stays as it is.
 */
export function locateGuideImage(root, pageRel, src) {
  const found = locateGuideFile(root, pageRel, src, 'image');
  if (found === null || 'error' in found) return found;
  const path = decodeSafe(src.split(/[?#]/)[0] ?? src);
  const extension = posix.extname(path.replace(/\/+$/, '')).toLowerCase();
  if (extension === '.svg') {
    return { error: `image '${path}' is an SVG, which a guide cannot publish; convert it to PNG, WebP or JPEG` };
  }
  if (!IMAGE_EXTENSIONS.includes(extension)) {
    return { error: `unsupported image format '${path}' (use ${IMAGE_EXTENSIONS.join(', ')})` };
  }
  return found;
}

/**
 * Finds a file of a repository that a text names, with any extension: the
 * lookup that images and local videos share. The path is read as in
 * {@link locateGuideImage} and goes through `resolveInside`, so it cannot lead
 * out of the repository, not even by a symbolic link.
 *
 * @param {string} root
 * @param {string} pageRel Path of the page that holds the address, from the root, with `/`.
 * @param {string} src The address as written.
 * @param {string} [what] What the file is, for messages: `image` or `video`. A missing file gives a message that starts `missing ${what} '`.
 * @returns {{ file: string } | { error: string } | null} Null for a remote address, which stays as it is.
 */
export function locateGuideFile(root, pageRel, src, what = 'image') {
  const scheme = schemeOf(src);
  if (scheme !== null) {
    return ALLOWED_SCHEMES.has(scheme) && scheme !== 'mailto' ? null : { error: `refused ${what} '${src.length > 80 ? `${src.slice(0, 80)}...` : src}': a guide can show pictures from http: or https: addresses or from files of the repository, not ${scheme}:` };
  }
  if (compact(src).startsWith('//')) return null;
  const cut = src.search(/[?#]/);
  const path = decodeSafe(cut < 0 ? src : src.slice(0, cut));
  if (path === '') return { error: `missing ${what} '${src}'` };
  const target = (path.startsWith('/') ? posix.normalize(path.slice(1) || '.') : posix.normalize(posix.join(posix.dirname(pageRel), path))).replace(/\/+$/, '');
  if (target === '..' || target.startsWith('../')) {
    // A video that leads out is refused with its reason; a picture keeps the message it always had.
    return { error: what === 'video' ? `video '${path}' cannot be used: it leads out of the repository` : `missing ${what} '${path}' (it leads out of the repository)` };
  }
  const found = resolveInside(root, target === '' ? '.' : target);
  if (!found.ok) {
    return { error: found.reason === 'missing' ? `missing ${what} '${path}' (${target} does not exist in the repository)` : `${what} '${path}' cannot be used: ${found.message}` };
  }
  let isFile = false;
  try {
    isFile = statSync(found.path).isFile();
  } catch {
    isFile = false;
  }
  if (!isFile) return { error: `missing ${what} '${path}' (${target} is not a file)` };
  return { file: found.path };
}
