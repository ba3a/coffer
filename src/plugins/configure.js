/**
 * The configuration of the plugins of one site (specs/plugins.md, section 4):
 * the keys they own, the site key `disable`, and their `config` and `configAll`.
 */

import { resolve } from 'node:path';

import { canonicalLang, checkUrlPath, isInsideDir, isValidLinkUrl, readList } from '../core/config-helpers.js';
import { createSurfaceRegistry } from '../core/surfaces.js';
import { PluginConfigError, PluginError } from './api.js';
import { ignoreRejection } from './context.js';
import { BUILT_INS, checkOwners, entriesOf, keyOf } from './host.js';

/** @typedef {import('./api.js').Plugin} Plugin */
/** @typedef {import('./host.js').Instance} Instance */
/** @typedef {import('../core/config-helpers.js').ProblemSink} ProblemSink */

/**
 * The features that are not plugins yet, with the keys of each. The core
 * validates them; `disable` accepts their names. A loaded plugin of the same
 * name replaces the entry.
 *
 * @type {Readonly<Record<string, { keys: readonly string[], urlKeys: readonly string[] }>>}
 */
const FEATURES = {
  projects: { keys: ['projects'], urlKeys: ['projects', 'docs'] },
  cv: { keys: [], urlKeys: ['cv'] },
  home: { keys: [], urlKeys: [] },
};

/** @param {string} name A plugin may be named like a member of every object. */
const featureOf = (name) => (Object.hasOwn(FEATURES, name) ? FEATURES[name] : undefined);

/** The members of `ctx` that no plugin has while its configuration is read. */
const NOT_IN_CONFIG = ['instance', 'instances', 'mode', 'media', 'images', 'templates', 't', 'urls', 'links', 'services', 'output', 'manifest', 'buildInfo', 'dev'];

/**
 * What is wrong with the loaded plugins as a set, for any site.
 *
 * @param {readonly Plugin[]} plugins
 * @param {readonly string[]} coreKeys The site keys that the core validates.
 * @returns {string[]}
 */
export function pluginProblems(plugins, coreKeys) {
  try {
    checkOwners(plugins);
    createSurfaceRegistry(plugins);
  } catch (error) {
    if (!(error instanceof PluginError)) throw error;
    return [error.message];
  }
  return plugins.flatMap((plugin) => {
    const key = keyOf(plugin);
    // The keys of a feature that the core still validates are for the plugin of that name.
    const taken = key !== undefined && coreKeys.includes(key) && !featureOf(plugin.name)?.keys.includes(key);
    return taken ? [`plugin "${plugin.name}": the site key "${key}" is a key of the core`] : [];
  });
}

/**
 * The names of the loaded plugins and of the features, in the order of those
 * with no relation between them (section 7.2).
 *
 * @param {readonly Plugin[]} plugins
 */
export function loadedNames(plugins) {
  const loaded = new Set([...Object.keys(FEATURES), ...plugins.map((plugin) => plugin.name)]);
  return [...BUILT_INS.filter((name) => loaded.has(name)), ...[...loaded].filter((name) => !BUILT_INS.includes(name))];
}

/**
 * Reads `disable` and warns about each key of a disabled plugin.
 *
 * @param {Record<string, unknown>} site
 * @param {string} path Path of the site.
 * @param {readonly Plugin[]} plugins
 * @param {ProblemSink} problems
 * @returns {{ disabled: string[], warnings: string[] }}
 */
