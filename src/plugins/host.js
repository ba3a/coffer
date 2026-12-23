/**
 * The plugin host (specs/plugins.md, sections 4, 6.1 and 7): makes the
 * instances of one site, orders them and runs their phases.
 */

import { BUILT_INS, ID_PROBLEM, ID_RE } from '../core/ids.js';
import { PluginError } from './api.js';
import { createContexts, ignoreRejection } from './context.js';

/** @typedef {import('./api.js').Plugin} Plugin */

/** The phases that the host runs, in order. `config` comes before them. */
export const PHASES = Object.freeze(/** @type {const} */ (['discover', 'prepare', 'pages', 'finish']));

/** @typedef {typeof PHASES[number]} Phase */

export { BUILT_INS };

/**
 * @typedef {object} Instance One configured use of a plugin on one site.
 * @property {string} plugin
 * @property {string} id
 * @property {unknown} options The value of the instance in the site mapping; `undefined` without one.
 */

/**
 * Makes the instances of a site and returns what runs them.
 *
 * @param {readonly Plugin[]} plugins The loaded plugins; external ones in the order of `plugins`.
 * @param {Record<string, unknown>} site The mapping of the site. A trigger function gets it, and a
 *   plugin that its `disable` names does not run.
 * @param {{ path: string, context?: import('./context.js').ContextSources, instances?: readonly Instance[], collecting?: readonly string[] }} options
 *   `path` is the key path of the site, such as `sites[0]`; `context` is what the contexts of the hooks are
 *   made from; `instances`, when given, are those that the configuration made, in place of the triggers.
 *   The errors that the plugins named in `collecting` report do not fail a phase: the caller fails the
 *   build with them at its end.
 * @throws {PluginError} For a value that makes no instance, for a cycle and for a
 *   required service that no plugin provides.
 */
