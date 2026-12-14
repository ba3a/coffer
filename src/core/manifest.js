/**
 * The two files in which a built site describes itself (specs/plugins.md,
 * section 6.6): the build manifest and `build-info.json`.
 */

import { BUILD_INFO_FILE_NAME, createBuildInfo, renderBuildInfo } from '../build-info.js';
import { MANIFEST_FILE_NAME } from '../output-files.js';
import { writeOutput } from './output.js';

/** @typedef {import('../build.js').Manifest} Manifest */

/** @param {string} a @param {string} b */
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** @param {{ url: string }} a @param {{ url: string }} b */
const byUrl = (a, b) => compare(a.url, b.url);

/**
 * The top-level keys after the header, in the order of the file. `empty` makes
 * the value of a key that nothing sets; `sort` orders its entries, which
 * otherwise keep the order they were added in.
 *
 * @type {Record<string, { empty?: () => unknown, sort?: (a: any, b: any) => number }>}
 */
const KEYS = {
  buildInfo: {},
  pages: { empty: () => [], sort: byUrl },
  posts: { empty: () => [], sort: byUrl },
  tags: { empty: () => [], sort: byUrl },
  series: { empty: () => [], sort: byUrl },
  projects: { empty: () => [] },
  cv: { empty: () => null },
  redirects: { empty: () => [] },
  feeds: { empty: () => [], sort: byUrl },
  sitemap: { empty: () => [], sort: compare },
  videos: { empty: () => [], sort: (a, b) => compare(a.page, b.page) },
  videoFiles: { empty: () => [] },
  images: { empty: () => [] },
  files: { empty: () => [] },
};

/** The manifest keys that the core sets, or orders: no external plugin may take one. */
export const MANIFEST_KEYS = Object.freeze(['manifestVersion', 'generator', 'site', 'now', 'drafts', ...Object.keys(KEYS)]);

/** The keys of `build-info.json` that the core writes. */
export const BUILD_INFO_KEYS = Object.freeze(['builtAt', 'engineVersion', 'sources', 'nextScheduledAt', 'typographyRulesVersion']);

/**
 * The build manifest of one site.
 *
 * @param {Pick<Manifest, 'manifestVersion' | 'generator' | 'site' | 'now' | 'drafts'>} header
 */
export function createManifest(header) {
  /** @type {Map<string, unknown>} A key outside {@link KEYS} comes after them, in the order it was first set. */
  const values = new Map();

  /** @param {string} key */
  const isSet = (key) => values.has(key) || Object.hasOwn(header, key);

  return {
    /** @param {string} key @param {unknown} value */
    set(key, value) {
      if (isSet(key)) throw new Error(`the manifest key "${key}" is set twice`);
      values.set(key, value);
    },
    /** Adds one entry to a list key; `undefined` only makes the list. @param {string} key @param {unknown} entry */
    add(key, entry) {
      if (!isSet(key)) values.set(key, []);
      const list = values.get(key);
      if (!Array.isArray(list)) throw new Error(`the manifest key "${key}" is not a list`);
      if (entry !== undefined) list.push(entry);
    },
    /**
     * Writes the manifest at the root of the output.
     *
     * @param {string} outDir
     * @returns {Manifest} What the file holds.
     */
    write(outDir) {
      if (!values.has('buildInfo')) throw new Error('the manifest has no "buildInfo"');
      /** @type {Record<string, unknown>} */
      const manifest = { ...header };
      for (const [key, { empty, sort }] of Object.entries(KEYS)) {
        const value = values.has(key) ? values.get(key) : empty?.();
        manifest[key] = sort && Array.isArray(value) ? [...value].sort(sort) : value;
      }
      for (const [key, value] of values) if (!Object.hasOwn(KEYS, key)) manifest[key] = value;
      writeOutput(outDir, MANIFEST_FILE_NAME, `${JSON.stringify(manifest, null, 2)}\n`);
      return /** @type {Manifest} */ (/** @type {unknown} */ (manifest));
    },
  };
}

/**
 * What goes into the `build-info.json` of one site.
 *
 * @param {{ now: Date }} options `now` is the moment that decided which posts are published.
 */
export function createBuildInfoCollector({ now }) {
  /** @type {Map<string, import('../docs/sources.js').FetchedDocs>} */
  const docs = new Map();
  /** @type {Map<string, string>} */
  const landings = new Map();
  /** @type {{ draft: boolean, date: Date }[]} */
  const scheduled = [];
  /** The keys of external plugins. @type {Map<string, unknown>} */
  const values = new Map();

  return {
    /**
     * A documentation source the build used.
     *
     * @param {string} slug
     * @param {import('../docs/sources.js').FetchedDocs} fetched
     * @param {string} [landing] The landing file of the project.
     */
    source(slug, fetched, landing) {
      docs.set(slug, fetched);
      if (landing !== undefined) landings.set(slug, landing);
    },
    /** Every post of a blog, whatever its state: those that wait for their date count. @param {readonly { draft: boolean, date: Date }[]} posts */
    waiting(posts) {
      for (const { draft, date } of posts) scheduled.push({ draft, date });
    },
    /** A key of an external plugin. @param {string} key @param {unknown} value */
    set(key, value) {
      if (values.has(key)) throw new Error(`the build information key "${key}" is set twice`);
      values.set(key, value);
    },
    /** Adds one entry to a list key; `undefined` only makes the list. @param {string} key @param {unknown} entry */
    add(key, entry) {
      if (!values.has(key)) values.set(key, []);
      const list = values.get(key);
      if (!Array.isArray(list)) throw new Error(`the build information key "${key}" is not a list`);
      if (entry !== undefined) list.push(entry);
    },
    /** A moment after which the site must be built again. One that is not after `now` is already covered by this build. @param {Date} date */
    rebuildAt(date) {
      if (Number.isNaN(date.getTime())) throw new Error('rebuildAt: not a valid date');
      scheduled.push({ draft: false, date });
    },
    /**
     * Writes `build-info.json` at the root of the output.
     *
     * @param {string} outDir
     * @param {{ builtAt: Date, engineVersion: string }} build
     * @returns {import('../build-info.js').BuildInfo} What the file holds.
     */
    write(outDir, { builtAt, engineVersion }) {
      const info = { ...createBuildInfo({ builtAt, engineVersion, docs, landings, posts: scheduled, now }), ...Object.fromEntries(values) };
      writeOutput(outDir, BUILD_INFO_FILE_NAME, renderBuildInfo(info));
      return info;
    },
  };
}
