/** The editing pages and document routes by plugin and kind (specs/plugins.md, section 11.4). */

import { after, afterEach, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadConfig } from '../src/config.js';
import { openDocument } from '../src/editor/documents.js';
import { redirectTarget, editorKinds, editorWords, kindWords, pageTitle } from '../src/editor/kinds.js';
import { createEditorHandler } from '../src/editor/routes.js';
import { versionOf } from '../src/editor/save.js';
import { NotFoundError, definePlugin } from '../src/plugins/api.js';
import { BUILT_IN_PLUGINS } from '../src/plugins/builtin.js';

const CONFIG = `sites:
  - id: pro
    baseUrl: https://pro.example
    typography: { enabled: false }
    timezone: UTC
    title: Pro
    blogs:
      - { id: devlog, dir: content/devlog, prefix: devlog }
      - { id: api, dir: content/api, prefix: api }
      - { id: shelf, dir: content/shelf, prefix: shelf }
    shelf:
      - { id: books }
`;

const TEXT = '---\ntitle: Dune\n---\n\nSand.\n';

/** @type {string} */
let dir;
/** What `locate` of the test kind gives instead of its own document. */
let change = /** @type {Record<string, unknown>} */ ({});

const bookFile = (/** @type {string} */ id) => join(dir, 'content/books', id, 'index.md');

/** @type {import('../src/plugins/api.js').EditorKind} */
const book = {
  label: 'shelf.kind.book',
  list: () => [{ id: 'dune', title: '<Dune>' }],
  locate: (_ectx, id) => {
    if (id === 'nothing') throw new NotFoundError('No such book.');
    const file = bookFile(id);
    return { file, mediaDir: join(dir, 'content/books', id), pageUrl: `/books/${id}/`, surface: 'post-body', body: 'none', files: () => [file], ...change };
  },
  fields: () => [],
};

const shelf = definePlugin({ name: 'shelf', apiVersion: 1, instances: 'many', editor: { kinds: { book } } });

/** @type {import('../src/config.js').CofferConfig} */
let config;
/** @type {ReturnType<typeof createEditorHandler>} */
let editor;
/** @type {import('node:http').Server} */
let server;
/** @type {string} */
let url;
/** @type {AbortController[]} */
const aborts = [];

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-documents-'));
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  for (const blog of ['devlog', 'api', 'shelf']) {
    mkdirSync(join(dir, `content/${blog}/live`), { recursive: true });
    writeFileSync(join(dir, `content/${blog}/live/index.md`), '---\ntitle: A post\ndate: 2026-01-10\n---\n\nText.\n');
  }
  // A blog named "api" whose post has the name of an API route stays with the route.
  mkdirSync(join(dir, 'content/api/documents'));
  writeFileSync(join(dir, 'content/api/documents/index.md'), '---\ntitle: D\ndate: 2026-01-10\n---\n\nText.\n');
  mkdirSync(join(dir, 'content/books/dune'), { recursive: true });
  writeFileSync(bookFile('dune'), TEXT);
  config = loadConfig({ configPath: join(dir, 'coffer.yaml'), plugins: [shelf] });
  editor = createEditorHandler({ token: 'secret', site: config.sites[0], root: dir, config: () => config });
  server = createServer((request, response) => {
    editor(request, response, new URL(request.url ?? '/', 'http://localhost'));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', () => done(undefined)));
  url = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
});

afterEach(() => {
  change = {};
  for (const abort of aborts.splice(0)) abort.abort();
});

after(async () => {
  editor.close();
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  rmSync(dir, { recursive: true, force: true });
});

/**
 * @param {string} path Below `/__coffer/edit/`.
 * @param {{ method?: string, body?: unknown }} [options]
 */
