/** The built-in plugins that every site loads (specs/plugins.md, section 2). */

import blogs from './blogs/index.js';
import cv from './cv/index.js';
import home from './home/index.js';
import projects from './projects/index.js';

/** @type {readonly import('./api.js').Plugin[]} */
export const BUILT_IN_PLUGINS = Object.freeze([blogs, projects, cv, home]);

/**
 * The plugins of a configuration: the built-in ones, then the given ones. A
 * given plugin of the name of a built-in one is refused as a second plugin of
 * that name.
 *
 * @param {readonly import('./api.js').Plugin[]} given
 */
export const withBuiltIns = (given) => Object.freeze([...BUILT_IN_PLUGINS, ...given]);

/**
 * The instances of a site. A site that was not loaded from a configuration has
 * no `instances`: its `blogs` are then those of `blogs`.
 *
 * @param {Record<string, any>} site The normalized site.
 * @returns {{ plugin: string, id: string, options: unknown }[]}
 */
export function instancesOf(site) {
  return site.instances ?? (site.blogs ?? []).map((/** @type {{ id: string }} */ blog) => ({ plugin: 'blogs', id: blog.id, options: blog }));
}
