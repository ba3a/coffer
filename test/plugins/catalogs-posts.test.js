/** The posts about an item of a catalog (specs/catalogs.md, section 8). */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import { buildSites } from '../../src/build.js';
import { checkOutput } from '../../src/check/index.js';
import { loadConfig } from '../../src/config.js';

const root = mkdtempSync(join(tmpdir(), 'coffer-catalog-posts-'));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

/** A file of front matter. @param {string[]} fields */
const text = (...fields) => ['---', ...fields, '---', '', 'Text.', ''].join('\n');
/** @param {string} title @param {string} date @param {string} tags @param {string[]} more */
const post = (title, date, tags, ...more) => text(`title: ${title}`, `date: ${date}`, `tags: [${tags}]`, ...more);
/** @param {string} title @param {string} tags @param {string[]} more */
const item = (title, tags, ...more) => text(`title: ${title}`, `tags: [${tags}]`, ...more);

const NOTES = '{ id: notes, dir: content/notes, prefix: notes, title: Shop notes }';
const TRIPS = '{ id: trips, dir: content/trips, prefix: trips, title: Trips }';

/**
 * @param {Record<string, string>} files By path below `content/`.
 * @param {{ blogs?: string[], site?: string, keys?: string, more?: string, drafts?: boolean }} [options] `keys` are more
 *   keys of the catalog `tools`, and `more` is another catalog.
 */
async function build(files, { blogs = [NOTES], site = '', keys = '', more = '', drafts = false } = {}) {
  const dir = mkdtempSync(join(root, 'site-'));
  const config = [
    'sites:',
    '  - id: main',
    '    baseUrl: https://example.org',
    '    title: Main',
    '    typography: { enabled: false }',
    `    blogs: [${blogs.join(', ')}]`,
    ...(site === '' ? [] : [`    ${site}`]),
    `    catalogs: [{ id: tools, currency: EUR${keys} }${more}]`,
    '',
  ].join('\n');
  for (const [name, content] of Object.entries({ 'coffer.yaml': config, ...Object.fromEntries(Object.entries(files).map(([path, value]) => [`content/${path}`, value])) })) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  /** @type {any} */
  let report;
  const loaded = loadConfig({ configPath: join(dir, 'coffer.yaml') });
  await buildSites(loaded, { out: join(dir, 'out'), cacheDir: join(dir, 'cache'), now: new Date('2026-06-01T12:00:00Z'), drafts, onReport: (data) => (report = data) });
  return {
    config: loaded,
    out: join(dir, 'out'),
    warnings: report.warnings.map((/** @type {any} */ warning) => `${warning.file ?? ''} ${warning.message}`),
    section: (/** @type {string} */ slug) => sectionOf(readFileSync(join(dir, 'out', 'main', 'tools', slug, 'index.html'), 'utf8')),
  };
}

/** What the page of an item says about posts. @param {string} html */
function sectionOf(html) {
  const section = /<section class="catalog-posts"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
  const [list, tags = ''] = section.split('<ul class="catalog-tags">');
  const links = (/** @type {string} */ part) => [...part.matchAll(/<a href="([^"]*)">([^<]*)<\/a>/g)].map(([, url, name]) => [url, name]);
  return { section, posts: links(list), tags: links(tags) };
}

/** @param {Parameters<typeof build>} given */
const errorOf = async (...given) => {
  try {
    await build(...given);
  } catch (error) {
    return /** @type {Error} */ (error).message;
  }
  return assert.fail('expected the build to fail');
};

describe('the posts about an item', () => {
  /** @type {Awaited<ReturnType<typeof build>>} */
  let built;
  before(async () => {
    built = await build(
      {
        'notes/tags.yaml': 'finish: { name: Finishes & oils }\n',
        'notes/hyphen.md': post('Hyphen', '2026-01-01', 'sharp-things', 'summary: Short & sweet.'),
        'notes/spaces.md': post('Spaces', '2026-01-03', 'dull things'),
        'notes/both.md': post('Both', '2026-01-04', 'finish/oil, wood'),
        'notes/other.md': post('Other', '2026-01-05', 'finishing'),
        'notes/draft.md': post('Draft', '2026-01-06', 'wood', 'draft: true'),
        'trips/walk.md': post('Walk', '2026-01-02', 'wood'),
        'tools/knife.md': item('Knife', 'sharp things'),
        'tools/spoon.md': item('Spoon', 'dull-things, Dull  things'),
        'tools/bowl.md': item('Bowl', 'finish, wood'),
        'tools/plain.md': text('title: Plain'),
        'tools/entry.md': item('Entry', 'finish/oil', 'in: plain'),
      },
      { blogs: [NOTES, TRIPS] },
    );
  });

  it('are found with spaces or hyphens on either side', () => {
    assert.deepEqual(built.section('knife').posts, [['/notes/hyphen/', 'Hyphen']]);
    assert.deepEqual(built.section('spoon').posts, [['/notes/spaces/', 'Spaces']]);
  });

  it('are those of all blogs, newest first, each once, also with a tag below that of the item', () => {
    assert.deepEqual(built.section('bowl').posts, [['/notes/both/', 'Both'], ['/trips/walk/', 'Walk']]);
    assert.deepEqual(built.section('entry').posts, [['/notes/both/', 'Both']]);
  });

  it('show their date and summary', () => {
    assert.match(built.section('knife').section, /<time datetime="2026-01-01">Jan 1, 2026<\/time>[\s\S]*<p class="catalog-summary">Short &amp; sweet\.<\/p>/);
  });

  it('are followed by a link for each tag and blog, with the name that the blog shows', () => {
    assert.deepEqual(built.section('bowl').tags, [
      ['/notes/tags/finish/', 'Finishes &amp; oils'],
      ['/notes/tags/wood/', 'wood (Shop notes)'],
      ['/trips/tags/wood/', 'wood (Trips)'],
    ]);
    assert.deepEqual(built.section('spoon').tags, [['/notes/tags/dull-things/', 'dull things']]);
  });

  it('are not there for an item without tags', () => {
    assert.equal(built.section('plain').section, '');
  });

  it('give no warning, and pass the checks of the output', async () => {
    assert.deepEqual(built.warnings, []);
    assert.deepEqual((await checkOutput(built.config, { out: built.out })).failures, []);
  });
});

