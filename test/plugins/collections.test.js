/** The pages of the built-in plugin `collections` (specs/plugins.md, sections 10.3 and 10.4). */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import { buildSites } from '../../src/build.js';
import { checkOutput } from '../../src/check/index.js';
import { loadConfig } from '../../src/config.js';
import { TINY_PNG, geotaggedPhoto } from '../helpers/images.js';
import { mp4Bytes } from '../helpers/media.js';

/** @type {string[]} */
const directories = [];
after(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
});

const temporary = () => {
  const directory = mkdtempSync(join(tmpdir(), 'coffer-items-'));
  directories.push(directory);
  return directory;
};

const TITLE = '{ key: title, type: string }';
const DATE = '{ key: date, type: date }';

/** A file of front matter and body. @param {string[]} fields @param {string} [body] */
const item = (fields, body = '') => ['---', ...fields, '---', '', body, ''].join('\n');

/**
 * @param {object} options
 * @param {string[]} [options.fields] The field specs of the collection `gallery`.
 * @param {string[]} [options.keys] More lines of the collection.
 * @param {string[]} [options.site] More lines of the site.
 * @param {Record<string, string | Buffer>} [options.files] By path below the folder of the configuration.
 * @param {Record<string, string>} [options.links] Junctions, by path, to a path.
 */
