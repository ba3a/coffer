/** The feed, search entries, navigation entry and theme templates of a collection (specs/plugins.md, sections 9.2, 10.2 and 10.4). */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import { buildSites } from '../../src/build.js';
import { checkOutput } from '../../src/check/index.js';
import { loadConfig } from '../../src/config.js';
import { TINY_PNG } from '../helpers/images.js';
import { openSearch } from '../helpers/pagefind.js';

/** @type {string[]} */
const directories = [];
after(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
});

const FIELDS = [
  '{ key: title, type: string }',
  '{ key: date, type: date }',
  '{ key: taken, type: date }',
  '{ key: picture, type: image }',
  '{ key: note, type: markdown }',
  '{ key: shop, type: url }',
];

/** A file of front matter and body. @param {string[]} fields @param {string} [body] */
const item = (fields, body = '') => ['---', ...fields, '---', '', body, ''].join('\n');

/**
 * A site with a blog, a CV, a projects section and the collection `gallery`.
 *
 * @param {object} [options]
 * @param {string[]} [options.keys] More lines of the collection.
 * @param {Record<string, string | Buffer>} [options.files]
 */
function project({ keys = ['feed: true', 'search: true', 'nav: true'], files = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'coffer-feed-'));
  directories.push(root);
  const config = [
    'sites:',
    '  - id: main',
    '    baseUrl: https://example.org/site',
    '    title: Main',
    '    theme: theme',
    '    blogs: [ { id: journal, dir: content/journal, prefix: journal, title: Journal } ]',
    '    collections:',
    '      - id: gallery',
    '        prefix: photos',
    '        title: Photographs',
    `        item: { fields: [ ${FIELDS.join(', ')} ] }`,
    '        sort: { by: date, order: desc }',
    ...keys.map((line) => `        ${line}`),
    '',
  ].join('\n');
  mkdirSync(join(root, 'theme'), { recursive: true });
  const all = {
    'coffer.yaml': config,
    'content/journal/post.md': item(['title: A post', 'date: 2026-01-01'], 'A kumiko post.'),
    'content/gallery/ridge/index.md': item(
      ['title: Ridge', 'date: 2026-03-04', 'picture: ridge.png', 'note: A *calm* note.', 'shop: /journal/post/'],
      'Kumiko on the ridge. See [the post](../../journal/post.md).',
    ),
    'content/gallery/ridge/ridge.png': TINY_PNG,
    'content/gallery/older.md': item(['title: Older', 'date: 2025-03-04'], 'An older kumiko.'),
    'content/gallery/secret/index.md': item(['title: Secretdraft', 'date: 2026-02-01', 'draft: true', 'picture: hidden.png'], 'Kumiko draft.'),
    'content/gallery/secret/hidden.png': TINY_PNG,
    'content/gallery/later.md': item(['title: Laterscheduled', 'date: 2026-09-01'], 'Kumiko later.'),
    ...files,
  };
  for (const [name, content] of Object.entries(all)) {
    const target = join(root, ...name.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return root;
}

/** @param {string} root @param {{ drafts?: boolean }} [options] */
async function build(root, options = {}) {
  const config = loadConfig({ configPath: join(root, 'coffer.yaml') });
  const [result] = await buildSites(config, { out: join(root, 'out'), cacheDir: join(root, 'cache'), now: new Date('2026-06-01T12:00:00Z'), ...options });
  const read = (/** @type {string} */ path) => readFileSync(join(root, 'out', 'main', ...path.split('/')), 'utf8');
  return { root, config, manifest: /** @type {any} */ (result.manifest), read };
}

/** The titles of the entries of a feed, in order. @param {string} xml */
const titles = (xml) => [...xml.matchAll(/<entry>[\s\S]*?<title>([^<]*)<\/title>/g)].map((match) => match[1]);
/** The labels of the navigation, in order. @param {string} html */
const navLabels = (html) => [...(/<nav[\s\S]*?<\/nav>/.exec(html)?.[0] ?? '').matchAll(/<a [^>]*>([^<]*)<\/a>/g)].map((match) => match[1]);

describe('a collection with a feed, search and a navigation entry', () => {
  for (const drafts of [false, true]) {
    describe(drafts ? 'in a preview' : 'in a production build', () => {
      /** @type {Awaited<ReturnType<typeof build>>} */
      let built;
      before(async () => {
        built = await build(project(), { drafts });
      });

      it('writes an Atom feed of the published items only', () => {
        const xml = built.read('photos/feed.xml');
        assert.deepEqual(titles(xml), ['Ridge', 'Older']);
        assert.doesNotMatch(xml, /secret|Secretdraft|Laterscheduled|hidden/i);
        assert.match(xml, /<title>Photographs \| Main<\/title>/);
        assert.match(xml, /<id>https:\/\/example\.org\/site\/photos\/ridge\/<\/id>/);
        assert.match(xml, /<published>2026-03-04T00:00:00Z<\/published>/);
        assert.match(xml, /<summary>Kumiko on the ridge\. See the\spost\.<\/summary>/);
        // The fields and the body, with absolute addresses.
        assert.match(xml, /&lt;img src="https:\/\/example\.org\/site\/img\//);
        assert.match(xml, /&lt;em&gt;calm&lt;\/em&gt;/);
        assert.match(xml, /&lt;a href="https:\/\/example\.org\/site\/journal\/post\/"&gt;\/journal\/post\/&lt;\/a&gt;/);
        assert.match(xml, /&lt;a href="https:\/\/example\.org\/site\/journal\/post\/"&gt;the\spost&lt;/);
        assert.doesNotMatch(xml, /site\/site|viewer-link/);
        const listed = built.manifest.feeds.find((/** @type {any} */ feed) => feed.url === '/photos/feed.xml');
        assert.deepEqual([listed.type, listed.blog, listed.page, listed.entries], ['collection', null, '/photos/', 2]);
      });

      it('advertises the feed, first on its own pages', () => {
        const first = (/** @type {string} */ path) => /<link rel="alternate" type="application\/atom\+xml"[^>]*href="([^"]*)"/.exec(built.read(path))?.[1];
        assert.equal(first('photos/index.html'), '/site/photos/feed.xml');
        assert.equal(first('photos/ridge/index.html'), '/site/photos/feed.xml');
        assert.equal(first('journal/index.html'), '/site/journal/feed.xml');
        assert.match(built.read('journal/index.html'), /href="\/site\/photos\/feed\.xml"/);
        assert.match(built.read('photos/index.html'), /<p class="feed-link">/);
      });

      it('indexes the published items; the search of a blog stays filtered', async () => {
        const search = await openSearch(join(built.root, 'out', 'main'));
        const found = async (/** @type {string} */ query, /** @type {Record<string, string>} */ filters) =>
          (await search.search(query, filters)).map((result) => result.url).sort();
        assert.deepEqual(await found('kumiko', { collection: 'gallery' }), ['/photos/older/', '/photos/ridge/']);
        assert.deepEqual(await found('kumiko', { blog: 'journal' }), ['/journal/post/']);
        assert.deepEqual(await found('ridge', { collection: 'gallery' }), ['/photos/ridge/']);
      });

      it('passes the check', async () => {
        assert.deepEqual((await checkOutput(built.config, { out: join(built.root, 'out') })).failures, []);
      });
    });
  }

  it('orders the navigation entry between the blog and its search', async () => {
    const built = await build(
      project({ files: { 'content/cv.yaml': 'basics:\n  name: A Person\n', 'theme/i18n/en.yaml': 'nav:\n  cv: Resume\n' } }),
    );
    const labels = navLabels(built.read('photos/index.html'));
    const at = (/** @type {string} */ label) => labels.indexOf(label);
    assert.ok(at('Journal') >= 0 && at('Journal') < at('Photographs') && at('Photographs') < at('Search'), labels.join(', '));
    assert.ok(at('Resume') >= 0 && at('Resume') < at('Photographs'), labels.join(', '));
  });

  it('adds nothing without the settings', async () => {
    const built = await build(project({ keys: [] }));
    assert.throws(() => built.read('photos/feed.xml'), /ENOENT/);
    assert.ok(!navLabels(built.read('journal/index.html')).includes('Photographs'));
    assert.doesNotMatch(built.read('photos/ridge/index.html'), /data-pagefind|feed\.xml.*photos|photos\/feed/);
  });

  it('refuses an item with the slug of the feed', async () => {
    const root = project({ files: { 'content/gallery/Feed.xml.md': item(['title: A', 'date: 2026-01-01']) } });
    await assert.rejects(build(root), { message: /slug: "Feed\.xml" is the address of the feed of the collection "gallery"/ });
  });

  it('refuses a published item without the date of the feed, and accepts a draft', async () => {
    const keys = ['feed: true', 'sort: { by: taken, order: desc }'];
    const root = project({ keys: [] });
    const config = readFileSync(join(root, 'coffer.yaml'), 'utf8').replace('sort: { by: date, order: desc }', keys.join('\n        '));
    writeFileSync(join(root, 'coffer.yaml'), config);
    await assert.rejects(build(root), (/** @type {Error} */ error) => {
      assert.match(error.message, /ridge\/index\.md.*"taken", which dates it in the feed/);
      assert.match(error.message, /older\.md/);
      assert.doesNotMatch(error.message, /secret|later/);
      return true;
    });
  });
});

describe('the theme templates of one collection', () => {
  it('win over the generic ones', async () => {
    const built = await build(
      project({
        files: {
          'theme/templates/collection-index.njk': 'GENERIC INDEX',
          'theme/templates/collections/gallery/index.njk': 'OWN INDEX {{ collection.id }}',
          'theme/templates/collections/gallery/item.njk': '{% extends "collection-item.njk" %}{% block body %}OWN ITEM{% endblock %}',
          'theme/templates/collections/other/item.njk': 'OTHER',
        },
      }),
    );
    assert.equal(built.read('photos/index.html').trim(), 'OWN INDEX gallery');
    assert.match(built.read('photos/ridge/index.html'), /OWN ITEM/);
  });

  it('leave the generic theme templates to a collection without its own', async () => {
    const built = await build(project({ files: { 'theme/templates/collection-index.njk': 'GENERIC INDEX' } }));
    assert.equal(built.read('photos/index.html').trim(), 'GENERIC INDEX');
  });
});
