/** The editor kinds of plugins (specs/plugins.md, sections 11.2 and 11.3). */

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadConfig } from '../src/config.js';
import { createKindDocument, editorKinds, editorWords } from '../src/editor/kinds.js';
import { listPage } from '../src/editor/list-page.js';
import { createEditorHandler } from '../src/editor/routes.js';
import { EditorInputError, NotFoundError, PluginError, definePlugin } from '../src/plugins/api.js';
import { postKind } from '../src/plugins/blogs/editor/kind.js';
import { BUILT_IN_PLUGINS } from '../src/plugins/builtin.js';

const CONFIG = `sites:
  - id: pro
    baseUrl: https://pro.example/sub
    typography: { enabled: false }
    timezone: UTC
    title: Pro
    blogs:
      - { id: devlog, dir: content/devlog, prefix: devlog }
      - { id: notes, dir: content/notes, prefix: notes }
    shelf:
      - { id: books }
`;

/** What the test kind got, by call. */
const seen = /** @type {any[]} */ ([]);
/** @type {any[]} */
let entries;

/** @type {import('../src/plugins/api.js').EditorKind} */
const book = {
  label: 'shelf.kind.book',
  list: (ectx) => {
    seen.push(ectx);
    return entries;
  },
  locate: () => ({ file: 'a.md', mediaDir: '.', pageUrl: '/books/a/', surface: 'post-body', body: 'none', files: () => [] }),
  fields: () => [],
  create: (ectx, input) => {
    if (input.title === 'taken') throw new EditorInputError(['It exists.'], { conflict: true });
    seen.push(input);
    return { id: 'made' };
  },
  createFields: () => [
    { key: 'author', type: 'string', label: 'shelf.author', placeholder: '"who"' },
    { key: 'read', type: 'boolean' },
    { key: 'shape', type: 'enum', values: ['<tall>'] },
  ],
};

const shelf = definePlugin({
  name: 'shelf',
  apiVersion: 1,
  instances: 'many',
  i18n: './i18n',
  editor: { kinds: { book } },
});

/** @type {string} */
let dir;
/** @type {import('../src/config.js').CofferConfig} */
let config;
/** @type {ReturnType<typeof createEditorHandler>} */
let editor;
/** @type {import('node:http').Server} */
let server;
/** @type {string} */
let url;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-kinds-'));
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  mkdirSync(join(dir, 'content/devlog/live'), { recursive: true });
  writeFileSync(join(dir, 'content/devlog/live/index.md'), '---\ntitle: A post\ndate: 2026-01-10\n---\n\nText.\n');
  mkdirSync(join(dir, 'plugin/i18n'), { recursive: true });
  writeFileSync(join(dir, 'plugin/i18n/en.yaml'), 'kind:\n  book: "Books <all>"\n  book_new: "New book"\nauthor: "Author"\n');
  config = loadConfig({
    configPath: join(dir, 'coffer.yaml'),
    plugins: [shelf],
    pluginDirs: new Map([['shelf', join(dir, 'plugin')]]),
  });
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
  rmSync(dir, { recursive: true, force: true });
});

const get = async (/** @type {string} */ path) => {
  const response = await fetch(`${url}/__coffer/edit/${path}`, { headers: { Cookie: 'coffer_editor=secret' } });
  return { status: response.status, text: await response.text() };
};

