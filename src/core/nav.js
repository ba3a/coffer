/**
 * The navigation of a site (specs/plugins.md, section 9.2).
 */

import { PluginError } from '../plugins/api.js';
import { BUILT_INS } from './ids.js';

/** The ranks of the entries of the built-in features. */
export const NAV_RANK = Object.freeze({ home: 0, projects: 20, blog: 30, cv: 40, search: 60 });

/**
 * @typedef {{ url: string, key?: string, label?: string }} NavEntry `key` is a UI string key, `label` a text.
 */

export function createNav() {
  /** @type {{ rank: number, entry: NavEntry }[]} */
  const items = [];
  return {
    /** @param {number} rank @param {NavEntry} entry */
    add(rank, entry) {
      items.push({ rank, entry });
    },
    /** By rank, then in the order of registration. */
    entries: () => [...items].sort((a, b) => a.rank - b.rank).map((item) => item.entry),
  };
}

/**
 * What the plugins give for one of the lists that every page holds: what their
 * filler of the slot returns for each instance, in the order of the instances.
 * So far only built-in plugins fill such a slot.
 *
 * @param {object} options
 * @param {readonly import('../plugins/api.js').Plugin[]} options.plugins
 * @param {readonly import('../plugins/host.js').Instance[]} options.instances
 * @param {string} options.slot
 * @param {(key: string, values?: Record<string, unknown>) => string} options.t
 * @param {Record<string, unknown>} options.site The core settings of the site, as `ctx.site` of a hook has them.
 * @returns {{ instance: import('../plugins/host.js').Instance, entry: any }[]}
 */
export function fillList({ plugins, instances, slot, t, site }) {
  return instances.flatMap((instance) => {
    const plugin = plugins.find((candidate) => candidate.name === instance.plugin);
    if (!plugin || !Object.hasOwn(plugin.slots, slot)) return [];
    if (!BUILT_INS.includes(plugin.name)) throw new PluginError(`plugin "${plugin.name}": the slot "${slot}" cannot be filled yet`);
    const same = instances.filter((other) => other.plugin === plugin.name);
    const entries = /** @type {any[]} */ (plugin.slots[slot](undefined, { instance, instances: same, t, site }));
    return entries.map((entry) => ({ instance, entry }));
  });
}