export function createHost(plugins, site, { path, context = {}, instances: configured, collecting }) {
  checkOwners(plugins);
  const disabled = disabledNames(site, path);
  for (const { plugin } of configured ?? []) {
    if (!plugins.some((loaded) => loaded.name === plugin)) throw new PluginError(`createHost: an instance of "${plugin}", which is not loaded`);
  }
  // Each host has instance objects of its own, also for those of the configuration: a plugin keys its state by
  // `ctx.instance`, and one configuration is built more than once.
  /** @param {Plugin} plugin */
  const made = (plugin) =>
    configured
      ? Object.freeze(configured.filter((instance) => instance.plugin === plugin.name).map((instance) => Object.freeze({ ...instance })))
      : instancesOf(plugin, site, path);
  const enabled = plugins
    .filter((plugin) => !disabled.includes(plugin.name))
    .map((plugin) => ({ plugin, instances: made(plugin) }))
    .filter(({ instances }) => instances.length > 0)
    // A stable sort: external plugins keep the order they were given in.
    .sort((a, b) => rank(a.plugin) - rank(b.plugin));

  const { order, discoverOrder } = orderPlugins(enabled.map(({ plugin }) => plugin));
  const byName = new Map(enabled.map((entry) => [entry.plugin.name, entry]));
  /** @param {string[]} names */
  const runsOf = (names) =>
    names.flatMap((name) => {
      const { plugin, instances } = /** @type {typeof enabled[number]} */ (byName.get(name));
      return instances.map((instance) => ({ plugin, instance, instances }));
    });
  const runs = runsOf(order);
  const discoverRuns = runsOf(discoverOrder);
  // Posts may keep the keys of a plugin that is switched off.
  const unusedPostKeys = plugins.filter((plugin) => disabled.includes(plugin.name)).flatMap((plugin) => plugin.postKeys);
  const contexts = createContexts(runs, { ...context, unusedPostKeys }, collecting);

  let finished = 0;
  /** @type {Phase | undefined} */
  let unfinished;

  /** @param {Phase} phase */
  const mayRun = (phase) => {
    const next = PHASES[finished];
    if (unfinished === undefined && phase === next) return;
    let reason = next === undefined ? 'every phase has run' : `the next phase is "${next}"`;
    if (unfinished !== undefined) reason = `the phase "${unfinished}" has not finished`;
    throw new PluginError(`the phase "${phase}" cannot run now; ${reason}`);
  };

  return {
    /** Every instance, in the order of the phases after `discover`. */
    instances: Object.freeze(runs.map(({ instance }) => instance)),

    /**
     * The services of one name that the instances provided, for the core steps between the hooks. Empty before `prepare` ran.
     *
     * @param {string} name
     * @returns {readonly any[]}
     */
    services: (name) => contexts.provided(name),

    /**
     * The HTML of a slot (section 9.2): what each instance gives for it, in the
     * order of the instances; nothing without a filler.
     *
     * @param {string} name
     * @param {unknown} data
     * @returns {string}
     */
    slot(name, data) {
      return runs
        .map(({ plugin, instance }) => {
          if (!Object.hasOwn(plugin.slots, name)) return '';
          const html = /** @type {unknown} */ (plugin.slots[name](data, contexts.contextOf(instance)));
          if (typeof html !== 'string') {
            ignoreRejection(html);
            throw new PluginError(`plugin "${plugin.name}": the slot "${name}" must give a string`);
          }
          return html;
        })
        .join('');
    },

    /**
     * Runs one phase for every instance. A phase that fails, also by an error
     * that a hook reports, stays unfinished, so that no later phase can run.
     *
     * @param {Phase} phase The next one of `PHASES`.
     * @param {() => void} [after] A step of the core that runs after the hooks and before an error
     *   that a hook reported fails the phase.
     */
    async runPhase(phase, after) {
      const open = beginPhase(phase);
      await open.run();
      open.end(after);
    },

    /**
     * Starts one phase, for a caller that has steps of its own between the hooks.
     *
     * @param {Phase} phase The next one of `PHASES`.
     * @returns `run` runs the hooks that have not run, or only those of the plugins it is given;
     *   `end` ends the phase, and its `after` is that of `runPhase`.
     */
    beginPhase,
  };

  /** @param {Phase} phase */
  function beginPhase(phase) {
    mayRun(phase);
    unfinished = phase;
    contexts.start(phase);
    let waiting = [...(phase === 'discover' ? discoverRuns : runs)];
    return {
      /**
       * @param {readonly string[]} [names]
       * @param {(error: unknown) => void} [onError] Gets what a hook throws, and the other hooks run too.
       */
      async run(names, onError) {
        const now = waiting.filter((run) => names === undefined || names.includes(run.plugin.name));
        waiting = waiting.filter((run) => !now.includes(run));
        for (const run of now) {
          contexts.enter(run);
          try {
            await run.plugin[phase]?.(contexts.contextOf(run.instance));
          } catch (error) {
            if (onError === undefined) throw error;
            onError(error);
          }
          contexts.leave(run);
        }
      },
      /** @param {() => void} [after] */
      end(after) {
        if (waiting.length > 0) throw new PluginError(`createHost: the phase "${phase}" ends before every hook has run`);
        contexts.end(after);
        unfinished = undefined;
        finished += 1;
      },
    };
  }
}

/**
 * @param {Record<string, unknown>} site
 * @param {string} path
 * @returns {string[]}
 */
function disabledNames(site, path) {
  const list = Object.hasOwn(site, 'disable') ? (site.disable ?? []) : [];
  if (!Array.isArray(list) || !Array.from(list).every((name) => typeof name === 'string')) {
    throw new PluginError(`${path}.disable: must be a list of names of plugins`);
  }
  return list.map((name) => name.trim());
}

/** @param {Plugin} plugin */
function rank(plugin) {
  const index = BUILT_INS.indexOf(plugin.name);
  return index === -1 ? BUILT_INS.length : index;
}

/**
 * The site key that triggers a plugin and holds its instances. An external
 * plugin without `keys` owns the key equal to its name.
 *
 * @param {Plugin} plugin
 * @returns {string | undefined}
 */
