import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path, { dirname, join, sep } from 'node:path';

/**
 * @param {string} value
 * @returns {string}
 */
export function posix(value) {
  return sep === '/' ? value : value.split(sep).join('/');
}

/**
 * Path of the HTML file for a site-relative URL, relative to the output directory.
 *
 * @param {string} url Site-relative URL ending in a slash.
 * @returns {string}
 */
export function fileForUrl(url) {
  return `${url.slice(1)}index.html`;
}

/**
 * Whether a host that serves the output directory the way Cloudflare Pages
 * does would answer a site path with a page or a file: `/a/b/` with
 * `a/b/index.html`, and `/a/b` with `a/b`, `a/b.html` or `a/b/index.html`.
 *
 * @param {string} outDir
 * @param {string} path Normalized site path starting with `/`.
 * @returns {boolean}
 */
export function outputServes(outDir, path) {
  const base = join(outDir, ...path.split('/').filter(Boolean));
  /** @param {string} file */
  const isFile = (file) => existsSync(file) && statSync(file).isFile();
  if (path.endsWith('/')) return isFile(join(base, 'index.html'));
  return isFile(base) || isFile(`${base}.html`) || isFile(join(base, 'index.html'));
}

/**
 * Whether the output has the page of a directory address under exactly these
 * names. A file system that ignores case also finds other spellings, which a
 * host does not serve.
 *
 * @param {string} outDir
 * @param {string} url Normalized site path ending in a slash.
 * @returns {boolean}
 */
export function hasPage(outDir, url) {
  let at = outDir;
  for (const name of [...url.split('/').filter(Boolean), 'index.html']) {
    if (!existsSync(at) || !statSync(at).isDirectory() || !readdirSync(at).includes(name)) return false;
    at = join(at, name);
  }
  return statSync(at).isFile();
}

/**
 * Whether a string names one file of a folder: joined to the folder, it stays
 * in it and writes the file of that name. Windows reads "\" as a separator,
 * "C:x" as a path of a drive and "a:b" as a hidden stream of the file "a".
 *
 * @param {string} name
 * @param {Pick<typeof path, 'sep' | 'basename'>} [system] The path rules; those of this machine by default.
 * @returns {boolean}
 */
export function isFileName(name, { sep: separator, basename } = path) {
  if (name === '' || name === '.' || name === '..' || basename(name) !== name) return false;
  return !(separator === '\\' ? /[<>:"|?*\u0000-\u001f]/ : /\0/).test(name);
}

/**
 * @param {string} outDir
 * @param {string} file Path relative to `outDir`, with forward slashes.
 * @param {string | Uint8Array} content
 */
export function writeOutput(outDir, file, content) {
  const target = join(outDir, ...file.split('/'));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}
