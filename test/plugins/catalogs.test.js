/** The pages of the built-in plugin `catalogs` (specs/catalogs.md, sections 4 and 9). */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import exifr from 'exifr';

import { buildSites } from '../../src/build.js';
import { checkOutput } from '../../src/check/index.js';
import { loadConfig } from '../../src/config.js';
import { publishesRoot } from '../../src/core/urls.js';
import { TINY_PNG, geotaggedPhoto, solidImage } from '../helpers/images.js';
import { openSearch } from '../helpers/pagefind.js';

/** @type {string[]} */
const directories = [];
after(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
});

/** A file of front matter and body. @param {string[]} fields @param {string} [body] */
const item = (fields, body = '') => ['---', ...fields, '---', '', body, ''].join('\n');

/**
 * @param {object} options
 * @param {string[]} [options.keys] More lines of the catalog `finishes`.
 * @param {string[]} [options.site] More lines of the site.
 * @param {Record<string, string | Buffer>} [options.files] By path below the folder of the catalog, or below the
 *   folder of the configuration with a "/" at the start.
 */
function project({ keys = [], site = [], files = {} }) {
  const root = mkdtempSync(join(tmpdir(), 'coffer-catalogs-'));
  directories.push(root);
  const config = [
    'sites:',
    '  - id: main',
    '    baseUrl: https://example.org',
    '    title: Main',
    '    typography: { enabled: false }',
    ...site.map((line) => `    ${line}`),
    '    catalogs:',
    '      - id: finishes',
    '        currency: EUR',
    ...keys.map((line) => `        ${line}`),
    '',
  ].join('\n');
  mkdirSync(join(root, 'content', 'finishes'), { recursive: true });
  for (const [name, content] of Object.entries({ '/coffer.yaml': config, ...files })) {
    const target = join(root, ...(name.startsWith('/') ? name.slice(1) : `content/finishes/${name}`).split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return root;
}

/** @param {string} root @param {{ drafts?: boolean }} [options] */
async function build(root, options = {}) {
  /** @type {any} */
  let report;
  const config = loadConfig({ configPath: join(root, 'coffer.yaml') });
  const [result] = await buildSites(config, {
    out: join(root, 'out'),
    cacheDir: join(root, 'cache'),
    now: new Date('2026-06-01T12:00:00Z'),
    onReport: (data) => (report = data),
    ...options,
  });
  const path = (/** @type {string} */ file) => join(root, 'out', 'main', ...file.split('/'));
  return {
    root,
    config,
    path,
    manifest: /** @type {any} */ (result.manifest),
    warnings: /** @type {string[]} */ (report.warnings.map((/** @type {any} */ w) => `${w.file ?? ''} ${w.message}`)),
    read: (/** @type {string} */ file) => readFileSync(path(file), 'utf8'),
    page: (/** @type {string} */ url) => readFileSync(path(`${url.slice(1)}index.html`), 'utf8'),
    has: (/** @type {string} */ file) => existsSync(path(file)),
  };
}

/** @param {Parameters<typeof project>[0]} options @param {{ drafts?: boolean }} [how] */
const made = (options, how) => build(project(options), how);

/** The error lines of a build that fails. @param {Parameters<typeof project>[0]} options */
async function errorsOf(options) {
  try {
    await made(options);
  } catch (error) {
    return /** @type {Error} */ (error).message;
  }
  return assert.fail('expected the build to fail');
}

/** @param {string} text @param {RegExp} pattern The first group of every match. */
const all = (text, pattern) => [...text.matchAll(pattern)].map((match) => match[1]);
/** The cards of an index, by title. @param {string} html */
const cardsOf = (html) =>
  new Map(html.split('<li class="catalog-card">').slice(1).map((card) => [/<h2><a href="[^"]*">([^<]*)</.exec(card)?.[1], card.split('</h2>')[0]]));
/** @param {string} html */
const idsOf = (html) => all(html, /\sid="([^"]+)"/g);

const CAROUSEL = ':::carousel\n![Blue](a.png)\n\n![Red](b.png)\n:::';

describe('a catalog below a prefix', () => {
  /** @type {Awaited<ReturnType<typeof build>>} */
  let built;
  before(async () => {
    built = await made({
      keys: [
        'title: Finishes',
        'nav: true',
        'search: true',
        'fields: [{ key: storage, type: text, name: Storage }, { key: note, type: markdown }, { key: food, type: boolean }, { key: sheet, type: file }]',
        'contacts: { telegram: lathe_example, whatsapp: "15550100", instagram: lathe.example, email: hello@lathe.example }',
      ],
      files: {
        'index.md': item(['title: What I make'], 'Oils and [waxes](wax/index.md). ![Shop](shop.png)'),
        'shop.png': TINY_PNG,
        'oils/index.md': item(['title: Oils & more', 'summary: For wood.', 'order: 2'], `${CAROUSEL}\n\n## Care\n\nSee [the table oil](../table-oil.md).`),
        'oils/a.png': await solidImage(40, 30, 'png', '#0000ff'),
        'oils/b.png': await solidImage(40, 30, 'png', '#ff0000'),
        'wax/index.md': item(['title: Wax', 'order: 1', 'colour: red', 'available: false']),
        'zinc.md': item(['title: Alpha']),
        'table-oil.md': item(['title: Table oil', 'in: oils', 'summary: Slow.', 'storage: Cool.', 'note: "## Note"', 'food: true', 'sheet: sheet.pdf'], 'Two coats.'),
        'sheet.pdf': '%PDF-1.4\n',
      },
    });
  });

  it('shows the introduction, the cards in order and the contacts', () => {
    const html = built.page('/finishes/');
    assert.match(html, /<h1>What I make<\/h1>/);
    assert.match(html, /Oils and <a href="\/finishes\/wax\/">waxes<\/a>/);
    assert.deepEqual([...cardsOf(html).keys()], ['Wax', 'Oils &amp; more', 'Alpha']);
    assert.match(html, /For wood\./);
    assert.ok(html.indexOf('What I make') < html.indexOf('catalog-cards') && html.indexOf('catalog-cards') < html.indexOf('catalog-contacts'));
    assert.match(html, /<nav[^>]*>[\s\S]*<a href="\/finishes\/">Finishes<\/a>/);
  });

  it('gives each card and entry a page, with its body, fields and entries', () => {
    const card = built.page('/finishes/oils/');
    assert.match(card, /<h1>Oils &amp; more<\/h1>/);
    assert.match(card, /<a href="\/finishes\/table-oil\/">the table oil<\/a>/);
    assert.match(card, /<ul class="catalog-entries">\s*<li>\s*<a href="\/finishes\/table-oil\/">Table oil<\/a>\s*<p class="catalog-summary">Slow\.<\/p>/);
    const entry = built.page('/finishes/table-oil/');
    assert.match(entry, /<a href="\/finishes\/">Finishes<\/a> \/ <a href="\/finishes\/oils\/">Oils &amp; more<\/a>/);
    assert.ok(entry.indexOf('Two coats.') < entry.indexOf('<dt>Storage</dt>'));
    assert.deepEqual(all(entry, /<dt>([^<]*)<\/dt>/g), ['Storage', 'Note', 'Food', 'Sheet']);
    assert.match(entry, /<dd class="field-boolean">\s*Yes\s*<\/dd>/);
    assert.match(entry, /<a href="\/finishes\/table-oil\/sheet.pdf" download>sheet.pdf<\/a>/);
    assert.ok(built.has('finishes/table-oil/sheet.pdf'));
    assert.match(entry, /data-pagefind-filter="catalog:finishes"/);
  });

  it('warns about an unknown key, also one of a later step', () => {
    assert.deepEqual(built.warnings, [
      'content/finishes/wax/index.md colour: unknown front-matter key; it is ignored',
      'content/finishes/wax/index.md available: unknown front-matter key; it is ignored',
    ]);
  });

  it('gives a card the slides of its carousel, and none without a picture', () => {
    const cards = cardsOf(built.page('/finishes/'));
    const oils = /** @type {string} */ (cards.get('Oils &amp; more'));
    assert.deepEqual(all(oils, /<img [^>]*alt="([^"]*)"/g), ['Blue', 'Red']);
    assert.deepEqual(all(oils, /<a href="([^"]*)" tabindex="-1">/g), ['/finishes/oils/', '/finishes/oils/']);
    assert.deepEqual(all(oils, /catalog-photo-position">([^<]*)</g), ['1 / 2', '2 / 2']);
    assert.match(oils, /<ul class="catalog-photos-track" tabindex="0">/);
    assert.doesNotMatch(/** @type {string} */ (cards.get('Alpha')), /<img|catalog-photos/);
  });

  it('gives the contacts a text that names the item, but not Instagram', () => {
    const links = all(built.page('/finishes/oils/'), /<a class="catalog-contact-\w+" href="([^"]*)"/g).map((url) => url.replaceAll('&amp;', '&'));
    const text = encodeURIComponent('Hello! I have a question about “Oils & more”.');
    assert.deepEqual(links, [
      `https://t.me/lathe_example?text=${text}`,
      `https://wa.me/15550100?text=${text}`,
      `mailto:hello@lathe.example?subject=Oils%20%26%20more&body=${text}`,
      'https://www.instagram.com/lathe.example/',
    ]);
    assert.match(built.page('/finishes/'), /WhatsApp: \+15550100/);
  });

  it('loads its script as a module on the index', () => {
    assert.match(built.page('/finishes/'), /<script type="module" src="\/assets\/catalogs\/cards.js"><\/script>/);
    assert.ok(built.has('assets/catalogs/cards.js'));
  });

  it('lists the pages in the manifest', () => {
    const [catalog] = built.manifest.catalogs;
    assert.deepEqual([catalog.id, catalog.prefix, catalog.url], ['finishes', 'finishes', '/finishes/']);
    assert.deepEqual(catalog.items.map((/** @type {any} */ each) => [each.slug, each.in, each.url]), [
      ['wax', null, '/finishes/wax/'],
      ['oils', null, '/finishes/oils/'],
      ['zinc', null, '/finishes/zinc/'],
      ['table-oil', 'oils', '/finishes/table-oil/'],
    ]);
    assert.deepEqual(catalog.items[3], {
      slug: 'table-oil',
      in: 'oils',
      url: '/finishes/table-oil/',
      file: 'finishes/table-oil/index.html',
      source: 'content/finishes/table-oil.md',
      title: 'Table oil',
      date: null,
      draft: false,
      published: true,
      priceForm: null,
      files: [{ field: 'sheet', source: 'content/finishes/sheet.pdf', url: '/finishes/table-oil/sheet.pdf', file: 'finishes/table-oil/sheet.pdf' }],
    });
  });

  it('passes the checks of the output', async () => {
    const { failures } = await checkOutput(built.config, { out: join(built.root, 'out') });
    assert.deepEqual(failures, []);
  });

  it('gives a new folder a card and a page, with no other change', async () => {
    const target = join(built.root, 'content', 'finishes', 'soap');
    mkdirSync(target);
    writeFileSync(join(target, 'index.md'), item(['title: Soap']));
    const again = await build(built.root);
    assert.ok(cardsOf(again.page('/finishes/')).has('Soap'));
    assert.match(again.page('/finishes/soap/'), /<h1>Soap<\/h1>/);
  });
});

describe('entries without a page, beside a blog at "/"', () => {
  /** @type {Awaited<ReturnType<typeof build>>} */
  let built;
  /** @type {string} */
  let html;
  before(async () => {
    const note = 'note: "## Care\\n\\n![Field](pic.png)"';
    built = await made({
      site: ['blogs: [{ id: notes, dir: content/notes, prefix: "" }]'],
      keys: ['entryPages: false', 'fields: [{ key: note, type: markdown }, { key: sheet, type: file }]'],
      files: {
        '/content/notes/one.md': item(['title: One', 'date: 2026-01-01'], '[Bowl](../finishes/bowl.md) and [its care](../finishes/bowl.md#bowl:care)'),
        // The fields and the bodies have the same headings, and a slug is the key of a field.
        'spoons/index.md': item(['title: Spoons', note], '![Card](pic.png)\n\n## Care\n\n[The bowl](../bowl.md)'),
        'spoons/pic.png': TINY_PNG,
        'pic.png': TINY_PNG,
        'bowl.md': item(['title: Bowl', 'in: spoons', 'order: 1', note, 'sheet: sheet.pdf'], '![Bowl](pic.png)\n\n## Care\n\n[Up](#care)'),
        'note.md': item(['title: Note', 'in: spoons', 'sheet: sheet.pdf'], '## Care\n\n![Note](pic.png)'),
        'sheet.pdf': '%PDF-1.4\n',
      },
    });
    html = built.page('/finishes/spoons/');
  });

  it('shows each entry as a section with its own id, in order', () => {
    assert.deepEqual(all(html, /<section class="catalog-entry" id="([^"]*)">/g), ['bowl', 'note']);
    assert.match(html, /<h2>Bowl<\/h2>/);
    assert.match(html, /<h3 id="bowl:care">/);
    assert.ok(!built.has('finishes/bowl/index.html'));
    assert.deepEqual(built.manifest.catalogs[0].items.map((/** @type {any} */ each) => [each.url, each.file]), [
      ['/finishes/spoons/', 'finishes/spoons/index.html'],
      ['/finishes/spoons/#bowl', 'finishes/spoons/index.html'],
      ['/finishes/spoons/#note', 'finishes/spoons/index.html'],
    ].sort((a, b) => Number(a[0] === '/finishes/spoons/') - Number(b[0] === '/finishes/spoons/')));
  });

  it('gives a link to the file of an entry the address of the section', () => {
    assert.match(html, /<a href="\/finishes\/spoons\/#bowl">The bowl<\/a>/);
    assert.match(built.page('/one/'), /<a href="\/finishes\/spoons\/#bowl">Bowl<\/a> and <a href="\/finishes\/spoons\/#bowl:care">/);
    assert.match(html, /<a href="#bowl:care">Up<\/a>/);
  });

  it('has no id twice, one numbering for the viewer and one eager picture', () => {
    const ids = idsOf(html);
    assert.deepEqual(ids, [...new Set(ids)]);
    assert.ok(ids.includes('care') && ids.includes('bowl:care') && ids.includes('note:care'), ids.join());
    assert.deepEqual(all(html, /data-viewer="(\d+)"/g), ['0', '1', '2', '3', '4']);
    assert.equal(all(html, /(<img [^>]*>)/g).filter((tag) => !tag.includes('loading="lazy"')).length, 1);
  });

  it('publishes a file of two entries once', () => {
    assert.equal(all(html, /(href="\/finishes\/spoons\/sheet\.pdf")/g).length, 2);
    assert.ok(built.has('finishes/spoons/sheet.pdf'));
  });

  it('keeps the blog at "/" and passes the checks of the output', async () => {
    assert.equal(built.manifest.pages.find((/** @type {any} */ page) => page.url === '/').type, 'blog-index');
    const { failures } = await checkOutput(built.config, { out: join(built.root, 'out') });
    assert.deepEqual(failures, []);
  });

  it('refuses a heading of the card with the id of an entry, and an entry with an id of the theme', async () => {
    const message = await errorsOf({
      keys: ['entryPages: false'],
      files: { 'spoons.md': item(['title: Spoons'], '## Bowl'), 'bowl.md': item(['title: Bowl', 'in: spoons']) },
    });
    assert.match(message, /finishes\/spoons\.md the text has the id "bowl", which is the address of the entry "bowl"/);
    assert.match(
      await errorsOf({ keys: ['entryPages: false'], files: { 'spoons.md': item(['title: Spoons']), 'main.md': item(['title: Main', 'in: spoons']) } }),
      /finishes\/main\.md slug: "main" is an id that every page has/,
    );
  });
});

describe('a catalog with an empty prefix', () => {
  const keys = ['prefix: ""'];

  it('is the front page, also with the home page disabled', async () => {
    const built = await made({ keys, site: ['disable: [home]'], files: { 'oils.md': item(['title: Oils']) } });
    assert.match(built.page('/'), /<h2><a href="\/oils\/">Oils<\/a><\/h2>/);
    assert.match(built.page('/oils/'), /<h1>Oils<\/h1>/);
    assert.equal(built.manifest.pages.find((/** @type {any} */ page) => page.url === '/').type, 'catalog-index');
    assert.deepEqual(built.warnings, []);
    assert.equal(publishesRoot(/** @type {any} */ (built.config.sites[0])), true);
  });

  it('is not the root of a site with another prefix', () => {
    const { sites } = loadConfig({ configPath: join(project({ site: ['disable: [home]'] }), 'coffer.yaml') });
    assert.equal(publishesRoot(/** @type {any} */ (sites[0])), false);
  });

  it('names the catalog in the warning about an unused home.md', async () => {
    const built = await made({ keys, files: { '/content/home.md': item(['title: Start'], 'Welcome.'), 'oils.md': item(['title: Oils']) } });
    assert.equal(built.warnings.length, 1);
    assert.match(built.warnings[0], /home\.md: not used, because the plugin "catalogs" \(instance "finishes"\) writes the home page of the site, "\/"/);
  });

  it('refuses an item with the address of another page or of the build', async () => {
    const site = ['blogs: [{ id: notes, dir: content/notes }]'];
    const notes = { '/content/notes/one.md': item(['title: One', 'date: 2026-01-01']) };
    assert.match(await errorsOf({ keys, site, files: { ...notes, 'notes.md': item(['title: Notes']) } }), /content\/notes: the address \/notes\/ is also written by content\/finishes\/notes\.md \(catalogs\)/);
    assert.match(await errorsOf({ keys, files: { 'Assets.md': item(['title: Assets']) } }), /finishes\/Assets\.md slug: "Assets" is a name that coffer writes itself/);
  });
});

describe('a wrong item', () => {
  it('names the file and the key', async () => {
    const message = await errorsOf({
      files: {
        'oils.md': item(['title: Oils']),
        'table.md': item(['title: Table', 'in: oils']),
        'a.md': item(['title: A', 'in: gone']),
        'b.md': item(['title: B', 'in: table']),
        'c.md': item(['title: C', 'in: c']),
        'd.md': item(['title: D', 'order: first', 'listed: 1', 'summary: 2', 'date: soon', 'draft: x', 'in: 7']),
        'e.md': item(['order: 1']),
        // The card has a problem of its own, and it is there.
        'f.md': item(['title: F', 'in: e']),
        'index.md': item(['title: 7']),
      },
    });
    for (const expected of [
      /finishes\/a\.md in: no card "gone" in the catalog "finishes"/,
      /b\.md in: "table" is an entry itself; name a card/,
      /c\.md in: "c" is an entry itself; name a card/,
      /d\.md order: must be a number/,
      /d\.md listed: must be true or false/,
      /d\.md summary: must be a string/,
      /d\.md date: /,
      /d\.md draft: must be true or false/,
      /d\.md in: must be a string/,
      /e\.md title: is required/,
      /finishes\/index\.md title: must be a string/,
    ]) assert.match(message, expected);
    assert.doesNotMatch(message, /f\.md/);
  });

  it('refuses a missing folder and a prefix that the build writes', async () => {
    assert.match(await errorsOf({ keys: ['dir: content/none'] }), /content\/none catalog "finishes": the folder does not exist/);
    assert.match(await errorsOf({ keys: ['prefix: Assets'] }), /catalog "finishes": the prefix "Assets" is a name that coffer writes itself/);
  });

  it('refuses an introduction that is a link to outside', async (t) => {
    const root = project({ files: { '/outside.md': item(['title: Out']) } });
    try {
      symlinkSync(join(root, 'outside.md'), join(root, 'content', 'finishes', 'index.md'), 'file');
    } catch (error) {
      // Windows needs a right for a link to a file.
      if (/** @type {NodeJS.ErrnoException} */ (error).code === 'EPERM') return t.skip('no right to make a link');
      throw error;
    }
    return assert.rejects(build(root), /finishes\/index\.md is a link that leads outside the folder of the catalog/);
  });

  it('warns about a key of the introduction that has no meaning there', async () => {
    const built = await made({ files: { 'index.md': item(['draft: true', 'order: 1'], 'Hello.') } });
    assert.deepEqual(built.warnings, [
      'content/finishes/index.md draft: unknown front-matter key; it is ignored',
      'content/finishes/index.md order: unknown front-matter key; it is ignored',
    ]);
    assert.match(built.page('/finishes/'), /<h1>finishes<\/h1>[\s\S]*Hello\.[\s\S]*Nothing here yet\./);
  });
});

describe('drafts and scheduled items', () => {
  const files = {
    'oils.md': item(['title: Oils', 'draft: true']),
    'wax.md': item(['title: Wax', 'date: 2026-07-01']),
    'soap.md': item(['title: Soap']),
    'table.md': item(['title: Table', 'in: oils']),
    'hard.md': item(['title: Hard', 'in: wax']),
    'later.md': item(['title: Later', 'in: soap', 'date: 2026-06-15T10:00:00Z']),
    'waits.md': item(['title: Waits', 'in: oils', 'date: 2026-06-10']),
  };
  const warnings = [
    'content/finishes/hard.md in: the card "wax" is scheduled, so the entry is not published either',
    'content/finishes/table.md in: the card "oils" is a draft, so the entry is not published either',
  ];

  for (const entryPages of [true, false]) {
    it(`leaves them out and says why an entry of one is not there, with entryPages ${entryPages}`, async () => {
      const built = await made({ keys: [`entryPages: ${entryPages}`], files });
      assert.deepEqual([...built.warnings].sort(), warnings);
      assert.deepEqual(built.manifest.catalogs[0].items.map((/** @type {any} */ each) => each.slug), ['soap']);
      assert.deepEqual([...cardsOf(built.page('/finishes/')).keys()], ['Soap']);
      for (const slug of ['oils', 'wax', 'table', 'hard', 'later']) assert.ok(!built.has(`finishes/${slug}/index.html`), slug);
      // The date of an entry of a draft changes nothing.
      assert.equal(built.manifest.buildInfo.nextScheduledAt, '2026-06-15T10:00:00.000Z');
    });
  }

  it('shows them in a preview, marked, and out of the sitemap', async () => {
    const built = await made({ files }, { drafts: true });
    assert.match(built.page('/finishes/table/'), /preview-banner-draft/);
    assert.match(built.page('/finishes/hard/'), /preview-banner-scheduled/);
    assert.ok(!built.manifest.sitemap.includes('/finishes/table/'));
    assert.deepEqual([...built.warnings].sort(), warnings);
  });

  for (const entryPages of [true, false]) {
    it(`keeps them out of the search of a preview, also on the page of a published card, with entryPages ${entryPages}`, async () => {
      const entries = {
        'soap.md': item(['title: Soap']),
        'bar.md': item(['title: Bar', 'in: soap', 'summary: Published lavender.']),
        'later.md': item(['title: Later', 'in: soap', 'summary: Scheduled rosemary.', 'date: 2026-06-15']),
        'rough.md': item(['title: Rough', 'in: soap', 'summary: Unfinished juniper.', 'draft: true']),
      };
      const built = await made({ keys: ['search: true', `entryPages: ${entryPages}`], files: entries }, { drafts: true });
      const html = built.page('/finishes/soap/');
      const parts = html.split(entryPages ? /(?=<li[ >])/ : /(?=<section class="catalog-entry")/);
      const ignored = (/** @type {string} */ text) => /^<[^>]* data-pagefind-ignore>/.test(parts.find((part) => part.includes(text)) ?? assert.fail(text));
      assert.deepEqual(['lavender', 'rosemary', 'juniper'].map(ignored), [false, true, true]);

      const { search } = await openSearch(built.path('.'));
      assert.ok((await search('lavender')).some((hit) => hit.url === '/finishes/soap/'));
      for (const word of ['rosemary', 'juniper']) assert.deepEqual(await search(word), [], word);
    });
  }

  it('says why a link to one leads nowhere', async () => {
    const link = { 'soap.md': item(['title: Soap'], '[Table](table.md) [Hard](hard.md)') };
    const message = await errorsOf({ keys: ['entryPages: false'], files: { ...files, ...link } });
    assert.match(message, /broken link 'table\.md' \(the post is a draft\)/);
    assert.match(message, /broken link 'hard\.md' \(the post is not published yet\)/);
  });
});

describe('the photos of a card', () => {
  const picture = (/** @type {string} */ colour) => solidImage(40, 30, 'png', colour);
  /** @type {Awaited<ReturnType<typeof build>>} */
  let built;
  /** @type {Map<string | undefined, string>} */
  let cards;
  before(async () => {
    built = await made({
      files: {
        'index.md': item(['title: All'], '![Shop](a.png)'),
        'a.png': await picture('#ff0000'),
        'b.png': await picture('#00ff00'),
        'one.md': item(['title: One', 'order: 1'], 'Text.\n\n![First](a.png)\n\n![Second](b.png)'),
        'two.md': item(['title: Two', 'order: 2'], `![Before](a.png)\n\n${CAROUSEL}`),
        'three.md': item(['title: Three', 'order: 3']),
        'x.md': item(['title: X', 'in: three', 'order: 2'], '![Ex](a.png)\n\n![No](b.png)'),
        'y.md': item(['title: Y', 'in: three', 'order: 1'], CAROUSEL),
        'z.md': item(['title: Z', 'in: three']),
        'four.md': item(['title: Four', 'order: 4'], '![Far](https://pictures.example/far.png?a=1&b=2)'),
        'five.md': item(['title: Five', 'order: 5'], '![](a.png)'),
        'six.md': item(['title: Six', 'order: 6']),
      },
    });
    cards = cardsOf(built.page('/finishes/'));
  });
  const alts = (/** @type {string} */ title) => all(cards.get(title) ?? assert.fail(title), /<img [^>]*alt="([^"]*)"/g);

  it('are the slides, else the first picture, else the first photo of each entry, else none', () => {
    assert.deepEqual(alts('One'), ['First']);
    assert.deepEqual(alts('Two'), ['Blue', 'Red']);
    assert.deepEqual(alts('Three'), ['Blue', 'Ex']);
    assert.deepEqual(alts('Six'), []);
  });

  it('keep a remote picture as written, and name a link whose picture has no alt text', () => {
    assert.match(cards.get('Four') ?? '', /<img src="https:\/\/pictures\.example\/far\.png\?a=1&amp;b=2" alt="Far"/);
    assert.deepEqual(alts('Five'), ['Five']);
  });

  it('load only the first photo of the first card at once', () => {
    const eager = all(built.page('/finishes/'), /(<img [^>]*>)/g).filter((tag) => !tag.includes('loading="lazy"'));
    assert.equal(eager.length, 1);
    assert.match(eager[0], /alt="First"/);
  });

  it('follow the location policy of the item, on the card and on its page', async () => {
    const files = { 'oils.md': item(['title: Oils'], '![Oil](photo.jpg)'), 'photo.jpg': await geotaggedPhoto() };
    for (const policy of ['strip', 'coarse']) {
      const located = await made({ site: [`location: { default: ${policy} }`], files });
      const images = located.manifest.images.filter((/** @type {any} */ image) => image.source === 'content/finishes/photo.jpg');
      assert.deepEqual(images.map((/** @type {any} */ image) => [image.post, image.use, image.policy.location.value, image.gps?.precision ?? null]).sort(), [
        ['/finishes/', 'card', policy, policy === 'coarse' ? 'coarse' : null],
        ['/finishes/oils/', 'body', policy, policy === 'coarse' ? 'coarse' : null],
      ]);
      for (const { file } of images.flatMap((/** @type {any} */ image) => image.outputs)) {
        const gps = await exifr.gps(located.path(file)).catch(() => undefined);
        // The exact position has more than two decimals.
        if (gps) assert.ok(policy === 'coarse' && Math.abs(gps.latitude * 100 - Math.round(gps.latitude * 100)) < 0.01, file);
      }
    }
  });

  it('refuse a picture outside the folder of the catalog', async () => {
    const message = await errorsOf({ files: { '/content/out.png': TINY_PNG, 'oils.md': item(['title: Oils'], '![Oil](../out.png)') } });
    assert.match(message, /finishes\/oils\.md.* is outside the folder of the catalog/);
  });
});

describe('prices', () => {
  /** The prices of a page or a card, in order. @param {string} html */
  const pricesOf = (html) => all(html, /<span class="catalog-price[^"]*">([^<]*)</g).map((text) => text.replace(/\s/gu, ' '));
  /** The list on a card: the text of each line. @param {string} html */
  const listOf = (html) => all(html.split('<ul class="catalog-price-list">')[1] ?? '', /<li>([\s\S]*?)<\/li>/g).map((line) => line.replace(/<[^>]*>/g, '').replace(/\s+/gu, ' ').trim());
  /** The lines of the sizes and the extras. @param {string} html */
  const optionsOf = (html) => all(html, /<li>([^<:]*: [^<]*)<\/li>/g).map((text) => text.replace(/\s/gu, ' '));
  /** The whole card, with what follows its title. @param {string} html @param {string} title */
  const cardOf = (html, title) => html.split('<li class="catalog-card">').find((card) => card.includes(`>${title}</a></h2>`)) ?? assert.fail(title);

  const files = {
    'own.md': item(['title: Own', 'price: 24', 'extras: { Lid: 3.5, Engraving: }']),
    'under-own.md': item(['title: Under own', 'in: own', 'price: 5']),
    'many.md': item(['title: Many']),
    ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((n) => [`e${n}.md`, item([`title: Entry ${n}`, 'in: many', `order: ${n}`, ...(n === 2 ? ['up_to: 1', 'extras: { Ribbon: 1 }'] : [`price: ${n + 10}`])])])),
    'hidden.md': item(['title: Hidden', 'in: many', 'order: 0', 'listed: false', 'price: 9']),
    'sized.md': item(['title: Sized', 'sizes: { Small: 12, Large: 20 }']),
    'broken.md': item(['title: Broken', 'price: 77', 'unit: kg', 'extras: { Handle: 2 }']),
    'none.md': item(['title: None']),
    'ask.md': item(['title: Ask', 'in: none', 'ask: true']),
  };
  const warnings = [
    'content/finishes/broken.md unit: has no effect without "rate"; the price is hidden',
    'content/finishes/e2.md up_to: has no effect without "price"; the price is hidden',
  ];

  it('are on the item page and, with a page for each entry, in the list of a card', async () => {
    const built = await made({ files });
    assert.deepEqual([...built.warnings].sort(), warnings);
    const index = built.page('/finishes/');

    assert.deepEqual(pricesOf(cardOf(index, 'Own')), ['€24']);
    assert.deepEqual(listOf(cardOf(index, 'Own')), []);
    // The incomplete price of the second entry is not shown.
    assert.deepEqual(listOf(cardOf(index, 'Many')), ['Entry 1 €11', 'Entry 2', 'Entry 3 €13', 'Entry 4 €14', 'Entry 5 €15', 'Entry 6 €16', 'and 1 more']);
    assert.match(cardOf(index, 'Many'), /<a href="\/finishes\/e1\/">Entry 1<\/a>/);
    assert.deepEqual(pricesOf(cardOf(index, 'Sized')), ['from €12']);
    assert.deepEqual(listOf(cardOf(index, 'None')), ['Ask Price by agreement']);
    assert.deepEqual(pricesOf(cardOf(index, 'Broken')), []);

    const own = built.page('/finishes/own/');
    assert.match(own, /<h1>Own<\/h1>\s*<span class="catalog-price catalog-price-fixed">€24<\/span>/);
    assert.deepEqual(optionsOf(own), ['Lid: €3.50', 'Engraving: by agreement']);
    assert.deepEqual(optionsOf(built.page('/finishes/sized/')), ['Small: €12', 'Large: €20']);
    // The page of a card lists every entry.
    assert.deepEqual(pricesOf(built.page('/finishes/many/')), ['€9', '€11', '€13', '€14', '€15', '€16', '€17']);
    const broken = built.page('/finishes/broken/');
    assert.doesNotMatch(broken, /77|catalog-price/);
    assert.deepEqual(optionsOf(broken), ['Handle: €2']);
    assert.deepEqual(pricesOf(built.page('/finishes/none/')), ['Price by agreement']);

    const forms = new Map(built.manifest.catalogs[0].items.map((/** @type {any} */ each) => [each.slug, each.priceForm]));
    assert.deepEqual(['own', 'sized', 'ask', 'broken', 'none', 'e2'].map((slug) => forms.get(slug)), ['fixed', 'size', 'agreement', null, null, null]);
  });

  it('are the lowest on a card without a page for each entry', async () => {
    const built = await made({
      keys: ['entryPages: false'],
      site: ['lang: ru'],
      files: { ...files, 'tie.md': item(['title: Weight', 'in: many', 'rate: 4', 'unit: kg', 'min: 2', 'step: 0.5']) },
    });
    const index = built.page('/finishes/');
    assert.deepEqual(pricesOf(cardOf(index, 'Own')), ['24 €']);
    assert.deepEqual(pricesOf(cardOf(index, 'Many')), ['от 8 €']);
    assert.doesNotMatch(index, /catalog-price-list/);
    // No entry has a known price.
    assert.deepEqual(pricesOf(cardOf(index, 'None')), []);
    const many = built.page('/finishes/many/');
    assert.deepEqual(pricesOf(many), ['9 €', '11 €', '13 €', '14 €', '15 €', '16 €', '17 €', 'от 8 €, 4 € за kg']);
    assert.deepEqual(optionsOf(many), ['Ribbon: 1 €']);
  });

  it('name the file and every problem', async () => {
    const message = await errorsOf({
      files: {
        'a.md': item(['title: A', 'price: -1.234', 'sizes: { S: 1 }', 'step: 0', 'rate: 2']),
        'b.md': item(['title: B', 'price: x', 'from: true']),
      },
    });
    for (const expected of [
      'the price has two forms: price, rate, sizes',
      'price: must not be negative',
      'price: has more than 2 decimals',
      'unit: is required with "rate"',
      'min: is required with "rate"',
      'step: must be more than 0',
    ]) assert.ok(message.includes(`content/finishes/a.md ${expected}`), `${expected}\n${message}`);
    assert.match(message, /b\.md price: must be a number/);
    assert.doesNotMatch(message, /b\.md from/);
  });
});

describe('the templates of a theme', () => {
  it('replace the index and the item of one catalog, and the partials of all', async () => {
    const built = await made({
      site: ['theme: ./theme'],
      keys: ['contacts: { telegram: lathe }'],
      files: {
        'oils.md': item(['title: Oils', 'price: 3']),
        '/theme/templates/catalogs/finishes/index.njk': '{% extends "catalog-index.njk" %}{% block introduction %}OWN INDEX{% endblock %}',
        '/theme/templates/catalogs/finishes/item.njk': '{% extends "catalog-item.njk" %}{% block entries %}OWN ITEM{% endblock %}',
        '/theme/templates/catalog-contacts.njk': 'OWN CONTACTS',
        '/theme/templates/catalog-card.njk': 'OWN CARD',
        '/theme/templates/catalog-price.njk': 'OWN PRICE {{ price.form }}',
      },
    });
    assert.match(built.page('/finishes/oils/'), /<h1>Oils<\/h1>\s*OWN PRICE fixed/);
    assert.match(built.page('/finishes/'), /OWN INDEX[\s\S]*OWN CARD[\s\S]*OWN CONTACTS/);
    assert.match(built.page('/finishes/oils/'), /OWN ITEM[\s\S]*OWN CONTACTS/);
  });
});
