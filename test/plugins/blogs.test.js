/**
 * The phases `discover` and `prepare` of the blogs in a real build
 * (specs/plugins.md, sections 7.3 and 14.1).
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';

import { buildSites } from '../../src/build.js';
import { loadConfig } from '../../src/config.js';
import { definePlugin } from '../../src/plugins/api.js';
import { ReportError } from '../../src/report.js';

const root = mkdtempSync(join(tmpdir(), 'coffer-blogs-'));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

/**
 * @param {string} title
 * @param {string} date
 * @param {string} [more] Further front matter.
 * @param {string} [body]
 */
const post = (title, date, more = '', body = 'Text.') => `---\ntitle: ${title}\ndate: ${date}\n${more}---\n\n${body}\n`;

/**
 * @param {ReturnType<typeof definePlugin>[]} plugins
 * @param {Record<string, string>} files
 * @param {{ blogs?: string, site?: string }} [options]
 */
function build(plugins, files, { blogs = '[{ id: notes, dir: content/notes, prefix: notes }]', site = '' } = {}) {
  const dir = mkdtempSync(join(root, 'site-'));
  const all = { 'coffer.yaml': `sites:\n  - id: main\n    baseUrl: https://example.org\n    title: Main\n    blogs: ${blogs}\n${site}`, ...files };
  for (const [name, content] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  const config = loadConfig({ configPath: join(dir, 'coffer.yaml'), plugins });
  /** @type {import('../../src/report.js').ReportData | undefined} */
  let report;
  const promise = buildSites(config, { out: join(dir, 'dist'), onReport: (data) => (report = data) });
  return {
    dir,
    promise,
    report: () => report,
    read: (/** @type {string} */ file) => readFileSync(join(dir, 'dist', 'main', ...file.split('/')), 'utf8'),
  };
}

/** A plugin that uses the service `posts`. @param {Record<string, unknown>} hooks */
const reader = (hooks) =>
  definePlugin(/** @type {any} */ ({ name: 'reader', apiVersion: 1, instances: 'one', trigger: 'always', uses: [{ name: 'posts' }], postKeys: ['a', 'mood', 'rating', 'shelf'], ...hooks }));

/** A plugin that adds to every blog. @param {(posts: any) => unknown} add */
const extending = (add) => reader({ discover: (/** @type {any} */ ctx) => ctx.services.extend('posts').forEach(add) });

/** @param {Promise<unknown>} promise @param {string} message */
const failsWith = (promise, message) =>
  assert.rejects(promise, (error) => {
    assert.equal(/** @type {Error} */ (error).message, message);
    return true;
  });

describe('posts.frontMatter.add', () => {
  const rating = extending((posts) =>
    posts.frontMatter.add({
      key: 'rating',
      type: 'number',
      validate: (/** @type {unknown} */ value, /** @type {any} */ found) =>
        typeof value === 'number' ? undefined : `must be a number, in the post "${found.title}"`,
    }));

  it('reports a value that the validator refuses with the file of the post', async () => {
    const built = build([rating], {
      'content/notes/bad.md': post('Bad', '2025-01-02', 'rating: high\n'),
      'content/notes/good.md': post('Good', '2025-01-01', 'rating: 5\n'),
    });
    await assert.rejects(built.promise, ReportError);
    assert.deepEqual(built.report()?.errors, [{ site: 'main', file: 'content/notes/bad.md', message: 'rating: must be a number, in the post "Bad"' }]);
  });

  it('names the place of an entry after the key, without a colon, for a message that starts with "["', async () => {
    const tags = extending((posts) =>
      posts.frontMatter.add({
        key: 'mood',
        type: 'list',
        of: 'string',
        validate: (/** @type {unknown} */ value) => (Array.isArray(value) ? value.flatMap((item, index) => (typeof item === 'string' ? [] : [`[${index}]: must be a string`])) : 'must be a list'),
      }));
    const built = build([tags], { 'content/notes/bad.md': post('Bad', '2025-01-02', 'mood: [a, 2]\n') });
    await assert.rejects(built.promise, ReportError);
    assert.deepEqual(built.report()?.errors, [{ site: 'main', file: 'content/notes/bad.md', message: 'mood[1]: must be a string' }]);
  });

  it('refuses a bad value in a draft and in a post with a future date', async () => {
    const built = build([rating], {
      'content/notes/draft.md': post('Draft', '2025-01-02', 'draft: true\nrating: high\n'),
      'content/notes/later.md': post('Later', '2999-01-01', 'rating: high\n'),
    });
    await assert.rejects(built.promise, ReportError);
    assert.deepEqual(
      built.report()?.errors.map((error) => error.file),
      ['content/notes/later.md', 'content/notes/draft.md'],
    );
  });

  it('leaves a refused value out of "extra"', async () => {
    /** @type {any[]} */
    const seen = [];
    const plugin = reader({
      discover: (/** @type {any} */ ctx) =>
        ctx.services.extend('posts').forEach((/** @type {any} */ posts) => {
          posts.frontMatter.add({ key: 'mood', type: 'string', validate: () => 'no' });
          posts.frontMatter.add({ key: 'shelf', type: 'string' });
        }),
      prepare: (/** @type {any} */ ctx) => ctx.services.all('posts').forEach((/** @type {any} */ posts) => seen.push(...posts.all())),
    });
    await assert.rejects(build([plugin], { 'content/notes/one.md': post('One', '2025-01-01', 'mood: calm\nshelf: top\n') }).promise, ReportError);
    assert.deepEqual(seen.map((view) => view.extra), [{ shelf: 'top' }]);
  });

  it('puts the value into "extra" of the post', async () => {
    /** @type {any[]} */
    const seen = [];
    const collect = reader({
      discover: (/** @type {any} */ ctx) => ctx.services.extend('posts').forEach((/** @type {any} */ posts) => posts.frontMatter.add({ key: 'mood', type: 'string' })),
      prepare: (/** @type {any} */ ctx) => ctx.services.all('posts').forEach((/** @type {any} */ posts) => seen.push(...posts.all())),
    });
    await build([collect], { 'content/notes/one.md': post('One', '2025-01-01', 'mood: calm\n') }).promise;
    assert.deepEqual(seen.map((view) => view.extra), [{ mood: 'calm' }]);
  });

  /** @type {[string, object, string][]} */
  const refused = [
    ['a key of the blogs', { key: 'title', type: 'string' }, 'posts.frontMatter.add: the key "title" is a key of the blogs'],
    ['the name of the YAML box', { key: 'more', type: 'string' }, 'posts.frontMatter.add: the key "more" is the name of the YAML box of the editor form'],
    ['a field that nothing reads', { key: 'a', type: 'string', hint: 'x' }, 'posts.frontMatter.add: unknown field "hint"'],
    ['a "required" that is not a boolean', { key: 'a', type: 'string', required: 'yes' }, 'posts.frontMatter.add: "required" of "a" must be true or false'],
    ['an enum without values', { key: 'a', type: 'enum' }, 'posts.frontMatter.add: "values" of "a" must be a list of non-empty strings'],
    ['an unknown type', { key: 'a', type: 'money' }, 'posts.frontMatter.add: "type" of "a" must be one of string, text, markdown, date, datetime, number, boolean, url, image, file, enum, list, amounts'],
    ['a bad key', { key: 'a b', type: 'string' }, 'posts.frontMatter.add: "key" must match [a-zA-Z][a-zA-Z0-9_]*'],
  ];
  for (const [what, spec, message] of refused) {
    it(`refuses ${what}`, async () => {
      await failsWith(build([extending((posts) => posts.frontMatter.add(spec))], {}).promise, message);
    });
  }

  it('refuses a key that is added twice', async () => {
    const twice = extending((posts) => [1, 2].forEach(() => posts.frontMatter.add({ key: 'a', type: 'string' })));
    await failsWith(build([twice], {}).promise, 'posts.frontMatter.add: the key "a" is added twice');
  });
});

describe('posts.page.add', () => {
  const files = { 'content/notes/one.md': post('One', '2025-01-01') };

  it('adds variables and feed links to the page of a post', async () => {
    const adding = extending((posts) =>
      posts.page.add((/** @type {any} */ found) => ({ data: { shelf: found.slug }, feedLinks: [{ url: '/shelf/feed.xml', title: `About ${found.title}` }] })));
    const built = build([adding], files);
    await built.promise;
    assert.match(built.read('notes/one/index.html'), /title="About One" href="\/shelf\/feed\.xml"|href="\/shelf\/feed\.xml"[^>]*title="About One"/);
  });

  /** @type {[string, () => unknown, string][]} */
  const refused = [
    ['a variable of the blogs', () => ({ data: { post: 1 } }), 'posts.page.add: "data.post" is a variable that the blogs give'],
    ['a field that nothing reads', () => ({ date: 1 }), 'posts.page.add: the function must return nothing, or an object of "data" and "feedLinks"'],
  ];
  for (const [what, adder, message] of refused) {
    it(`refuses ${what}`, async () => {
      await failsWith(build([extending((posts) => posts.page.add(adder))], files).promise, message);
    });
  }

  it('refuses a variable that two functions give', async () => {
    const twice = extending((posts) => [1, 2].forEach(() => posts.page.add(() => ({ data: { shelf: 'top' } }))));
    await failsWith(build([twice], files).promise, 'posts.page.add: "data.shelf" is given twice');
  });
});

describe('the service "posts"', () => {
  it('gives the blog, its posts and their feed entries', async () => {
    /** @type {Record<string, any>} */
    const seen = {};
    const plugin = reader({
      prepare: (/** @type {any} */ ctx) => {
        const posts = ctx.services.get('posts', 'notes');
        seen.blog = { ...posts.blog };
        seen.all = posts.all();
        seen.byFile = posts.byFile('content/notes/one.md');
        seen.missing = posts.byFile('content/notes/none.md');
        seen.early = posts.feedEntry(seen.byFile);
        seen.posts = posts;
      },
      finish: () => {
        seen.entry = seen.posts.feedEntry(seen.byFile);
        seen.card = seen.byFile.card;
      },
    });
    await build([plugin], {
      'content/notes/one.md': post('One "quoted"', '2025-01-01', 'tags: [tools]\nsummary: Short.\n'),
      'content/notes/two.md': post('Two', '2025-02-01'),
      'content/notes/later.md': post('Later', '2999-01-01'),
    }).promise;

    assert.deepEqual(seen.blog, { id: 'notes', title: 'Main', url: '/notes/', lang: 'en' });
    assert.deepEqual(seen.all.map((/** @type {any} */ view) => view.slug), ['two', 'one']);
    assert.equal(seen.byFile, seen.all[1]);
    assert.equal(seen.missing, undefined);
    assert.equal(seen.byFile.url, '/notes/one/');
    assert.equal(seen.byFile.titleHtml, 'One “Quoted”');
    assert.equal(seen.byFile.date, '2025-01-01T00:00:00.000Z');
    assert.equal(seen.byFile.summary, 'Short.');
    assert.equal(seen.byFile.published, true);
    assert.deepEqual(seen.byFile.tags, ['tools']);
    assert.ok(Object.isFrozen(seen.byFile) && Object.isFrozen(seen.byFile.tags) && Object.isFrozen(seen.all));
    assert.equal(seen.early, undefined);
    assert.equal(seen.entry.url, 'https://example.org/notes/one/');
    assert.match(seen.card, /^\//);
  });

  it('gives the page of a tag as written, also of a parent, and the unpublished posts that have a tag', async () => {
    /** @type {any} */
    let posts;
    const plugin = reader({ prepare: (/** @type {any} */ ctx) => (posts = ctx.services.get('posts', 'notes')) });
    const { dir, promise } = build([plugin], {
      'content/notes/tags.yaml': 'tools: { name: My tools }\nunused: { name: Unused }\n',
      'content/notes/one.md': post('One', '2025-01-01', 'tags: [tools/sharp things]\n'),
      'content/notes/draft.md': post('Draft', '2025-01-02', 'tags: [tools/saws]\ndraft: true\n'),
      'content/notes/later.md': post('Later', '2999-01-01', 'tags: [tools]\n'),
    });
    await promise;

    assert.deepEqual(posts.tagLink('Tools / Sharp  things'), { path: 'tools/sharp-things', name: 'sharp things', url: '/notes/tags/tools/sharp-things/' });
    assert.deepEqual(posts.tagLink('tools/sharp-things'), posts.all()[0].tagLinks[0]);
    assert.deepEqual(posts.tagLink('tools'), { path: 'tools', name: 'My tools', url: '/notes/tags/tools/' });
    for (const tag of ['tools/saws', 'unused', 'tool', 'a//b']) assert.equal(posts.tagLink(tag), undefined, tag);

    const [later, draft] = [['Later', 'later.md', false], ['Draft', 'draft.md', true]].map(([title, file, isDraft]) => ({ title, file: join(dir, 'content', 'notes', String(file)), draft: isDraft }));
    assert.deepEqual(posts.unpublishedPosts('Tools'), [later, draft]);
    assert.deepEqual(posts.unpublishedPosts('tools/saws'), [draft]);
    for (const tag of ['tools/sharp things', 'a//b']) assert.deepEqual(posts.unpublishedPosts(tag), [], tag);
    assert.ok(Object.isFrozen(posts.tagLink('tools')) && Object.isFrozen(posts.unpublishedPosts('tools')) && Object.isFrozen(posts.unpublishedPosts('tools')[0]));
  });
});

describe('the values of the service "posts"', () => {
  it('escapes "titleHtml" for HTML', async () => {
    /** @type {any[]} */
    const seen = [];
    const plugin = reader({ prepare: (/** @type {any} */ ctx) => seen.push(...ctx.services.get('posts', 'notes').all()) });
    await build([plugin], { 'content/notes/one.md': post("'A <b> & C'", '2025-01-01') }).promise;
    assert.equal(seen[0].title, 'A <b> & C');
    assert.doesNotMatch(seen[0].titleHtml, /<|&(?!amp;|lt;|gt;)/);
    assert.match(seen[0].titleHtml, /&lt;[Bb]&gt;/);
    assert.match(seen[0].titleHtml, /&amp;/);
  });

  it('gives a feed entry that shares nothing with the written feed', async () => {
    /** @type {any} */
    let entry;
    /** @type {any} */
    let posts;
    const plugin = reader({
      prepare: (/** @type {any} */ ctx) => (posts = ctx.services.get('posts', 'notes')),
      finish: () => (entry = posts.feedEntry(posts.all()[0])),
    });
    await build([plugin], { 'content/notes/one.md': post('One', '2025-01-01', 'tags: [tools]\n') }).promise;
    assert.ok(Object.isFrozen(entry) && Object.isFrozen(entry.categories) && Object.isFrozen(entry.categories[0]));
    assert.equal(entry.published.toISOString(), '2025-01-01T00:00:00.000Z');
  });
});

describe('the build', () => {
  it('leaves the discovery and the rendering of posts to the blogs', () => {
    const source = readFileSync(new URL('../../src/build.js', import.meta.url), 'utf8');
    for (const name of ['discoverPosts', 'loadTagMeta', 'loadTracks', "'post-body'"]) assert.ok(!source.includes(name), name);
  });
});

describe('the members that render and register the posts', () => {
  const files = { 'content/x.md': 'x', 'content/notes/one.md': post('One', '2025-01-01') };
  /** @param {string} phase @param {(ctx: any) => unknown} run */
  const external = (phase, run) =>
    definePlugin(/** @type {any} */ ({ name: 'shelf', apiVersion: 1, instances: 'one', trigger: 'always', surfaces: { book: {} }, [phase]: run }));
  /** @param {object} options */
  const rendering = (options) =>
    external('prepare', async (ctx) => {
      const media = ctx.media.forText('book', { lookup: ctx.media.contentLookup('content/x.md'), pageUrl: '/x/', page: ctx.images.pageImagesOf('content/x.md') });
      await ctx.media.renderText('book', 'x', media, { file: 'content/x.md', ...options });
    });
  /** @param {object} options */
  const registering = (options) => external('discover', (ctx) => ctx.links.target('content/x.md', '/x/', options));

  /** @type {[string, ReturnType<typeof definePlugin>, string][]} */
  const refused = [
    ['an unchecked text that was never checked', rendering({ linkCheck: false }), 'ctx.media.renderText: "linkCheck: false" is for a text that was rendered with the check before'],
    ['a "finish" that is no boolean', rendering({ finish: 1 }), 'ctx.media.renderText: "finish" must be true or false'],
    ['an unknown option of a target', registering({ draft: true }), 'ctx.links.target: unknown field "draft"'],
    ['an unknown kind of source', registering({ as: 'page' }), 'ctx.links.target: "as" must be \'folder\' or \'file\''],
    ['an unknown reason for no page', registering({ unbuilt: true }), 'ctx.links.target: "unbuilt" must be \'draft\' or \'scheduled\''],
  ];
  for (const [what, plugin, message] of refused) {
    it(`refuse ${what}`, async () => {
      await failsWith(build([plugin], files).promise, `plugin "shelf": ${message}`);
    });
  }
});

describe('a post file that a plugin also reads', () => {
  it('takes no anchor from a text that a plugin renders for another page', async () => {
    const shelf = definePlugin(/** @type {any} */ ({
      name: 'shelf',
      apiVersion: 1,
      instances: 'one',
      trigger: 'always',
      surfaces: { book: {} },
      prepare: async (/** @type {any} */ ctx) => {
        const file = 'content/notes/one.md';
        const media = ctx.media.forText('book', { lookup: ctx.media.contentLookup(file), pageUrl: '/x/', page: ctx.images.pageImagesOf(file) });
        await ctx.media.renderText('book', '## Only there', media, { file });
      },
    }));
    const built = build([shelf], { 'content/notes/one.md': post('One', '2025-01-01', '', '[there](#only-there)') });
    await assert.rejects(built.promise, ReportError);
    assert.deepEqual(built.report()?.errors.map((error) => error.file), ['content/notes/one.md']);
  });
});

describe('the addresses of a blog', () => {
  const claiming = (/** @type {string} */ url) => reader({ discover: (/** @type {any} */ ctx) => ctx.urls.claim(url, { source: 'x', type: 'page' }) });
  const files = { 'content/notes/one.md': post('One', '2025-01-01') };

  it('are its prefix', async () => {
    await assert.rejects(build([claiming('/notes/own/')], files).promise, /content\/notes: the address \/notes\/own\/ is also written by x \(reader\)/);
  });

  it('are "/" for a blog at the root', async () => {
    await assert.rejects(build([claiming('/')], files, { blogs: "[{ id: notes, dir: content/notes, prefix: '' }]" }).promise, /content\/notes: the address \/ is also written by x \(reader\)/);
  });

  it('may have a prefix that names a folder of the build', async () => {
    const built = build([], files, { blogs: '[{ id: notes, dir: content/notes, prefix: img }]' });
    await built.promise;
    assert.match(built.read('img/one/index.html'), /One/);
  });
});

describe('the report of the blogs', () => {
  it('gives the warnings of a text to each blog that reads its folder', async () => {
    const built = build([], { 'content/notes/one.md': post('One', '2025-01-01', '', 'A "quote.') }, {
      blogs: '[{ id: a, dir: content/notes }, { id: b, dir: content/notes }]',
    });
    const [{ warnings }] = await built.promise;
    assert.equal(warnings.filter((warning) => warning.startsWith('content/notes/one.md:6: unpaired quote')).length, 2);
  });

  it('collects the errors of every blog, then of the other plugins, then of the link check', async () => {
    const failing = reader({ prepare: (/** @type {any} */ ctx) => ctx.report.error('content/x.txt', 'bad') });
    const built = build(
      [failing],
      {
        'content/notes/one.md': post('One', '2025-01-01', 'tracks: [none.gpx]\n', '[gone](gone.md)'),
        'content/more/two.md': post('Two', '2025-01-01', 'tracks: [gone.gpx]\n'),
      },
      { blogs: '[{ id: notes, dir: content/notes }, { id: more, dir: content/more }]' },
    );
    await assert.rejects(built.promise, ReportError);
    assert.deepEqual(
      built.report()?.errors.map((error) => error.file),
      ['content/notes/none.gpx', 'content/more/gone.gpx', 'content/x.txt', 'content/notes/one.md'],
    );
    // The order of the keys is that of report.json.
    for (const error of built.report()?.errors.slice(0, 3) ?? []) assert.deepEqual(Object.keys(error), ['site', 'file', 'message']);
  });
});
