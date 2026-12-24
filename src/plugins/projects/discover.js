/**
 * The phase `discover` of the projects (specs/plugins.md, section 14.2): the address of the index, what
 * `coffer dev` watches, and what the projects add to the page of a post.
 *
 * The post field `projects` is not added here: the posts have it whether or not this plugin runs (see
 * `core/post-projects.js`).
 */

import { relative, sep } from 'node:path';

import { inFileOf } from './claims.js';
import { prefixOf } from './sections.js';
import { stateOf, stateOfInstance } from './state.js';
import { viewsOf } from './views.js';

/** @param {any} ctx @returns {string} The address of the index of the section. */
export const indexUrlOf = (ctx) => `/${prefixOf(ctx.site, ctx.instance.options)}/`;

/** @param {any} ctx */
export function discover(ctx) {
  const { dir, id } = /** @type {import('./config.js').ProjectsConfig} */ (ctx.instance.options);
  // First: `coffer dev` must see the fix of whatever fails below.
  ctx.dev.watch(dir);
  // The address of the index is the projects', so that no other page takes it unnoticed.
  ctx.urls.claim(indexUrlOf(ctx), {
    source: relative(ctx.paths.configDir, dir).split(sep).join('/'),
    type: 'project-index',
    inFile: inFileOf('project-index', id),
  });
  stateOf(ctx).ctx = ctx;
  // The block at the end of a post, the badge near its title and the feeds of its projects. They are known once the
  // links are checked, which is before the first page of a post is written. A page takes a variable once, so the
  // first section adds the blocks of every section, in the order of the sections.
  if (ctx.instance !== ctx.instances[0]) return;
  for (const posts of ctx.services.extend('posts')) {
    posts.frontMatter.suggest('projects', () =>
      ctx.instances.flatMap((/** @type {object} */ instance) => (stateOfInstance(instance).loaded ?? []).map(({ slug, name }) => ({ value: slug, label: name }))),
    );
    posts.page.add((/** @type {{ url: string }} */ post) => {
      const made = ctx.instances.map((/** @type {object} */ instance) => viewsOf(stateOfInstance(instance).ctx).additionsOf(post.url));
      return {
        data: { projectBlocks: made.flatMap((/** @type {any} */ additions) => additions.data.projectBlocks) },
        feedLinks: made.flatMap((/** @type {any} */ additions) => additions.feedLinks),
      };
    });
  }
}
