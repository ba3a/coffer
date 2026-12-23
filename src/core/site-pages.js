/**
 * What the core writes around the pages of the features: the list of pages,
 * the feeds, the redirects, the sitemap and the 404 page of one site.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { withBasePath } from '../base-path.js';
import { absoluteUri, feedUrlFor, renderFeed, selectEntries } from '../feeds.js';
import { REDIRECTS_FILE_NAME, checkRedirects, collectRedirects, renderRedirectPage, renderRedirectsFile } from '../redirects.js';
import { ROBOTS_FILE_NAME, SITEMAP_FILE_NAME, renderRobots, renderSitemap } from '../sitemap.js';
import { BuildError } from './errors.js';
import { fileForUrl, writeOutput } from './output.js';
import { NOT_FOUND_URL } from './urls.js';

/** @typedef {import('../build.js').ManifestPage} ManifestPage */
/** @typedef {import('../build.js').ManifestFeed} ManifestFeed */

/**
 * @typedef {object} PageEntry
 * @property {string} url Site-relative URL.
 * @property {ManifestPage['type']} type
 * @property {string} title
 * @property {boolean} [sitemap] Whether the sitemap lists the page (default true).
 * @property {boolean} [search] Whether the full-text index covers the page (default false).
 * @property {Date | null} [lastModified] For the sitemap.
 */

/**
 * @param {object} options
 * @param {import('../config.js').SiteConfig} options.site
 * @param {string} options.outDir
 * @param {Pick<import('../render/templates.js').TemplateEngine, 'render' | 'translator' | 'basePath'>} options.templates
 * @param {Pick<ReturnType<typeof import('./urls.js').createUrlClaims>, 'core'>} options.urls
 * @param {string} options.version Version of the engine, which feeds name.
 * @param {Date} options.now The update time of a feed without entries.
 * @param {(message: string) => void} options.warn
 */