export function readDisable(site, path, plugins, problems) {
  const names = loadedNames(plugins);
  /** @type {Map<string, number>} */
  const disabled = new Map();
  readList(site, 'disable', path, problems).forEach((entry, index) => {
    const here = `${path}.disable[${index}]`;
    const name = typeof entry === 'string' ? entry.trim() : '';
    if (name === '') problems.add(here, 'must be the name of a plugin');
    else if (!names.includes(name)) problems.add(here, `no loaded plugin is named "${name}"`);
    else if (disabled.has(name)) problems.add(here, `duplicates ${path}.disable[${disabled.get(name)}]`);
    else disabled.set(name, index);
  });

  const urls = /** @type {Record<string, unknown>} */ (typeof site.urls === 'object' && site.urls !== null ? site.urls : {});
  const warnings = [...disabled.keys()].flatMap((name) => {
    const plugin = plugins.find((candidate) => candidate.name === name);
    const key = plugin && keyOf(plugin);
    const owned = plugin ? { keys: key === undefined ? [] : [key], urlKeys: plugin.urlKeys } : FEATURES[name];
    const written = [
      ...owned.keys.filter((own) => Object.hasOwn(site, own) && site[own] !== null),
      ...owned.urlKeys.filter((own) => Object.hasOwn(urls, own) && urls[own] !== null).map((own) => `urls.${own}`),
    ];
    return written.map((own) => `${path}.${own}: not used, because the plugin "${name}" is disabled`);
  });
  return { disabled: [...disabled.keys()], warnings };
}

/**
 * Runs `config` for every instance of every plugin, then `configAll`: for a
 * plugin whose instances are all valid, and for one whose `urls` subkeys the
 * site writes, which must be checked whatever the instances are.
 *
 * A disabled external plugin does not run. A disabled built-in plugin is still
 * checked, so that its settings stay valid, and has no instance.
 *
 * @param {object} options
 * @param {readonly Plugin[]} options.plugins
 * @param {readonly string[]} options.disabled
 * @param {Record<string, unknown>} options.site The mapping of the site.
 * @param {string} options.path Path of the site.
 * @param {Record<string, unknown>} options.settings The normalized core settings: `ctx.site`.
 * @param {{ configDir: string, contentDir: string }} options.paths
 * @param {(plugin: string, inUrls: boolean) => ProblemSink} options.sinkOf Where a problem of a plugin goes; `inUrls`
 *   for one of a subkey of `urls`. The core decides by it the order of the list.
 * @param {string[]} options.warnings Gets the warnings of the plugins.
 * @returns {{ instances: Instance[], configured: Map<string, unknown[]> }} The valid instances, with the options
 *   that `config` returned; and by plugin what it returned for every entry, also for a wrong one, for the
 *   checks of the core between features. Neither holds a disabled plugin.
 */
