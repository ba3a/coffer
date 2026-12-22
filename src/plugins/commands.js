/**
 * The commands of the plugins (specs/plugins.md, section 12): their names, their lines of `coffer help` and the
 * context that `run` gets.
 */

import { join } from 'node:path';

import { CORE_COMMANDS } from '../core/command-names.js';
import { BUILT_INS } from '../core/ids.js';
import { coreSettings, instancesOf } from './builtin.js';

/** @typedef {import('./api.js').Plugin} Plugin */

/**
 * @typedef {object} CommandSite
 * @property {string} id
 * @property {Readonly<Record<string, any>>} settings The core settings, as `ctx.site` of a build.
 * @property {readonly { site: string, id: string, options: any }[]} instances Those of the plugin on this site.
 * @property {boolean} disabled Whether `disable` of the site names the plugin.
 */

/**
 * What `run` of a command gets. The configuration is read when a member of it is first used.
 *
 * @typedef {object} CommandContext
 * @property {readonly CommandSite[]} sites
 * @property {CommandSite['instances']} instances The instances of the plugin on every site.
 * @property {Readonly<{ configDir: string, cacheDir: string }>} paths `cacheDir` is the cache of the whole build.
 * @property {(sites: readonly CommandSite[]) => string} disabledNote What to add to "not found" for the sites on
 *   which `disable` turned the plugin off.
 * @property {import('../cli.js').Services} outside What the command reaches outside the process through; tests
 *   replace it.
 */

/**
 * @param {Plugin} plugin
 * @param {string} key
 */
const nameOf = (plugin, key) => (BUILT_INS.includes(plugin.name) ? key : `${plugin.name} ${key}`);

/**
 * The commands of the plugins, by name. `commandProblems` says whether two of them clash.
 *
 * @param {readonly Plugin[]} plugins
 * @returns {Map<string, { plugin: Plugin, command: import('./api.js').PluginCommand }>}
 */
export function commandTable(plugins) {
  return new Map(
    plugins.flatMap((plugin) =>
      Object.entries(plugin.commands).map(([key, command]) => [nameOf(plugin, key), { plugin, command }]),
    ),
  );
}

/**
 * The names that a core command or another plugin has too. A name also clashes with one that starts with all its
 * words: the command line could mean either.
 *
 * @param {readonly Plugin[]} plugins
 * @returns {string[]}
 */
export function commandProblems(plugins) {
  /** @type {{ name: string, plugin: string }[]} */
  const taken = [];
  /** @type {string[]} */
  const problems = [];
  for (const plugin of plugins) {
    for (const key of Object.keys(plugin.commands)) {
      const name = nameOf(plugin, key);
      const core = CORE_COMMANDS.find((command) => command === name.split(' ')[0]);
      const other = taken.find((earlier) => `${earlier.name} `.startsWith(`${name} `) || `${name} `.startsWith(`${earlier.name} `));
      if (core !== undefined) {
        problems.push(`plugin "${plugin.name}": the command "${name}" clashes with the command "${core}" of coffer`);
      } else if (other !== undefined) {
        problems.push(`plugin "${plugin.name}": the command "${name}" clashes with the command "${other.name}" of the plugin "${other.plugin}"`);
      }
      taken.push({ name, plugin: plugin.name });
    }
  }
  return problems;
}

/** The column of `coffer help` at which the descriptions start. */
const DESCRIPTION_COLUMN = 18;

/**
 * The lines of `coffer help` for one command.
 *
 * @param {string} name
 * @param {string} usage See `PluginCommand`.
 */
export function commandHelp(name, usage) {
  const [args, ...description] = usage.split('\n');
  const head = `  ${name}${args === '' ? '' : ` ${args}`}`;
  const indented = description.map((line) => `${' '.repeat(DESCRIPTION_COLUMN)}${line}`);
  const beside = head.length < DESCRIPTION_COLUMN && indented.length > 0;
  const lines = beside ? [`${head.padEnd(DESCRIPTION_COLUMN)}${description[0]}`, ...indented.slice(1)] : [head, ...indented];
  return `${lines.join('\n')}\n`;
}

/**
 * @param {Plugin} plugin
 * @param {() => import('../config.js').CofferConfig} load Reads the configuration.
 * @param {import('../cli.js').Services} outside
 * @returns {CommandContext}
 */
export function commandContext(plugin, load, outside) {
  /** @type {import('../config.js').CofferConfig | undefined} */
  let loaded;
  const config = () => (loaded ??= load());
  /** @returns {CommandSite[]} */
  const sites = () =>
    config().sites.map((site) =>
      Object.freeze({
        id: site.id,
        settings: coreSettings(site, config().plugins ?? []),
        instances: Object.freeze(
          instancesOf(site)
            .filter((instance) => instance.plugin === plugin.name)
            .map(({ id, options }) => Object.freeze({ site: site.id, id, options })),
        ),
        disabled: site.disable?.includes(plugin.name) === true,
      }),
    );
  return Object.freeze({
    get sites() {
      return Object.freeze(sites());
    },
    get instances() {
      return Object.freeze(sites().flatMap((site) => site.instances));
    },
    get paths() {
      return Object.freeze({ configDir: config().dir, cacheDir: join(config().dir, '.cache') });
    },
    disabledNote: (among) =>
      among
        .filter((site) => site.disabled)
        .map((site) => `; "disable" turns off "${plugin.name}" on the site "${site.id}"`)
        .join(''),
    outside,
  });
}
