/**
 * The sample plugin of specs/plugins.md, section 15.2, in a site that loads a
 * copy of it: its pages, slot, manifest key and assets, and a theme override.
 */

import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildSites } from '../../src/build.js';
import { ConfigError, loadConfig } from '../../src/config.js';
import { ReportError } from '../../src/report.js';
import { pngBytes } from '../helpers/media.js';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const SAMPLE = fileURLToPath(new URL('../fixtures/plugins/bookshelf/', import.meta.url));
const NOW = '2025-06-01T00:00:00Z';

/** @type {string[]} */
const made = [];
/** @type {string[]} */
const links = [];

after(() => {
  // The link goes first, and alone: a recursive removal must never reach this repository.
  for (const link of links) unlinkSync(link);
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
  assert.ok(existsSync(join(ENGINE, 'package.json')));
});

const config = (/** @type {string} */ more = '    bookshelf: { nav: true }') => `plugins: [./plugins/bookshelf]
sites:
  - id: a
    baseUrl: https://shelf.example/site
    title: Shelf
    lang: en
    timezone: UTC
    typography: { enabled: false }
    blogs:
      - { id: notes, dir: content/notes, prefix: notes, title: Notes }
${more}
`;

/** @param {string} title @param {string[]} fields @param {string} [body] */
const markdown = (title, fields, body = 'Text.\n') => ['---', `title: ${title}`, ...fields, '---', '', body].join('\n');

const FILES = {
  'content/notes/reading.md': markdown('Reading', ['date: 2025-03-01', 'book: dune'], 'See [the book](../books/dune.md).\n'),
  'content/notes/plain.md': markdown('Plain', ['date: 2025-03-02']),
  'content/books/dune.md': markdown('Dune', ['author: Frank Herbert', 'added: 2025-02-01'], 'Sand. [My note](../notes/reading.md).\n\n![A dune.](dune.png)\n'),
  'content/books/dune.png': pngBytes(Buffer.alloc(8 * 8 * 4, 128), 8, 8),
  'content/books/emma.md': markdown('Emma', ['added: 2025-01-01']),
  'content/books/unfinished.md': markdown('Unfinished', ['added: 2025-01-01', 'draft: true']),
  'content/books/later.md': markdown('Later', ['added: 2099-01-01']),
};

