/**
 * The phase `discover` of the projects (specs/plugins.md, section 14.2): the
 * address of the index, what `coffer dev` watches, and the post field
 * `projects`.
 */

import { relative, sep } from 'node:path';

import { PROJECTS_POST_FIELD } from './post-field.js';

/** @param {any} ctx @returns {string} The address of the index of the projects. */
export const indexUrlOf = (ctx) => `/${ctx.site.urls.projects}/`;

/** @param {any} ctx */
export function discover(ctx) {
  const { dir } = /** @type {import('./config.js').ProjectsConfig} */ (ctx.instance.options);
  // The address of the index is the projects', so that no other page takes it unnoticed.
  ctx.urls.claim(indexUrlOf(ctx), { source: relative(ctx.paths.configDir, dir).split(sep).join('/'), type: 'project-index' });
  ctx.dev.watch(dir);
  for (const posts of ctx.services.extend('posts')) posts.frontMatter.add(PROJECTS_POST_FIELD);
}
