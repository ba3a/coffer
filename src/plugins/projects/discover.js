/**
 * The phase `discover` of the projects (specs/plugins.md, section 14.2): the address of the index, what
 * `coffer dev` watches, and what the projects add to the page of a post.
 *
 * The post field `projects` is not added here: the posts have it whether or not this plugin runs (see
 * `core/post-projects.js`).
 */

import { relative, sep } from 'node:path';

import { inFileOf } from './claims.js';
import { viewsOf } from './views.js';

/** @param {any} ctx @returns {string} The address of the index of the projects. */
export const indexUrlOf = (ctx) => `/${ctx.site.urls.projects}/`;

/** @param {any} ctx */
export function discover(ctx) {
  const { dir, id } = /** @type {import('./config.js').ProjectsConfig} */ (ctx.instance.options);
  // The address of the index is the projects', so that no other page takes it unnoticed.
  ctx.urls.claim(indexUrlOf(ctx), {
    source: relative(ctx.paths.configDir, dir).split(sep).join('/'),
    type: 'project-index',
    inFile: inFileOf('project-index', id),
  });
  ctx.dev.watch(dir);
  // The block at the end of a post, the badge near its title and the feeds of its projects. They are known once the
  // links are checked, which is before the first page of a post is written.
  for (const posts of ctx.services.extend('posts')) posts.page.add((/** @type {{ url: string }} */ post) => viewsOf(ctx).additionsOf(post.url));
}