export function configurePlugins({ plugins, disabled, site, path, settings, paths, sinkOf, warnings }) {
  /** @type {Map<string, unknown[]>} */
  const configured = new Map();
  const readOnly = deepFreeze(structuredClone(settings));
  const rank = (/** @type {Plugin} */ plugin) => (BUILT_INS.includes(plugin.name) ? BUILT_INS.indexOf(plugin.name) : BUILT_INS.length);
  const urls = /** @type {Record<string, unknown>} */ (typeof site.urls === 'object' && site.urls !== null ? site.urls : {});
  const instances = [...plugins]
    .filter((plugin) => !disabled.includes(plugin.name) || BUILT_INS.includes(plugin.name))
    .sort((a, b) => rank(a) - rank(b))
    .flatMap((plugin) => {
      let failed = false;
      /** @param {string} at @param {string} message */
      const report = (at, message) => {
        failed = true;
        sinkOf(plugin.name, at.startsWith(`${path}.urls.`)).add(at, message);
      };
      const key = keyOf(plugin);
      const base = key === undefined ? path : `${path}.${key}`;

      /**
       * The full key path of a path that a plugin gives: below its entry, or
       * below `urls` for a subkey it owns.
       *
       * @param {string} from The path of what is validated.
       * @param {string} below
       */
      const full = (from, below) => {
        const subkey = /^urls\.([^.[]+)/.exec(below)?.[1];
        if (subkey !== undefined && plugin.urlKeys.includes(subkey)) return `${path}.${below}`;
        if (below === '' || below.startsWith('[') || below.startsWith('.')) return `${from}${below}`;
        return `${from}.${below}`;
      };

      /**
       * @param {'config' | 'configAll'} hook
       * @param {string} from
       * @param {unknown} first The first argument of the hook.
       * @param {{ earlier?: { path: string, options: unknown }[], reportId?: () => void }} [entry] For `config`: the
       *   entries configured before this one, and what reports the problem of the `id`.
       */
      const call = (hook, from, first, { earlier = [], reportId = () => {} } = {}) => {
        const ctx = configContext(plugin, {
          site: readOnly,
          paths,
          path: from,
          earlier,
          reportId,
          problems: {
            add: (below, message) => report(full(from, below), message),
            // A key of the author is a name: `urls.tags` written in an entry is no subkey of `urls`.
            addKey: (below, name, message) => report(below === '' ? `${from}.${name}` : full(from, `${below}.${name}`), message),
          },
          report: {
            error: (/** @type {string} */ file, /** @type {string} */ message) => report('', `${file}: ${message}`),
            warning: (/** @type {string} */ file, /** @type {string} */ message) => warnings.push(`${file}: ${message}`),
          },
        });
        try {
          const result = /** @type {(first: unknown, ctx: object) => unknown} */ (plugin[hook])(first, ctx);
          if (typeof (/** @type {any} */ (result)?.then) === 'function') {
            ignoreRejection(result);
            report(from, `plugin "${plugin.name}": "${hook}" must not be async, because the configuration loads synchronously`);
          }
          return result;
        } catch (error) {
          if (!(error instanceof PluginConfigError)) throw error;
          report(full(from, error.path), error.message);
          return undefined;
        }
      };

      /** @type {{ id: string, path: string, options: unknown }[]} */
      const made = [];
      for (const { id, value, at, idProblem } of entriesOf(plugin, site, path, report)) {
        const earlier = made.map((entry) => Object.freeze({ path: `${base}${entry.path}`, options: entry.options }));
        let unreported = idProblem;
        const reportId = () => {
          if (unreported !== undefined) report(`${base}${at}.id`, unreported);
          unreported = undefined;
        };
        const options = plugin.config ? call('config', `${base}${at}`, value, { earlier, reportId }) : value;
        // Also for a plugin whose `config` does not place the problem.
        reportId();
        made.push({ id, path: at, options });
      }
      const writesUrls = plugin.urlKeys.some((own) => Object.hasOwn(urls, own) && urls[own] !== null);
      if (plugin.configAll && ((!failed && made.length > 0) || writesUrls)) call('configAll', base, made);
      if (disabled.includes(plugin.name)) return [];
      configured.set(plugin.name, made.map(({ options }) => options));
      return failed ? [] : made.map(({ id, options }) => Object.freeze({ plugin: plugin.name, id, options }));
    });
  return { instances, configured };
}

/**
 * The context of `config` and `configAll`: the settings, the helpers and where
 * to report. A member of a later phase throws.
 *
 * @param {Plugin} plugin
 * @param {{ site: Readonly<Record<string, unknown>>, paths: { configDir: string, contentDir: string }, path: string,
 *   earlier: { path: string, options: unknown }[], reportId: () => void, problems: ProblemSink, report: object }} members
 *   `earlier` holds the entries configured before this one. `reportId` lists the problem of the entry's `id`, if
 *   any, at this place; without a call it follows the problems of `config`.
 */
function configContext(plugin, { site, paths, path, earlier, reportId, problems, report }) {
  const ctx = {
    site,
    paths: Object.freeze({ ...paths }),
    path,
    earlier: Object.freeze(earlier),
    reportId,
    problems,
    report,
    isValidLinkUrl,
    checkUrlPath,
    canonicalLang,
    /** @param {string} file Relative to the configuration file, or absolute. */
    isInsideContent: (file) => isInsideDir(paths.contentDir, resolve(paths.configDir, file)),
  };
  for (const member of NOT_IN_CONFIG) {
    Object.defineProperty(ctx, member, {
      get: () => {
        throw new PluginError(`plugin "${plugin.name}": ctx.${member} is not available in the phase "config"`);
      },
    });
  }
  return Object.freeze(ctx);
}

/**
 * @template T
 * @param {T} value
 * @returns {T}
 */
function deepFreeze(value) {
  if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}