describe('latestPosts', () => {
  const files = {
    ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((day) => [`notes/p${day}.md`, post(`P${day}`, `2026-01-0${day}`, 'wood')])),
    'tools/bowl.md': item('Bowl', 'wood'),
  };

  it('limits the list to the newest five without the key', async () => {
    assert.deepEqual((await build(files)).section('bowl').posts.map(([, name]) => name), ['P6', 'P5', 'P4', 'P3', 'P2']);
  });

  it('leaves only the tag links with 0', async () => {
    const { posts, tags, section } = (await build(files, { keys: ', latestPosts: 0' })).section('bowl');
    assert.deepEqual([posts, tags], [[], [['/notes/tags/wood/', 'wood']]]);
    assert.doesNotMatch(section, /<time/);
  });
});

describe('a tag without a published post', () => {
  const files = {
    'notes/one.md': post('One', '2026-01-01', 'wood'),
    'notes/draft.md': post('Oil test', '2026-01-02', 'finish/oil', 'draft: true'),
    'notes/later.md': post('Wax test', '2026-07-01', 'finish'),
    'tools/bowl.md': item('Bowl', 'Finish, stone, wood'),
  };
  const warnings = [
    'content/tools/bowl.md tags: no published post has the tag "Finish"; only unpublished posts have it: "Wax test" (content/notes/later.md, scheduled), "Oil test" (content/notes/draft.md, draft)',
    'content/tools/bowl.md tags: no published post has the tag "stone"',
  ];

  it('gives a warning, which names the drafts and scheduled posts that have it', async () => {
    const built = await build(files);
    assert.deepEqual(built.warnings, warnings);
    assert.deepEqual(built.section('bowl').tags, [['/notes/tags/wood/', 'wood']]);
  });

  it('gives the same warning in a preview, which lists no draft either', async () => {
    const built = await build(files, { drafts: true });
    assert.deepEqual(built.warnings, warnings);
    assert.deepEqual(built.section('bowl').posts, [['/notes/one/', 'One']]);
  });
});

describe('a site without a blog', () => {
  const files = { 'tools/bowl.md': item('Bowl', 'wood, stone'), 'tools/spoon.md': item('Spoon', 'wood'), 'toys/car.md': item('Car', 'wood'), 'plain/box.md': text('title: Box') };
  const more = ', { id: toys, currency: EUR }, { id: plain, currency: EUR }';
  const warnings = ['tools', 'toys'].map((id) => `content/${id} tags: the site has no blog, so the items of the catalog "${id}" list no posts`);

  it('builds, and warns once for each catalog that has tags', async () => {
    const built = await build(files, { blogs: [], more });
    assert.deepEqual(built.warnings, warnings);
    assert.equal(built.section('bowl').section, '');
  });

  it('is also one that disables the blogs', async () => {
    const built = await build(files, { site: 'disable: [blogs]', more });
    assert.deepEqual(built.warnings.filter((/** @type {string} */ warning) => warning.includes(' tags: ')), warnings);
  });
});

describe('wrong tags of an item', () => {
  it('fail with the message that a post gives', async () => {
    const tags = 'wood, a//b';
    const problem = 'tags[1]: "a//b" must be a slash separated path whose segments are made of letters, digits, spaces, ".", "_" and "-"';
    const ofItem = await errorOf({ 'notes/one.md': post('One', '2026-01-01', 'wood'), 'tools/bowl.md': item('Bowl', tags) });
    assert.ok(ofItem.includes(`content/tools/bowl.md ${problem}`), ofItem);
    const ofPost = await errorOf({ 'notes/one.md': post('One', '2026-01-01', tags), 'tools/bowl.md': item('Bowl', 'wood') });
    assert.ok(ofPost.includes(problem), ofPost);
  });

  it('fail when they are no list of texts', async () => {
    const message = await errorOf({ 'tools/a.md': text('title: A', 'tags: wood'), 'tools/b.md': item('B', '7') }, { blogs: [] });
    assert.match(message, /a\.md tags: must be a list/);
    assert.match(message, /b\.md tags\[0\]: must be a string/);
  });

  it('fail for an entry without a page, but not for its card or an empty list', async () => {
    const files = {
      'notes/one.md': post('One', '2026-01-01', 'wood'),
      'tools/bowl.md': item('Bowl', 'wood'),
      'tools/small.md': item('Small', '', 'in: bowl'),
    };
    const keys = ', entryPages: false';
    assert.deepEqual((await build(files, { keys })).section('bowl').posts, [['/notes/one/', 'One']]);
    const message = await errorOf({ ...files, 'tools/large.md': item('Large', 'wood', 'in: bowl') }, { keys });
    assert.match(message, /large\.md tags: the item has no page, because "entryPages" is false/);
    assert.doesNotMatch(message, /small\.md|bowl\.md/);
  });
});
