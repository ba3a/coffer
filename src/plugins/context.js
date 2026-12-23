/**
 * The context of the hooks (specs/plugins.md, section 6.2) and the services
 * and extension points between plugins (section 7).
 *
 * Each instance has one context. A call is judged by the phase that runs when
 * it is made, so a member that a plugin keeps is guarded too.
 */

import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';

import { BUILT_INS } from '../core/ids.js';
import { surfaceId } from '../core/surfaces.js';
import { PluginError } from './api.js';

/** @typedef {import('./api.js').Plugin} Plugin */
/** @typedef {import('./host.js').Instance} Instance */
/** @typedef {import('./host.js').Phase} Phase */

/**
 * @typedef {object} Run One instance with its plugin.
 * @property {Plugin} plugin
 * @property {Instance} instance
 * @property {readonly Instance[]} instances Every instance of the plugin.
 */

/**
 * What the caller of the host gives for the contexts. A member of `ctx` whose
 * source is not given throws when it is used.
 *
 * @typedef {object} ContextSources
 * @property {Record<string, unknown>} [settings] The normalized core settings of the site: `ctx.site`.
 * @property {{ configDir: string, contentDir: string, outDir: string, cacheDir: string }} [paths] `cacheDir` is the cache of the whole build.
 * @property {{ drafts: boolean, now: Date, dev: boolean, edit: boolean, env?: Record<string, string | undefined> }} [mode] `env`
 *   is the environment the build was given, for a plugin that starts a program; `ctx.mode.env` is absent without it.
 * @property {import('../report.js').Report} [report] The report of the build.
 * @property {(key: string, values?: Record<string, unknown>) => string} [t] A UI string in the language of the site.
 * @property {(path: string) => void} [watch] Adds an absolute path to the watch list; does nothing in a build without one.
 * @property {(instance: Instance, plugin: Plugin) => Record<string, unknown>} [members] The members of one instance
 *   that the core implements: those of `INJECTED`, each a function or a plain object.
 * @property {readonly string[]} [unusedPostKeys] The `postKeys` of the disabled plugins.
 */

/** The members of `ctx` that the caller of the host implements. */
const INJECTED = ['media', 'images', 'templates', 'urls', 'links', 'output', 'manifest', 'buildInfo', 'engine'];

const SOURCES = ['settings', 'paths', 'mode', 'report', 't', 'watch', 'members', 'unusedPostKeys'];

/**
 * The phases of each member that is not available in all of them. A key can name one function of a member:
 * `output.file` is also for `finish`, so that a plugin can write a file that it makes from the finished site, such as
 * a PDF print of a page. Its address is claimed before, as every file is.
 *
 * @type {Readonly<Record<string, readonly Phase[]>>}
 */
const AVAILABLE = {
  media: ['prepare', 'pages'],
  images: ['prepare', 'pages'],
  templates: ['pages'],
  t: ['prepare', 'pages'],
  urls: ['discover', 'prepare', 'pages', 'finish'],
  links: ['discover', 'prepare'],
  'services.provide': ['prepare'],
  'services.all': ['prepare', 'pages', 'finish'],
  'services.get': ['prepare', 'pages', 'finish'],
  'services.extend': ['discover'],
  output: ['pages'],
  'output.file': ['pages', 'finish'],
  manifest: ['pages', 'finish'],
  buildInfo: ['pages', 'finish'],
  engine: ['prepare', 'pages'],
  'dev.watch': ['discover'],
};

/**
 * @param {readonly Run[]} runs Every instance, in the order of the phases after `discover`.
 * @param {ContextSources} sources
 * @param {readonly string[]} [collecting] Plugins whose errors do not fail a phase: the build collects them to its end.
 * @throws {PluginError} For a required service that no plugin of `runs` provides.
 */
