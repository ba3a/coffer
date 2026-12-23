/**
 * The sample plugin of specs/plugins.md, section 15.2, in a site that loads a
 * copy of it: its pages, slot, manifest key and assets, and a theme override.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildSites } from '../../src/build.js';
import { run } from '../../src/cli.js';
import { ConfigError, loadConfig } from '../../src/config.js';
import { startDev } from '../../src/dev.js';
import { createEditorHandler } from '../../src/editor/routes.js';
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

/** @param {string[]} argv */
async function cli(argv) {
  let out = '';
  let err = '';
  const code = await run(argv, { out: (text) => { out += text; }, err: (text) => { err += text; } });
  return { code, out, err };
}

/** @param {string} dir @param {string} path */
const at = (dir, path) => join(dir, ...path.split('/'));
const contentOf = (/** @type {string} */ dir) => readdirSync(at(dir, 'content/books')).sort();

describe('the command "bookshelf import" of the sample', () => {
  it('is listed by "coffer help"', async () => {
    const help = await cli(['help', '--config', join(siteWith(), 'coffer.yaml')]);
    assert.equal(help.code, 0, help.err);
    assert.match(help.out, / {2}bookshelf import <file>\n {18}Add the books of a YAML list/);
  });

  it('writes a file for each book of the list, which the build then reads', async () => {
    const dir = siteWith({
      'list.yaml': '- { title: "Ivanhoe: a Romance", author: Walter Scott, added: 2025-04-01, text: A knight. }\n- { title: Kim, added: 2025-04-02, draft: true }\n',
    });
    const done = await cli(['bookshelf', 'import', join(dir, 'list.yaml'), '--config', join(dir, 'coffer.yaml')]);
    assert.equal(done.code, 0, done.err);
    assert.match(done.out, /^Created .+ivanhoe-a-romance\.md\nCreated .+kim\.md\n$/);
    assert.equal(
      readFileSync(at(dir, 'content/books/ivanhoe-a-romance.md'), 'utf8'),
      '---\ntitle: "Ivanhoe: a Romance"\nauthor: "Walter Scott"\nadded: "2025-04-01"\n---\n\nA knight.\n',
    );
    const site = await build(dir);
    assert.deepEqual(site.warnings, []);
    assert.match(site.read('books/ivanhoe-a-romance/index.html'), /by Walter Scott[\s\S]+A knight\./);
    assert.ok(!existsSync(join(site.out, 'books', 'kim')));
  });

  it('writes no book when one of the list is wrong or is there already', async () => {
    const dir = siteWith({
      'list.yaml': [
        '- { title: New, added: 2025-04-01 }',
        '- { title: DUNE, added: 2025-04-01 }',
        '- { title: Shelved, added: 2025-04-01, shelf: 2 }',
        '- { title: Undated }',
        '- { title: new, added: 2025-04-01 }',
        '- text',
      ].join('\n'),
    });
    const before = readFileSync(at(dir, 'content/books/dune.md'), 'utf8');
    const books = contentOf(dir);
    const done = await cli(['bookshelf', 'import', join(dir, 'list.yaml'), '--config', join(dir, 'coffer.yaml')]);
    assert.equal(done.code, 1);
    assert.equal(done.out, '');
    assert.match(done.err, /book 2: a book with the slug "dune" already exists/);
    assert.match(done.err, /book 3: unknown key "shelf"/);
    assert.match(done.err, /book 4: added: is required/);
    assert.match(done.err, /book 5: two books have the slug "new"/);
    assert.match(done.err, /book 6: must be a mapping/);
    assert.match(done.err, /No book was written\./);
    assert.deepEqual(contentOf(dir), books);
    assert.equal(readFileSync(at(dir, 'content/books/dune.md'), 'utf8'), before);
  });

  it('refuses a file that is no list, and a site that has no bookshelf', async () => {
    const dir = siteWith({ 'list.yaml': 'title: Kim\n' });
    const config = ['--config', join(dir, 'coffer.yaml')];
    assert.match((await cli(['bookshelf', 'import', join(dir, 'list.yaml'), ...config])).err, /must be a list of books/);
    assert.match((await cli(['bookshelf', 'import', join(dir, 'none.yaml'), ...config])).err, /cannot be read/);
    assert.match((await cli(['bookshelf', 'import', 'x', '--site', 'b', ...config])).err, /no site with a bookshelf "b" \(known: a\)/);
    assert.equal((await cli(['bookshelf', 'import', ...config])).code, 1);
  });
});

