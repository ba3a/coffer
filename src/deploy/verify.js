// Checks a deployed site from outside, whatever strategy put it there.
import { stripVTControlCharacters } from 'node:util';

import { BUILD_INFO_FILE_NAME, fetchBuildInfo, fetchPage } from '../build-info.js';

/**
 * @typedef {object} Verification
 * @property {string[]} failures Empty when the site passes.
 * @property {string[]} warnings
 * @property {{ builtAt: string, engineVersion: string }} [build] Absent when `build-info.json` cannot be used.
 */

/** @param {string} text Text from a server. @returns {string} It, safe to print. */
const printable = (text) => stripVTControlCharacters(text).replace(/\p{Cc}/gu, '');

/**
 * Fetches the home page and `build-info.json` of a deployed site.
 * A site with nothing at "/" has no home page to fetch.
 *
 * @param {string} baseUrl The `baseUrl` of the site, without a trailing slash.
 * @param {import('../build-info.js').HttpOptions} [http] Limits and `fetch` (tests).
 * @param {{ rootPublished?: boolean }} [site] Whether the site has a page at "/" (default true).
 * @returns {Promise<Verification>}
 */
export async function verifyDeployment(baseUrl, http, { rootPublished = true } = {}) {
  const home = `${baseUrl}/`;
  const address = `${home}${BUILD_INFO_FILE_NAME}`;
  const [page, info] = await Promise.all([rootPublished ? fetchPage(home, http) : null, fetchBuildInfo(address, http)]);
  /** @type {Verification} */
  const result = { failures: [], warnings: [] };
  if (page !== null && !page.ok) result.failures.push(`${home}: ${printable(page.reason)}`);
  if (!info.ok) {
    result.failures.push(`${address}: ${printable(info.reason)}`);
    return result;
  }
  result.build = { builtAt: info.info.builtAt, engineVersion: printable(info.info.engineVersion) };
  const directives = (info.cacheControl ?? '').split(',').map((directive) => directive.trim().toLowerCase());
  if (!directives.includes('no-cache')) {
    result.warnings.push(`${address} is not served with "Cache-Control: no-cache", so a scheduled rebuild may read an old copy (see docs/scheduling.md)`);
  }
  return result;
}