export function createContexts(runs, sources, collecting = []) {
  for (const key of Object.keys(sources)) {
    if (!SOURCES.includes(key)) throw new PluginError(`createHost: "${key}" is not a source of the context`);
  }
  for (const { plugin } of runs) {
    for (const { name, optional } of plugin.uses) {
      if (!optional && !runs.some((other) => other.plugin.provides.includes(name))) missing(plugin, name);
    }
  }

  /** @type {Phase} */
  let phase = 'discover';
  let frozen = false;
  let errorsBefore = 0;
  /** Whether a hook of this phase has reported an error that fails it. */
  let failed = false;
  let errorsBeforeHook = 0;
  /** Fails the build with the report, when a hook of this phase has reported an error. */
  const failReported = () => {
    if ((sources.report?.errors.length ?? 0) > errorsBefore) sources.report?.throwIfFailed();
  };
  /**
   * A provider may have given no service because of an error it reported, so
   * that error comes first.
   *
   * @type {(plugin: Plugin, service: string) => never}
   */
  const notProvided = (plugin, service) => {
    failReported();
    return missing(plugin, service);
  };
  /** The services of each name, by the instance that provides them. @type {Map<string, Map<Instance, object>>} */
  const services = new Map();
  /** The extension points of each service, by the instance that offers them. @type {Map<string, Map<Instance, object>>} */
  const extensions = new Map();
  /** The instances whose `discover` has started, so that an extension is too late. @type {Set<Instance>} */
  const reading = new Set();

  /**
   * The services of one name, in the order of the instances.
   *
   * @param {string} name
   */
  const provided = (name) =>
    runs.flatMap(({ instance }) => {
      const api = services.get(name)?.get(instance);
      return api === undefined ? [] : [{ instance, api }];
    });

  /** @type {Map<Instance, object>} */
  const contexts = new Map(runs.map((run) => [run.instance, contextOf(run)]));

  /** @param {Run} run */
  function contextOf({ plugin, instance, instances }) {
    /** @type {(problem: string) => never} */
    const fail = (problem) => {
      throw new PluginError(`plugin "${plugin.name}" ${problem}`);
    };

    /** @param {string} member The key of `AVAILABLE`. @param {string} called What the message names. */
    const check = (member, called = member) => {
      const key = Object.hasOwn(AVAILABLE, called) ? called : member;
      if (Object.hasOwn(AVAILABLE, key) && !AVAILABLE[key].includes(phase)) {
        throw new PluginError(`plugin "${plugin.name}": ctx.${called} is not available in the phase "${phase}"`);
      }
    };

    /** @param {string} member @returns {never} */
    const absent = (member) => {
      check(member);
      throw new PluginError(`plugin "${plugin.name}": ctx.${member} is not provided by this host`);
    };

    /**
     * A copy of a function or of a plain object whose every use is checked.
     *
     * @param {any} value
     * @param {string} member The key of `AVAILABLE`.
     * @param {string} called
     * @param {() => void} [also] A further check of each call.
     * @param {object} [self] What `this` is in a function.
     * @returns {any}
     */
    const guard = (value, member, called, also, self) => {
      if (typeof value === 'function') {
        return (/** @type {unknown[]} */ ...args) => {
          check(member, called);
          also?.();
          return value.apply(self, args);
        };
      }
      if (!isPlain(value)) {
        check(member, called);
        return value;
      }
      const copy = {};
      for (const key of Object.keys(value)) {
        Object.defineProperty(copy, key, {
          enumerable: true,
          get: () => guard(value[key], member, `${called}.${key}`, also, value),
        });
      }
      return Object.freeze(copy);
    };

    // A copy: what the caller returns may be frozen, or shared between instances.
    const given = { ...(sources.members?.(instance, plugin) ?? {}) };
    for (const [key, value] of Object.entries(given)) {
      if (!INJECTED.includes(key)) throw new PluginError(`createHost: ctx.${key} is not a member that the caller gives`);
      if (typeof value !== 'function' && !isPlain(value)) {
        throw new PluginError(`createHost: ctx.${key} must be a function or a plain object`);
      }
    }

    if (given.media) given.media = declaredOnly(plugin, /** @type {Record<string, any>} */ (given.media), fail);

    /** @param {string} name */
    const readable = (name) => {
      if (!plugin.provides.includes(name) && !plugin.uses.some((use) => use.name === name)) {
        fail(`reads the service "${name}", which is not in its "uses"`);
      }
    };

    const serviceMembers = {
      /** @param {string} name @param {object} api */
      provide(name, api) {
        if (!plugin.provides.includes(name)) fail(`provides the service "${name}", which is not in its "provides"`);
        if (!isPlain(api)) fail(`provides the service "${name}", which is not a plain object`);
        if (frozen) fail(`provides the service "${name}" after the services were frozen`);
        const byInstance = services.get(name) ?? new Map();
        if (byInstance.has(instance)) fail(`provides the service "${name}" twice for the instance "${instance.id}"`);
        services.set(name, byInstance.set(instance, api));
      },
      /** @param {string} name */
      all(name) {
        readable(name);
        return Object.freeze(provided(name).map(({ api }) => api));
      },
      /** @param {string} name @param {string} id */
      get(name, id) {
        readable(name);
        if (typeof id !== 'string') fail(`asks for the service "${name}" without the id of an instance`);
        const found = provided(name).filter((service) => service.instance.id === id);
        if (found.length > 1) {
          fail(`asks for the service "${name}" of "${id}", which several plugins provide; read them with ctx.services.all`);
        }
        return found[0]?.api;
      },
      /** @param {string} name */
      extend(name) {
        if (!plugin.uses.some((use) => use.name === name)) {
          fail(`extends the service "${name}", which is not in its "uses"`);
        }
        const offered = runs
          .filter((run) => run.plugin.provides.includes(name))
          .map((run) => {
            const provider = run.plugin;
            const points = extensions.get(name)?.get(run.instance);
            if (points === undefined) {
              fail(`extends the service "${name}", for which the plugin "${provider.name}" has no extension point`);
            }
            // Without this, the order of `discover` does not promise that the provider reads the extension.
            if (provider.extendedBy !== '*' && !provider.extendedBy.includes(plugin.name)) {
              fail(`extends the service "${name}" of the plugin "${provider.name}", which does not name it in "extendedBy"`);
            }
            const inTime = () => {
              if (reading.has(run.instance)) {
                fail(`extends the service "${name}" after the plugin "${provider.name}" has read its extensions`);
              }
            };
            inTime();
            return guard(declaredPostKeys(plugin, name, points, fail), 'services.extend', 'services.extend', inTime);
          });
        return Object.freeze(offered);
      },
    };

    const report =
      sources.report &&
      Object.freeze({
        /** @param {string | undefined} file @param {string} message */
        error: (file, message) => sources.report?.addError(finding(file, message)),
        /** @param {string | undefined} file @param {string} message */
        warning: (file, message) => sources.report?.addWarning(finding(file, message)),
      });

    /** @param {unknown} file @param {unknown} message */
    function finding(file, message) {
      if (file !== undefined && (typeof file !== 'string' || file === '')) {
        fail('reports a finding whose file is not a path; give undefined for none');
      }
      if (typeof message !== 'string' || message === '') fail('reports a finding without a message');
      const site = sources.settings?.id;
      // The order of the keys is that of the findings of the build in report.json.
      return {
        ...(typeof site === 'string' && { site }),
        ...(typeof file === 'string' && { file }),
        message: /** @type {string} */ (message),
      };
    }

    const { paths, mode, settings, t, watch } = sources;
    const members = {
      site: settings && readOnly(settings),
      instance,
      instances,
      paths:
        paths &&
        Object.freeze({
          configDir: paths.configDir,
          contentDir: paths.contentDir,
          outDir: paths.outDir,
          cacheDir: join(paths.cacheDir, 'plugins', cacheName(settings?.id, plugin.name, instance.id)),
        }),
      mode:
        mode &&
        Object.freeze({
          drafts: mode.drafts,
          now: new Date(mode.now),
          dev: mode.dev,
          edit: mode.edit,
          ...(mode.env !== undefined && { env: Object.freeze({ ...mode.env }) }),
        }),
      report,
      t: t && guard(t, 't', 't'),
      services: Object.freeze(
        Object.fromEntries(
          Object.entries(serviceMembers).map(([key, fn]) => [key, guard(fn, `services.${key}`, `services.${key}`)]),
        ),
      ),
      dev: Object.freeze({
        watch: guard(
          /** @param {unknown} path A relative one is read from the folder of the configuration file. */
          (path) => {
            if (typeof path !== 'string' || path === '') fail('watches a path that is not a non-empty string');
            if (!watch || !paths) absent('dev.watch');
            else watch(resolve(paths.configDir, /** @type {string} */ (path)));
          },
          'dev.watch',
          'dev.watch',
        ),
      }),
      ...Object.fromEntries(INJECTED.map((key) => [key, given[key] === undefined ? undefined : guard(given[key], key, key)])),
    };

    const ctx = {};
    for (const [key, value] of Object.entries(members)) {
      Object.defineProperty(ctx, key, { enumerable: true, get: value === undefined ? () => absent(key) : () => value });
    }
    return Object.freeze(ctx);
  }

  return {
    /** @param {Instance} instance */
    contextOf: (instance) => /** @type {object} */ (contexts.get(instance)),

    /**
     * The services of one name, for the core steps of the build between the hooks.
     *
     * @param {string} name
     * @returns {readonly any[]}
     */
    provided: (name) => Object.freeze(provided(name).map(({ api }) => api)),

    /**
     * Starts a phase. Before `discover`, every provider makes its extension points.
     *
     * @param {Phase} next
     */
    start(next) {
      phase = next;
      errorsBefore = sources.report?.errors.length ?? 0;
      failed = false;
      if (next !== 'discover') return;
      for (const { plugin, instance } of runs) {
        for (const [name, make] of Object.entries(plugin.extensions)) {
          const points = make(contexts.get(instance), { unusedPostKeys: sources.unusedPostKeys ?? [] });
          if (!isPlain(points)) {
            ignoreRejection(points);
            throw new PluginError(`plugin "${plugin.name}": the extension point of "${name}" must be a plain object`);
          }
          extensions.set(name, (extensions.get(name) ?? new Map()).set(instance, points));
        }
      }
    },

    /** Runs before the hook of an instance, also when it has none. @param {Run} run */
    enter({ plugin, instance }) {
      errorsBeforeHook = sources.report?.errors.length ?? 0;
      if (phase === 'discover') reading.add(instance);
      if (phase !== 'prepare') return;
      // Providers have run by now. A plugin that provides the service itself is checked after the phase.
      for (const { name, optional } of plugin.uses) {
        if (!optional && !plugin.provides.includes(name) && !services.has(name)) notProvided(plugin, name);
      }
    },

    /** Runs after the hook of an instance. @param {Run} run */
    leave({ plugin }) {
      failed ||= !collecting.includes(plugin.name) && (sources.report?.errors.length ?? 0) > errorsBeforeHook;
    },

    /**
     * Ends the phase: after `prepare`, the services are frozen. A reported error fails it.
     *
     * @param {() => void} [after] A step of the core that belongs to the phase. It runs before the
     *   phase fails, so that its findings are listed too; its errors alone do not fail the phase.
     */
    end(after) {
      after?.();
      if (failed) sources.report?.throwIfFailed();
      if (phase !== 'prepare') return;
      for (const { plugin } of runs) {
        for (const { name, optional } of plugin.uses) {
          if (!optional && !services.has(name)) notProvided(plugin, name);
        }
      }
      frozen = true;
      for (const byInstance of services.values()) for (const api of byInstance.values()) Object.freeze(api);
    },
  };
}