describe('the dev routes of the sample', () => {
  it('list the books and add one, for a page of the dev server only', async () => {
    const dir = siteWith();
    const dev = await startDev({ cwd: dir, port: 0, watch: false, out: join(dir, 'preview'), io: { out: () => {}, err: () => {} } });
    try {
      const url = `${new URL(dev.sites[0].url).origin}/__coffer/bookshelf/books`;
      const books = /** @type {any} */ (await (await fetch(url)).json());
      assert.deepEqual(books.map((/** @type {any} */ book) => book.slug), ['dune', 'emma', 'later', 'unfinished']);
      const post = (/** @type {string} */ body, /** @type {Record<string, string>} */ headers = { 'X-Coffer-Editor': '1', Origin: new URL(url).origin }) =>
        fetch(url, { method: 'POST', headers, body });
      const kim = JSON.stringify({ title: 'Kim', added: '2025-04-01' });
      assert.equal((await post(kim, {})).status, 403);
      assert.equal((await post(kim, { 'X-Coffer-Editor': '1', Origin: 'https://evil.example' })).status, 403);
      assert.ok(!existsSync(at(dir, 'content/books/kim.md')));
      assert.equal((await post('{')).status, 400);
      assert.equal((await post('{"title":"Kim"}')).status, 400);
      assert.equal((await post(JSON.stringify({ title: 'x'.repeat(70_000) }))).status, 413);
      assert.equal((await post(kim)).status, 201);
      assert.equal((await post(kim)).status, 409);
      assert.equal(readFileSync(at(dir, 'content/books/kim.md'), 'utf8'), '---\ntitle: "Kim"\nadded: "2025-04-01"\n---\n');
    } finally {
      await dev.close();
    }
  });
});