export function keyOf(plugin) {
  return plugin.keys[0] ?? (BUILT_INS.includes(plugin.name) ? undefined : plugin.name);
}

/**
 * @param {readonly Plugin[]} plugins
 * @throws {PluginError} For two plugins with one name or key.
 */
export function checkOwners(plugins) {
  const names = new Set();
  /** @type {Map<string, string>} */
  const owners = new Map();
  for (const plugin of plugins) {
    if (names.has(plugin.name)) throw new PluginError(`two plugins are named "${plugin.name}"`);
    names.add(plugin.name);
    // The values of further keys would be read by nothing.
    if (plugin.keys.length > 1) {
      throw new PluginError(`plugin "${plugin.name}": "keys" may hold one key only, the key of its instances`);
    }
    const key = keyOf(plugin);
    if (key === undefined) continue;
    const owner = owners.get(key);
    if (owner !== undefined) throw new PluginError(`the plugins "${owner}" and "${plugin.name}" both own the site key "${key}"`);
    owners.set(key, plugin.name);
  }
}

/**
 * The instances of one plugin on a site; a problem stops at once.
 *
 * @param {Plugin} plugin
 * @param {Record<string, unknown>} site
 * @param {string} path
 * @returns {readonly Instance[]}
 */
function instancesOf(plugin, site, path) {
  const fail = (/** @type {string} */ at, /** @type {string} */ problem) => {
    throw new PluginError(`${at}: ${problem}`);
  };
  return Object.freeze(Array.from(entriesOf(plugin, site, path, fail), ({ id, value, at, idProblem }) => {
    if (idProblem !== undefined) fail(`${path}.${keyOf(plugin)}${at}.id`, idProblem);
    return Object.freeze({ plugin: plugin.name, id, options: value });
  }));
}

/**
 * What makes the instances of one plugin on a site (sections 4.1 and 4.3);
 * nothing when its trigger is not met.
 *
 * @param {Plugin} plugin
 * @param {Record<string, unknown>} site
 * @param {string} path
 * @param {(at: string, problem: string) => void} fail Gets each problem with its key path. When it
 *   returns, the other entries are read too; an entry that is no mapping is left out.
 * @param {{ configDir: string, contentDir: string }} [paths] The folders of the site, for a trigger function that
 *   looks for a file; without them, such a function is asked without folders.
 * @returns {Generator<{ id: string, value: unknown, at: string, idProblem?: string }, void, void>} `at` is the path of
 *   the entry below the key. `idProblem` is what is wrong with its `id`; the caller reports it, at the place it chooses.
 *   The other problems are reported as the entries are taken.
 * @throws {PluginError} For a `trigger` that does not return a boolean.
 */