/** A site with a copy of the sample. @param {Record<string, string | Buffer>} [files] */
function siteWith(files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-bookshelf-'));
  made.push(dir);
  cpSync(SAMPLE, join(dir, 'plugins', 'bookshelf'), { recursive: true });
  for (const [path, content] of Object.entries({ 'coffer.yaml': config(), ...FILES, ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  mkdirSync(join(dir, 'node_modules'), { recursive: true });
  const link = join(dir, 'node_modules', 'coffer');
  // A junction needs no privilege on Windows; elsewhere the type is ignored.
  symlinkSync(ENGINE, link, 'junction');
  links.push(link);
  return dir;
}

/** @param {string} dir */
async function build(dir) {
  const [site] = await buildSites(loadConfig({ cwd: dir }), { cwd: dir, now: new Date(NOW), out: 'out' });
  const out = join(dir, 'out', 'a');
  return { ...site, out, read: (/** @type {string} */ path) => readFileSync(join(out, ...path.split('/')), 'utf8') };
}

describe('the sample plugin bookshelf', () => {
  /** @type {Awaited<ReturnType<typeof build>>} */
  let site;
  before(async () => {
    site = await build(siteWith());
  });

  it('writes a page for each published book, with its media, links and posts', () => {
    assert.deepEqual(site.warnings, []);
    const dune = site.read('books/dune/index.html');
    assert.match(dune, /<h1>Dune<\/h1>/);
    assert.match(dune, /by Frank Herbert/);
    assert.match(dune, /<p>Sand\. <a href="\/site\/notes\/reading\/">My note<\/a>\.<\/p>/);
    assert.match(dune, /<img[^>]+src="\/site\/img\/[^"]+\/dune-8\.webp" alt="A dune\."/);
    assert.match(dune, /<li><a href="\/site\/notes\/reading\/">Reading<\/a><\/li>/);
    assert.match(dune, /href="\/site\/assets\/bookshelf\/bookshelf\.css"/);
    assert.doesNotMatch(site.read('books/emma/index.html'), /bookshelf-posts/);
    assert.ok(!existsSync(join(site.out, 'books', 'unfinished')));
    assert.ok(!existsSync(join(site.out, 'books', 'later')));
  });

  it('writes the index, the feed and, in "finish", the catalogue', () => {
    assert.match(site.read('books/index.html'), /Dune<\/a> by Frank Herbert<\/li>\s*<li><a href="\/site\/books\/emma\/">Emma</);
    assert.match(site.read('books/feed.xml'), /<title>Dune<\/title>[\s\S]+<title>Emma<\/title>/);
    assert.deepEqual(JSON.parse(site.read('books/catalog.json')), [
      { title: 'Dune', url: '/books/dune/', posts: 1 },
      { title: 'Emma', url: '/books/emma/', posts: 0 },
    ]);
  });

  it('fills the slot of the posts about a book', () => {
    const post = site.read('notes/reading/index.html');
    assert.match(post, /<aside class="bookshelf-after-post">\s*<p>This post is about <a href="\/site\/books\/dune\/">Dune<\/a><\/p>/);
    assert.match(post, /href="\/site\/books\/dune\/">the book<\/a>/);
    assert.doesNotMatch(site.read('notes/plain/index.html'), /bookshelf-after-post/);
  });

  it('adds a navigation entry and its feed to every page', () => {
    for (const page of ['notes/plain/index.html', 'books/index.html']) {
      assert.match(site.read(page), /href="\/site\/books\/"[^>]*>Bookshelf</);
      assert.match(site.read(page), /title="Bookshelf" href="\/site\/books\/feed\.xml"/);
    }
  });

  it('adds its manifest key, page types, build information and assets', () => {
    const manifest = /** @type {any} */ (site.manifest);
    assert.deepEqual(manifest.bookshelf, {
      books: [
        { slug: 'dune', url: '/books/dune/', title: 'Dune', source: 'content/books/dune.md', published: true },
        { slug: 'emma', url: '/books/emma/', title: 'Emma', source: 'content/books/emma.md', published: true },
      ],
    });
    assert.deepEqual(
      manifest.pages.filter((/** @type {any} */ page) => page.url.startsWith('/books/')).map((/** @type {any} */ page) => [page.url, page.type]),
      [['/books/', 'bookshelf:index'], ['/books/dune/', 'bookshelf:book'], ['/books/emma/', 'bookshelf:book']],
    );
    const info = JSON.parse(site.read('build-info.json'));
    assert.deepEqual(info.bookshelf, { books: 2 });
    assert.equal(info.nextScheduledAt, '2099-01-01T00:00:00.000Z');
    assert.deepEqual(readdirSync(join(site.out, 'assets', 'bookshelf')), ['bookshelf.css']);
  });

  it('lets a template of the site theme win over "bookshelf/book.njk"', async () => {
    const themed = await build(
      siteWith({
        'coffer.yaml': config('    theme: theme\n    bookshelf: {}'),
        'theme/templates/bookshelf/book.njk': '{% extends "coffer:bookshelf/book.njk" %}\n{% block posts %}<p id="themed">Themed</p>{% endblock %}\n',
      }),
    );
    const dune = themed.read('books/dune/index.html');
    assert.match(dune, /<p id="themed">Themed<\/p>/);
    assert.match(dune, /<h1>Dune<\/h1>/);
    assert.doesNotMatch(dune, /bookshelf-posts/);
  });

  it('refuses a post that names no book, and a wrong setting', async () => {
    const wrong = siteWith({ 'content/notes/plain.md': markdown('Plain', ['date: 2025-03-02', 'book: none']) });
    await assert.rejects(build(wrong), (error) => {
      assert.ok(error instanceof ReportError, String(error));
      assert.deepEqual(error.issues.map(({ file, message }) => [file, message]), [['content/notes/plain.md', 'book: there is no book "none"']]);
      return true;
    });
    const unset = siteWith({ 'coffer.yaml': config('    bookshelf: { dir: content/none, shelf: 1 }') });
    assert.throws(() => loadConfig({ cwd: unset }), (error) => {
      assert.ok(error instanceof ConfigError, String(error));
      assert.match(error.errors.join('\n'), /bookshelf\.shelf: unknown key/);
      return true;
    });
    const gone = siteWith({ 'coffer.yaml': config('    bookshelf: { dir: content/none }') });
    assert.throws(() => loadConfig({ cwd: gone }), /bookshelf\.dir: the folder of the books does not exist/);
  });

  it('imports only "coffer/plugin", "node:" modules and its own files', () => {
    const files = readdirSync(SAMPLE, { recursive: true, encoding: 'utf8' }).filter((name) => /\.[cm]?js$/.test(name));
    assert.ok(files.length > 0);
    for (const file of files) {
      for (const [, specifier] of readFileSync(join(SAMPLE, file), 'utf8').matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"`]([^'"`]+)['"`]/g)) {
        assert.match(specifier, /^(coffer\/plugin$|node:|\.\/)/, `${file} imports ${specifier}`);
      }
    }
  });
});