describe('the editor kind of the sample', () => {
  /** @type {string} */
  let dir;
  /** @type {ReturnType<typeof createEditorHandler>} */
  let editor;
  /** @type {import('node:http').Server} */
  let server;
  /** @type {string} */
  let url;

  before(async () => {
    dir = siteWith({ 'content/books/broken.md': '---\ntitle: [\n---\n' });
    const config = loadConfig({ cwd: dir });
    editor = createEditorHandler({ token: 'secret', site: config.sites[0], root: dir, config: () => config });
    server = createServer((request, response) => {
      editor(request, response, new URL(request.url ?? '/', 'http://localhost'));
    });
    await new Promise((done) => server.listen(0, '127.0.0.1', () => done(undefined)));
    url = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  });

  after(async () => {
    editor.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  });

  /** @param {string} path @param {string} [method] @param {any} [body] @param {Record<string, string>} [headers] */
  async function call(path, method = 'GET', body, headers = {}) {
    const response = await fetch(`${url}/__coffer/edit/${path}`, {
      method,
      body,
      headers: { Cookie: 'coffer_editor=secret', ...(method !== 'GET' && { 'X-Coffer-Editor': '1', Origin: url }), ...headers },
    });
    const text = await response.text();
    const json = response.headers.get('content-type')?.startsWith('application/json');
    return { status: response.status, text, body: /** @type {any} */ (json ? JSON.parse(text) : undefined) };
  }

  const api = (/** @type {string} */ id, rest = 'document') => `api/bookshelf/bookshelf/book/${id}/${rest}`;
  const create = (/** @type {string} */ title, /** @type {Record<string, unknown>} */ values) =>
    call('api/documents', 'POST', JSON.stringify({ plugin: 'bookshelf', instance: 'bookshelf', kind: 'book', title, values }));

  it('lists the books with their badges, and those that cannot be read', async () => {
    const listed = (await call('api/documents')).body.groups.find((/** @type {any} */ group) => group.plugin === 'bookshelf').entries;
    assert.deepEqual(
      listed.map((/** @type {any} */ entry) => [entry.id, entry.title, entry.badge, entry.error !== undefined]),
      [
        ['broken', undefined, undefined, true],
        ['dune', 'Dune', null, false],
        ['emma', 'Emma', null, false],
        ['later', 'Later', 'Scheduled', false],
        ['unfinished', 'Unfinished', 'Draft', false],
      ],
    );
    assert.match((await call('')).text, /href="\/__coffer\/edit\/bookshelf\/bookshelf\/book\/dune">Dune</);
  });

  it('opens a book with its form and saves it', async () => {
    assert.equal((await call('bookshelf/bookshelf/book/dune')).status, 200);
    const got = await call(api('dune'));
    assert.equal(got.status, 200, got.text);
    assert.equal(got.body.file, 'content/books/dune.md');
    assert.equal(got.body.pageUrl, '/site/books/dune/');
    const text = got.body.text.replace('author: Frank Herbert', 'author: F. Herbert');
    const saved = await call(api('dune'), 'PUT', JSON.stringify({ text, baseVersion: got.body.version }));
    assert.equal(saved.status, 200, saved.text);
    assert.deepEqual(saved.body.problems, []);
    assert.equal(readFileSync(at(dir, 'content/books/dune.md'), 'utf8'), text);
  });

  it('creates a draft, never over a book, and uploads its pictures into its own folder', async () => {
    const made = await create('Kim', { author: 'Kipling', added: '2025-04-01' });
    assert.equal(made.status, 201, made.text);
    assert.equal(readFileSync(at(dir, 'content/books/kim.md'), 'utf8'), '---\ntitle: "Kim"\nauthor: "Kipling"\nadded: "2025-04-01"\ndraft: true\n---\n');
    assert.equal((await create('KIM', { added: '2025-04-01' })).status, 409);
    assert.equal((await create('Other', { added: 'soon' })).status, 400);
    const sent = await call(api('kim', 'images'), 'POST', pngBytes(Buffer.alloc(8 * 8 * 4, 9), 8, 8), { 'X-File-Name': 'map.png' });
    assert.equal(sent.status, 201, sent.text);
    assert.ok(existsSync(at(dir, 'content/books/kim/map.png')));
  });

  it('publishes a book with its pictures, and no link in their folder', async () => {
    const git = (/** @type {string[]} */ ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    execFileSync('git', ['init', '--bare', '-b', 'main', join(dir, 'remote.git')], { stdio: 'ignore' });
    // The build before Publish refuses it.
    rmSync(at(dir, 'content/books/broken.md'));
    writeFileSync(join(dir, '.gitignore'), 'remote.git/\nnode_modules/\ndist/\n.cache/\n');
    git('init', '-b', 'main');
    for (const [key, value] of [['core.autocrlf', 'false'], ['user.name', 't'], ['user.email', 't@example.com']]) git('config', key, value);
    git('add', '.');
    git('commit', '-m', 'first');
    git('remote', 'add', 'origin', join(dir, 'remote.git'));
    git('push', '-u', 'origin', 'main');
    assert.equal((await create('Nostromo', { added: '2025-04-01' })).status, 201);
    assert.equal((await call(api('nostromo', 'images'), 'POST', pngBytes(Buffer.alloc(8 * 8 * 4, 9), 8, 8), { 'X-File-Name': 'port.png' })).status, 201);

    const link = at(dir, 'content/books/nostromo/notes');
    symlinkSync(at(dir, 'content/notes'), link, 'junction');
    try {
      const refused = await call(api('nostromo', 'publish'));
      assert.match(refused.text, /content\/books\/nostromo\/notes\\?" is a link/);
    } finally {
      unlinkSync(link);
    }

    const checks = await call(api('nostromo', 'publish'));
    assert.equal(checks.status, 200, checks.text);
    const { version } = (await call(api('nostromo'))).body;
    const done = await call(api('nostromo', 'publish'), 'POST', JSON.stringify({ message: checks.body.message, baseVersion: version }));
    assert.equal(done.status, 200, done.text);
    assert.deepEqual(git('show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort(), ['content/books/nostromo.md', 'content/books/nostromo/port.png']);
  });

  it('follows no link to a book or to its pictures', async () => {
    const link = at(dir, 'content/books/emma');
    symlinkSync(at(dir, 'content/notes'), link, 'junction');
    try {
      const opened = await call(api('emma'));
      assert.equal(opened.status, 400, opened.text);
      const sent = await call(api('emma', 'images'), 'POST', pngBytes(Buffer.alloc(4, 9), 1, 1), { 'X-File-Name': 'map.png' });
      assert.equal(sent.status, 400, sent.text);
      assert.ok(!existsSync(at(dir, 'content/notes/map.png')));
    } finally {
      unlinkSync(link);
    }
    assert.equal((await call(api('Dune'))).status, 404);
  });
});