export function* entriesOf(plugin, site, path, fail, paths) {
  const key = keyOf(plugin);
  // Own keys only: a plugin may be named like a member of every object.
  // A key with no value is `null` in YAML, and counts as absent, as in `src/config.js`.
  const value = key !== undefined && Object.hasOwn(site, key) ? (site[key] ?? undefined) : undefined;
  let triggered = plugin.trigger === 'always' || value !== undefined;
  if (typeof plugin.trigger === 'function') {
    triggered = /** @type {boolean} */ (plugin.trigger(site, paths === undefined ? undefined : Object.freeze({ ...paths })));
    if (typeof triggered !== 'boolean') {
      ignoreRejection(triggered);
      throw new PluginError(`plugin "${plugin.name}": "trigger" must return true or false`);
    }
  }
  if (!triggered) return;

  const here = `${path}.${key}`;
  if (plugin.instances === 'one') {
    if (value !== undefined && !isMapping(value)) {
      fail(here, 'must be a mapping');
      return;
    }
    yield { id: plugin.name, value, at: '' };
    return;
  }
  if (value === undefined) return;
  if (plugin.shortForm && isMapping(value)) {
    yield { id: plugin.name, value, at: '' };
    return;
  }
  if (!Array.isArray(value)) {
    fail(here, plugin.shortForm ? 'must be a mapping or a list' : 'must be a list');
    return;
  }

  /** @type {Map<string, number>} */
  const ids = new Map();
  for (const [index, entry] of Array.from(value).entries()) {
    const at = `[${index}]`;
    if (!isMapping(entry)) {
      fail(`${here}${at}`, 'must be a mapping');
      continue;
    }
    const given = entry.id;
    const id = typeof given === 'string' ? given.trim() : '';
    /** @type {string | undefined} */
    let idProblem;
    if (given === undefined || given === null) idProblem = 'is required';
    else if (id === '') idProblem = 'must be a non-empty string';
    else if (!ID_RE.test(id)) idProblem = ID_PROBLEM;
    else if (ids.has(id)) idProblem = `duplicates ${here}[${ids.get(id)}].id`;
    else ids.set(id, index);
    yield { id, value: entry, at, ...(idProblem === undefined ? {} : { idProblem }) };
  }
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isMapping(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The order of the phases (section 7.2), and the order of `discover`, where the
 * plugins of `extendedBy` come before their provider (section 7.3).
 *
 * @param {Plugin[]} plugins In the default order.
 */
function orderPlugins(plugins) {
  const names = plugins.map((plugin) => plugin.name);
  /** The names that must run before each plugin. @type {Map<string, Set<string>>} */
  const before = new Map(names.map((name) => [name, new Set()]));
  for (const user of plugins) {
    for (const { name: service } of user.uses) {
      for (const provider of plugins) {
        if (provider !== user && provider.provides.includes(service)) before.get(user.name)?.add(provider.name);
      }
    }
  }
  const order = sort(names, before, '');

  const discoverBefore = new Map([...before].map(([name, others]) => [name, new Set(others)]));
  const extensions = plugins.flatMap((provider) => {
    const extenders =
      provider.extendedBy === '*'
        ? names.filter((name) => before.get(name)?.has(provider.name))
        : provider.extendedBy.filter((name) => before.has(name));
    return extenders.map((extender) => ({ provider: provider.name, extender }));
  });
  // Every edge is removed before one is added, so that a provider cannot remove
  // the edge of another: two that extend each other stay a cycle.
  for (const { provider, extender } of extensions) discoverBefore.get(extender)?.delete(provider);
  for (const { provider, extender } of extensions) discoverBefore.get(provider)?.add(extender);
  return { order, discoverOrder: sort(names, discoverBefore, ' in "discover" (see "extendedBy")') };
}

/**
 * Takes, again and again, the first name whose predecessors have all been taken.
 *
 * @param {string[]} names
 * @param {Map<string, Set<string>>} before
 * @param {string} where Where a cycle is, for its message.
 * @returns {string[]}
 */
function sort(names, before, where) {
  /** @type {Set<string>} */
  const taken = new Set();
  /** @param {string} name */
  const waitsFor = (name) => [...(before.get(name) ?? [])].filter((other) => !taken.has(other));
  while (taken.size < names.length) {
    const next = names.find((name) => !taken.has(name) && waitsFor(name).length === 0);
    if (next !== undefined) {
      taken.add(next);
      continue;
    }
    // Every name left waits for another one, so a walk back must meet itself.
    const walk = [/** @type {string} */ (names.find((name) => !taken.has(name)))];
    let previous = waitsFor(walk[0])[0];
    while (!walk.includes(previous)) {
      walk.push(previous);
      previous = waitsFor(previous)[0];
    }
    // In running order, starting at the plugin that comes first by default.
    const cycle = walk.slice(walk.indexOf(previous)).reverse();
    const start = cycle.indexOf(/** @type {string} */ (names.find((name) => cycle.includes(name))));
    const path = [...cycle.slice(start), ...cycle.slice(0, start), cycle[start]];
    throw new PluginError(`plugins in a cycle${where}, so none of them can run first: ${path.join(' -> ')}`);
  }
  return [...taken];
}
