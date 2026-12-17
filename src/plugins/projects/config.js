/** The configuration of the projects plugin (specs/plugins.md, sections 4 and 14.2). */

import { resolve } from 'node:path';

import { RESERVED_OUTPUT_NAMES, checkUrlPath, isInsideDir, readString, rejectUnknownKeys } from '../api.js';

/** Number of devlog posts a project's page lists unless the site says otherwise. */
export const DEFAULT_PROJECT_LATEST_POSTS = 5;

/** The most posts `projects.latestPosts` may ask for. */
export const MAX_PROJECT_LATEST_POSTS = 50;

/** The subkeys of `urls` that the plugin owns, in the order of their problems. */
const URL_KEYS = ['projects', 'docs'];

/**
 * Where a site keeps its projects.
 *
 * @typedef {object} ProjectsConfig
 * @property {string} dir Absolute path of the directory holding one folder per project.
 * @property {number} latestPosts How many of its latest devlog posts a project's page lists, from 0 to 50; 0 leaves the list out.
 */

/**
 * The options of the projects section. The core has checked that the entry is
 * a mapping. After a problem, the core does not use the result, in which a
 * wrong value may be `undefined`.
 *
 * @param {Record<string, unknown>} entry
 * @param {any} ctx
 * @returns {ProjectsConfig}
 */
export function config(entry, ctx) {
  const { paths, problems, site } = ctx;
  rejectUnknownKeys(entry, ['dir', 'latestPosts'], '', problems);
  const dirValue = readString(entry, 'dir', '', problems, { required: true });
  const dir = dirValue === undefined ? undefined : resolve(paths.configDir, dirValue);
  let latestPosts = DEFAULT_PROJECT_LATEST_POSTS;
  const rawLatest = entry.latestPosts;
  if (rawLatest !== undefined && rawLatest !== null) {
    if (typeof rawLatest === 'number' && Number.isInteger(rawLatest) && rawLatest >= 0 && rawLatest <= MAX_PROJECT_LATEST_POSTS) {
      latestPosts = rawLatest;
    } else {
      problems.add('latestPosts', `must be a whole number from 0 to ${MAX_PROJECT_LATEST_POSTS}`);
    }
  }
  if (typeof dir === 'string') {
    if (typeof paths.contentDir !== 'string' || !isInsideDir(paths.contentDir, dir)) {
      problems.add(
        'dir',
        'must be a folder inside contentDir: the links and images of a project page are resolved against the content directory, and a folder outside it cannot be reached',
      );
    }
    // A value that is no valid address is reported by `configAll`, and counts as no name here.
    const prefix = site.urls.projects;
    const first = typeof prefix === 'string' && checkUrlPath(prefix, false) === undefined ? prefix.split('/')[0] : undefined;
    if (first !== undefined && RESERVED_OUTPUT_NAMES.includes(first)) {
      problems.add('urls.projects', `"${first}" is a name the build writes itself (${RESERVED_OUTPUT_NAMES.join(', ')}); choose another prefix`);
    }
  }
  return /** @type {ProjectsConfig} */ ({ dir, latestPosts });
}

/**
 * `urls.projects` and `urls.docs` are checked on every site, with or without a
 * `projects` section. The core keeps what the site wrote, so a value that is
 * no string reaches this check as it is.
 *
 * @param {unknown} _entries
 * @param {any} ctx
 */
export function configAll(_entries, ctx) {
  for (const key of URL_KEYS) {
    const value = ctx.site.urls[key];
    if (typeof value !== 'string') {
      ctx.problems.add(`urls.${key}`, 'must be a string');
      continue;
    }
    const problem = checkUrlPath(value, false);
    if (problem !== undefined) ctx.problems.add(`urls.${key}`, problem);
  }
}
