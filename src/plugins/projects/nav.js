/**
 * What the projects add to the navigation (specs/plugins.md, section 9.2).
 */

/** The place of the entry among the others of the navigation, after the home page and before the blogs. */
const NAV_RANK = 20;

/**
 * The entry of the projects index.
 *
 * @param {unknown} _data
 * @param {any} ctx
 */
export function navEntries(_data, ctx) {
  return [{ rank: NAV_RANK, key: 'nav.projects', url: `/${ctx.site.urls.projects}/` }];
}