export function createSitePages({ site, outDir, templates, urls, version, now, warn }) {
  urls.core.claim(NOT_FOUND_URL, { source: 'coffer', type: 'not-found' });

  /** @type {ManifestPage[]} */
  const pages = [];
  /** @type {Set<string>} */
  const hidden = new Set([NOT_FOUND_URL]);
  /** @type {Map<string, Date>} */
  const modified = new Map();
  /** @type {{ url: string, file: string }[]} */
  const searched = [];
  /** @type {((searchable: boolean) => void)[]} */
  const deferred = [];
  /** @type {ManifestFeed[]} */
  const feeds = [];
  /** @type {{ url: string, aliasUrls: string[], source: string }[]} */
  const aliasing = [];

  /**
   * Writes the HTML of a page and lists it.
   *
   * @param {PageEntry & { html: string, file?: string }} page
   * @returns {string} The file, relative to the output directory.
   */
  const write = ({ url, type, title, html, file = fileForUrl(url), sitemap = true, search = false, lastModified = null }) => {
    writeOutput(outDir, file, html);
    pages.push({ url, file, type, title });
    if (!sitemap) hidden.add(url);
    if (search) searched.push({ url, file });
    if (lastModified) modified.set(url, lastModified);
    return file;
  };

  return {
    /** Every page written, in the order of writing. */
    pages,
    /** Every feed written, as the manifest lists it. */
    feeds,
    write,
    /** The pages of the full-text index, in the order of writing. */
    searchPages: () => [...searched],
    /**
     * A page that can only be written once every page of the full-text index
     * is known.
     *
     * @param {(searchable: boolean) => void} writer `searchable` is false when the index is empty.
     */
    defer(writer) {
      deferred.push(writer);
    },
    writeDeferred() {
      for (const writer of deferred) writer(searched.length > 0);
    },
    /**
     * @param {object} feed
     * @param {ManifestFeed['type']} feed.type
     * @param {string | null} feed.blog
     * @param {string} feed.page Site-relative URL of the page the feed belongs to.
     * @param {string} feed.title
     * @param {string} feed.subtitle
     * @param {import('../feeds.js').FeedEntry[]} feed.entries
     * @param {number | null} feed.limit
     * @param {string | null} [feed.tag]
     * @param {string | null} [feed.series]
     * @param {string | null} [feed.project]
     * @param {string} [feed.url] Address of the feed file (default: `feed.xml` below the page).
     */
    writeFeed({ type, blog, page, title, subtitle, entries, limit, tag = null, series = null, project = null, url = feedUrlFor(page) }) {
      const chosen = selectEntries(entries, limit);
      const selfUrl = absoluteUri(site.baseUrl, url);
      writeOutput(
        outDir,
        url.slice(1),
        renderFeed({
          lang: site.lang,
          selfUrl,
          alternateUrl: absoluteUri(site.baseUrl, page),
          title,
          subtitle,
          author: site.author,
          updated: chosen[0]?.updated ?? now,
          generator: { name: 'coffer', version },
          icon: site.iconUrl ?? null,
          logo: site.logoUrl ?? null,
          entries: chosen,
        }),
      );
      feeds.push({ type, blog, url, selfUrl, file: url.slice(1), page, title, entries: chosen.length, tag, series, project });
    },
    /** Old addresses of a page. @param {{ url: string, aliasUrls: string[], source: string }} aliases */
    addAliases(aliases) {
      aliasing.push(aliases);
    },
    /**
     * Writes a page at each old address, for hosts without `_redirects`, and
     * `_redirects`. Call it once every page is written.
     *
     * @returns {import('../redirects.js').Redirect[]}
     * @throws {BuildError} For an old address that is live, claimed twice or has a file with other content.
     */
    writeRedirects() {
      const redirects = collectRedirects(aliasing);
      const problems = checkRedirects(
        redirects,
        new Set(pages.map((entry) => entry.url)),
        new Set(pages.filter((entry) => entry.type === 'post').map((entry) => entry.url)),
      );
      if (problems.length > 0) throw new BuildError(problems.join('\n'));
      const baseUrl = site.baseUrl.replace(/\/+$/, '');
      for (const redirect of redirects) {
        const file = fileForUrl(redirect.from);
        const path = join(outDir, ...file.split('/'));
        const html = renderRedirectPage({
          lang: site.lang,
          target: withBasePath(redirect.to, templates.basePath),
          canonical: `${baseUrl}${redirect.to}`,
        });
        // Where the file system ignores case, two addresses can be one file.
        if (existsSync(path) && readFileSync(path, 'utf8') !== html) {
          // The file of the page that the alias leads to: the old address shows it already.
          if (file.toLowerCase() === fileForUrl(redirect.to).toLowerCase()) {
            warn(`${redirect.source}: alias for ${redirect.from}: this file system does not tell it from ${redirect.to}, so no redirect page is written there`);
            continue;
          }
          throw new BuildError(`${redirect.source}: alias for ${redirect.from} would replace ${file}, which is already in the output`);
        }
        writeOutput(outDir, file, html);
      }
      const rules = renderRedirectsFile(redirects, templates.basePath);
      if (rules !== '') writeOutput(outDir, REDIRECTS_FILE_NAME, rules);
      return redirects;
    },
    /**
     * Writes `sitemap.xml` and `robots.txt`.
     *
     * @returns {import('../sitemap.js').SitemapEntry[]} What the sitemap lists.
     */
    writeSitemap() {
      const entries = pages
        .filter((entry) => !hidden.has(entry.url))
        .map((entry) => ({ url: entry.url, lastModified: modified.get(entry.url) ?? null }));
      writeOutput(outDir, SITEMAP_FILE_NAME, renderSitemap(site.baseUrl, entries));
      writeOutput(outDir, ROBOTS_FILE_NAME, renderRobots(site.baseUrl));
      return entries;
    },
    /**
     * Writes the page that hosts show for an unknown address.
     *
     * @param {object} options
     * @param {import('./nav.js').NavEntry[]} options.nav
     * @param {import('./feed-links.js').FeedLink[]} options.feedLinks
     * @param {(page: import('../meta.js').MetaPage) => unknown} options.metaFor
     */
    writeNotFound({ nav, feedLinks, metaFor }) {
      const title = templates.translator.t('not_found.title');
      const html = templates.render('404.njk', {
        site,
        nav,
        feedLinks,
        meta: metaFor({ title, description: site.description, url: NOT_FOUND_URL }),
        page: { title, description: '', content: '' },
      });
      write({ url: NOT_FOUND_URL, file: NOT_FOUND_URL.slice(1), type: 'not-found', title, html, sitemap: false });
    },
  };
}
