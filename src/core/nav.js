/**
 * The navigation of a site (specs/plugins.md, section 9.2).
 */

import { PluginError } from '../plugins/api.js';
import { BUILT_INS } from './ids.js';

/** The ranks of the entries of the built-in features. */
export const NAV_RANK = Object.freeze({ home: 0, blog: 30, cv: 40, search: 60 });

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
 * The slots whose fillers give a list of entries, not HTML, with the fields of an entry. Every entry goes to the head
 * or the header of every page.
 *
 * @type {Readonly<Record<string, { fields: readonly string[], shape: string, fits: (entry: Record<string, any>) => boolean }>>}
 */
const LIST_SLOTS = Object.freeze({
  nav: {
    fields: ['rank', 'url', 'key', 'label'],
    shape: '{ rank, url } and one of "key" and "label"',
    fits: ({ rank, url, key, label }) => Number.isFinite(rank) && isText(url) && (key === undefined) !== (label === undefined) && isText(key ?? label),
  },
  'core.feeds': {
    fields: ['url', 'title'],
    shape: '{ url, title }',
    fits: ({ url, title }) => isText(url) && isText(title),
  },
});

/** @param {unknown} value */
const isText = (value) => typeof value === 'string' && value !== '';

/**
 * What the plugins give for one of the lists that every page holds: what their
 * filler of the slot returns for each instance, in the order of the instances.
 * A filler runs before `discover`, so it has the settings of its instance only.
 * The entries of a built-in plugin are not checked: their texts may be UI strings
 * that a theme left empty.
 *
 * @param {object} options
 * @param {readonly import('../plugins/api.js').Plugin[]} options.plugins
 * @param {readonly import('../plugins/host.js').Instance[]} options.instances
 * @param {'nav' | 'core.feeds'} options.slot
 * @param {(key: string, values?: Record<string, unknown>) => string} options.t
 * @param {Record<string, unknown>} options.site The core settings of the site, as `ctx.site` of a hook has them.
 * @returns {{ instance: import('../plugins/host.js').Instance, entry: any }[]}
 * @throws {PluginError} For a filler of an external plugin that does not give a list of entries.
 */
export function fillList({ plugins, instances, slot, t, site }) {
  const { fields, shape, fits } = LIST_SLOTS[slot];
  return instances.flatMap((instance) => {
    const plugin = plugins.find((candidate) => candidate.name === instance.plugin);
    if (!plugin || !Object.hasOwn(plugin.slots, slot)) return [];
    const same = instances.filter((other) => other.plugin === plugin.name);
    const entries = /** @type {unknown} */ (plugin.slots[slot](undefined, { instance, instances: same, t, site }));
    if (BUILT_INS.includes(plugin.name)) return /** @type {any[]} */ (entries).map((entry) => ({ instance, entry }));
    const wrong = () => new PluginError(`plugin "${plugin.name}": the slot "${slot}" must give a list of ${shape}`);
    if (!Array.isArray(entries)) {
      // An `async` filler that rejects would else end the process after this error.
      Promise.resolve(entries).catch(() => {});
      throw wrong();
    }
    return entries.map((entry) => {
      // An unknown field would be dropped without a word.
      if (typeof entry !== 'object' || entry === null || Object.keys(entry).some((key) => !fields.includes(key)) || !fits(entry)) throw wrong();
      return { instance, entry };
    });
  });
}
