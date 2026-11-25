import { existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Where the vendored modules are served, below the editor's `assets/` route. */
export const VENDOR_PREFIX = 'vendor/';

/**
 * The only packages the vendor route serves, with their dependencies. A request
 * names one of these; it never names a file.
 */
export const VENDOR_PACKAGES = Object.freeze([
  '@codemirror/autocomplete',
  '@codemirror/commands',
  '@codemirror/lang-css',
  '@codemirror/lang-html',
  '@codemirror/lang-javascript',
  '@codemirror/lang-markdown',
  '@codemirror/language',
  '@codemirror/lint',
  '@codemirror/search',
  '@codemirror/state',
  '@codemirror/streamparser',
  '@codemirror/view',
  '@lezer/common',
  '@lezer/css',
  '@lezer/highlight',
  '@lezer/html',
  '@lezer/javascript',
  '@lezer/lr',
  '@lezer/markdown',
  '@marijn/find-cluster-break',
  'crelt',
  'style-mod',
  'w3c-keyname',
]);

/**
 * The URL path (below `assets/`) of a package's module.
 *
 * @param {string} name
 * @returns {string}
 */
function vendorPath(name) {
  return `${VENDOR_PREFIX}${name}.js`;
}

/**
 * The import map of the editor page: every allowlisted package, so the modules
 * of CodeMirror load from the dev server and from no other host.
 *
 * @param {string} assetsUrl The URL of the assets folder, without a trailing slash.
 * @returns {string} The JSON text of the import map.
 */
export function vendorImportMap(assetsUrl) {
  /** @type {Record<string, string>} */
  const imports = {};
  for (const name of VENDOR_PACKAGES) imports[name] = `${assetsUrl}/${vendorPath(name)}`;
  return JSON.stringify({ imports }).replaceAll('<', '\u003c');
}

/**
 * Finds the module file of an allowlisted package. The request is matched
 * against the allowlist as a whole; no part of it is joined into a path.
 *
 * @param {string} rest The path below `assets/`, such as `vendor/@codemirror/state.js`.
 * @returns {string | undefined} The real path, or undefined when the package is not allowlisted or not installed.
 */
export function findVendorFile(rest) {
  if (!rest.startsWith(VENDOR_PREFIX) || !rest.endsWith('.js')) return undefined;
  const name = rest.slice(VENDOR_PREFIX.length, -'.js'.length);
  if (!VENDOR_PACKAGES.includes(name)) return undefined;
  try {
    const file = fileURLToPath(import.meta.resolve(name));
    return existsSync(file) && statSync(file).isFile() ? file : undefined;
  } catch {
    return undefined;
  }
}
