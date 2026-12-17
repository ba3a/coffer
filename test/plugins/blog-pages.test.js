/**
 * The phase `pages` of the blogs in a real build (specs/plugins.md, sections
 * 6.3, 9.2 and 14.1): the pages of the posts and what is written with them.
 */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path, { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import sharp from 'sharp';

import { buildSites } from '../../src/build.js';
import { loadConfig } from '../../src/config.js';
import { isFileName } from '../../src/core/output.js';
import { definePlugin } from '../../src/plugins/api.js';

const root = mkdtempSync(join(tmpdir(), 'coffer-blog-pages-'));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

const GPX = `<?xml version="1.0"?>
<gpx version="1.1" creator="t" xmlns="http://www.topografix.com/GPX/1/1">
<trk><trkseg><trkpt lat="40.1" lon="44.5"/><trkpt lat="40.2" lon="44.6"/></trkseg></trk>
</gpx>
`;

/** @param {string} title @param {string} [more] @param {string} [body] */
const post = (title, more = '', body = 'Text.') => `---\ntitle: ${title}\ndate: 2025-01-01\n${more}---\n\n${body}\n`;

/**
 * @param {Record<string, string | Buffer>} files
 * @param {{ plugins?: ReturnType<typeof definePlugin>[], blogs?: string, site?: string }} [options]
 */
function build(files, { plugins = [], blogs = '[{ id: notes, dir: content/notes, prefix: notes }]', site = '' } = {}) {
  const dir = mkdtempSync(join(root, 'site-'));
  const all = { 'coffer.yaml': `sites:\n  - id: main\n    baseUrl: https://example.org\n    title: Main\n    blogs: ${blogs}\n${site}`, ...files };
  for (const [name, content] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  const promise = buildSites(loadConfig({ configPath: join(dir, 'coffer.yaml'), plugins }), { out: join(dir, 'dist'), onReport: () => {} });
  const path = (/** @type {string} */ file) => join(dir, 'dist', 'main', ...file.split('/'));
  return { promise, read: (/** @type {string} */ file) => readFileSync(path(file), 'utf8'), has: (/** @type {string} */ file) => existsSync(path(file)) };
}

/** A plugin that is always on. @param {Record<string, unknown>} more */
const plugin = (more) => definePlugin(/** @type {any} */ ({ name: 'shelf', apiVersion: 1, instances: 'one', trigger: 'always', ...more }));

/** @param {Promise<unknown>} promise @param {string} message */
const failsWith = (promise, message) =>
  assert.rejects(promise, (error) => {
    assert.equal(/** @type {Error} */ (error).message, message);
    return true;
  });

const one = { 'content/notes/one.md': post('One') };

describe('the pages of the posts', () => {
  it('are written by the blogs, not by the build', () => {
    const source = readFileSync(new URL('../../src/build.js', import.meta.url), 'utf8');
    for (const name of ["'post.njk'", 'renderShareText', 'createFeedEntry', "manifest.add('posts'", '.gpx`']) assert.ok(!source.includes(name), name);
  });

  it('have the slot "post.after-body" at the end, with the blog, the slug and the address', async () => {
    const filling = plugin({ slots: { 'post.after-body': (/** @type {unknown} */ data) => `<p id="filled">${JSON.stringify(data)}</p>` } });
    const built = build(one, { plugins: [filling] });
    await built.promise;
    assert.match(built.read('notes/one/index.html'), /<p id="filled">\{"blog":"notes","slug":"one","url":"\/notes\/one\/"\}<\/p>[\s\S]*<\/article>/);
  });

  it('leave the slot out when a theme replaces the block "project_blocks"', async () => {
    const filling = plugin({ slots: { 'post.after-body': () => '<p id="filled"></p>' } });
    const files = { ...one, 'theme/templates/post.njk': '{% extends "coffer:post.njk" %}\n{% block project_blocks %}<p id="own"></p>{% endblock %}\n' };
    const built = build(files, { plugins: [filling], site: '    theme: theme\n' });
    await built.promise;
    const html = built.read('notes/one/index.html');
    assert.match(html, /id="own"/);
    assert.doesNotMatch(html, /id="filled"/);
  });

  it('may have a theme that marks no text for the search', async () => {
    const files = { ...one, 'theme/templates/post.njk': '<p>{{ post.slug }}</p>\n' };
    const built = build(files, { site: '    theme: theme\n' });
    await built.promise;
    assert.equal(built.read('notes/one/index.html'), '<p>one</p>\n');
  });

  it('keep a track whose name has a space beside the post', async () => {
    const built = build({ 'content/notes/walk/index.md': post('Walk'), 'content/notes/walk/long loop.gpx': GPX }, { blogs: '[{ id: notes, dir: content/notes, prefix: notes, shareSummary: true }]' });
    const [{ manifest }] = await built.promise;
    assert.equal(built.read('notes/walk/long loop.gpx'), GPX);
    assert.ok(built.has('notes/walk/long loop.geojson'));
    assert.ok(built.has('notes/walk/share.txt'));
    assert.equal(manifest.posts[0].tracks[0].gpx, '/notes/walk/long%20loop.gpx');
  });
});

describe('the addresses of the posts', () => {
  it('are claimed: a plugin cannot claim one, or claim below the prefix of a blog', async () => {
    const claiming = plugin({ pages: (/** @type {any} */ ctx) => ctx.urls.claim('/notes/one/', { source: 'x', type: 'page' }) });
    // The prefix refuses the first claim; at the root, the claim of the post refuses the second.
    await assert.rejects(build(one, { plugins: [claiming] }).promise, /x: the address \/notes\/one\/ is also written by content\/notes \(blogs\)/);
    const atRoot = plugin({ pages: (/** @type {any} */ ctx) => ctx.urls.claim('/one/', { source: 'x', type: 'page' }) });
    await failsWith(
      build(one, { plugins: [atRoot], blogs: "[{ id: notes, dir: content/notes, prefix: '' }]" }).promise,
      'x: the address /one/ is also written by content/notes/one.md (blogs); change one of them',
    );
  });

  it('fail when the index of another blog would replace a post', async () => {
    const built = build(
      { 'content/notes/more.md': post('More'), 'content/more/two.md': post('Two') },
      { blogs: "[{ id: notes, dir: content/notes, prefix: '' }, { id: more, dir: content/more }]" },
    );
    await failsWith(built.promise, 'content/notes/more.md: the address /more/ is also written by content/more (blogs); change one of them');
  });

  it('may be below a name that the build writes itself, when the configuration accepts it', async () => {
    const built = build({ 'content/notes/img.md': post('Img') }, { blogs: "[{ id: notes, dir: content/notes, prefix: '' }]" });
    await built.promise;
    assert.match(built.read('img/index.html'), /Img/);
  });
});

describe('the lists of the blogs', () => {
  it('are written by the blogs, with their feeds and the search page', async () => {
    const built = build({ 'content/notes/one.md': post('One', 'tags: [a]\nseries: s\n') }, { blogs: '[{ id: notes, dir: content/notes, prefix: notes }]' });
    const [{ manifest }] = await built.promise;
    for (const file of ['notes/index.html', 'notes/tags/a/index.html', 'notes/series/s/index.html', 'notes/search/index.html', 'notes/tags/a/feed.xml', 'notes/series/s/feed.xml']) {
      assert.ok(built.has(file), file);
    }
    assert.deepEqual(manifest.feeds.map((feed) => [feed.type, feed.blog]), [['blog', 'notes'], ['series', 'notes'], ['tag', 'notes']]);
  });

  // The second page and the series of the blog at the root are below the prefix of the other blog, which has no page there.
  for (const prefix of ['page', 'series']) {
    it(`of a blog at the root may lie below another blog "${prefix}"`, async () => {
      const built = build(
        { 'content/notes/one.md': post('One', 'series: s\n'), 'content/notes/two.md': post('Two'), 'content/other/post.md': post('Other') },
        { blogs: `[{ id: notes, dir: content/notes, prefix: '', index: { type: full, pageSize: 1 } }, { id: other, dir: content/other, prefix: ${prefix} }]` },
      );
      await built.promise;
      assert.ok(built.has('page/2/index.html'));
      assert.ok(built.has('series/s/index.html'));
    });
  }

  it('fail when the index of another blog is at the address of the tag pages', async () => {
    const built = build(
      { 'content/notes/one.md': post('One'), 'content/more/two.md': post('Two') },
      { blogs: "[{ id: notes, dir: content/notes, prefix: '' }, { id: more, dir: content/more, prefix: tags }]" },
    );
    await failsWith(built.promise, 'content/more: the address /tags/ is also written by content/notes (blogs); change one of them');
  });

  it('give the date of the next scheduled post, not that of a draft', async () => {
    const at = (/** @type {string} */ date, more = '') => `---\ntitle: T\ndate: ${date}\n${more}---\n\nText.\n`;
    const built = build({ 'content/notes/a.md': at('2999-01-02'), 'content/notes/b.md': at('2999-01-01', 'draft: true\n'), 'content/notes/c.md': at('2025-01-01') });
    const [{ manifest }] = await built.promise;
    assert.equal(manifest.buildInfo.nextScheduledAt, '2999-01-02T00:00:00.000Z');
  });
});

describe('the members for the pages of a built-in plugin', () => {
  const own = (/** @type {(ctx: any) => unknown} */ run) =>
    plugin({
      pages: (/** @type {any} */ ctx) => {
        ctx.urls.claim('/x/', { source: 's', type: 't' });
        return run(ctx);
      },
    });
  const meta = { title: 'X' };
  const page = { url: '/x/', type: 't', template: '404.njk', meta };

  /** @type {[string, (ctx: any) => unknown, string][]} */
  const refused = [
    ['a file beside a page that is not a name', (ctx) => ctx.output.beside('/x/', 'a/b', ''), 'ctx.output.beside: "a/b" is not the name of a file'],
    ['a feed of a list, which is for built-in plugins', (ctx) => ctx.output.listFeed('/x/feed.xml', {}), 'ctx.output.listFeed is for built-in plugins; write a feed with ctx.output.feed'],
    ['a deferred page that is no function', (ctx) => ctx.output.defer('later'), 'ctx.output.defer needs a function'],
    ['a warning without a message', (ctx) => ctx.output.warn(''), 'ctx.output.warn: the message must be a non-empty string'],
    ['a claim below the prefix of another', (ctx) => ctx.urls.claim('/y/', { source: 's', type: 't', inPrefix: true }), 'ctx.urls.claim: unknown field "inPrefix"'],
    ['a title in the manifest that is no text', (ctx) => ctx.output.page({ ...page, title: 1 }), 'ctx.output.page: "title" must be a non-empty string'],
    ['a viewer offset that is no number', (ctx) => ctx.media.renderMaps({}, { file: 'a.md', tracks: [], url: '/x/', enabled: true, viewerOffset: -1 }), 'ctx.media.renderMaps: "viewerOffset" must be a whole number, 0 or more'],
    ['a second file of one name', (ctx) => [1, 2].forEach(() => ctx.output.beside('/x/', 'a.txt', '')), 'writes /x/a.txt, but x/a.txt is already in the output'],
    ['a claim in a folder of the build', (ctx) => ctx.urls.claim('/img/', { source: 's', type: 't', inReserved: true }), 'ctx.urls.claim: unknown field "inReserved"'],
    ['old addresses that are no list', (ctx) => ctx.output.redirectFrom('/x/', '/y/', 's'), 'ctx.output.redirectFrom: the old addresses must be a list'],
    ['a date that is none', (ctx) => ctx.output.page({ ...page, modified: 'today' }), 'ctx.output.page: "modified" must be a date'],
    ['typography that is no object', (ctx) => ctx.output.page({ ...page, typography: false }), 'ctx.output.page: "typography" must be an object, such as resolvePostTypography gives'],
    ['a template above the template folders', (ctx) => ctx.output.page({ ...page, template: '../404.njk' }), 'ctx.output.page: "template" "../404.njk" is not a template name such as "shelf/page.njk"'],
    ['a template with a "\\" above the template folders', (ctx) => ctx.templates.render('coffer:..\\404.njk'), 'ctx.templates.render: the template "coffer:..\\404.njk" is not a template name such as "shelf/page.njk"'],
    ['an absolute template', (ctx) => ctx.templates.render('/404.njk'), 'ctx.templates.render: the template "/404.njk" is not a template name such as "shelf/page.njk"'],
    ['a folder of the build in another case', (ctx) => ctx.urls.claim('/Img/x/', { source: 's', type: 't' }), 'ctx.urls.claim: "/Img/x/" differs only in case from "/img", which coffer writes'],
    ['links rewritten for what is no address', (ctx) => ctx.media.rewriteLinks('content/notes/one.md', '/x/../', ''), 'ctx.media.rewriteLinks: the address "/x/../" is not a site path such as "/books/"'],
    ['an image published for what is no address', (ctx) => ctx.images.publishImage({}, '/x\\y/', 'body', {}, {}), 'ctx.images.publishImage: the address of the page "/x\\y/" is not a site path such as "/books/"'],
    ['"assets" that is no boolean', (ctx) => ctx.output.page({ ...page, assets: {} }), 'ctx.output.page: "assets" must be true or false'],
  ];
  for (const [what, run, message] of refused) {
    it(`refuse ${what}`, async () => {
      await failsWith(build(one, { plugins: [own(run)] }).promise, `plugin "shelf": ${message}`);
    });
  }

  // Windows reads these names as a path, a drive or a stream of a file; elsewhere they name a file.
  for (const name of ['..\\..\\x', 'a\\b', 'c:x', 'ab:stream', 'a?']) {
    it(`refuse, on Windows, a file beside a page named ${JSON.stringify(name)}`, { skip: process.platform !== 'win32' }, async () => {
      await failsWith(build(one, { plugins: [own((ctx) => ctx.output.beside('/x/', name, ''))] }).promise, `plugin "shelf": ctx.output.beside: "${name}" is not the name of a file`);
    });
  }

  it('tell a file name from a path by the rules of the system', () => {
    for (const name of ['a.gpx', 'long loop.gpx', '..a', 'a.', 'маршрут.gpx']) {
      assert.ok(isFileName(name, path.win32), name);
      assert.ok(isFileName(name, path.posix), name);
    }
    for (const name of ['', '.', '..', 'a/b', 'a/', '/a', 'a\0b']) {
      assert.ok(!isFileName(name, path.win32), name);
      assert.ok(!isFileName(name, path.posix), name);
    }
    for (const name of ['a\\b', '..\\x', '\\x', 'c:x', 'ab:stream', 'a::$DATA', 'a?', 'a*', 'a|b', '<a>', '"a"', 'a\nb']) {
      assert.ok(!isFileName(name, path.win32), name);
      assert.ok(isFileName(name, path.posix), name);
    }
  });

  it('refuse a prefix in a folder of the build in another case', async () => {
    const claiming = plugin({ discover: (/** @type {any} */ ctx) => ctx.urls.claimPrefix('/Assets/x/', { source: 's' }) });
    await failsWith(build(one, { plugins: [claiming] }).promise, 'plugin "shelf": ctx.urls.claimPrefix: "/Assets/x/" differs only in case from "/assets", which coffer writes');
  });

  it('read a relative source file from the folder of the configuration', async () => {
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#000' } }).png().toBuffer();
    const reading = plugin({
      pages: async (/** @type {any} */ ctx) => {
        ctx.images.assertFileSize({ file: 'content/notes/dot.png', name: 'the dot' });
        await ctx.images.process('content/notes/dot.png');
        await ctx.images.download('content/notes/dot.png');
      },
    });
    await build({ ...one, 'content/notes/dot.png': png }, { plugins: [reading] }).promise;
  });

  // Each leads a visitor of the old address to nothing: no page, or one in another case only.
  for (const [member, run, from, to] of /** @type {[string, (ctx: any) => unknown, string, string][]} */ ([
    ['redirectFrom', (ctx) => ctx.output.redirectFrom('/x/', ['/old/'], 's'), '/old/', '/x/'],
    ['redirect', (ctx) => ctx.output.redirect('/x/', '/nowhere/'), '/x/', '/nowhere/'],
    ['redirect', (ctx) => ctx.output.redirect('/x/', '/Notes/one/'), '/x/', '/Notes/one/'],
  ])) {
    it(`refuse ${member} to ${to}, which the site does not publish`, async () => {
      await failsWith(build(one, { plugins: [own(run)] }).promise, `plugin "shelf": ctx.output.${member}: ${from} leads to ${to}, which the site does not publish`);
    });
  }

  it('write a redirect to a page that is written', async () => {
    const built = build(one, { plugins: [own((ctx) => (ctx.output.page(page), ctx.output.redirectFrom('/x/', ['/old/'], 's')))] });
    await built.promise;
    assert.match(built.read('old/index.html'), /url=\/x\//);
  });

  for (const name of ['build-info.json', '.coffer-manifest.json']) {
    it(`fail when the build writes ${name} over a file of a plugin`, async () => {
      const writing = plugin({
        pages: (/** @type {any} */ ctx) => {
          ctx.urls.claim('/', { source: 's', type: 't' });
          ctx.output.beside('/', name, 'own');
        },
      });
      await failsWith(
        build(one, { plugins: [writing], site: '    disable: [home]\n' }).promise,
        `plugin "shelf": ${name} is written by the plugin and again by the build; claim another address`,
      );
    });
  }

  for (const [what, run] of /** @type {[string, (ctx: any) => unknown][]} */ ([
    ['beside', (ctx) => ctx.output.beside('/y/', 'a.txt', '')],
    ['redirectFrom', (ctx) => ctx.output.redirectFrom('/y/', [], 's')],
  ])) {
    it(`need a claim: ${what}`, async () => {
      await failsWith(build(one, { plugins: [own(run)] }).promise, 'plugin "shelf" writes /y/ without claiming it');
    });
  }
});