/**
 * For an external plugin, the extension points of `posts` that refuse a
 * front-matter key that is not in its `postKeys`: without it, the key would give
 * an unknown-key warning on a site that disables the plugin.
 *
 * @param {Plugin} plugin The one that extends.
 * @param {string} service
 * @param {object} points
 * @param {(problem: string) => never} fail
 */
function declaredPostKeys(plugin, service, points, fail) {
  const { frontMatter } = /** @type {Record<string, any>} */ (points);
  if (BUILT_INS.includes(plugin.name) || service !== 'posts' || typeof frontMatter?.add !== 'function') return points;
  /** @param {any} spec */
  const add = (spec) => {
    // First the checks of the blogs: a spec that they refuse says why.
    frontMatter.add(spec);
    if (!plugin.postKeys.includes(spec.key)) fail(`adds the post key "${spec.key}", which is not in its "postKeys"`);
  };
  return { ...points, frontMatter: { ...frontMatter, add } };
}

/**
 * The media member of one plugin: a surface is named as the plugin declares it,
 * and the core gets its id in the registry (section 8).
 *
 * @param {Plugin} plugin
 * @param {Record<string, any>} media What the caller of the host gives.
 * @param {(problem: string) => never} fail
 */
function declaredOnly(plugin, media, fail) {
  /** @param {unknown} surface */
  const idOf = (surface) => {
    if (typeof surface !== 'string' || !Object.hasOwn(plugin.surfaces, surface)) {
      fail(`renders the surface "${String(surface)}", which it did not declare`);
    }
    return surfaceId(plugin.name, /** @type {string} */ (surface));
  };
  const checked = { ...media };
  for (const name of ['forText', 'renderText']) {
    const call = media[name];
    if (typeof call !== 'function') continue;
    checked[name] = (/** @type {unknown} */ surface, /** @type {unknown[]} */ ...args) => call.call(media, idOf(surface), ...args);
  }
  return checked;
}