function project({ fields = [TITLE], keys = [], site = [], files = {}, links = {} }) {
  const root = temporary();
  const config = [
    'sites:',
    '  - id: main',
    '    baseUrl: https://example.org',
    '    title: Main',
    ...site.map((line) => `    ${line}`),
    '    collections:',
    '      - id: gallery',
    `        item: { fields: [ ${fields.join(', ')} ] }`,
    ...keys.map((line) => `        ${line}`),
    '',
  ].join('\n');
  mkdirSync(join(root, 'content', 'gallery'), { recursive: true });
  for (const [name, content] of Object.entries({ 'coffer.yaml': config, ...files })) {
    const target = join(root, ...name.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  for (const [path, target] of Object.entries(links)) {
    mkdirSync(join(root, target), { recursive: true });
    mkdirSync(dirname(join(root, path)), { recursive: true });
    // A junction needs no rights on Windows; elsewhere the type is ignored.
    symlinkSync(join(root, target), join(root, path), 'junction');
  }
  return root;
}

/** @param {string} root @param {{ drafts?: boolean }} [options] */
async function build(root, options = {}) {
  /** @type {any} */
  let report;
  const config = loadConfig({ configPath: join(root, 'coffer.yaml') });
  const results = await buildSites(config, {
    out: join(root, 'out'),
    cacheDir: join(root, 'cache'),
    now: new Date('2026-06-01T12:00:00Z'),
    onReport: (data) => (report = data),
    ...options,
  });
  const [result] = results;
  const read = (/** @type {string} */ path) => readFileSync(join(root, 'out', 'main', ...path.split('/')), 'utf8');
  return {
    root,
    config,
    manifest: /** @type {any} */ (result.manifest),
    warnings: /** @type {string[]} */ (report.warnings.map((/** @type {any} */ w) => `${w.file ?? ''} ${w.message}`)),
    read,
    page: (/** @type {string} */ url) => read(`${url.slice(1)}index.html`),
    has: (/** @type {string} */ path) => existsSync(join(root, 'out', 'main', ...path.split('/'))),
  };
}

/** The error lines of a build that fails. @param {Parameters<typeof project>[0]} options */
async function errorsOf(options) {
  try {
    await build(project(options));
  } catch (error) {
    return /** @type {Error} */ (error).message;
  }
  return assert.fail('expected the build to fail');
}

/** The titles of the cards of an index page, in order. @param {string} html */
const cards = (html) => [...html.matchAll(/<h2><a href="[^"]*">([^<]*)<\/a><\/h2>/g)].map((match) => match[1]);

const EVERY_FIELD = [
  TITLE,
  DATE,
  '{ key: taken, type: datetime }',
  '{ key: place, type: string }',
  '{ key: story, type: text }',
  '{ key: note, type: markdown }',
  '{ key: count, type: number }',
  '{ key: sold, type: boolean }',
  '{ key: shop, type: url }',
  '{ key: picture, type: image }',
  '{ key: plan, type: file }',
  '{ key: kind, type: enum, values: [oil, ink] }',
  '{ key: woods, type: list }',
  '{ key: sheets, type: list, of: file }',
  '{ key: medium, type: string, default: Wood }',
];

describe('an item with every field type', () => {
  /** @type {Awaited<ReturnType<typeof build>>} */
  let built;
  /** @type {string} */
  let html;
  before(async () => {
    const values = [
      'title: A & B',
      'date: 2026-03-04',
      'taken: 2026-03-04T15:30:00Z',
      'place: Shed <2>',
      'story: "First line\\nsecond line\\n\\nNext paragraph"',
      'note: "## Note\\n\\nSome *emphasis*. ![Inside](pic.png)"',
      'count: 2024',
      'sold: false',
      'shop: https://shop.example/a',
      'picture: pic.png',
      'plan: Cut List.pdf',
      'kind: ink',
      'woods: [oak, ash]',
      'sheets: [photo.png, clip.mp4]',
      'colour: red',
    ];
    built = await build(
      project({
        fields: EVERY_FIELD,
        files: {
          'content/gallery/one/index.md': item(values, '## Note\n\n![Body](pic.png)'),
          'content/gallery/one/pic.png': TINY_PNG,
          'content/gallery/one/photo.png': TINY_PNG,
          'content/gallery/one/Cut List.pdf': '%PDF-1.4\n',
          'content/gallery/one/clip.mp4': mp4Bytes('item'),
        },
      }),
    );
    html = built.page('/gallery/one/');
  });

  it('shows each field in field order, and the body', () => {
    const labels = [...html.matchAll(/<dt>([^<]*)<\/dt>/g)].map((match) => match[1]);
    assert.deepEqual(labels, ['Date', 'Taken', 'Place', 'Story', 'Note', 'Count', 'Sold', 'Shop', 'Picture', 'Plan', 'Kind', 'Woods', 'Sheets', 'Medium']);
    assert.match(html, /<h1>A\s&amp;\sB<\/h1>/);
    assert.match(html, /<time datetime="2026-03-04">Mar 4, 2026<\/time>/);
    assert.match(html, /<time datetime="2026-03-04T15:30:00.000Z">Mar 4, 2026, 3:30/);
    assert.match(html, /Shed &lt;2&gt;/);
    assert.match(html, /<p>First line<br>second line<\/p>\s*<p>Next paragraph<\/p>/);
    assert.match(html, /<em>emphasis<\/em>/);
    assert.match(html, /<dd class="field-number">\s*2024\s*<\/dd>/);
    assert.match(html, /<dd class="field-boolean">\s*No\s*<\/dd>/);
    assert.match(html, /<a href="https:\/\/shop.example\/a">/);
    assert.match(html, /<dd class="field-image">\s*<figure>/);
    assert.match(html, /<a href="\/gallery\/one\/cut-list.pdf" download>Cut List.pdf<\/a>/);
    assert.match(html, /<li>\s*oak\s*<\/li>/);
    assert.match(html, /<a href="\/gallery\/one\/photo.png" download>photo.png<\/a>/);
    assert.match(html, /<a href="\/gallery\/one\/clip.mp4" download>clip.mp4<\/a>/);
    assert.match(html, /Wood/);
    assert.match(html, /<div class="post-body">/);
  });

  it('numbers the pictures of one viewer, and no two ids are the same', () => {
    assert.deepEqual([...html.matchAll(/data-viewer="(\d+)"/g)].map((match) => match[1]), ['0', '1', '2']);
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(ids, [...new Set(ids)]);
    assert.ok(ids.includes('note-note') && ids.includes('note'));
  });

  it('publishes the files, and no original of a picture', () => {
    for (const file of ['gallery/one/cut-list.pdf', 'gallery/one/photo.png', 'gallery/one/clip.mp4']) assert.ok(built.has(file), file);
    assert.ok(!built.has('gallery/one/pic.png'));
    assert.deepEqual(
      built.manifest.videoFiles.map((/** @type {any} */ video) => video.url),
      ['/gallery/one/clip.mp4'],
    );
    assert.ok(built.manifest.images.some((/** @type {any} */ image) => image.post === '/gallery/one/' && image.policy.location.value === 'strip'));
  });

  it('warns about an unknown key, naming the file and the key', () => {
    assert.deepEqual(built.warnings, ['content/gallery/one/index.md colour: unknown front-matter key; it is ignored']);
  });

  it('gives the item a card picture, a link preview, a sitemap entry and a manifest entry', () => {
    const index = built.page('/gallery/');
    assert.match(index, /<a href="\/gallery\/one\/"><picture>/);
    assert.match(html, /<meta property="og:image" content="https:\/\/example.org\/cards\//);
    assert.match(built.read('sitemap.xml'), /https:\/\/example.org\/gallery\/one\//);
    const [collection] = built.manifest.collections;
    assert.equal(collection.id, 'gallery');
    assert.equal(collection.url, '/gallery/');
    assert.equal(collection.items.length, 1);
    assert.deepEqual(
      { ...collection.items[0], files: collection.items[0].files.map((/** @type {any} */ file) => file.url) },
      {
        slug: 'one',
        url: '/gallery/one/',
        file: 'gallery/one/index.html',
        source: 'content/gallery/one/index.md',
        title: 'A & B',
        date: '2026-03-04T00:00:00.000Z',
        draft: false,
        published: true,
        files: ['/gallery/one/cut-list.pdf', '/gallery/one/photo.png', '/gallery/one/clip.mp4'],
      },
    );
    assert.deepEqual(
      built.manifest.pages.filter((/** @type {any} */ page) => page.url.startsWith('/gallery/')).map((/** @type {any} */ page) => [page.url, page.type]),
      [['/gallery/', 'collection-index'], ['/gallery/one/', 'collection-item']],
    );
  });

  it('passes the checks of the output', async () => {
    const { failures } = await checkOutput(built.config, { out: join(built.root, 'out') });
    assert.deepEqual(failures, []);
  });
});

describe('a field of amounts', () => {
  const fields = [TITLE, '{ key: day, type: date }', '{ key: extras, type: amounts, name: Extras & more, label: collections.yes }', '{ key: none, type: amounts }'];
  const files = { 'content/gallery/a.md': item(['title: A', 'day: 2026-01-01', 'extras: { "Box: <large>": 12.5, Engraving: , Bow: 0 }', 'none: {}']) };

  it('is a list of names and numbers on the page and in the feed, under the "name" of the field', async () => {
    const built = await build(project({ fields, files, keys: ['sort: { by: day }', 'feed: true'] }));
    const list = /<ul>\s*<li>Box: &lt;large&gt;: 12\.5<\/li>\s*<li>Engraving<\/li>\s*<li>Bow: 0<\/li>\s*<\/ul>/;
    const html = built.page('/gallery/a/');
    assert.match(html, list);
    assert.deepEqual([...html.matchAll(/<dt>([^<]*)<\/dt>/g)].map((match) => match[1]), ['Day', 'Extras &amp; more']);
    const feed = built.read('gallery/feed.xml').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    assert.match(feed, list);
  });

  it('names a wrong name and a wrong number', async () => {
    const message = await errorsOf({ fields, files: { 'content/gallery/a.md': item(['title: A', 'extras: { 12: 1, Lid: x, "": 2 }']) } });
    assert.match(message, /a\.md extras: the name "12" must have a character that is not a digit/);
    assert.match(message, /a\.md extras: the value of "Lid" must be a number or empty/);
    assert.match(message, /a\.md extras: a name must not be empty/);
  });
});

describe('a wrong value', () => {
  it('fails the build and names each file and key', async () => {
    const message = await errorsOf({
      fields: EVERY_FIELD,
      files: {
        'content/gallery/a.md': item(['title: A', 'date: soon', 'count: many', 'sold: maybe', 'shop: nowhere', 'kind: paint', 'woods: oak']),
        'content/gallery/b.md': item(['date: 2026-01-01']),
        'content/gallery/c.md': item(['title: C', 'picture: gone.png', 'plan: gone.pdf', 'sheets: [c.md, gone.txt]']),
        'content/gallery/d.md': item(['title: D', 'picture: d.md']),
        'content/gallery/e.md': 'No front matter.\n',
        'content/gallery/f g.md': item(['title: F']),
      },
    });
    for (const expected of [
      /gallery\/a\.md date: must be a date/,
      /a\.md count: must be a number/,
      /a\.md sold: must be true or false/,
      /a\.md shop: must be an address/,
      /a\.md kind: must be one of "oil", "ink"/,
      /a\.md woods: must be a list/,
      /b\.md title: is required/,
      /c\.md picture: the file "gone\.png" does not exist/,
      /c\.md plan: the file "gone\.pdf" does not exist/,
      /c\.md sheets: the file "gone\.txt" does not exist/,
      /d\.md picture: "d\.md" must be one of \.jpg/,
      /e\.md: front matter: missing/,
      /f g\.md slug: "f g"/,
    ]) assert.match(message, expected);
  });

  it('holds the body to item.body', async () => {
    for (const [body, text, expected] of /** @type {const} */ ([
      ['required', '', /a\.md the item has no text .*"required"/],
      ['none', 'Words.', /a\.md the item has text .*"none"/],
    ])) {
      const fields = [TITLE];
      const root = project({ fields, files: { 'content/gallery/a.md': item(['title: A'], text) } });
      const config = readFileSync(join(root, 'coffer.yaml'), 'utf8').replace(' ] }', ` ], body: ${body} }`);
      writeFileSync(join(root, 'coffer.yaml'), config);
      await assert.rejects(build(root), { message: expected });
    }
  });

  it('refuses one slug twice and a missing folder', async () => {
    assert.match(
      await errorsOf({ files: { 'content/gallery/a.md': item(['title: A']), 'content/gallery/A/index.md': item(['title: A']) } }),
      /slug: "a" is already used by content\/gallery\/A\/index\.md/i,
    );
    assert.match(await errorsOf({ keys: ['dir: content/none'] }), /content\/none collection "gallery": the folder does not exist/);
  });

  it('refuses a prefix that the build writes', async () => {
    assert.match(await errorsOf({ keys: ['prefix: Assets'] }), /the prefix "Assets" is a name that coffer writes itself/);
  });

  it('refuses a picture format that keeps its location, unless the site keeps it', async () => {
    const options = {
      fields: [TITLE, '{ key: scan, type: file }'],
      files: { 'content/gallery/a.md': item(['title: A', 'scan: a.tif']), 'content/gallery/a.tif': 'II*' },
    };
    assert.match(await errorsOf(options), /a\.md: scan: "a\.tif" is a \.tif photo or video, and coffer cannot remove its location/);
    const built = await build(project({ ...options, site: ['location: { default: keep, camera: keep }'] }));
    assert.ok(built.has('gallery/a/a.tif'));
  });

  it('knows a photo or video by its content, under any name, and by the extensions of the other formats', async () => {
    const ftyp = (/** @type {string} */ brand) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brand}`), Buffer.alloc(12)]);
    const files = {
      'a.jfif': await geotaggedPhoto(),
      'b.hif': ftyp('heix'),
      'c.bin': await geotaggedPhoto(),
      'd.dat': mp4Bytes('d', { location: '+47.0123+011.0456/' }),
      'e.txt': TINY_PNG,
      'f.pdf': Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0]),
      'g.zip': Buffer.concat([Buffer.from([0, 0, 0, 8]), Buffer.from('moov')]),
      'h.mkv': 'no known first bytes',
      'i.mp4': ftyp('avif'),
    };
    const message = await errorsOf({
      fields: [TITLE, '{ key: sheets, type: list, of: file }'],
      files: {
        'content/gallery/a/index.md': item(['title: A', `sheets: [${Object.keys(files).join(', ')}]`]),
        ...Object.fromEntries(Object.entries(files).map(([name, content]) => [`content/gallery/a/${name}`, content])),
      },
    });
    // The build stops at the first file, so each is also tried alone.
    assert.match(message, /sheets: "a\.jfif" is a JPEG picture/);
    for (const [name, content] of Object.entries(files)) {
      const alone = await errorsOf({
        fields: [TITLE, '{ key: plan, type: file }'],
        files: { 'content/gallery/a.md': item(['title: A', `plan: ${name}`]), [`content/gallery/${name}`]: content },
      });
      assert.ok(alone.includes(name), alone);
      assert.match(alone, name === 'i.mp4' ? /still picture/ : /cannot remove its location and camera data/);
    }
  });

  it('copies a file that is no photo or video, and any media when the site keeps all data', async () => {
    const files = { 'a.pdf': '%PDF-1.7', 'b.txt': 'The free version.', 'c.jfif': await geotaggedPhoto() };
    const built = await build(
      project({
        site: ['location: { default: keep, camera: keep }'],
        fields: [TITLE, '{ key: sheets, type: list, of: file }'],
        files: {
          'content/gallery/a/index.md': item(['title: A', `sheets: [${Object.keys(files).join(', ')}]`]),
          ...Object.fromEntries(Object.entries(files).map(([name, content]) => [`content/gallery/a/${name}`, content])),
        },
      }),
    );
    for (const name of Object.keys(files)) assert.ok(built.has(`gallery/a/${name}`), name);
  });

  it('does not publish a Markdown file, such as the source of a draft, as a download', async () => {
    const message = await errorsOf({
      fields: [TITLE, '{ key: plan, type: file }'],
      files: { 'content/gallery/a.md': item(['title: A', 'plan: wip.md']), 'content/gallery/wip.md': item(['title: Wip', 'draft: true']) },
    });
    assert.match(message, /a\.md plan: "wip\.md" is a Markdown file/);
  });

  it('refuses a video and a poster of the body through a link to outside', async () => {
    for (const [directive, address] of [
      ['::video[One]{src="up/clip.mp4"}', 'up/clip.mp4'],
      ['::video[Two]{src="in.mp4" poster="up/poster.png"}', 'up/poster.png'],
    ]) {
      const message = await errorsOf({
        files: {
          'outside/clip.mp4': mp4Bytes('out'),
          'outside/poster.png': TINY_PNG,
          'content/gallery/a/in.mp4': mp4Bytes('in'),
          'content/gallery/a/index.md': item(['title: A'], directive),
        },
        links: { 'content/gallery/a/up': 'outside' },
      });
      assert.ok(message.includes(`"${address}"`) && /is outside the folder of the collection/.test(message), message);
    }
  });

  it('refuses a script in an SVG file', async () => {
    const message = await errorsOf({
      fields: [TITLE, '{ key: plan, type: file }'],
      files: {
        'content/gallery/a.md': item(['title: A', 'plan: a.svg']),
        'content/gallery/a.svg': '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      },
    });
    assert.match(message, /a\.md: plan: "a\.svg" /);
  });
});

describe('the folder of a collection keeps links in', () => {
  const outside = { 'outside/secret.pdf': 'secret', 'outside/index.md': item(['title: Out']), 'outside/pic.png': TINY_PNG };

  it('refuses an item folder that is a link to outside', async () => {
    const message = await errorsOf({ files: outside, links: { 'content/gallery/out': 'outside' } });
    assert.match(message, /content\/gallery\/out is a link that leads outside the folder of the collection/);
  });

  it('refuses a media file of a field, of the body and of a markdown field through a link', async () => {
    const message = await errorsOf({
      fields: [TITLE, '{ key: picture, type: image }', '{ key: plan, type: file }'],
      files: { ...outside, 'content/gallery/a/index.md': item(['title: A', 'picture: up/pic.png', 'plan: up/secret.pdf']) },
      links: { 'content/gallery/a/up': 'outside' },
    });
    assert.match(message, /a\/index\.md picture: the file "up\/pic\.png" is outside the folder of the collection/);
    assert.match(message, /a\/index\.md plan: the file "up\/secret\.pdf" is outside/);
    const inText = await errorsOf({
      fields: [TITLE, '{ key: note, type: markdown }'],
      files: {
        ...outside,
        'content/gallery/a/index.md': item(['title: A', 'note: "![N](up/pic.png)"'], '![B](up/pic.png)\n\n![C](../../../outside/pic.png)\n\n![D](../../shared.png)'),
        'content/shared.png': TINY_PNG,
      },
      links: { 'content/gallery/a/up': 'outside' },
    });
    for (const address of ['up/pic.png', '../../shared.png']) {
      assert.ok(inText.includes(`"${address}"`) && /is outside the folder of the collection/.test(inText), inText);
    }
  });
});

/** Items `a` to `e`, with a title, a date and a rank each. */
const FIVE = Object.fromEntries(
  [
    ['a', 'Pear', '2026-01-03', 2],
    ['b', 'apple', '2026-01-05', 10],
    ['c', 'Fig', '2026-01-03', 2],
    ['d', 'Plum', '2026-01-01', 1],
    ['e', 'Kiwi', '2026-01-04', null],
  ].map(([slug, title, date, rank]) => [`content/gallery/${slug}.md`, item([`title: ${title}`, `date: ${date}`, ...(rank === null ? [] : [`rank: ${rank}`])])]),
);
const SORTED = [TITLE, DATE, '{ key: rank, type: number }'];

describe('the order of the index', () => {
  for (const [name, sort, expected] of /** @type {const} */ ([
    ['title, by default', [], ['apple', 'Fig', 'Kiwi', 'Pear', 'Plum']],
    ['a date, newest first, ties by slug', ['sort: { by: date, order: desc }'], ['apple', 'Kiwi', 'Pear', 'Fig', 'Plum']],
    ['a number, without a value last', ['sort: { by: rank }'], ['Plum', 'Pear', 'Fig', 'apple', 'Kiwi']],
    ['a number downwards, without a value last', ['sort: { by: rank, order: desc }'], ['apple', 'Pear', 'Fig', 'Plum', 'Kiwi']],
  ])) {
    it(`is by ${name}`, async () => {
      const built = await build(project({ fields: SORTED, keys: [...sort], files: FIVE }));
      assert.deepEqual(cards(built.page('/gallery/')), expected);
    });
  }
});

describe('a paginated index', () => {
  it('has the addresses and the redirect of a blog index', async () => {
    const built = await build(project({ fields: SORTED, keys: ['index: { pageSize: 2 }', 'prefix: art/all', 'title: Art'], files: FIVE }));
    assert.deepEqual(cards(built.page('/art/all/')), ['apple', 'Fig']);
    assert.deepEqual(cards(built.page('/art/all/page/2/')), ['Kiwi', 'Pear']);
    assert.deepEqual(cards(built.page('/art/all/page/3/')), ['Plum']);
    assert.match(built.page('/art/all/page/2/'), /<title>Art \(Page 2 of 3\) \| Main<\/title>/);
    assert.match(built.page('/art/all/'), /rel="next" href="\/art\/all\/page\/2\/"/);
    assert.match(built.page('/art/all/page/1/'), /url=\/art\/all\//);
    assert.ok(built.has('art/all/a/index.html'));
  });

  it('refuses an item with the slug "page"', async () => {
    assert.match(
      await errorsOf({ keys: ['index: { pageSize: 2 }'], files: { 'content/gallery/page.md': item(['title: A']) } }),
      /page\.md slug: "page" is the address of the pages of the paginated index/,
    );
  });

  it('says that an empty collection is empty', async () => {
    const built = await build(project({}));
    assert.match(built.page('/gallery/'), /<p class="empty">Nothing here yet\.<\/p>/);
    assert.deepEqual(built.manifest.collections[0].items, []);
  });
});

const PUBLICATION = {
  'content/gallery/done.md': item(['title: Done', 'date: 2026-01-01']),
  'content/gallery/wip.md': item(['title: Wip', 'draft: true']),
  'content/gallery/later.md': item(['title: Later', 'date: 2026-07-01']),
};

describe('drafts and scheduled items', () => {
  const fields = [TITLE, DATE];

  it('are left out of a production build', async () => {
    const built = await build(project({ fields, files: PUBLICATION }));
    assert.deepEqual(cards(built.page('/gallery/')), ['Done']);
    assert.ok(!built.has('gallery/wip/index.html') && !built.has('gallery/later/index.html'));
    assert.equal(JSON.parse(built.read('build-info.json')).nextScheduledAt, '2026-07-01T00:00:00.000Z');
  });

  it('are built in preview, outside the sitemap', async () => {
    const built = await build(project({ fields, files: PUBLICATION }), { drafts: true });
    assert.deepEqual(cards(built.page('/gallery/')), ['Done', 'Later', 'Wip']);
    assert.match(built.page('/gallery/wip/'), /preview-banner-draft/);
    assert.doesNotMatch(built.read('sitemap.xml'), /wip|later/);
  });

  it('publish a draft with drafts: false, and still wait for the date', async () => {
    const built = await build(project({ fields, keys: ['drafts: false'], files: PUBLICATION }));
    assert.deepEqual(cards(built.page('/gallery/')), ['Done', 'Wip']);
    assert.match(built.read('sitemap.xml'), /gallery\/wip/);
    assert.doesNotMatch(built.page('/gallery/wip/'), /preview-banner/);
    assert.equal(built.manifest.collections[0].items.find((/** @type {any} */ i) => i.slug === 'wip').published, true);
  });

  it('refuse a link to an item that is not built', async () => {
    const message = await errorsOf({ fields, files: { ...PUBLICATION, 'content/gallery/done.md': item(['title: Done'], '[W](wip.md)') } });
    assert.match(message, /broken link 'wip\.md'/);
  });
});

describe('links between items and other pages', () => {
  it('lead from a post, a project page, the home page and an item to the page of an item', async () => {
    const link = (/** @type {string} */ path) => `[Item](${path})\n`;
    const built = await build(
      project({
        site: ['blogs: [{ id: journal, dir: content/journal, prefix: journal, title: Journal }]', 'projects: { dir: content/projects }'],
        files: {
          'content/gallery/a.md': item(['title: A'], '[B](b/) and [P](../journal/p.md)'),
          'content/gallery/b/index.md': item(['title: B']),
          'content/journal/p.md': item(['title: P', 'date: 2026-01-01'], link('../gallery/a.md')),
          'content/home.md': item(['title: Home'], link('gallery/a.md')),
          'content/projects/x/project.yaml': 'name: X\npitch: Y.\nkind: game\nstatus: released\ncard: card.png\n',
          'content/projects/x/card.png': TINY_PNG,
          'content/projects/x/index.md': link('../../gallery/a.md'),
        },
      }),
    );
    for (const url of ['/journal/p/', '/made/x/', '/']) assert.match(built.page(url), /<a href="\/gallery\/a\/">Item<\/a>/, url);
    assert.match(built.page('/gallery/a/'), /<a href="\/gallery\/b\/">B<\/a>\sand\s<a href="\/journal\/p\/">P<\/a>/);
  });

  it('lists two collections of a site in the manifest', async () => {
    const root = project({ files: { 'content/gallery/a.md': item(['title: A']), 'content/books/b.md': item(['title: B']) } });
    const config = readFileSync(join(root, 'coffer.yaml'), 'utf8');
    writeFileSync(join(root, 'coffer.yaml'), `${config}      - id: books\n        item: { fields: [ ${TITLE} ] }\n`);
    const built = await build(root);
    assert.deepEqual(
      built.manifest.collections.map((/** @type {any} */ one) => [one.id, one.items.map((/** @type {any} */ i) => i.url)]),
      [
        ['gallery', ['/gallery/a/']],
        ['books', ['/books/b/']],
      ],
    );
  });

  it('fails a blog post at an address inside the collection', async () => {
    const message = await errorsOf({
      site: ['blogs: [{ id: journal, dir: content/journal, prefix: "", title: Journal }]'],
      files: { 'content/journal/gallery.md': item(['title: P', 'date: 2026-01-01']) },
    });
    assert.match(message, /\/gallery\//);
  });
});

describe('a site without collections', () => {
  it('has no collections key in its manifest, also when the plugin is disabled', async () => {
    const built = await build(project({ site: ['disable: [collections]'] }));
    assert.ok(!('collections' in built.manifest));
    assert.ok(!built.has('gallery/index.html') && !built.has('assets/collections'));
  });
});
