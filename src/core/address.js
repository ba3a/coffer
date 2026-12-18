/**
 * How an address of a text names a file. The build and the editor both use
 * this, so they cannot differ. No imports of the project: safe in any cycle.
 */

import { dirname, resolve } from 'node:path';

/**
 * The path in an image address, without a query or a fragment. The `images:`
 * map is looked up by this.
 *
 * @param {string} address
 * @returns {string}
 */
export function addressPath(address) {
  const cut = address.search(/[?#]/);
  return cut < 0 ? address : address.slice(0, cut);
}

/**
 * The file a relative address names, from the folder of the file that holds it.
 * Whether it is there, and may be used, is for the caller.
 *
 * @param {string} sourceFile
 * @param {string} address
 * @returns {string | null} Null for a remote address, an address from the root of the site and one without a path.
 */
export function referencedFile(sourceFile, address) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(address) || address.startsWith('/')) return null;
  const raw = addressPath(address);
  let path = raw;
  try {
    path = decodeURIComponent(raw);
  } catch {
    // Keep the address as written.
  }
  return path === '' ? null : resolve(dirname(sourceFile), path);
}
