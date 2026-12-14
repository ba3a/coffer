/** The configuration of one blog, and the rules of all of them (specs/plugins.md, section 4). */

import { resolve } from 'node:path';

import {
  canonicalLang,
  checkUrlPath,
  isMapping,
  readFlag,
  readString,
  readTypographyInput,
  rejectUnknownKeys,
  resolveTypography,
} from '../api.js';

/** @typedef {import('../../core/config-helpers.js').ProblemSink} ProblemSink */

/**
 * One blog of a site.
 *
 * @typedef {object} BlogConfig
 * @property {string} id Identifier, unique within the site.
 * @property {string} dir Absolute path of the directory holding the posts.
 * @property {string} prefix URL prefix without slashes at either end; the empty string for a blog at the site root.
 * @property {string} title Display title of the blog.
 * @property {string} [newPostTemplate] Absolute path of the Markdown file whose text `coffer new` puts below the front matter of a new post; absent when the blog has none.
 * @property {true} [shareSummary] Present when every post of the blog gets a copy-friendly share summary: a `share.txt` file and a collapsed block at the end of the post. Absent when the blog has none.
 * @property {true} [shareHashtags] Present when the share summary ends with hashtags made from the tags of the post. Absent when it does not.
 * @property {BlogIndexConfig} index What the index page of the blog lists.
 * @property {string} lang Canonical BCP 47 language tag of the blog's content: its own `lang`, else the site's.
 * @property {import('../../typography/settings.js').TypographyInput} typography The `typography` settings of the blog as written; empty when the blog has none.
 * @property {import('../../typography/settings.js').TypographySettings} resolvedTypography The settings of the blog with the site's and the defaults applied.
 */

/**
 * What the index page of a blog lists.
 *
 * @typedef {object} BlogIndexConfig
 * @property {'summary' | 'full'} type `summary` lists a card per post, `full` lists whole posts.
 * @property {number | null} pageSize Posts per page of a `full` index; `null` for a single page. Always `null` for `summary`. Feeds are never paginated.
 */

/**
 * Reads the `index` setting of a blog: `summary`, `full`, or a mapping with
 * `type` and an optional `pageSize`.
 *
 * @param {Record<string, unknown>} entry The blog entry.
 * @param {string | undefined} id Id of the blog, for messages.
 * @param {ProblemSink} problems
 * @returns {BlogIndexConfig}
 */
function readBlogIndex(entry, id, problems) {
  /** @type {BlogIndexConfig} */
  const fallback = { type: 'summary', pageSize: null };
  const raw = entry.index;
  if (raw === undefined || raw === null) return fallback;
  const blog = id === undefined ? 'the blog' : `blog "${id}"`;
  /** @type {unknown} */
  let type = raw;
  /** @type {unknown} */
  let pageSize;
  if (isMapping(raw)) {
    for (const key of Object.keys(raw)) {
      if (key !== 'type' && key !== 'pageSize') {
        problems.add(`index.${key}`, `unknown key (expected one of: type, pageSize) (${blog})`);
      }
    }
    type = raw.type;
    pageSize = raw.pageSize;
  }
  if (type !== 'summary' && type !== 'full') {
    problems.add(
      isMapping(raw) ? 'index.type' : 'index',
      `must be "summary" or "full"${isMapping(raw) ? '' : ', or a mapping with "type" and "pageSize"'} (${blog})`,
    );
    return fallback;
  }
  if (pageSize === undefined || pageSize === null) return { type, pageSize: null };
  if (type === 'summary') {
    problems.add('index.pageSize', `only has an effect with type full (${blog})`);
    return fallback;
  }
  if (typeof pageSize !== 'number' || !Number.isInteger(pageSize) || pageSize < 1) {
    problems.add('index.pageSize', `must be a positive whole number (${blog})`);
    return fallback;
  }
  return { type, pageSize };
}

/**
 * The options of one blog. The core has checked that the entry is a mapping,
 * and checks its `id`. After a problem, the core does not use the result, in
 * which a wrong value may be `undefined`.
 *
 * The prefixes are compared here and not in `configAll`, so that the problem is
 * listed with those of its blog.
 *
 * @param {Record<string, unknown>} entry
 * @param {any} ctx
 * @returns {BlogConfig}
 */
export function config(entry, ctx) {
  const { site, paths, problems } = ctx;
  rejectUnknownKeys(entry, ['id', 'dir', 'prefix', 'title', 'newPostTemplate', 'shareSummary', 'shareHashtags', 'index', 'lang', 'typography'], '', problems);
  ctx.reportId();
  const id = typeof entry.id === 'string' && entry.id.trim() !== '' ? entry.id.trim() : undefined;
  const dirValue = readString(entry, 'dir', '', problems, { fallback: id });
  const dir = dirValue === undefined ? undefined : resolve(paths.configDir, dirValue);

  /** @type {string | undefined} */
  let prefix;
  const rawPrefix = entry.prefix;
  if (rawPrefix === undefined || rawPrefix === null) {
    prefix = id;
  } else if (typeof rawPrefix !== 'string') {
    problems.add('prefix', 'must be a string');
  } else {
    const trimmed = rawPrefix.trim();
    const problem = checkUrlPath(trimmed, true);
    if (problem === undefined) prefix = trimmed;
    else problems.add('prefix', problem);
  }
  if (prefix !== undefined) {
    const first = ctx.earlier.find((/** @type {any} */ other) => other.options.prefix === prefix);
    if (first) problems.add('prefix', `duplicates ${first.path}.prefix`);
  }
  const title = readString(entry, 'title', '', problems, { fallback: site.title });
  const templateValue = readString(entry, 'newPostTemplate', '', problems);
  const shareSummary = readFlag(entry, 'shareSummary', '', problems);
  const shareHashtags = readFlag(entry, 'shareHashtags', '', problems);
  if (shareHashtags && !shareSummary) {
    problems.add('shareHashtags', 'only has an effect together with "shareSummary: true"');
  }
  const index = readBlogIndex(entry, id, problems);
  const langText = readString(entry, 'lang', '', problems);
  let lang = site.lang;
  if (langText !== undefined) {
    lang = canonicalLang(langText);
    if (lang === undefined) problems.add('lang', 'must be a valid language tag such as "en" or "ru"');
  }
  const typography = readTypographyInput(entry.typography, 'typography', (key, message) => problems.add(key, message));
  const blog = {
    id: /** @type {string} */ (id),
    dir: /** @type {string} */ (dir),
    prefix: /** @type {string} */ (prefix),
    title: /** @type {string} */ (title),
    ...(templateValue === undefined ? {} : { newPostTemplate: resolve(paths.configDir, templateValue) }),
    ...(shareSummary ? { shareSummary: /** @type {const} */ (true) } : {}),
    ...(shareHashtags ? { shareHashtags: /** @type {const} */ (true) } : {}),
    index,
    lang,
    typography,
  };
  return { ...blog, resolvedTypography: resolveTypography(site, { lang, typography }) };
}

/**
 * The tag pages and the series pages of a blog need addresses of their own.
 * The rule holds for the values of `urls`, also on a site without a blog.
 *
 * @param {unknown} _entries
 * @param {any} ctx
 */
export function configAll(_entries, ctx) {
  const { urls } = ctx.site;
  if (urls.tags !== urls.series) return;
  const site = ctx.path.slice(0, -'.blogs'.length);
  ctx.problems.add('urls.series', `must differ from ${site}.urls.tags`);
}
