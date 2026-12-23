/**
 * Loads the external plugins that the key `plugins` of the configuration names
 * (specs/plugins.md, section 13). Nothing else loads one: coffer scans no
 * folder. A plugin is code that runs with the rights of coffer.
 */

import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, resolve } from 'node:path';

import { pluginFolders } from '../core/plugin-folders.js';
import { loadPluginStrings } from '../render/i18n.js';

/** What `definePlugin` marks a plugin with, and the mark of this copy of coffer. */
const PLUGIN_MARK = Symbol.for('coffer.plugin');
const PLUGIN_MARK_HERE = new URL('./api.js', import.meta.url).href;

/** @typedef {import('./api.js').Plugin} Plugin */

/**
 * @typedef {object} LoadProblem
 * @property {string} path Key path, such as `plugins[0]`; empty for the whole file.
 * @property {string} message
 */

/** The problem of one entry. */
class EntryError extends Error {}

/**
 * @param {unknown} list The value of `plugins`.
 * @param {{ file: string, loaded: readonly Plugin[] }} options `file` is the
 *   configuration file: entries resolve from its folder. `loaded` are the plugins
 *   that are loaded already, whose names are taken.
 * @returns {{ plugins: Plugin[], dirs: Map<string, string>, problems: LoadProblem[] }}
 *   `dirs` has the folder of the module of each plugin, by name. Every entry is in
 *   `plugins` or has a problem.
 */
export function loadPlugins(list, { file, loaded }) {
  /** @type {Plugin[]} */
  const plugins = [];
  /** @type {Map<string, string>} */
  const dirs = new Map();
  /** @type {LoadProblem[]} */
  const problems = [];
  if (list === undefined || list === null) return { plugins, dirs, problems };
  if (!Array.isArray(list)) {
    return { plugins, dirs, problems: [{ path: 'plugins', message: 'must be a list' }] };
  }
  const from = dirname(file);
  const requireFrom = createRequire(file);
  const names = new Set(loaded.map((plugin) => plugin.name));
  list.forEach((entry, index) => {
    const path = `plugins[${index}]`;
    try {
      if (typeof entry !== 'string' || entry.trim() === '') throw new EntryError('must be a path or a package name');
      const { plugin, dir } = loadOne(entry.trim(), from, requireFrom);
      if (names.has(plugin.name)) throw new EntryError(`two plugins are named "${plugin.name}"`);
      names.add(plugin.name);
      plugins.push(plugin);
      dirs.set(plugin.name, dir);
    } catch (error) {
      if (!(error instanceof EntryError)) throw error;
      problems.push({ path, message: error.message });
    }
  });
  return { plugins, dirs, problems };
}

/**
 * What is wrong with the folders and the UI strings of the loaded plugins, so
 * that the configuration fails, and not only a later build.
 *
 * @param {readonly Plugin[]} plugins
 * @param {ReadonlyMap<string, string>} dirs
 * @returns {string[]}
 */
export function folderProblems(plugins, dirs) {
  try {
    loadPluginStrings(pluginFolders(plugins, dirs));
    return [];
  } catch (error) {
    return [/** @type {Error} */ (error).message];
  }
}

/**
 * @param {string} entry
 * @param {string} from The folder of the configuration file.
 * @param {NodeJS.Require} requireFrom
 * @returns {{ plugin: Plugin, dir: string }}
 */
function loadOne(entry, from, requireFrom) {
  const file = resolveEntry(entry, from, requireFrom);
  let loaded;
  try {
    loaded = requireFrom(file);
  } catch (error) {
    throw new EntryError(importProblem(entry, error));
  }
  // An ES module gives its namespace; a CommonJS module may give the plugin itself.
  const plugin = loaded?.[PLUGIN_MARK] === undefined ? loaded?.default : loaded;
  const mark = plugin?.[PLUGIN_MARK];
  if (mark === undefined) throw new EntryError(`"${entry}" does not export a plugin made with definePlugin`);
  // The errors and checks of another copy are not those of this one.
  if (mark !== PLUGIN_MARK_HERE) {
    throw new EntryError(
      `"${entry}" uses another copy of coffer (${mark}), not the one that runs (${PLUGIN_MARK_HERE}); ` +
        'run the coffer of the site, and list coffer as a peer dependency of the plugin',
    );
  }
  const problem = externalProblem(plugin);
  if (problem !== undefined) throw new EntryError(`plugin "${plugin.name}": ${problem}`);
  return { plugin, dir: dirname(file) };
}

/**
 * The file of an entry: a path that starts with "./" or "../", or a package name.
 *
 * @param {string} entry
 * @param {string} from
 * @param {NodeJS.Require} requireFrom
 */
function resolveEntry(entry, from, requireFrom) {
  const missing = () => new EntryError(`cannot find "${entry}" from ${from}`);
  if (/^\.\.?(\/|$)/.test(entry)) {
    const target = resolve(from, entry);
    const stats = statSync(target, { throwIfNoEntry: false });
    const file = stats?.isDirectory() ? join(target, 'index.js') : target;
    if (!file.endsWith('.js') || !statSync(file, { throwIfNoEntry: false })?.isFile()) throw missing();
    return file;
  }
  if (isAbsolute(entry) || entry.startsWith('.')) {
    throw new EntryError(`"${entry}" is not a package name, and a path must start with "./" or "../"`);
  }
  try {
    return requireFrom.resolve(entry);
  } catch (error) {
    const { code } = /** @type {NodeJS.ErrnoException} */ (error);
    if (code === 'MODULE_NOT_FOUND') throw missing();
    if (code === 'ERR_PACKAGE_PATH_NOT_EXPORTED') {
      throw new EntryError(`"${entry}" has no export for require(), which coffer loads plugins with; give its "exports" a "default" condition`);
    }
    throw new EntryError(importProblem(entry, error));
  }
}

/**
 * @param {string} entry
 * @param {unknown} error What `require` threw.
 */
function importProblem(entry, error) {
  const { code, name, message } = /** @type {NodeJS.ErrnoException} */ (error ?? {});
  if (code === 'ERR_REQUIRE_ASYNC_MODULE') {
    return `"${entry}" uses a top-level "await", and coffer loads plugins synchronously; move the "await" into a hook`;
  }
  // `definePlugin` names the plugin and what is wrong with it.
  if (name === 'PluginError') return message;
  return `"${entry}" cannot be loaded: ${message ?? String(error)}`;
}

/**
 * What only a built-in plugin may declare (sections 4.1 and 5.1).
 *
 * @param {Plugin} plugin
 * @returns {string | undefined}
 */
function externalProblem(plugin) {
  if (plugin.keys.length > 1 || (plugin.keys.length === 1 && plugin.keys[0] !== plugin.name)) {
    return `"keys" may hold the name of the plugin only, its one site key`;
  }
  if (plugin.urlKeys.length > 0) return '"urlKeys" is for built-in plugins';
  if (typeof plugin.trigger === 'function') return `"trigger" must be 'key' or 'always'; a function is for built-in plugins`;
  if (plugin.docsSources !== undefined) return '"docsSources" is for built-in plugins';
  return undefined;
}