/**
 * For a result that is refused: an `async` function that rejects would else
 * end the process after the error about its result.
 *
 * @param {unknown} result
 */
export function ignoreRejection(result) {
  Promise.resolve(result).catch(() => {});
}

/**
 * @param {Plugin} plugin
 * @param {string} service
 * @returns {never}
 */
function missing(plugin, service) {
  throw new PluginError(`plugin "${plugin.name}" uses the service "${service}", which no enabled plugin provides`);
}

/**
 * The name of the cache folder of an instance. The sites of a build share one
 * cache, so the hash holds the site too. It also keeps apart ids that a file
 * system reads as one, such as `a` and `A`, or `a` and `a.` on Windows.
 *
 * @param {unknown} site The id of the site.
 * @param {string} plugin
 * @param {string} id
 */
export function cacheName(site, plugin, id) {
  const hash = createHash('sha256').update(JSON.stringify([site, plugin, id])).digest('hex').slice(0, 8);
  return `${plugin}~${id}~${hash}`;
}

/**
 * A frozen copy of the plain objects and lists of a value; other values are kept.
 *
 * @param {any} value
 * @returns {any}
 */
export function readOnly(value) {
  if (Array.isArray(value)) return Object.freeze(value.map(readOnly));
  if (!isPlain(value)) return value;
  return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, item]) => [key, readOnly(item)])));
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, any>}
 */
function isPlain(value) {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
