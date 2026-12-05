/**
 * A site whose `baseUrl` has a path, such as `https://example.org/sub`, is
 * served below that path: the root of the output directory is `/sub/` on the
 * host. This module is the only mapping between the two kinds of address.
 *
 * - A **site path** (`/journal/`) is read from the root of the output. Content,
 *   the build manifest and the sources of `_redirects` use it.
 * - A **host path** (`/sub/journal/`) is what a browser asks for. Everything a
 *   visitor's browser reads uses it.
 */

import { mapHtmlUrls } from './html-urls.js';

/**
 * @param {string | undefined} baseUrl Absolute URL of the site, or only its path.
 * @returns {string} The path of the site without a trailing slash; empty at the root.
 */
export function basePathOf(baseUrl) {
  if (!baseUrl) return '';
  let pathname;
  try {
    pathname = new URL(baseUrl).pathname;
  } catch {
    pathname = baseUrl;
  }
  return pathname.replace(/\/+$/, '');
}

/**
 * The host path of a site path. Absolute URLs, `//host` URLs, fragments and
 * relative paths are returned unchanged.
 *
 * @param {string} url A URL as content writes it.
 * @param {string} basePath
 * @returns {string}
 */
export function withBasePath(url, basePath) {
  const value = url.trim();
  if (basePath === '' || !value.startsWith('/') || value.startsWith('//')) return url;
  return `${basePath}${value}`;
}

/**
 * The site path of a host path.
 *
 * @param {string} pathname Path of a request or of a resolved URL.
 * @param {string} basePath
 * @returns {string | null} Null when the path is not below the path of the site.
 */
export function stripBasePath(pathname, basePath) {
  if (basePath === '') return pathname;
  return pathname.startsWith(`${basePath}/`) ? pathname.slice(basePath.length) : null;
}

/**
 * Turns every site path in the `href`, `src`, `srcset` and `poster`
 * attributes of a piece of content into a host path. Use it exactly once on
 * each piece, and never on HTML a template has written: its `url` filter has
 * added the path already.
 *
 * @param {string} html
 * @param {string} basePath
 * @returns {string}
 */
export function htmlWithBasePath(html, basePath) {
  return basePath === '' ? html : mapHtmlUrls(html, (url) => withBasePath(url, basePath));
}
