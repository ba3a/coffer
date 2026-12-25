/**
 * The plugin host in a real build: what `ctx` gives a plugin (specs/plugins.md,
 * sections 6.2 to 6.6).
 */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';

import { buildSites } from '../../src/build.js';
import { checkSite } from '../../src/check/index.js';
import { loadConfig } from '../../src/config.js';
import { PluginError, definePlugin } from '../../src/plugins/api.js';
import { ReportError } from '../../src/report.js';
import { mp4Bytes, pngBytes } from '../helpers/media.js';
import { openSearch } from '../helpers/pagefind.js';

const root = mkdtempSync(join(tmpdir(), 'coffer-context-'));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

const MODULE_FILES = {
  'templates/book.njk':
    '{% extends "base.njk" %}\n{% block main %}<article data-pagefind-body><h1>{{ page.title }}</h1>{{ body | safe }}<p>{{ "bookshelf.shelf" | t }}</p></article>{% endblock %}\n',
  'templates/note.njk': '<em>{{ text }}</em>',
  'i18n/en.yaml': 'shelf: On the shelf\n',
  'assets/shelf.css': '.shelf {}\n',
};

const DUNE = `---
title: Dune
---

A desert planet. See [the post](../notes/one.md) and [the other book](emma.md#people).

![A dune.](dune.png)

::video[A clip]{src="clip.mp4"}

::map
`;

/** A blog at the site root, which claims no prefix: a plugin may claim the addresses of its pages. */
const ROOT_BLOG = { 'coffer.yaml': "sites:\n  - id: main\n    baseUrl: https://example.org\n    title: Main\n    blogs: [{ id: notes, dir: content/notes, prefix: '' }]\n" };

/** @param {Record<string, string | Buffer>} files @param {string} dir */
function write(files, dir) {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
}

/**
 * Builds a site with one blog, one post and the plugins.
 *
 * @param {ReturnType<typeof definePlugin>[]} plugins
 * @param {Record<string, string | Buffer>} [files]
 * @param {{ site?: string, base?: string }} [options]
 */
async function build(plugins, files = {}, { site = '', base = 'https://example.org' } = {}) {
  const dir = mkdtempSync(join(root, 'site-'));
  const moduleDir = join(dir, 'module');
  write(MODULE_FILES, moduleDir);
  write(
    {
      'coffer.yaml': `sites:\n  - id: main\n    baseUrl: ${base}\n    title: Main\n    blogs: [{ id: notes, dir: content/notes, prefix: notes }]\n${site}`,
      'content/notes/one.md': '---\ntitle: One\ndate: 2025-01-01\n---\n\nText.\n',
      'content/books/dune.md': DUNE,
      'content/books/emma.md': '---\ntitle: Emma\n---\n\n## People\n\nEmma.\n',
      'content/books/dune.png': pngBytes(Buffer.alloc(32 * 32 * 4, 128), 32, 32),
      'content/books/clip.mp4': mp4Bytes('clip'),
      ...files,
    },
    dir,
  );
  const config = loadConfig({
    configPath: join(dir, 'coffer.yaml'),
    plugins,
    pluginDirs: new Map(plugins.map((plugin) => [plugin.name, moduleDir])),
  });
  /** @type {import('../../src/report.js').ReportData | undefined} */
  let report;
  const promise = buildSites(config, { out: join(dir, 'dist'), onReport: (data) => (report = data) });
  const out = join(dir, 'dist', 'main');
  return {
    dir,
    out,
    config,
    promise,
    result: async () => /** @type {import('../../src/build.js').SiteResult} */ ((await promise)[0]),
    report: () => report,
    read: (/** @type {string} */ file) => readFileSync(join(out, ...file.split('/')), 'utf8'),
  };
}

/** @param {Record<string, unknown>} fields */
const plugin = (fields) =>
  definePlugin(/** @type {any} */ ({ name: 'bookshelf', apiVersion: 1, instances: 'one', trigger: 'always', ...fields }));

/** A plugin that claims `url` in `pages` and then does `run`. @param {string} url @param {(ctx: any) => unknown} run */
const claiming = (url, run) =>
  plugin({
    templates: './templates',
    pages: /** @param {any} ctx */ async (ctx) => {
      ctx.urls.claim(url, { source: 'coffer.yaml', type: 'book' });
      await run(ctx);
    },
  });

/** @param {any} ctx @param {string} url */
const page = (ctx, url) => ctx.output.page({ url, type: 'book', template: 'bookshelf/book.njk', meta: { title: 'A page' } });

/** @param {Promise<unknown>} promise @param {string} message */
const failsWith = (promise, message) =>
  assert.rejects(promise, (error) => {
    assert.ok(error instanceof PluginError, String(error));
    assert.equal(error.message, message);
    return true;
  });

const BOOKS = ['dune', 'emma'];

