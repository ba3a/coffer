/**
 * The folders of plugins (specs/plugins.md, sections 5.1 and 9): templates, UI
 * strings and assets, each relative to the module of its plugin.
 */

import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PluginError } from '../plugins/api.js';
import { ENGINE_TEMPLATES_DIR } from '../render/templates.js';
import { BUILT_INS } from './ids.js';

/**
 * @typedef {object} PluginFolders The folders of one plugin, as absolute paths.
 * @property {string} name
 * @property {boolean} external
 * @property {string} [templates]
 * @property {string} [i18n]
 * @property {string} [assets]
 */

const FOLDERS = /** @type {const} */ (['templates', 'i18n', 'assets']);

/**
 * @param {readonly import('../plugins/api.js').Plugin[]} plugins
 * @param {ReadonlyMap<string, string>} [moduleDirs] The folder of the module of each plugin, by name. A
 *   built-in plugin without one is in `src/plugins/{name}/`.
 * @returns {PluginFolders[]} In the order of `plugins`.
 * @throws {PluginError} For a declared folder that is not there.
 */
export function pluginFolders(plugins, moduleDirs = new Map()) {
  return plugins.map((plugin) => {
    const external = !BUILT_INS.includes(plugin.name);
    const builtInDir = external ? undefined : fileURLToPath(new URL(`../plugins/${plugin.name}/`, import.meta.url));
    const base = moduleDirs.get(plugin.name) ?? builtInDir;
    /** @type {PluginFolders} */
    const folders = { name: plugin.name, external };
    for (const field of FOLDERS) {
      const value = plugin[field];
      if (value === undefined) continue;
      if (base === undefined) {
        throw new PluginError(`plugin "${plugin.name}": "${field}" needs the folder of the plugin's module, which is not known`);
      }
      const dir = resolve(base, value);
      if (!existsSync(dir) || !statSync(dir).isDirectory()) {
        throw new PluginError(`plugin "${plugin.name}": "${field}": there is no folder ${dir}`);
      }
      folders[field] = dir;
    }
    // Its templates are `{name}/{file}`, which must not replace those of the engine in such a folder.
    if (external && folders.templates !== undefined && existsSync(join(ENGINE_TEMPLATES_DIR, plugin.name))) {
      throw new PluginError(`plugin "${plugin.name}": "templates": the engine has templates in "${plugin.name}/"; give the plugin another name`);
    }
    return folders;
  });
}
