/**
 * Claims of the URLs of a site (specs/plugins.md, section 6.3). Every address
 * has one writer: a page claim names one URL, a prefix claim owns everything
 * below an address.
 */

import { FEED_FILE_NAME } from '../feeds.js';
import { BuildError } from './errors.js';

/** Site-relative URL of the page that hosts serve for an unknown address. */
export const NOT_FOUND_URL = '/404.html';

/** Names at the root of a site that the build writes itself. No page or prefix may take one. */
export const RESERVED_OUTPUT_NAMES = Object.freeze([
  'assets',
  'img',
  'cards',
  'pagefind',
  '404.html',
  '_redirects',
  'robots.txt',
  'sitemap.xml',
  'feed.xml',
  'build-info.json',
]);

const DEFAULT_MESSAGE = '{source}: the address {url} is also written by {otherSource} ({otherPlugin}); change one of them';

/**
 * @typedef {object} Owner One instance of a plugin, or the core.
 * @property {string} plugin
 * @property {string} id
 */

/**
 * @typedef {object} PrefixClaimOptions
 * @property {string} source The file that decides the URL, relative to the configuration file. Collision errors name it.
 * @property {string} [message] The error of a collision that this claim causes, with `{url}`, `{source}`, `{otherSource}`, `{otherPlugin}` and `{otherId}`.
 */

/**
 * @typedef {PrefixClaimOptions & { type: string, strength?: 'strong' | 'fallback', warning?: string, inReserved?: boolean, inPrefix?: boolean }} ClaimOptions
 * `type` is the page type of the manifest. A `fallback` claim yields to a strong one on the same URL, and `warning` is then reported.
 * `inReserved` allows an address below a name that the build writes itself, where the configuration accepts a blog.
 * `inPrefix` allows an address below the prefix of another instance of the same plugin; a page at the very address still collides.
 */

/** @typedef {PrefixClaimOptions & Partial<ClaimOptions> & { owner: string, plugin: string }} Claim */

/**
 * @typedef {object} UrlClaimer The claims of one owner.
 * @property {(url: string, options: ClaimOptions) => void} claim
 * @property {(prefix: string, options: PrefixClaimOptions) => void} claimPrefix `prefix` ends in a slash.
 * @property {(url: string) => boolean} holds Whether this owner writes the URL.
 */

/**
 * The URL claims of one site.
 *
 * @param {{ warn: (message: string) => void }} options
 */
export function createUrlClaims({ warn }) {
  /** @type {Map<string, Claim>} */
  const pages = new Map();
  /** @type {Map<string, Claim>} */
  const prefixes = new Map();
  const CORE = 'core/core';

  /**
   * @param {Claim} claim The claim that came second.
   * @param {Pick<Claim, 'source' | 'plugin'>} other
   * @param {string} url
   * @returns {never}
   */
  const fail = (claim, other, url) => {
    throw new BuildError(fill(claim.message ?? DEFAULT_MESSAGE, claim, other, url));
  };

  /**
   * The text of a message or a warning, with what it names.
   *
   * @param {string} template
   * @param {Pick<Claim, 'source'>} claim
   * @param {Pick<Claim, 'source' | 'plugin'> & { owner?: string }} other
   * @param {string} url
   */
  const fill = (template, claim, other, url) => {
    /** @type {Record<string, string>} */
    const values = {
      source: claim.source,
      url,
      otherSource: other.source,
      otherPlugin: other.plugin,
      // The id of the instance: what follows "{plugin}/" in its owner.
      otherId: other.owner === undefined ? '' : other.owner.slice(other.plugin.length + 1),
    };
    return template.replace(/\{(source|url|otherSource|otherPlugin|otherId)\}/g, (_, name) => values[name]);
  };

  /** @param {Claim} claim @param {string} url */
  const checkReserved = (claim, url) => {
    // "/feed.xml" itself is the feed of a blog at the root of the site.
    if (claim.owner === CORE || url === `/${FEED_FILE_NAME}`) return;
    if (RESERVED_OUTPUT_NAMES.includes(url.split('/')[1])) fail(claim, { source: 'coffer', plugin: 'core' }, url);
  };

  /** The claim of the longest prefix that holds the URL. @param {string} url */
  const prefixOf = (url) => {
    /** @type {[string, Claim] | undefined} */
    let found;
    for (const entry of prefixes) {
      if (url.startsWith(entry[0]) && entry[0].length > (found?.[0].length ?? 0)) found = entry;
    }
    return found;
  };

  /**
   * @param {Owner} owner
   * @returns {UrlClaimer}
   */
  const forOwner = ({ plugin, id }) => {
    const owner = `${plugin}/${id}`;
    return {
      claim(url, options) {
        /** @type {Claim} */
        const claim = { ...options, owner, plugin };
        if (claim.inReserved !== true) checkReserved(claim, url);
        const holder = prefixOf(url)?.[1];
        const nested = claim.inPrefix === true && holder?.plugin === plugin;
        if (holder && holder.owner !== owner && !nested) fail(claim, holder, url);
        const existing = pages.get(url);
        if (existing) {
          const yields = claim.strength === 'fallback';
          if (yields === (existing.strength === 'fallback')) fail(claim, existing, url);
          const fallback = yields ? claim : existing;
          if (fallback.warning !== undefined) {
            warn(fill(fallback.warning, fallback, yields ? existing : claim, url));
          }
          if (yields) return;
        }
        pages.set(url, claim);
      },
      claimPrefix(prefix, options) {
        /** @type {Claim} */
        const claim = { ...options, owner, plugin };
        checkReserved(claim, prefix);
        const existing = prefixes.get(prefix);
        if (existing && existing.owner !== owner) fail(claim, existing, prefix);
        // Pages claimed earlier must not end up inside the prefix of another owner.
        for (const [url, page] of pages) {
          if (page.owner !== owner && url.startsWith(prefix) && (prefixOf(url)?.[0].length ?? 0) < prefix.length) {
            fail(claim, page, url);
          }
        }
        prefixes.set(prefix, claim);
      },
      holds: (url) => pages.get(url)?.owner === owner,
    };
  };

  return {
    for: forOwner,
    /** The claims of the core itself. */
    core: forOwner({ plugin: 'core', id: 'core' }),
    /** Whether anything writes the URL. @param {string} url */
    isClaimed: (url) => pages.has(url),
  };
}

/**
 * Whether a site publishes a page at "/": the index of a blog with an empty
 * prefix, or else the home page. Whatever links to "/" or requests it asks here.
 *
 * @param {Pick<import('../config.js').SiteConfig, 'blogs' | 'disable'>} site
 * @returns {boolean}
 */
export function publishesRoot(site) {
  return site.blogs.some((blog) => blog.prefix === '') || site.disable?.includes('home') !== true;
}
