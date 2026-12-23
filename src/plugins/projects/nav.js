/**
 * What the projects add to the navigation (specs/plugins.md, section 9.2).
 */

import { prefixOf } from './sections.js';

/** The place of the entry among the others of the navigation, after the home page and before the blogs. */
const NAV_RANK = 20;

/**
 * The entry of the projects index.
 *
 * @param {unknown} _data
 * @param {any} ctx
 */
export function navEntries(_data, ctx) {
  // A section of the list form may have its own title; the short form has the UI string.
  const section = /** @type {import('./config.js').ProjectsConfig} */ (ctx.instance.options);
  const { title } = section;
  return [{ rank: NAV_RANK, ...(title === undefined ? { key: 'nav.projects' } : { label: title }), url: `/${prefixOf(ctx.site, section)}/` }];
}