/** A plugin that uses every member. @param {Record<string, any>} seen */
const bookshelf = (seen) => {
  /** @type {Map<string, any>} */
  const rendered = new Map();
  return plugin({
    surfaces: { book: {} },
    templates: './templates',
    i18n: './i18n',
    assets: './assets',
    discover: /** @param {any} ctx */ (ctx) => {
      ctx.urls.claimPrefix('/books/', { source: 'coffer.yaml' });
      for (const slug of BOOKS) ctx.links.target(`content/books/${slug}.md`, `/books/${slug}/`);
      ctx.dev.watch('content/books');
    },
    prepare: /** @param {any} ctx */ async (ctx) => {
      seen.mode = ctx.mode;
      seen.site = ctx.site;
      for (const slug of BOOKS) {
        const file = join(ctx.paths.contentDir, 'books', `${slug}.md`);
        const source = readFileSync(file, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '');
        const media = ctx.media.forText('book', {
          lookup: ctx.media.contentLookup(file),
          pageUrl: `/books/${slug}/`,
          page: ctx.images.pageImagesOf(file),
        });
        rendered.set(slug, await ctx.media.renderText('book', source, media, { file, startLine: 4 }));
      }
    },
    pages: /** @param {any} ctx */ (ctx) => {
      for (const slug of BOOKS) {
        const url = `/books/${slug}/`;
        ctx.urls.claim(url, { source: `content/books/${slug}.md`, type: 'book' });
        ctx.output.page({
          url,
          type: 'book',
          template: 'bookshelf/book.njk',
          data: { body: rendered.get(slug).html },
          search: { shelf: 'novels' },
          meta: { title: slug, image: ctx.urls.holds(url) ? ctx.output.card(url, { title: slug }) : null },
        });
      }
      ctx.urls.claim('/books/feed.xml', { source: 'coffer.yaml', type: 'feed' });
      ctx.output.feed('/books/feed.xml', {
        title: 'Books',
        page: '/books/dune/',
        entries: [{ url: '/books/dune/', title: 'Dune', date: new Date('2025-02-01T00:00:00Z'), html: rendered.get('dune').feedHtml }],
      });
      ctx.urls.claim('/books/list.txt', { source: 'coffer.yaml', type: 'list' });
      ctx.output.file('/books/list.txt', ctx.templates.render('bookshelf/note.njk', { text: BOOKS.join(' ') }), {
        manifest: { count: 2 },
      });
      ctx.urls.claim('/books/old/', { source: 'coffer.yaml', type: 'book' });
      ctx.output.redirect('/books/old/', '/books/dune/');
      ctx.buildInfo.rebuildAt(new Date('2999-01-01T00:00:00Z'));
    },
    finish: /** @param {any} ctx */ (ctx) => {
      seen.built = existsSync(join(ctx.paths.outDir, 'books', 'dune', 'index.html'));
      ctx.buildInfo.set('bookshelf', { books: BOOKS.length });
    },
  });
};