const post = async (/** @type {string} */ path, /** @type {unknown} */ body) => {
  const response = await fetch(`${url}/__coffer/edit/${path}`, {
    method: 'POST',
    headers: { Cookie: 'coffer_editor=secret', 'X-Coffer-Editor': '1', Origin: url },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: /** @type {any} */ (await response.json()) };
};

test('the list page shows each instance in its own group, a test kind too, all text escaped', async () => {
  entries = [{ id: 'a', title: '<b>A</b>', badge: '<i>', updated: '2026-02-03T00:00:00Z' }];
  const { status, text } = await get('');
  assert.equal(status, 200);
  const groups = [...text.matchAll(/<h2 class="group-title">(.*?)<\/h2>/g)].map((match) => match[1]);
  assert.deepEqual(groups, ['devlog \u00b7 Posts', 'notes \u00b7 Posts', 'books \u00b7 Books &lt;all&gt;']);
  assert.ok(text.includes('<a href="/__coffer/edit/blogs/devlog/post/live">A post</a>'));
  assert.ok(text.includes('2026-01-10 \u00b7 devlog / live \u00b7 <code>content/devlog/live/index.md</code></div>'));
  assert.ok(text.includes('<a href="/__coffer/edit/shelf/books/book/a">&lt;b&gt;A&lt;/b&gt;</a><span class="badge">&lt;i&gt;</span>'));
  assert.ok(text.includes('2026-02-03 \u00b7 books / a</div>'));
  assert.ok(!text.includes('<b>A</b>'));
});

test('the create forms come from the kinds, one for instances that ask the same', async () => {
  entries = [];
  const { text } = await get('');
  assert.equal(text.match(/<form /g)?.length, 2);
  assert.ok(text.includes('<summary>New post</summary>'));
  assert.ok(text.includes('<option value="devlog">devlog</option><option value="notes">notes</option>'));
  assert.ok(text.includes('<summary>New book</summary>'));
  assert.ok(text.includes('<label>Author <input type="text" name="value:author" data-value="author" placeholder="&quot;who&quot;"'));
  assert.ok(text.includes('<input type="checkbox" name="value:read" data-value="read"> read'));
  assert.ok(text.includes('<option value="&lt;tall&gt;">&lt;tall&gt;</option>'));
});

test('the list API gives the groups of every kind', async () => {
  entries = [{ id: 'a', title: 'A' }];
  const { groups } = JSON.parse((await get('api/documents')).text);
  assert.deepEqual(
    groups.map((/** @type {any} */ group) => [group.plugin, group.instance, group.kind, group.entries.map((/** @type {any} */ entry) => entry.id)]),
    [['blogs', 'devlog', 'post', ['live']], ['blogs', 'notes', 'post', ['']], ['shelf', 'books', 'book', ['a']]],
  );
  assert.match(groups[1].entries[0].error, /blog folder does not exist/);
});

test('a kind gets the site, its instance, the paths and the mode of the dev build', () => {
  entries = [];
  seen.length = 0;
  editorKinds({ site: config.sites[0], config, root: dir }).find((target) => target.kind === 'book')?.list();
  const [ectx] = seen;
  assert.equal(ectx.site.title, 'Pro');
  assert.equal(ectx.site.blogs, undefined);
  assert.throws(() => {
    ectx.site.title = 'other';
  }, TypeError);
  assert.equal(ectx.instance.id, 'books');
  assert.equal(ectx.paths.configDir, dir);
  assert.equal(ectx.paths.contentDir, config.sites[0].contentDir);
  assert.deepEqual([ectx.mode.dev, ectx.mode.edit, ectx.mode.drafts], [true, true, true]);
});

test('api/documents creates through the kind and refuses what the kind does not ask', async () => {
  seen.length = 0;
  const body = { plugin: 'shelf', instance: 'books', kind: 'book', title: 'T', values: { author: 'me', read: true } };
  const page = '/__coffer/edit/shelf/books/book/made';
  assert.deepEqual(await post('api/documents', body), { status: 201, body: { plugin: 'shelf', instance: 'books', kind: 'book', id: 'made', page } });
  assert.deepEqual(seen.at(-1), { title: 'T', values: { author: 'me', read: true } });
  const unknown = await post('api/documents', { ...body, values: { isbn: '1' } });
  assert.equal(unknown.status, 400);
  assert.equal(unknown.body.error, '"isbn" is not a field of a new document.');
  assert.equal((await post('api/documents', { ...body, title: 'taken' })).status, 409);
  assert.equal((await post('api/documents', { ...body, instance: 'nope' })).status, 404);
  assert.equal((await post('api/documents', { ...body, title: 1 })).status, 400);
  assert.equal((await post('api/documents', { ...body, values: [] })).status, 400);
});

test('api/documents creates a post, with the address of its page', async () => {
  const made = await post('api/documents', { plugin: 'blogs', instance: 'notes', kind: 'post', title: 'First note', values: { date: '', tags: 'a', slug: '' } });
  assert.deepEqual(made, {
    status: 201,
    body: { plugin: 'blogs', instance: 'notes', kind: 'post', id: 'first-note', page: '/__coffer/edit/blogs/notes/post/first-note' },
  });
  assert.ok(existsSync(join(dir, 'content/notes/first-note/index.md')));
  rmSync(join(dir, 'content/notes'), { recursive: true, force: true });
});

test('a failing kind shows its message and leaves the other groups', async () => {
  entries = [{ id: 'a' }];
  const { status, text } = await get('');
  assert.equal(status, 200);
  assert.ok(text.includes('plugin &quot;shelf&quot;: the editor kind &quot;book&quot;: list: the entry &quot;a&quot; needs a &quot;title&quot;'));
  assert.ok(text.includes('A post'));
});

test('the post kind locates a post: its files, folder and page', () => {
  const [devlog] = editorKinds({ site: config.sites[0], config, root: dir });
  const document = devlog.locate('live');
  assert.equal(document.file, join(dir, 'content/devlog/live/index.md'));
  assert.equal(document.mediaDir, join(dir, 'content/devlog/live'));
  assert.equal(document.pageUrl, '/sub/devlog/live/');
  assert.deepEqual([document.surface, document.body], ['post-body', 'required']);
  assert.deepEqual(document.files(), [join(dir, 'content/devlog/live')]);
  assert.throws(() => devlog.locate('gone'), NotFoundError);
  assert.throws(() => devlog.locate('..'), /not a plain name/);
});

test('a wrong result of a kind names the plugin', () => {
  const site = { id: 'pro', instances: [{ plugin: 'shelf', id: 'books', options: {} }] };
  /** @param {Partial<import('../src/plugins/api.js').EditorKind>} change */
  const target = (change) => {
    const plugin = definePlugin({ name: 'shelf', apiVersion: 1, instances: 'many', editor: { kinds: { book: { ...book, ...change } } } });
    return editorKinds({ site, config: { plugins: [plugin] }, root: dir })[0];
  };
  const page = /** @type {any} */ ({ ...book.locate(/** @type {any} */ ({}), 'a'), pageUrl: 'javascript:alert(1)' });
  assert.throws(() => target({ locate: () => page }).locate('a'), /"pageUrl" must be a path/);
  for (const pageUrl of ['/\t/host', '/\n/host', '//host', '/a\r']) {
    assert.throws(() => target({ locate: () => ({ ...page, pageUrl }) }).locate('a'), /"pageUrl" must be a path/);
  }
  assert.throws(() => target({ list: /** @type {any} */ (async () => []) }).list(), /list must not be async/);
  assert.throws(() => target({ create: () => ({ id: '' }) }).create({ title: 't', values: {} }), PluginError);
  assert.throws(() => target({ createFields: () => [{ key: 'title', type: 'string' }] }).createFields(), /asked twice/);
  assert.throws(() => target({ fields: () => [{ key: 'extras', type: 'amounts', first: true }] }).fields('a'), /"first" of "extras" is not for "amounts"/);
  assert.throws(() => createKindDocument([target({ create: undefined })], { plugin: 'shelf', instance: 'books', kind: 'book', title: 't' }), NotFoundError);
});

/**
 * The shelf kind with other fields, and what its `create` got.
 *
 * @param {any[]} fields
 */
function shelfWith(fields) {
  /** @type {any[]} */
  const made = [];
  const kind = {
    ...book,
    createFields: () => fields,
    create: (/** @type {unknown} */ _ectx, /** @type {{ values: unknown }} */ input) => {
      made.push(input.values);
      return { id: 'made' };
    },
  };
  const plugin = definePlugin({ name: 'shelf', apiVersion: 1, instances: 'many', editor: { kinds: { book: kind } } });
  const site = { id: 'pro', instances: [{ plugin: 'shelf', id: 'books', options: {} }] };
  const targets = editorKinds({ site, config: { plugins: [plugin] }, root: dir });
  const create = (/** @type {Record<string, unknown>} */ values) => {
    createKindDocument(targets, { plugin: 'shelf', instance: 'books', kind: 'book', title: 't', values });
    return made.at(-1);
  };
  return { targets, create };
}

const FIELDS = [
  { key: 'name', type: 'string', required: true, default: '"<n>"' },
  { key: 'note', type: 'text', default: '\n<two>\nlines' },
  { key: 'pages', type: 'number', required: true, default: 3 },
  { key: 'read', type: 'boolean', default: true },
  { key: 'shape', type: 'enum', values: ['tall', 'wide'], default: 'wide', required: true },
  { key: 'marks', type: 'list', of: 'number', default: [1, 2] },
  { key: 'tags', type: 'list', required: true },
];

test('the create form shows the default and the required mark of each field', () => {
  const html = listPage('pro', shelfWith(FIELDS).targets, editorWords({}, { plugins: [] }));
  for (const control of [
    '<input type="text" name="value:name" data-value="name" value="&quot;&lt;n&gt;&quot;" required autocomplete="off">',
    '<textarea name="value:note" data-value="note" autocomplete="off">\n&#10;&lt;two&gt;&#10;lines</textarea>',
    '<input type="number" step="any" name="value:pages" data-value="pages" value="3" required autocomplete="off">',
    '<input type="checkbox" name="value:read" data-value="read" checked>',
    '<select name="value:shape" data-value="shape" required>',
    '<option value="wide" selected>wide</option>',
    '<input type="text" name="value:marks" data-value="marks" value="1, 2" autocomplete="off">',
    '<input type="text" name="value:tags" data-value="tags" required autocomplete="off">',
  ]) {
    assert.ok(html.includes(control), control);
  }
});

test('a create request gets the defaults and the types of its fields, and no empty required field', () => {
  const { create } = shelfWith(FIELDS);
  assert.deepEqual(create({ tags: 'a, b,' }), {
    name: '"<n>"',
    note: '\n<two>\nlines',
    pages: 3,
    read: true,
    shape: 'wide',
    marks: [1, 2],
    tags: ['a', 'b'],
  });
  const given = create({ name: 'x', note: '', pages: '2.5', read: false, shape: 'tall', marks: '4,5', tags: ['c'] });
  assert.deepEqual(given, { name: 'x', note: '', pages: 2.5, read: false, shape: 'tall', marks: [4, 5], tags: ['c'] });
  assert.throws(() => create({ name: ' ', pages: '', tags: ',' }), { message: '"name" is required.\n"pages" is required.\n"tags" is required.' });
  assert.throws(() => create({ pages: 'many', read: 'yes', shape: 'round', marks: 'a', tags: 1 }), {
    message: [
      '"pages" must be a number.',
      '"read" must be true or false.',
      '"shape" must be one of "tall", "wide".',
      '"marks" must be a list of number items or a string.',
      '"tags" must be a list of strings or a string.',
    ].join('\n'),
  });
});

test('the create form takes amounts as lines, and shows the "name" of a field', () => {
  const { targets, create } = shelfWith([{ key: 'extras', type: 'amounts', required: true, name: 'Extras', label: 'shelf.author', default: { Lid: 3, Bow: null } }]);
  const html = listPage('pro', targets, editorWords({}, { plugins: [] }));
  assert.ok(html.includes('<label>Extras <textarea name="value:extras" data-value="extras" placeholder="name: number" required autocomplete="off">\nLid: 3&#10;Bow:</textarea>'), html);
  assert.deepEqual(create({}), { extras: { Lid: 3, Bow: null } });
  assert.deepEqual(create({ extras: 'Box: large: 12\nBow:' }), { extras: { 'Box: large': 12, Bow: null } });
  assert.deepEqual(create({ extras: { Lid: 1 } }), { extras: { Lid: 1 } });
  assert.throws(() => create({ extras: ' \n' }), { message: '"extras" is required.' });
  assert.throws(() => create({ extras: 'Lid: x\nLid: 2\n7: 1' }), {
    message: '"extras" is wrong: the name "Lid" is there more than once; the name "7" must have a character that is not a digit.',
  });
});

test('a field that the form cannot apply is refused with the plugin, kind and key', () => {
  for (const [field, problem] of /** @type {[object, RegExp][]} */ ([
    [{ type: 'string', hint: 'x' }, /"a" has the unknown member "hint"/],
    [{ type: 'string', required: 'yes' }, /"required" of "a"/],
    [{ type: 'string', values: ['x'] }, /"values" of "a"/],
    [{ type: 'string', of: 'string' }, /"of" of "a"/],
    [{ type: 'list', of: 'image' }, /"of" of "a"/],
    [{ type: 'list', of: 'amounts' }, /"of" of "a"/],
    [{ type: 'amounts', default: { 1: 1 } }, /"default" of "a"/],
    [{ type: 'string', name: '' }, /the "name" of "a"/],
    [{ type: 'enum' }, /"a" needs "values"/],
    [{ type: 'enum', values: [''] }, /"a" needs "values"/],
    [{ type: 'list', of: 'enum', values: ['x,y'] }, /"values" of the list "a"/],
    [{ type: 'boolean', placeholder: 'x' }, /"a" is a boolean, which has no "placeholder"/],
    [{ type: 'string', default: 1 }, /"default" of "a"/],
    [{ type: 'string', default: 'two\nlines' }, /"default" of "a"/],
    [{ type: 'number', default: '1' }, /"default" of "a"/],
    [{ type: 'boolean', default: 'true' }, /"default" of "a"/],
    [{ type: 'enum', values: ['x'], default: 'y' }, /"default" of "a"/],
    [{ type: 'list', default: ['x,y'] }, /"default" of "a"/],
    [{ type: 'list', default: 'x' }, /"default" of "a"/],
  ])) {
    const [target] = shelfWith([{ key: 'a', ...field }]).targets;
    assert.throws(() => target.createFields(), (error) => {
      assert.ok(error instanceof PluginError);
      assert.match(error.message, /^plugin "shelf": the editor kind "book": createFields: /);
      assert.match(error.message, problem);
      return true;
    });
  }
});

test('the post form has no default and no required field', async () => {
  entries = [];
  const { text } = await get('');
  const form = text.slice(text.indexOf('<form id="new-post-form"'), text.indexOf('</form>', text.indexOf('<form id="new-post-form"')));
  assert.ok(
    form.includes(
      '<input type="datetime-local" name="value:date" data-value="date" autocomplete="off">',
    ),
  );
  assert.equal(form.match(/ required/g)?.length, 1);
  assert.ok(!form.includes(' value="" '));
});

test('an id that is not one plain segment is named, and its row stays', () => {
  const site = { id: 'pro', instances: [{ plugin: 'shelf', id: 'books', options: {} }] };
  const kind = { ...book, list: () => [{ id: 'a/b', title: 'A' }, { id: 'ok', title: 'B' }], create: () => ({ id: '../x' }) };
  const plugin = definePlugin({ name: 'shelf', apiVersion: 1, instances: 'many', editor: { kinds: { book: kind } } });
  const [target] = editorKinds({ site, config: { plugins: [plugin] }, root: dir });
  const [bad, good] = target.list();
  assert.match(bad.refusal ?? '', /^plugin "shelf": the editor kind "book": "a\/b" is not a plain name/);
  assert.deepEqual([bad.title, bad.error], ['A', undefined]);
  assert.deepEqual(good, { id: 'ok', title: 'B' });
  assert.throws(() => target.create({ title: 't', values: {} }), /the editor kind "book": create: "..\/x" is not a plain name/);
});

test('an entry with a "refusal" of its own is refused, not dropped', () => {
  const site = { id: 'pro', instances: [{ plugin: 'shelf', id: 'books', options: {} }] };
  const kind = { ...book, list: () => /** @type {any} */ ([{ id: 'a', title: 'A', refusal: 'No.' }]) };
  const plugin = definePlugin({ name: 'shelf', apiVersion: 1, instances: 'many', editor: { kinds: { book: kind } } });
  const [target] = editorKinds({ site, config: { plugins: [plugin] }, root: dir });
  assert.throws(() => target.list(), /the entry "a" has a "refusal", which only the editor sets/);
});

test('api/documents refuses an unknown body key, a slug with "..", and a write without the editor header', async () => {
  const body = { plugin: 'blogs', instance: 'devlog', kind: 'post', title: 'T' };
  const extra = await post('api/documents', { ...body, slug: 'x' });
  assert.deepEqual([extra.status, extra.body.error], [400, '"slug" is not a key of the body.']);
  const dots = await post('api/documents', { ...body, values: { slug: 'a..b' } });
  assert.deepEqual([dots.status, dots.body.error], [400, 'the slug "a..b" must not have ".."']);
  assert.ok(!existsSync(join(dir, 'content/devlog/a..b')));
  const bare = await fetch(`${url}/__coffer/edit/api/documents`, {
    method: 'POST',
    headers: { Cookie: 'coffer_editor=secret', Origin: url },
    body: JSON.stringify(body),
  });
  assert.equal(bare.status, 403);
  assert.ok(!existsSync(join(dir, 'content/devlog/t')));
});

test('an existing post with ".." in its name keeps its row, without a link and with the reason', async () => {
  entries = [];
  const text = '---\ntitle: Wait\ndate: 2026-01-09\ndraft: true\ntags: [joinery]\n---\n\nText.\n';
  const folder = join(dir, 'content/devlog/wait...done');
  const flat = join(dir, 'content/devlog/wait...md');
  mkdirSync(folder);
  writeFileSync(join(folder, 'index.md'), text);
  writeFileSync(flat, text);
  try {
    const page = (await get('')).text;
    const rowOf = (/** @type {string} */ slug) =>
      page.split('</li>').find((row) => row.includes(`devlog / ${slug} \u00b7`))?.split('<li ')[1] ?? '';
    assert.ok(rowOf('live').includes('<a href="/__coffer/edit/blogs/devlog/post/live">A post</a>'));
    for (const [slug, file] of [['wait...done', 'content/devlog/wait...done/index.md'], ['wait..', 'content/devlog/wait...md']]) {
      const row = rowOf(slug);
      assert.ok(row.startsWith('class="document" data-filter="wait joinery">'), row);
      assert.ok(row.includes('<div class="document-title"><span>Wait</span><span class="badge">Draft'), row);
      assert.ok(row.includes(`2026-01-09 \u00b7 devlog / ${slug} \u00b7 <code>${file}</code> \u00b7 joinery</div>`), row);
      assert.ok(row.includes(`<div class="document-error">plugin &quot;blogs&quot;: the editor kind &quot;post&quot;: &quot;${slug}&quot; is not a plain name`), row);
      assert.ok(!row.includes('<a '), row);
    }

    // api/documents gives it as any other entry, and also says why it cannot be opened.
    const { groups } = JSON.parse((await get('api/documents')).text);
    const listed = groups[0].entries.find((/** @type {any} */ entry) => entry.id === 'wait...done');
    assert.match(listed.refusal, /has "\.\."/);
    assert.deepEqual([listed.title, listed.tags, listed.updated], ['Wait', ['joinery'], '2026-01-09T00:00:00.000Z']);
    assert.equal(listed.error, undefined);

    // Still not opened.
    assert.equal((await get('devlog/wait...done')).status, 400);
    assert.equal((await get('blogs/devlog/post/wait...done')).status, 400);
    assert.equal((await get('api/blogs/devlog/post/wait...done/document')).status, 400);
  } finally {
    rmSync(folder, { recursive: true, force: true });
    rmSync(flat, { force: true });
  }
});

test('an entry of a kind with a title and an error keeps both on its row', async () => {
  entries = [{ id: 'a', title: 'Half', badge: 'Draft', tags: ['x'], error: 'No author.' }];
  const { text } = await get('');
  assert.ok(text.includes('data-filter="half x">\n<div class="document-title"><span>Half</span><span class="badge">Draft</span></div>'));
  assert.ok(text.includes('<div class="document-error">No author.</div>'));
});

test('a site object with blogs and no instances still has its post groups', () => {
  const targets = editorKinds({ site: { blogs: [{ id: 'journal', dir }] }, root: dir });
  assert.deepEqual(targets.map((target) => [target.plugin, target.instance, target.label]), [['blogs', 'journal', postKind.label]]);
  assert.equal(BUILT_IN_PLUGINS.find((plugin) => plugin.name === 'blogs')?.editor.kinds?.post.list, postKind.list);
});

test('the name of a kind must be fit for an address', () => {
  assert.throws(
    () => definePlugin({ name: 'shelf', apiVersion: 1, instances: 'many', editor: { kinds: { 'a/b': book } } }),
    /"editor.kinds.a\/b" is not a kind name/,
  );
});

test('the script of the list page sends a form of any kind to api/documents', async () => {
  const script = (await get('assets/list.js')).text;
  /** @type {Record<string, (event: object) => Promise<void>>} */
  const handlers = {};
  const filter = { value: '', addEventListener: () => {} };
  const forms = { addEventListener: (/** @type {string} */ name, /** @type {(event: object) => Promise<void>} */ fn) => (handlers[name] = fn) };
  const document = { getElementById: (/** @type {string} */ id) => (id === 'filter' ? filter : forms), querySelectorAll: () => [] };
  /** @type {any[]} */
  const sent = [];
  const fetchStub = async (/** @type {string} */ address, /** @type {{ body: string }} */ request) => {
    sent.push([address, JSON.parse(request.body)]);
    return { ok: true, json: async () => ({ page: '/there' }) };
  };
  const location = { href: '', reload: () => {} };
  class Data {
    get(/** @type {string} */ name) {
      return name === 'instance' ? 'books' : 'T';
    }
  }
  new Function('document', 'fetch', 'location', 'FormData', script)(document, fetchStub, location, Data);
  const fields = [
    { dataset: { value: 'author' }, type: 'text', value: 'me' },
    { dataset: { value: 'read' }, type: 'checkbox', checked: true, value: 'on' },
  ];
  const form = { dataset: { plugin: 'shelf', kind: 'book' }, querySelector: () => ({}), querySelectorAll: () => fields };
  await handlers.submit({ target: form, preventDefault: () => {} });
  assert.deepEqual(sent, [
    ['/__coffer/edit/api/documents', { plugin: 'shelf', kind: 'book', instance: 'books', title: 'T', values: { author: 'me', read: true } }],
  ]);
  assert.equal(location.href, '/there');
});
