/**
 * The navigation of a site (specs/plugins.md, section 9.2).
 */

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