describe('a plugin in a site', () => {
  it('builds claimed pages, a feed, files and a manifest key', async () => {
    /** @type {Record<string, any>} */
    const seen = {};
    const built = await build([bookshelf(seen)], {}, { base: 'https://example.org/site' });
    const { manifest, warnings } = await built.result();

    const dune = built.read('books/dune/index.html');
    assert.match(dune, /<h1>dune<\/h1>/);
    assert.match(dune, /On the shelf/);
    // Links to a post and to another book, with the path of the site.
    assert.match(dune, /href="\/site\/notes\/one\/"/);
    assert.match(dune, /href="\/site\/books\/emma\/#people"/);
    assert.match(dune, /<video/);
    assert.match(dune, /src="\/site\/assets\/video\.js"/);
    assert.match(dune, /id="coffer-viewer"/);
    assert.doesNotMatch(dune, /data-coffer-(map|video)/);
    assert.deepEqual(warnings.filter((warning) => warning.includes('::map')), [
      'content/books/dune.md:11: the ::map directive is only for posts and is left out',
    ]);

    assert.deepEqual(
      manifest.pages.filter((entry) => entry.url.startsWith('/books/')).map(({ url, type }) => [url, type]),
      [['/books/dune/', 'bookshelf:book'], ['/books/emma/', 'bookshelf:book']],
    );
    assert.deepEqual(manifest.images.map((image) => image.post), ['/books/dune/']);
    assert.deepEqual(manifest.videos.map((video) => video.page), ['/books/dune/']);
    assert.deepEqual(manifest.feeds.filter((feed) => feed.url === '/books/feed.xml').map((feed) => [feed.type, feed.entries]), [['bookshelf:feed', 1]]);
    assert.match(built.read('books/feed.xml'), /https:\/\/example\.org\/site\/notes\/one\//);
    assert.doesNotMatch(built.read('books/feed.xml'), /\/site\/site\//);
    assert.deepEqual(/** @type {any} */ (manifest).bookshelf, [{ count: 2, url: '/books/list.txt', file: 'books/list.txt' }]);
    assert.equal(built.read('books/list.txt'), '<em>dune emma</em>');
    assert.deepEqual(manifest.redirects, [{ from: '/books/old/', to: '/books/dune/', status: 301 }]);
    assert.ok(manifest.sitemap.includes('/books/dune/'));
    assert.equal(manifest.buildInfo.nextScheduledAt, '2999-01-01T00:00:00.000Z');
    assert.deepEqual(/** @type {any} */ (manifest.buildInfo).bookshelf, { books: 2 });
    assert.deepEqual(JSON.parse(built.read('build-info.json')), manifest.buildInfo);
    assert.ok(existsSync(join(built.out, 'assets', 'bookshelf', 'shelf.css')));

    const search = await openSearch(built.out, '/site');
    assert.deepEqual((await search.search('desert', { shelf: 'novels' })).map((hit) => hit.url), ['/site/books/dune/']);

    assert.equal(seen.built, true);
    assert.equal(seen.mode.dev, false);
    assert.equal(seen.site.title, 'Main');
    assert.ok(!('blogs' in seen.site));
    assert.deepEqual((await checkSite(built.out, 'main', { rootDir: built.dir })).failures, []);
  });

  it('processes and publishes an image with ctx.images', async () => {
    const pictures = plugin({
      pages: /** @param {any} ctx */ async (ctx) => {
        const file = 'content/books/dune.png';
        ctx.images.assertFileSize({ file: join(ctx.paths.configDir, file), name: file });
        const shown = ctx.images.pageImagesOf(file);
        const policy = shown.policyFor('dune.png');
        const processed = await ctx.images.process(join(ctx.paths.configDir, file), { location: policy.location.value, camera: policy.camera.value });
        ctx.images.publishImage(processed, '/', 'card', shown, policy);
        ctx.images.warnUnusedImageEntries(shown);
      },
    });
    const { manifest } = await (await build([pictures])).result();
    assert.deepEqual(manifest.images.map((image) => [image.post, image.use]), [['/', 'card']]);
  });

  it('gives the watched paths to the caller and `dev` to the mode', async () => {
    /** @type {unknown[]} */
    const seen = [];
    const watcher = plugin({ discover: /** @param {any} ctx */ (ctx) => (ctx.dev.watch('content'), seen.push(ctx.mode.dev)) });
    const built = await build([watcher]);
    await built.promise;
    await buildSites(built.config, { out: join(built.dir, 'dist'), dev: true, watch: (path) => seen.push(path) });
    // The blogs watch their folders too, before a plugin that does not extend them.
    assert.deepEqual(seen, [false, join(built.dir, 'content', 'notes'), join(built.dir, 'content'), true]);
  });

  it('a link of a post can lead to a page of a plugin', async () => {
    const built = await build([bookshelf({})], {
      'content/notes/one.md': '---\ntitle: One\ndate: 2025-01-01\n---\n\n[Emma](../books/emma.md#people)\n',
    });
    await built.promise;
    assert.match(built.read('notes/one/index.html'), /href="\/books\/emma\/#people"/);
  });

  it('fails for a broken link and a missing anchor in a text of a plugin, and names the file', async () => {
    const built = await build([bookshelf({})], {
      'content/books/emma.md': '---\ntitle: Emma\n---\n\n## Places\n\n[gone](gone.md)\n',
    });
    await assert.rejects(built.promise, ReportError);
    assert.deepEqual(built.report()?.errors.map((issue) => [issue.file, issue.message]), [
      ['content/books/emma.md', "broken link 'gone.md'"],
      // The anchors of a page of a plugin are judged once all its texts are rendered.
      ['content/books/dune.md', "broken link 'emma.md#people' (the target post has no heading or id 'people')"],
    ]);
  });

  it('lists the findings of the link check with the errors that a hook reports in "prepare"', async () => {
    let wrote = false;
    const failing = plugin({
      prepare: /** @param {any} ctx */ (ctx) => ctx.report.error('coffer.yaml', 'bad shelf'),
      pages: () => (wrote = true),
    });
    const built = await build([failing], { 'content/notes/one.md': '---\ntitle: One\ndate: 2025-01-01\n---\n\n[gone](gone.md)\n' });
    await assert.rejects(built.promise, ReportError);
    assert.deepEqual(built.report()?.errors.map((issue) => issue.message), ['bad shelf', "broken link 'gone.md'"]);
    assert.equal(wrote, false);
  });

  it('does not run a disabled plugin and copies none of its assets', async () => {
    const built = await build([bookshelf({})], {}, { site: '    disable: [bookshelf]\n' });
    await built.promise;
    assert.ok(!existsSync(join(built.out, 'books')));
    assert.ok(!existsSync(join(built.out, 'assets', 'bookshelf')));
  });

  it('fills the slots of the theme, also on the pages of the core', async () => {
    const slotted = plugin({
      templates: './templates',
      slots: { footer: /** @param {unknown} _ @param {any} ctx */ (_, ctx) => ctx.templates.render('bookshelf/note.njk', { text: 'slotted' }) },
    });
    const built = await build([slotted]);
    await built.promise;
    assert.match(built.read('notes/one/index.html'), /<em>slotted<\/em>/);
    assert.match(built.read('404.html'), /<em>slotted<\/em>/);
  });

  it('adds what a "nav" and a "core.feeds" filler give to every page', async () => {
    const listed = plugin({
      slots: {
        nav: () => [{ rank: 45, label: 'Shelf', url: '/notes/one/' }],
        'core.feeds': () => [{ url: '/books/feed.xml', title: 'Books feed' }],
      },
    });
    const built = await build([listed]);
    await built.promise;
    assert.match(built.read('404.html'), /href="\/notes\/one\/"[^>]*>Shelf</);
    assert.match(built.read('404.html'), /title="Books feed" href="\/books\/feed\.xml"/);
  });

  it('advertises every feed that a "core.feeds" filler gives, in order', async () => {
    const feeds = [{ url: '/books/feed.xml', title: 'All books' }, { url: '/books/new.xml', title: 'New books' }];
    const built = await build([plugin({ slots: { 'core.feeds': () => feeds } })]);
    await built.promise;
    for (const file of ['404.html', 'notes/one/index.html']) {
      assert.match(built.read(file), /title="All books" href="\/books\/feed\.xml">[\s\S]*title="New books" href="\/books\/new\.xml">/);
    }
  });

  it('keeps the type of a strong claim after a fallback claim of the same instance', async () => {
    const built = await build(
      [
        claiming('/books/', (ctx) => {
          ctx.urls.claim('/books/', { source: 'other.yaml', type: 'other', strength: 'fallback' });
          page(ctx, '/books/');
        }),
      ],
    );
    const { manifest } = await built.result();
    assert.equal(manifest.pages.find(({ url }) => url === '/books/')?.type, 'bookshelf:book');
  });

  it('refuses a strings file of a plugin that names one key twice', async () => {
    const i18n = plugin({ i18n: './twice' });
    await assert.rejects(
      async () => (await build([i18n], { 'module/twice/en.yaml': 'a.b: one\na:\n  b: two\n' })).promise,
      /en\.yaml: the UI string "a\.b" is defined twice/,
    );
  });

  it('builds a site whose theme leaves the title of the blog feeds empty, as before', async () => {
    const built = await build([], { 'theme/i18n/en.yaml': 'feeds:\n  blog: ""\n' }, { site: '    theme: theme\n' });
    await built.promise;
    assert.match(built.read('404.html'), /title="" href="\/notes\/feed\.xml"/);
  });

  it('refuses a list filler that does not give its entries', async () => {
    const nav = 'plugin "bookshelf": the slot "nav" must give a list of { rank, url } and one of "key" and "label"';
    for (const result of ['', [{ url: '/', label: 'x' }], [{ rank: 1, url: '/' }], [{ rank: 1, url: '/', label: 'x', title: 'y' }], Promise.reject(new Error('late'))]) {
      const built = await build([plugin({ slots: { nav: () => result } })]);
      await failsWith(built.promise, nav);
    }
    const built = await build([plugin({ slots: { 'core.feeds': () => [{ url: '/feed.xml' }] } })]);
    await failsWith(built.promise, 'plugin "bookshelf": the slot "core.feeds" must give a list of { url, title }');
  });

  it('collects the lists of the instances of a plugin of many', async () => {
    const shelves = plugin({
      name: 'shelves',
      instances: 'many',
      trigger: 'key',
      pages: /** @param {any} ctx */ (ctx) => ctx.manifest.set('shelves', [ctx.instance.id]),
    });
    const built = await build([shelves], {}, { site: '    shelves: [{ id: b }, { id: a }]\n' });
    const { manifest } = await built.result();
    assert.deepEqual(/** @type {any} */ (manifest).shelves, ['b', 'a']);
  });
});

/**
 * Renders `source` as the text of `file` on the page `pageUrl`.
 *
 * @param {any} ctx
 * @param {string} source
 * @param {{ file?: string, pageUrl?: string, idPrefix?: string }} [given]
 */
async function render(ctx, source, { file = 'content/books/a.md', pageUrl = '/a/', ...options } = {}) {
  const media = ctx.media.forText('book', { lookup: ctx.media.contentLookup(file), pageUrl, page: ctx.images.pageImagesOf(file) });
  return ctx.media.renderText('book', source, media, { ...options, file });
}

/** A plugin with the surface `book`. @param {Record<string, unknown>} fields */
const rendering = (fields) => plugin({ surfaces: { book: {} }, templates: './templates', ...fields });

/** The findings of a build that fails for them. @param {Awaited<ReturnType<typeof build>>} built */
async function findings(built) {
  await assert.rejects(built.promise, ReportError);
  return built.report()?.errors.map((issue) => [issue.file, issue.message]);
}

describe('the link check of the texts of a plugin', () => {
  it('checks a text rendered in "pages", and reports each finding once', async () => {
    const source = '[gone](gone.md) [root](/nowhere/) [p](project:none)\n\n![A](missing.png)\n';
    const late = rendering({
      pages: /** @param {any} ctx */ async (ctx) => {
        await render(ctx, source);
        await render(ctx, source, { pageUrl: '/b/' });
      },
    });
    assert.deepEqual(await findings(await build([late])), [
      ['content/books/a.md', "broken link 'gone.md'"],
      ['content/books/a.md', "unknown project 'none' in 'project:none' (the site has no projects)"],
      ['content/books/a.md', "missing image 'missing.png'"],
      ['content/books/a.md', "broken link '/nowhere/'"],
    ]);
  });

  it('judges the anchors of a target that is rendered in "pages"', async () => {
    /** @param {string} anchor */
    const shelf = (anchor) =>
      rendering({
        discover: /** @param {any} ctx */ (ctx) => ctx.links.target('content/books/emma.md', '/emma/'),
        prepare: /** @param {any} ctx */ (ctx) => render(ctx, `[Emma](emma.md#${anchor})\n`),
        pages: /** @param {any} ctx */ async (ctx) => {
          ctx.urls.claim('/emma/', { source: 's', type: 'book' });
          const { html } = await render(ctx, '## People\n', { file: 'content/books/emma.md', pageUrl: '/emma/' });
          ctx.output.page({ url: '/emma/', type: 'book', template: 'bookshelf/book.njk', data: { body: html }, meta: { title: 'Emma' } });
        },
      });
    await (await build([shelf('people')])).promise;
    assert.deepEqual(await findings(await build([shelf('gone')])), [
      ['content/books/a.md', "broken link 'emma.md#gone' (the target post has no heading or id 'gone')"],
    ]);
  });

  it('takes the ids of a text with "idPrefix" as its page holds them', async () => {
    /** @param {string} links */
    const shelf = (links) =>
      rendering({
        pages: /** @param {any} ctx */ async (ctx) => {
          await render(ctx, '## People\n\n[own](#people) ::video[A clip]{src="clip.mp4"}\n', { idPrefix: 'p-' });
          await render(ctx, links, { file: 'content/books/b.md' });
        },
      });
    await (await build([shelf('## Places\n\n[a](#p-people) [b](#places)\n')])).promise;
    assert.deepEqual(await findings(await build([shelf('[a](#people)\n')])), [
      ['content/books/b.md', "broken link '#people' (this post has no heading or id 'people')"],
    ]);
  });
});

describe('a link target that is a section of a page', () => {
  /**
   * A plugin whose page `/shelf/` holds the texts of `dune.md` and `emma.md`; the link of a post leads to `emma.md`.
   *
   * @param {{ complete?: boolean, target?: string, id?: string, strength?: string }} [options]
   */
  const shelf = ({ complete = true, target = '/shelf/#emma', id = 'emma', strength = 'strong' } = {}) => {
    /** @type {string[]} */
    const html = [];
    const texts = async (/** @type {any} */ ctx) => {
      html.push((await render(ctx, '## Sand\n\n[E](emma.md) [P](emma.md#people) [own](#people)\n', { file: 'content/books/dune.md', pageUrl: '/shelf/' })).html);
      html.push(`<section id="${id}">${(await render(ctx, '## People\n\n[own](#people) [D](dune.md#sand)\n', { file: 'content/books/emma.md', pageUrl: '/shelf/' })).html}</section>`);
    };
    return rendering({
      discover: (/** @type {any} */ ctx) => {
        ctx.urls.claim('/shelf/', { source: 'coffer.yaml', type: 'shelf', strength });
        ctx.links.target('content/books/dune.md', '/shelf/', { complete });
        ctx.links.target('content/books/emma.md', target, { complete });
      },
      prepare: (/** @type {any} */ ctx) => (complete ? texts(ctx) : undefined),
      pages: async (/** @type {any} */ ctx) => {
        if (!complete) await texts(ctx);
        ctx.output.page({ url: '/shelf/', type: 'shelf', template: 'bookshelf/book.njk', data: { body: html.join('') }, meta: { title: 'Shelf' } });
      },
    });
  };
  const post = (/** @type {string} */ links) => ({ 'content/notes/one.md': `---\ntitle: One\ndate: 2025-01-01\n---\n\n${links}\n` });

  for (const complete of [true, false]) {
    it(`gives the address with the fragment, and the ids of every text of the page${complete ? '' : ', also of late texts'}`, async () => {
      const built = await build([shelf({ complete })], post('[a](../books/emma.md) [b](../books/emma.md#people) [c](../books/emma.md#sand) [d](/shelf/#emma)'));
      await built.promise;
      const html = built.read('notes/one/index.html');
      for (const [text, href] of [['a', '/shelf/#emma'], ['b', '/shelf/#people'], ['c', '/shelf/#sand'], ['d', '/shelf/#emma']]) {
        assert.ok(html.includes(`<a href="${href}">${text}</a>`), text);
      }
      const page = built.read('shelf/index.html');
      for (const link of ['<a href="/shelf/#emma">E</a>', '<a href="/shelf/#people">P</a>', '<a href="/shelf/#sand">D</a>']) assert.ok(page.includes(link), link);
    });

    it(`fails for an id that the page does not have${complete ? '' : ', also with late texts'}`, async () => {
      assert.deepEqual(await findings(await build([shelf({ complete })], post('[a](../books/emma.md#gone)'))), [
        ['content/notes/one.md', "broken link '../books/emma.md#gone' (the target post has no heading or id 'gone')"],
      ]);
    });
  }

  it('fails for a page without the id of the section, and for a fragment that is no id', async () => {
    await failsWith(
      (await build([shelf({ id: 'other' })])).promise,
      'plugin "bookshelf": ctx.links.target gives content/books/emma.md the address /shelf/#emma, but the page has no id "emma"',
    );
    for (const target of ['/shelf/#', '/shelf/#a b', '/shelf/#a#b']) {
      await failsWith((await build([shelf({ target })])).promise, `plugin "bookshelf": ctx.links.target: the fragment of "${target}" is not an id`);
    }
    await failsWith(
      (await build([shelf({ target: '/gone/#emma' })])).promise,
      'plugin "bookshelf": ctx.links.target gives content/books/emma.md the page /gone/, which it did not write',
    );
  });

  it('has no page when a fallback claim of the page went to another instance', async () => {
    const yielding = plugin({
      discover: (/** @type {any} */ ctx) => {
        ctx.urls.claim('/', { source: 'coffer.yaml', type: 'shelf', strength: 'fallback' });
        ctx.links.target('content/books/emma.md', '/#emma');
      },
    });
    const link = '---\ntitle: One\ndate: 2025-01-01\n---\n\n[a](../books/emma.md)\n';
    await (await build([yielding], ROOT_BLOG)).promise;
    assert.deepEqual(await findings(await build([yielding], { ...ROOT_BLOG, 'content/notes/one.md': link })), [
      ['content/notes/one.md', "broken link '../books/emma.md' (this Markdown file is not a post)"],
    ]);
  });
});

describe('the files of a plugin', () => {
  /** @param {any} ctx @param {...string} urls */
  const claim = (ctx, ...urls) => urls.forEach((url) => ctx.urls.claim(url, { source: 'coffer.yaml', type: 'book' }));
  /** @param {(ctx: any) => unknown} run */
  const pages = (run) => rendering({ pages: run });

  it('are not replaced by a redirect', async () => {
    const before = pages((ctx) => {
      claim(ctx, '/x/index.html', '/x/');
      ctx.output.file('/x/index.html', 'x');
      ctx.output.redirect('/x/', '/');
    });
    await failsWith((await build([before])).promise, 'plugin "bookshelf": writes /x/, but x/index.html is already in the output');

    const after = pages((ctx) => {
      claim(ctx, '/x/index.html', '/x/');
      ctx.output.redirect('/x/', '/');
      ctx.output.file('/x/index.html', 'x');
    });
    await assert.rejects((await build([after])).promise, /^BuildError: coffer\.yaml: alias for \/x\/ would replace x\/index\.html, which is already in the output$/);
  });

  it('are not replaced by a later write of the build', async () => {
    const taken = pages((ctx) => {
      claim(ctx, '/search/index.html');
      ctx.output.file('/search/index.html', 'x');
    });
    await failsWith((await build([taken], ROOT_BLOG)).promise, 'plugin "bookshelf": search/index.html is written by the plugin and again by the build; claim another address');
  });

  it('are not replaced by a download of the CV', async () => {
    // The CV plugin claims its downloads, so the second writer fails at the claim.
    const files = { 'content/cv.yaml': 'basics: { name: Tove Marlowe }\ndownloads: [pdf]\n' };
    const taken = pages((ctx) => {
      claim(ctx, '/cv/tove-marlowe-cv.pdf');
      ctx.output.file('/cv/tove-marlowe-cv.pdf', 'x');
    });
    await assert.rejects(
      (await build([taken], files)).promise,
      /^BuildError: coffer\.yaml: the address \/cv\/tove-marlowe-cv\.pdf is also written by content\/cv\.yaml \(cv\); change one of them$/,
    );
  });

  it('need a claim and a free address for a download', async () => {
    /** @param {string} url @param {boolean} claimed */
    const download = (url, claimed) =>
      pages((ctx) => {
        if (claimed) claim(ctx, url);
        ctx.images.publishDownload({}, url, ctx.images.pageImagesOf('a.md'));
      });
    await failsWith((await build([download('/x.png', false)])).promise, 'plugin "bookshelf" writes /x.png without claiming it');
    await failsWith(
      (await build([download('/one/index.html', true)], ROOT_BLOG)).promise,
      'plugin "bookshelf": writes /one/index.html, but one/index.html is already in the output',
    );
  });

  it('are not replaced by a video of a text', async () => {
    const taken = pages(async (ctx) => {
      claim(ctx, '/a/clip.mp4');
      ctx.output.file('/a/clip.mp4', 'x');
      await render(ctx, '::video[A clip]{src="clip.mp4"}\n');
    });
    await assert.rejects((await build([taken])).promise, /would be published as \/a\/clip\.mp4, where another file is already/);
  });

  it('are the target of every redirect', async () => {
    const nowhere = pages((ctx) => {
      claim(ctx, '/x/');
      ctx.output.redirect('/x/', '/nowhere/');
    });
    await failsWith((await build([nowhere])).promise, 'plugin "bookshelf": ctx.output.redirect: /x/ leads to /nowhere/, which the site does not publish');
  });

  it('name the plugin when the manifest key of a file is taken', async () => {
    for (const [run, message] of /** @type {[(ctx: any) => void, string][]} */ ([
      [(ctx) => ctx.manifest.set('bookshelf', 1), 'plugin "bookshelf": ctx.manifest.set: the manifest key "bookshelf" is set twice'],
      [() => {}, 'plugin "bookshelf": ctx.output.file: the manifest key "bookshelf" is not a list'],
    ])) {
      const twice = pages((ctx) => {
        claim(ctx, '/x.txt', '/y.txt');
        ctx.output.file('/x.txt', 'x', { manifest: {} });
        run(ctx);
      });
      const other = pages((ctx) => {
        claim(ctx, '/y.txt');
        ctx.manifest.set('bookshelf', 1);
        ctx.output.file('/y.txt', 'y', { manifest: {} });
      });
      await failsWith((await build([message.includes('.set:') ? twice : other])).promise, message);
    }
  });
});

describe('the images of a page of a plugin', () => {
  /** @param {string[]} shown The texts the page shows. */
  const gallery = (shown) =>
    rendering({
      pages: /** @param {any} ctx */ async (ctx) => {
        const texts = { short: '![A dune.](dune.png)\n', long: '![A dune.](dune.png)\n\nMore.\n' };
        /** @type {Record<string, string>} */
        const html = {};
        for (const [name, source] of Object.entries(texts)) html[name] = (await render(ctx, source)).html;
        ctx.urls.claim('/a/', { source: 's', type: 'book' });
        const body = shown.map((name) => html[name]).join('<hr>');
        ctx.output.page({ url: '/a/', type: 'book', template: 'bookshelf/book.njk', data: { body }, meta: { title: 'A' } });
      },
    });

  it('serve the viewer for the one text that is shown, also when another is a part of it', async () => {
    const built = await build([gallery(['long'])]);
    await built.promise;
    assert.match(built.read('a/index.html'), /id="coffer-viewer"/);
  });

  it('cannot serve the viewer for two texts', async () => {
    await failsWith(
      (await build([gallery(['long', 'short'])])).promise,
      'the page /a/ shows the images of more than one text in the viewer; give all but one a surface with "viewer: false"',
    );
  });

  it('list one file once, however often its images are asked for', async () => {
    const twice = rendering({
      pages: /** @param {any} ctx */ async (ctx) => {
        await render(ctx, '::video[A clip]{src="clip.mp4"}\n');
        await render(ctx, '::video[A clip]{src="clip.mp4"}\n', { pageUrl: '/b/' });
      },
    });
    const files = { 'content/books/clip.mp4': mp4Bytes('clip', { location: '+53.0793+008.8017/' }) };
    const { exactLocations } = await (await build([twice], files, { site: '    location: { default: keep }\n' })).result();
    assert.deepEqual(exactLocations, [{ site: 'main', file: 'content/books/a.md', images: 0, videos: 1 }]);
  });
});

describe('what a plugin may not do', () => {
  /** @type {[string, (ctx: any) => unknown][]} */
  const unclaimed = [
    ['page', (ctx) => page(ctx, '/x/')],
    ['file', (ctx) => ctx.output.file('/x.txt', 'x')],
    ['feed', (ctx) => ctx.output.feed('/x.xml', { title: 'X', page: '/', entries: [] })],
    ['redirect', (ctx) => ctx.output.redirect('/x/', '/')],
    ['card', (ctx) => ctx.output.card('/x/', { title: 'X' })],
  ];
  for (const [name, run] of unclaimed) {
    it(`write without a claim: ${name}`, async () => {
      const built = await build([plugin({ pages: run })]);
      const url = { page: '/x/', file: '/x.txt', feed: '/x.xml', redirect: '/x/', card: '/x/' }[name];
      await failsWith(built.promise, `plugin "bookshelf" writes ${url} without claiming it`);
    });
  }

  /** @type {[string, string, (ctx: any) => unknown, string][]} */
  const refused = [
    ['write twice', '/x/', (ctx) => (page(ctx, '/x/'), page(ctx, '/x/')), 'plugin "bookshelf": writes /x/ twice'],
    ['warn with a strong claim', '/x/', (ctx) => ctx.urls.claim('/y/', { source: 's', type: 't', warning: 'w' }), 'plugin "bookshelf": ctx.urls.claim: "warning" is for a \'fallback\' claim only'],
    ['leave the output', '/x/', (ctx) => ctx.urls.claim('/../x/', { source: 's', type: 't' }), 'plugin "bookshelf": ctx.urls.claim: the address "/../x/" is not a site path such as "/books/"'],
    ['claim the manifest', '/x/', (ctx) => ctx.urls.claim('/.coffer-manifest.json', { source: 's', type: 't' }), 'plugin "bookshelf": ctx.urls.claim: the address "/.coffer-manifest.json" is a file that coffer writes'],
    ['give a field that nothing reads', '/x/', (ctx) => ctx.output.page({ url: '/x/', lastModified: 1 }), 'plugin "bookshelf": ctx.output.page: unknown field "lastModified"'],
    ['replace a variable of coffer', '/x/', (ctx) => ctx.output.page({ url: '/x/', type: 'book', template: 'bookshelf/book.njk', data: { nav: [] }, meta: { title: 'X' } }), 'plugin "bookshelf": ctx.output.page: "data.nav" is a variable that coffer gives'],
    ['search a page with no marked text', '/x/', (ctx) => ctx.output.page({ url: '/x/', type: 'book', template: '404.njk', search: true, meta: { title: 'X' } }), 'plugin "bookshelf": ctx.output.page: "search" is set, but the template of /x/ marks no text with data-pagefind-body'],
    ['set the key of another', '/x/', (ctx) => ctx.manifest.set('posts', []), 'plugin "bookshelf": the manifest key "posts" is not the name of the plugin, its only key'],
    ['set a value that JSON drops', '/x/', (ctx) => ctx.manifest.set('bookshelf', { a: undefined }), 'plugin "bookshelf": ctx.manifest.set: "bookshelf".a is not a value of JSON'],
    ['set a key twice', '/x/', (ctx) => (ctx.manifest.set('bookshelf', 1), ctx.manifest.set('bookshelf', 2)), 'plugin "bookshelf": ctx.manifest.set: "bookshelf" is set twice'],
    ['claim a prefix after "discover"', '/x/', (ctx) => ctx.urls.claimPrefix('/y/', { source: 's' }), 'plugin "bookshelf": ctx.urls.claimPrefix is not available in the phase "pages"'],
  ];
  for (const [what, url, run, message] of refused) {
    it(what, async () => {
      const built = await build([claiming(url, run)]);
      await failsWith(built.promise, message);
    });
  }

  it('write a claimed file in "finish", and no page', async () => {
    const file = plugin({
      pages: /** @param {any} ctx */ (ctx) => ctx.urls.claim('/late.txt', { source: 'coffer.yaml', type: 'late' }),
      finish: /** @param {any} ctx */ (ctx) => ctx.output.file('/late.txt', 'late'),
    });
    const built = await build([file]);
    await built.promise;
    assert.equal(built.read('late.txt'), 'late');
    const page = plugin({
      pages: /** @param {any} ctx */ (ctx) => ctx.urls.claim('/x/', { source: 'coffer.yaml', type: 'late' }),
      finish: /** @param {any} ctx */ (ctx) => ctx.output.page({ url: '/x/', type: 'book', template: '404.njk', meta: { title: 'X' } }),
    });
    await failsWith((await build([page])).promise, 'plugin "bookshelf": ctx.output.page is not available in the phase "finish"');
  });

  it('replace a page of the build', async () => {
    const built = await build([claiming('/tags/', (ctx) => page(ctx, '/tags/'))], ROOT_BLOG);
    await assert.rejects(built.promise, /^BuildError: coffer\.yaml: the address \/tags\/ is also written by content\/notes \(blogs\); change one of them$/);
  });

  it('register a link target after "discover"', async () => {
    const built = await build([plugin({ prepare: /** @param {any} ctx */ (ctx) => ctx.links.target('a.md', '/a/') })]);
    await failsWith(built.promise, 'plugin "bookshelf": ctx.links.target is not available in the phase "prepare"');
  });

  it('register a link target and write no page there', async () => {
    const built = await build([plugin({ discover: /** @param {any} ctx */ (ctx) => ctx.links.target('content/books/emma.md', '/emma/') })], {
      'content/books/dune.md': 'x',
    });
    await failsWith(built.promise, 'plugin "bookshelf": ctx.links.target gives content/books/emma.md the page /emma/, which it did not write');
  });

  it('register the file of a post', async () => {
    const built = await build([plugin({ discover: /** @param {any} ctx */ (ctx) => ctx.links.target('content/notes/one.md', '/one/') })]);
    await failsWith(built.promise, 'plugin "bookshelf": ctx.links.target: content/notes/one.md already has a page');
  });

  it('render a surface it did not declare', async () => {
    const built = await build([plugin({ prepare: /** @param {any} ctx */ (ctx) => ctx.media.forText('post-body', {}) })]);
    await failsWith(built.promise, 'plugin "bookshelf" renders the surface "post-body", which it did not declare');
  });

  it('give renderText an option that would be dropped, or no file', async () => {
    for (const [options, message] of /** @type {[object, string][]} */ ([
      [{ file: 'a.md', images: {} }, 'plugin "bookshelf": ctx.media.renderText: unknown field "images"'],
      [{}, 'plugin "bookshelf": ctx.media.renderText: "file", the source file of the text, must be a non-empty string'],
    ])) {
      const built = await build([
        plugin({
          surfaces: { book: {} },
          prepare: /** @param {any} ctx */ async (ctx) => {
            const media = ctx.media.forText('book', {
              lookup: ctx.media.contentLookup('a.md'),
              pageUrl: '/a/',
              page: ctx.images.pageImagesOf('a.md'),
            });
            await ctx.media.renderText('book', 'x', media, options);
          },
        }),
      ]);
      await failsWith(built.promise, message);
    }
  });
});
