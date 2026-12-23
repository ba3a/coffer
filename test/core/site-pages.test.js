import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import { BuildError } from '../../src/core/errors.js';
import { createSitePages } from '../../src/core/site-pages.js';
import { createUrlClaims } from '../../src/core/urls.js';

const root = mkdtempSync(join(tmpdir(), 'coffer-site-pages-'));
after(() => rmSync(root, { recursive: true, force: true }));

let count = 0;
const setup = () => {
  const outDir = join(root, String((count += 1)));
  /** @type {{ name: string, data: any }[]} */
  const rendered = [];
  const claims = createUrlClaims({ warn: () => {} });
  const sitePages = createSitePages({
    site: /** @type {any} */ ({ baseUrl: 'https://example.com', lang: 'en', description: 'About', author: { name: 'A', email: null, url: null } }),
    outDir,
    templates: /** @type {any} */ ({
      basePath: '',
      translator: { t: () => 'Not found' },
      render: (/** @type {string} */ name, /** @type {any} */ data) => {
        rendered.push({ name, data });
        return `<p>${name}</p>`;
      },
    }),
    urls: claims,
    version: '1.0.0',
    now: new Date('2026-01-01T00:00:00Z'),
    warn: () => {},
  });
  const read = (/** @type {string} */ file) => readFileSync(join(outDir, ...file.split('/')), 'utf8');
  return { sitePages, claims, rendered, outDir, read };
};

describe('the 404 page', () => {
  it('is claimed, written and listed by the core, out of the sitemap', () => {
    const { sitePages, claims, rendered, read } = setup();
    assert.equal(claims.core.holds('/404.html'), true);
    sitePages.writeNotFound({ nav: [], feedLinks: [], metaFor: (page) => page });
    assert.equal(read('404.html'), '<p>404.njk</p>');
    assert.deepEqual(sitePages.pages, [{ url: '/404.html', file: '404.html', type: 'not-found', title: 'Not found' }]);
    assert.deepEqual(rendered[0].data.meta, { title: 'Not found', description: 'About', url: '/404.html' });
    assert.deepEqual(sitePages.writeSitemap(), []);
  });
});

describe('the page list', () => {
  it('writes pages, hides some from the sitemap and lists those to search', () => {
    const { sitePages, read } = setup();
    assert.equal(sitePages.write({ url: '/a/', type: 'post', title: 'A', html: 'a', search: true, lastModified: new Date('2025-02-03T00:00:00Z') }), 'a/index.html');
    sitePages.write({ url: '/b/', type: 'post', title: 'B', html: 'b', sitemap: false });
    assert.equal(read('a/index.html'), 'a');
    assert.deepEqual(sitePages.searchPages(), [{ url: '/a/', file: 'a/index.html' }]);
    assert.deepEqual(sitePages.writeSitemap().map((entry) => entry.url), ['/a/']);
    assert.match(read('sitemap.xml'), /<loc>https:\/\/example\.com\/a\/<\/loc>\s*<lastmod>2025-02-03T00:00:00\.000Z<\/lastmod>/);
    assert.match(read('robots.txt'), /sitemap\.xml/);
  });

  it('writes the deferred pages once it knows whether there is anything to search', () => {
    const { sitePages } = setup();
    /** @type {boolean[]} */
    const seen = [];
    sitePages.defer((searchable) => seen.push(searchable));
    sitePages.write({ url: '/a/', type: 'docs', title: 'A', html: 'a', search: true });
    sitePages.writeDeferred();
    assert.deepEqual(seen, [true]);
  });
});

describe('the redirects', () => {
  it('writes a page at each old address and _redirects', () => {
    const { sitePages, read } = setup();
    sitePages.write({ url: '/a/', type: 'post', title: 'A', html: 'a' });
    sitePages.addAliases({ url: '/a/', aliasUrls: ['/old/'], source: 'a.md' });
    assert.deepEqual(sitePages.writeRedirects().map(({ from, to }) => ({ from, to })), [{ from: '/old/', to: '/a/' }]);
    assert.match(read('old/index.html'), /url=\/a\//);
    assert.match(read('_redirects'), /^\/old\/ \/a\/ 301$/m);
  });

  it('writes no _redirects without aliases', () => {
    const { sitePages, outDir } = setup();
    assert.deepEqual(sitePages.writeRedirects(), []);
    assert.equal(existsSync(join(outDir, '_redirects')), false);
  });

  it('fails on an alias that is a live address, and names a post as one', () => {
    const { sitePages } = setup();
    sitePages.write({ url: '/a/', type: 'post', title: 'A', html: 'a' });
    sitePages.addAliases({ url: '/b/', aliasUrls: ['/a/'], source: 'b.md' });
    assert.throws(
      () => sitePages.writeRedirects(),
      (error) => error instanceof BuildError && error.message === 'b.md: alias for /a/ collides with the live post at the same address',
    );
  });
});

describe('the feeds', () => {
  it('writes the feed of a page and records it', () => {
    const { sitePages, read } = setup();
    sitePages.writeFeed({ type: 'blog', blog: 'journal', page: '/journal/', title: 'J', subtitle: '', entries: [], limit: null });
    assert.match(read('journal/feed.xml'), /<feed /);
    assert.deepEqual(sitePages.feeds, [
      { type: 'blog', blog: 'journal', url: '/journal/feed.xml', selfUrl: 'https://example.com/journal/feed.xml', file: 'journal/feed.xml', page: '/journal/', title: 'J', entries: 0, tag: null, series: null, project: null },
    ]);
  });
});
