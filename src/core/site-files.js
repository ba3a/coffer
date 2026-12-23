import { cpSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { absoluteUri } from '../feeds.js';
import { BuildError } from './errors.js';

/** @typedef {import('../config.js').SiteConfig} SiteConfig */

/** Directory holding the static assets of the default theme. */
export const ENGINE_ASSETS_DIR = fileURLToPath(new URL('../../theme/assets/', import.meta.url));

/**
 * Copies the assets of the default theme and then those of the site's theme,
 * so that a theme file replaces the engine file of the same name.
 *
 * @param {SiteConfig} site
 * @param {string} outDir
 */
export function copyAssets(site, outDir) {
  const target = join(outDir, 'assets');
  mkdirSync(target, { recursive: true });
  /** @type {string[]} */
  const sources = [ENGINE_ASSETS_DIR];
  if (site.theme) sources.push(join(site.theme, 'assets'));
  for (const source of sources) {
    if (existsSync(source) && statSync(source).isDirectory()) {
      cpSync(source, target, { recursive: true });
    }
  }
}

/**
 * Copies the `assets` folder of each plugin to `assets/{name}/` (specs/plugins.md,
 * section 5.1). It runs after {@link copyAssets}.
 *
 * @param {readonly import('./plugin-folders.js').PluginFolders[]} plugins
 * @param {string} outDir
 * @throws {BuildError} When the output has that path already, so that no file replaces another.
 */
export function copyPluginAssets(plugins, outDir) {
  for (const { name, assets } of plugins) {
    if (assets === undefined) continue;
    const target = join(outDir, 'assets', name);
    if (existsSync(target)) {
      throw new BuildError(`plugin "${name}": "assets": assets/${name} is already in the output; rename that file or folder of the theme, or the plugin`);
    }
    cpSync(assets, target, { recursive: true });
  }
}

/**
 * Reads the file a site setting names from the output.
 *
 * @param {SiteConfig} site
 * @param {string} outDir
 * @param {string} setting
 * @param {string} path Value of the setting: a path relative to the root of the site.
 * @returns {Buffer}
 * @throws {BuildError} When there is no such file; the message names the setting and the site.
 */
export function readSiteFile(site, outDir, setting, path) {
  const file = join(outDir, ...path.split('/'));
  if (!existsSync(file) || !statSync(file).isFile()) {
    throw new BuildError(`site "${site.id}": ${setting}: "${path}" is not in the output; put the file in the "assets" folder of the theme`);
  }
  return readFileSync(file);
}

/**
 * @param {Buffer} bytes
 * @returns {boolean} Whether `bytes` start like a PNG file (signature and header chunk).
 */
function isPng(bytes) {
  return bytes.length >= 24 && bytes.subarray(0, 8).equals(PNG_SIGNATURE) && bytes.toString('latin1', 12, 16) === 'IHDR';
}

/** The first bytes of an `.ico` file: reserved 0, type 1 (icon). */
const ICO_SIGNATURE = Buffer.from([0x00, 0x00, 0x01, 0x00]);

/** The root files the `favicon` and `appleTouchIcon` settings make: where each is served. */
export const ROOT_ICON_FILES = /** @type {const} */ ({ favicon: 'favicon.ico', appleTouchIcon: 'apple-touch-icon.png' });

/**
 * Reads and checks the file of the `favicon` or `appleTouchIcon` setting: it
 * exists in the output, and is an `.ico` or PNG file (`favicon`) or a PNG file
 * (`appleTouchIcon`).
 *
 * @param {SiteConfig} site
 * @param {string} outDir
 * @param {'favicon' | 'appleTouchIcon'} setting
 * @param {string} path Value of the setting.
 * @returns {Buffer}
 * @throws {BuildError} When the file does not qualify; the message names the setting and the site.
 */
export function checkRootIcon(site, outDir, setting, path) {
  const bytes = readSiteFile(site, outDir, setting, path);
  const png = isPng(bytes);
  const ico = bytes.length >= 6 && bytes.subarray(0, 4).equals(ICO_SIGNATURE);
  if (setting === 'appleTouchIcon' ? !png : !png && !ico) {
    throw new BuildError(`site "${site.id}": ${setting}: "${path}" is not ${setting === 'appleTouchIcon' ? 'a PNG file' : 'an ICO or PNG file'}`);
  }
  return bytes;
}

/** The smallest side in pixels of a site's `icon`: feed readers show it at up to 128 px. */
const MIN_ICON_SIZE = 128;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Checks a picture a site setting names (`icon`, `logo`) in the output: the
 * file exists and is a PNG; with `square`, it is also square and at least
 * `MIN_ICON_SIZE` pixels on a side.
 *
 * @param {SiteConfig} site
 * @param {string} outDir
 * @param {'icon' | 'logo'} setting
 * @param {string} path Value of the setting: a path relative to the root of the site.
 * @param {boolean} square Whether the picture must be a square of at least `MIN_ICON_SIZE`.
 * @returns {string} Absolute address of the picture, percent-encoded as for any URL in a feed.
 * @throws {BuildError} When the picture does not qualify; the message names the setting and the site.
 */
export function checkSitePicture(site, outDir, setting, path, square) {
  const fail = (/** @type {string} */ problem) => {
    throw new BuildError(`site "${site.id}": ${setting}: "${path}" ${problem}`);
  };
  const bytes = readSiteFile(site, outDir, setting, path);
  if (!isPng(bytes)) return fail('is not a PNG file');
  if (square) {
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    if (width !== height) return fail(`must be square, but it is ${width} x ${height} px`);
    if (width < MIN_ICON_SIZE) return fail(`must be at least ${MIN_ICON_SIZE} x ${MIN_ICON_SIZE} px, but it is ${width} x ${height} px`);
  }
  return absoluteUri(site.baseUrl, `/${path}`);
}
