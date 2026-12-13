import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';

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
 * @param {string} outDir
 * @param {string} file Path relative to `outDir`, with forward slashes.
 * @param {string | Uint8Array} content
 */
export function writeOutput(outDir, file, content) {
  const target = join(outDir, ...file.split('/'));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}
