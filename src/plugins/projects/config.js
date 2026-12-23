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
 * The short form (one mapping) has `dir` and `latestPosts` only: its prefix is `urls.projects` and its title is the UI string.
 * An entry of the list form also has `id` and `prefix`, and `title` when the site gives one.
 *
 * @typedef {object} ProjectsConfig
 * @property {string} [id] Identifier of a section of the list form, unique within the site.
 * @property {string} dir Absolute path of the directory holding one folder per project.
 * @property {string} [prefix] URL prefix of a section of the list form, without slashes at either end; the `id` unless given.
 * @property {string} [title] Title of the index page and of the nav entry of a section of the list form; absent for the UI string.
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
  // An entry of the list form ends its path with `]`; the short form is the key itself.
  const listed = /** @type {string} */ (ctx.path).endsWith(']');
  rejectUnknownKeys(entry, listed ? ['id', 'dir', 'prefix', 'title', 'latestPosts'] : ['dir', 'latestPosts'], '', problems);
  if (listed) ctx.reportId();
  const id = listed && typeof entry.id === 'string' && entry.id.trim() !== '' ? entry.id.trim() : undefined;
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
  /** @type {string | undefined} */
  let sectionPrefix;
  /** @type {string | undefined} */
  let title;
  if (listed) {
    const rawPrefix = entry.prefix;
    if (rawPrefix === undefined || rawPrefix === null) {
      sectionPrefix = id;
    } else if (typeof rawPrefix !== 'string') {
      problems.add('prefix', 'must be a string');
    } else {
      const trimmed = rawPrefix.trim();
      const problem = checkUrlPath(trimmed, false);
      if (problem === undefined) sectionPrefix = trimmed;
      else problems.add('prefix', problem);
    }
    if (sectionPrefix !== undefined) {
      // Without the letter case: where the file system ignores it, the two would be one folder of the output.
      const first = ctx.earlier.find((/** @type {any} */ other) => other.options?.prefix?.toLowerCase() === sectionPrefix?.toLowerCase());
      if (first) problems.add('prefix', `duplicates ${first.path}.prefix`);
      const name = sectionPrefix.split('/')[0];
      if (RESERVED_OUTPUT_NAMES.includes(name)) {
        problems.add('prefix', `"${name}" is a name the build writes itself (${RESERVED_OUTPUT_NAMES.join(', ')}); choose another prefix`);
      }
    }
    title = readString(entry, 'title', '', problems);
  }
  if (typeof dir === 'string') {
    if (typeof paths.contentDir !== 'string' || !isInsideDir(paths.contentDir, dir)) {
      problems.add(
        'dir',
        'must be a folder inside contentDir: the links and images of a project page are resolved against the content directory, and a folder outside it cannot be reached',
      );
    }
    if (!listed) {
      // A value that is no valid address is reported by `configAll`, and counts as no name here.
      const prefix = site.urls.projects;
      const first = typeof prefix === 'string' && checkUrlPath(prefix, false) === undefined ? prefix.split('/')[0] : undefined;
      if (first !== undefined && RESERVED_OUTPUT_NAMES.includes(first)) {
        problems.add('urls.projects', `"${first}" is a name the build writes itself (${RESERVED_OUTPUT_NAMES.join(', ')}); choose another prefix`);
      }
    }
  }
  if (listed) {
    return /** @type {ProjectsConfig} */ ({ id, dir, prefix: sectionPrefix, ...(title === undefined ? {} : { title }), latestPosts });
  }
  return /** @type {ProjectsConfig} */ ({ dir, latestPosts });
}

/**
 * `urls.projects` and `urls.docs` are checked on every site, with or without a
 * `projects` section. The core keeps what the site wrote, so a value that is
 * no string reaches this check as it is.
 *
 * In the list form, `urls.projects` is not used: the core reports it when the site writes it, and each
 * section has its own prefix.
 *
 * @param {{ path: string }[]} entries
 * @param {any} ctx
 */
export function configAll(entries, ctx) {
  const listed = entries.some((entry) => entry.path !== '');
  for (const key of URL_KEYS) {
    if (listed && key === 'projects') continue;
    const value = ctx.site.urls[key];
    if (typeof value !== 'string') {
      ctx.problems.add(`urls.${key}`, 'must be a string');
      continue;
    }
    const problem = checkUrlPath(value, false);
    if (problem !== undefined) ctx.problems.add(`urls.${key}`, problem);
  }
}
