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
 * @typedef {{ url: string, file: string, others: string[] }} FileCollision Two pages of the site written to one file.
 * `others` names the other pages, each as `{type} {url}`.
 */

/**
 * @typedef {{ type?: string, prefix: boolean }} OtherClaim The claim that a collision is with: its page type, or `prefix` for a prefix claim.
 * @typedef {PrefixClaimOptions & { type: string, strength?: 'strong' | 'fallback', warning?: string, inReserved?: boolean, inPrefix?: boolean, inFile?: (collision: FileCollision) => string, inClaim?: (other: OtherClaim, url: string) => string | undefined }} ClaimOptions
 * `type` is the page type of the manifest. A `fallback` claim yields to a strong one on the same URL, and `warning` is then reported.
 * `inReserved` allows an address below a name that the build writes itself, where the configuration accepts a blog.
 * `inPrefix` allows an address below the prefix of another instance of the same plugin; a page at the very address still collides.
 * `inFile` says what the build reports when another page is written to the file of this page. A plugin that gives it
 * writes its page over a page of the core that is in the file already, and the report fails the build.
 * `inClaim` gives the message of a collision with another claim, with the same names as `message`, or nothing when the
 * claim has no words for it. It applies whether this claim came first or second. A built-in plugin only.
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

  /** What a page says about the file it is written to, with no claim of its address. @type {Map<string, { type: string, source: string, inFile: (collision: FileCollision) => string }>} */
  const described = new Map();

  /** The claims made with `claimPrefix`. @type {WeakSet<object>} */
  const prefixClaims = new WeakSet();

  /**
   * The claim that came second gives the message (section 6.3). A built-in claim with `inClaim` also judges a
   * collision in which it came first, so that the order of the plugins does not change what the build says.
   *
   * @param {Claim} claim The claim that came second.
   * @param {Pick<Claim, 'source' | 'plugin'> & Partial<Pick<Claim, 'owner' | 'message' | 'type' | 'inClaim'>>} other
   * @param {string} url
   * @returns {never}
   */
  const fail = (claim, other, url) => {
    const describe = (/** @type {{ type?: string }} */ c) => ({ type: c.type, prefix: prefixClaims.has(c) });
    const own = claim.message ?? claim.inClaim?.(describe(other), url);
    if (own !== undefined) throw new BuildError(fill(own, claim, other, url));
    const theirs = other.inClaim?.(describe(claim), url);
    if (theirs !== undefined) throw new BuildError(fill(theirs, other, claim, url));
    throw new BuildError(fill(DEFAULT_MESSAGE, claim, other, url));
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
        prefixClaims.add(claim);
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
    /**
     * Says what is reported when another page is written to the file of a page that has no claim of its address, as
     * the build has always reported it for the pages of the projects: each page is written, and the build then fails
     * with every collision of two files, naming the file `source`.
     *
     * @param {string} url
     * @param {{ type: string, source: string, inFile: (collision: FileCollision) => string }} what `type` is the page type of the page; a page of another type at the address has its own message.
     */
    describe(url, what) {
      described.set(url, what);
    },
    /** The claim that wins the URL, for the build to report a collision in its words. @param {string} url */
    claimOf: (url) => pages.get(url),
    /** What a page that has no claim says about its file, for the build to report a collision in its words. @param {string} url */
    describedOf: (url) => described.get(url),
  };
}

/**
 * Whether a site publishes a page at "/": the index of a blog or of a
 * catalog with an empty prefix, or else the home page. Whatever links to "/" or requests it asks here.
 *
 * @param {Pick<import('../config.js').SiteConfig, 'blogs' | 'disable' | 'instances'>} site
 * @returns {boolean}
 */
export function publishesRoot(site) {
  const hasRoot = site.instances?.some(({ plugin, options }) => plugin === 'catalogs' && /** @type {{ prefix: string }} */ (options).prefix === '');
  return hasRoot === true || site.blogs.some((blog) => blog.prefix === '') || site.disable?.includes('home') !== true;
}