const call = (path, { method = 'GET', body } = {}) =>
  fetch(`${url}/__coffer/edit/${path}`, {
    method,
    redirect: 'manual',
    headers: { Cookie: 'coffer_editor=secret', 'X-Coffer-Editor': '1', Origin: url },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const API = 'api/shelf/books/book/dune';

/** Opens the event stream and gives a reader of the next event of a name. */
async function listen() {
  const abort = new AbortController();
  aborts.push(abort);
  const response = await fetch(`${url}/__coffer/edit/${API}/events`, { headers: { Cookie: 'coffer_editor=secret' }, signal: abort.signal });
  assert.equal(response.status, 200);
  const reader = /** @type {ReadableStream<Uint8Array>} */ (response.body).getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  return async (/** @type {string} */ name) => {
    const pattern = new RegExp(`event: ${name}\\ndata: (.*)\\n\\n`);
    for (;;) {
      const match = buffer.match(pattern);
      if (match) {
        buffer = buffer.slice(0, match.index) + buffer.slice((match.index ?? 0) + match[0].length);
        return JSON.parse(match[1]);
      }
      const { done, value } = await reader.read();
      assert.ok(!done, 'the stream ended');
      buffer += decoder.decode(value);
    }
  };
}

test('an old editing address redirects with 302 to the address of the post', async () => {
  for (const [old, now] of [
    ['devlog/live', 'blogs/devlog/post/live'],
    ['devlog/live?x=1', 'blogs/devlog/post/live?x=1'],
    ['api/live', 'blogs/api/post/live'],
    ['shelf/live', 'blogs/shelf/post/live'],
  ]) {
    const response = await call(old);
    assert.equal(response.status, 302, old);
    assert.equal(response.headers.get('location'), `/__coffer/edit/${now}`, old);
    assert.equal((await call(now)).status, 200, now);
  }
  assert.equal((await call('devlog/live', { method: 'HEAD' })).status, 302);
  assert.equal((await call('devlog/nope')).status, 404);
  assert.equal((await call('nope/live')).status, 404);
  assert.equal((await call('devlog/a%2Fb')).status, 400);
  assert.equal((await call('devlog/live', { method: 'POST' })).status, 404);
  assert.equal((await fetch(`${url}/__coffer/edit/devlog/live`, { redirect: 'manual' })).status, 403);
  // The API keeps its own addresses.
  assert.equal((await call('api/documents')).status, 200);
});

test('a plugin redirect is checked, and leads only to its own kinds', () => {
  const targets = editorKinds({ site: config.sites[0], config, root: dir });
  const withRedirect = (/** @type {any} */ redirect) =>
    definePlugin({ name: 'shelf', apiVersion: 1, instances: 'many', editor: { kinds: { book }, redirect } });
  const to = redirectTarget([withRedirect(() => ({ instance: 'books', kind: 'book', id: 'dune' }))], targets, ['x']);
  assert.deepEqual([to?.target.plugin, to?.id], ['shelf', 'dune']);
  assert.equal(redirectTarget([withRedirect(() => ({ instance: 'devlog', kind: 'post', id: 'live' }))], targets, ['x']), undefined);
  for (const wrong of [() => 'https://elsewhere.example/', () => null, async () => undefined]) {
    assert.throws(() => redirectTarget([withRedirect(wrong)], targets, ['x']), /plugin "shelf": "editor.redirect" must return/);
  }
  assert.throws(() => redirectTarget([withRedirect(() => ({ instance: 'books', kind: 'book', id: '..' }))], targets, ['x']), /not a plain name/);
  assert.ok(BUILT_IN_PLUGINS.find((plugin) => plugin.name === 'blogs')?.editor.redirect);
});

test('a plugin with kinds cannot take a name that is an address of the editor', () => {
  for (const name of ['api', 'assets']) {
    assert.throws(
      () => definePlugin({ name, apiVersion: 1, instances: 'many', editor: { kinds: { book } } }),
      new RegExp(`"editor.kinds" needs another plugin name: "${name}"`),
    );
  }
});

test('the page of a test kind gives its API address, hides the source pane and has no post controls', async () => {
  const response = await call('shelf/books/book/dune');
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.ok(html.includes('data-api="/__coffer/edit/api/shelf/books/book/dune" data-body="none">'));
  assert.ok(html.includes('<div class="panes" data-pane="preview">'));
  assert.ok(html.includes('src="/books/dune/"'));
  assert.ok(html.includes('&lt;Dune&gt;'));
  assert.ok(html.includes('id="deck" class="deck" aria-label="Deck" data-noun="document">'));
  assert.ok(html.includes('data-deck-insert disabled hidden>'), 'no body to insert into');
  for (const gone of ['id="front-matter"', 'Problems of this post']) {
    assert.ok(!html.includes(gone), gone);
  }
  assert.ok(html.includes('<button type="button" id="publish" disabled>Publish</button>'), 'every document can be published');
  const post = await (await call('blogs/devlog/post/live')).text();
  assert.ok(post.includes('data-api="/__coffer/edit/api/blogs/devlog/post/live" data-body="required">'));
  assert.ok(post.includes('<div class="panes" data-pane="source">'));
  const css = await (await call('assets/editor.css')).text();
  assert.ok(css.includes('#editor[data-body="none"] .source,'));
  assert.equal((await call('shelf/books/book/nothing')).status, 404);
  assert.equal((await call('shelf/other/book/dune')).status, 404);
  assert.equal((await call('shelf/books/book/..%2Fx')).status, 400);
});

test('a test kind is opened and saved, with the version check', async () => {
  writeFileSync(bookFile('dune'), TEXT);
  const loaded = await (await call(`${API}/document`)).json();
  assert.deepEqual(loaded, { file: 'content/books/dune/index.md', pageUrl: '/books/dune/', text: TEXT, version: versionOf(Buffer.from(TEXT)), problems: [] });

  const next = `${TEXT}More.\n`;
  const put = await call(`${API}/document`, { method: 'PUT', body: { text: next, baseVersion: loaded.version } });
  assert.deepEqual(await put.json(), { version: versionOf(Buffer.from(next)), problems: [] });
  assert.equal(readFileSync(bookFile('dune'), 'utf8'), next);
  const stale = await call(`${API}/document`, { method: 'PUT', body: { text: 'x', baseVersion: loaded.version } });
  assert.equal(stale.status, 409);
  assert.equal(readFileSync(bookFile('dune'), 'utf8'), next);
  assert.equal((await call('api/shelf/books/book/nothing/document')).status, 404);
  assert.equal((await call('api/shelf/books/nope/dune/document')).status, 404);
});

test('a test kind receives events and problems, and is restored after its file is gone', async () => {
  writeFileSync(bookFile('dune'), TEXT);
  editor.setReport(null);
  const next = await listen();
  assert.deepEqual(await next('disk'), { state: 'file', version: versionOf(Buffer.from(TEXT)) });

  editor.setReport(/** @type {import('../src/report.js').ReportData} */ (/** @type {unknown} */ ({
    errors: [],
    warnings: [{ message: 'content/books/dune/index.md:5: No alt text.' }, { message: 'content/devlog/live/index.md: Other.' }],
    headingChanges: [],
  })));
  const problems = [{ kind: 'warning', message: 'No alt text.', line: 5 }];
  assert.deepEqual(await next('problems'), []);
  assert.deepEqual(await next('problems'), problems);
  assert.deepEqual(await (await call(`${API}/problems`)).json(), { problems });

  rmSync(join(dir, 'content/books/dune'), { recursive: true });
  editor.recheck();
  assert.deepEqual(await next('disk'), { state: 'missing', reason: 'The file was deleted.' });
  const restored = await call(`${API}/restore`, { method: 'POST', body: { text: TEXT } });
  assert.deepEqual(await restored.json(), { version: versionOf(Buffer.from(TEXT)), problems: [] });
  assert.equal(readFileSync(bookFile('dune'), 'utf8'), TEXT);
  assert.equal((await call(`${API}/restore`, { method: 'POST', body: { text: 'x' } })).status, 409);
  assert.equal((await call('api/shelf/books/book/never/restore', { method: 'POST', body: { text: 'x' } })).status, 404);
});

test('a document is not restored through a link that now stands in place of its folder', async () => {
  writeFileSync(bookFile('dune'), TEXT);
  assert.equal((await call(`${API}/document`)).status, 200);
  const folder = join(dir, 'content/books/dune');
  const elsewhere = join(dir, 'elsewhere');
  mkdirSync(elsewhere);
  renameSync(folder, `${folder}-old`);
  // A junction needs no right to make links on Windows.
  symlinkSync(elsewhere, folder, 'junction');
  try {
    const response = await call(`${API}/restore`, { method: 'POST', body: { text: TEXT } });
    assert.equal(response.status, 400);
    assert.ok(!existsSync(join(elsewhere, 'index.md')));
  } finally {
    rmSync(folder, { recursive: true, force: true });
    renameSync(`${folder}-old`, folder);
    rmSync(elsewhere, { recursive: true, force: true });
  }
});

test('a kind that names a file the editor must not write is refused', async () => {
  const other = join(dir, 'secret.yaml');
  writeFileSync(other, 'key: 1\n');
  for (const file of [other, 'content/books/dune/index.md']) {
    change = { file };
    for (const response of [
      await call(`${API}/document`),
      await call(`${API}/document`, { method: 'PUT', body: { text: 'x', baseVersion: versionOf(readFileSync(other)) } }),
      await call('shelf/books/book/dune'),
    ]) {
      assert.equal(response.status, 500, file);
      assert.match(await response.text(), /must be the absolute path of a \.md file/);
    }
  }
  assert.equal(readFileSync(other, 'utf8'), 'key: 1\n');
});

test('the wording of the pages and messages of a post names posts and blogs', async () => {
  const page = await (await call('blogs/devlog/post/live')).text();
  for (const words of [
    'class="back">\u2039 Documents</a>',
    '<div id="editor" data-noun="post" ',
    'The post file is gone.',
    'aria-label="Problems of this post"',
    'aria-label="Deck" data-noun="post">',
  ]) {
    assert.ok(page.includes(words), words);
  }
  const missing = await call('api/blogs/nope/post/live/document');
  assert.deepEqual([missing.status, await missing.json()], [404, { error: 'Blog "nope" not found.' }]);
  const never = await call('api/blogs/devlog/post/never/restore', { method: 'POST', body: { text: '' } });
  assert.equal((/** @type {any} */ (await never.json())).error, 'Post "never" was never opened here, so its place is not known.');
  const book = await call('api/shelf/nope/book/dune/document');
  assert.equal((/** @type {any} */ (await book.json())).error, 'There is no kind "book" in "nope" of "shelf".');
});

test('the words of a kind are those of its strings, in English for a site in any language', () => {
  const site = { ...config.sites[0], lang: 'ru' };
  assert.deepEqual(kindWords(site, config, 'blogs', 'post'), { noun: 'post', instance: 'Blog' });
  assert.equal(editorWords(site, config).t('editor.field.title'), 'Title');
  assert.deepEqual(kindWords(site, config, 'shelf', 'book'), { noun: undefined, instance: undefined });
  assert.deepEqual(kindWords(site, config, 'blogs', 'constructor'), {});
});

test('the list page takes its name from the kinds when they share one', () => {
  const words = editorWords(config.sites[0], config);
  const targets = editorKinds({ site: config.sites[0], config, root: dir });
  assert.equal(pageTitle(targets.filter((target) => target.plugin === 'blogs'), words), 'Posts');
  assert.equal(pageTitle(targets, words), 'Documents');
  assert.equal(pageTitle([], words), 'Documents');
});

test('a document may say which folder holds its file, how its text is checked and what its title is', () => {
  const open = () => openDocument(config.sites[0], editorKinds({ site: config.sites[0], config, root: dir }), ['shelf', 'books', 'book', 'dune'], config);
  change = { check: (/** @type {string} */ text) => [`checked ${text}`], titleSettings: () => ({ title: 'Other' }) };
  assert.deepEqual(open().check('x'), ['checked x']);
  assert.equal(open().typesetTitle(TEXT), 'Other');
  change = { titleSettings: () => null };
  assert.equal(open().typesetTitle(TEXT), 'Dune');
  change = { root: join(dir, 'content/devlog') };
  assert.throws(open, /The document is outside its folder\./);
  for (const [wrong, message] of [
    [{ root: 'relative' }, /"root" must be an absolute path/],
    [{ check: [] }, /"check" must be a function/],
    [{ titleSettings: 'x' }, /"titleSettings" must be a function/],
  ]) {
    change = /** @type {Record<string, unknown>} */ (wrong);
    assert.throws(open, /** @type {RegExp} */ (message));
  }
  change = { check: async () => [] };
  assert.throws(() => open().check('x'), /check must return a list of texts/);
  change = { titleSettings: async () => null };
  assert.throws(() => open().typesetTitle(TEXT), /titleSettings must return an object or null/);
});
