/** The front-matter form made from the fields of a kind (specs/plugins.md, sections 11.3, 11.5 and 11.6). */

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildSites } from '../../src/build.js';
import { loadConfig } from '../../src/config.js';
import { showValue, valueOf } from '../../src/editor/assets/front-matter.js';
import { mergeFrontMatter, readFrontMatter } from '../helpers/post-fields.js';
import { editorKinds } from '../../src/editor/kinds.js';
import { createEditorHandler } from '../../src/editor/routes.js';
import { FIELD_TYPES } from '../../src/core/fields.js';
import { frontMatterForm } from '../../src/editor/form-page.js';
import { repeatedAmounts } from '../../src/editor/front-matter.js';
import { definePlugin, escapeHtml } from '../../src/plugins/api.js';
import { POST_KEYS } from '../../src/plugins/blogs/fields.js';
import { postKind } from '../../src/plugins/blogs/editor/kind.js';
import { Translator } from '../../src/render/i18n.js';
import { FakeDocument } from '../helpers/dom.js';
import { fieldsOfPage } from '../helpers/form-fields.js';

const postFields = () => postKind.fields(/** @type {any} */ ({ instance: { options: {} } }), 'a');

const FORMS = ['[ kerfcalc ]  # mine\n', '\n  - kerfcalc\n\n  # both\n  - jig\n', 'kerfcalc\n', '\n'];

test('an unchanged form leaves every way of writing projects as it is', () => {
  for (const projects of FORMS) {
    const text = `---\ntitle: A\ndate: 2026-01-10\nzeta: 1\n\nprojects: ${projects}\nalpha: 2\n---\n\nBody.\n`;
    const { form, more } = readFrontMatter(text, postFields());
    assert.equal(mergeFrontMatter(text, form, more, postFields()), text, projects);
  }
});

test('the projects field changes, removes and adds its entry in place', () => {
  const fields = postFields();
  const text = '---\ntitle: A\nzeta: 1\nprojects: [kerfcalc] # mine\n# next\nalpha: 2\n---\n\nBody.\n';
  const read = readFrontMatter(text, fields);
  assert.equal(read.form.projects, 'kerfcalc');
  assert.equal(read.more, 'zeta: 1\n# next\nalpha: 2\n');
  const merge = (/** @type {Record<string, any>} */ form, more = read.more) => mergeFrontMatter(text, { ...read.form, ...form }, more, fields);
  assert.equal(merge({ projects: 'kerfcalc, jig' }), '---\ntitle: A\nzeta: 1\nprojects: [kerfcalc, jig]\n# next\nalpha: 2\n---\n\nBody.\n');
  assert.equal(merge({ projects: '' }), '---\ntitle: A\nzeta: 1\n# next\nalpha: 2\n---\n\nBody.\n');
  // An edit of the YAML box keeps the entry at its place.
  assert.equal(merge({}, `${read.more}beta: 3\n`), '---\ntitle: A\nzeta: 1\nprojects: [kerfcalc] # mine\n# next\nalpha: 2\nbeta: 3\n---\n\nBody.\n');
  assert.equal(merge({}, 'other: 1\n'), '---\ntitle: A\nother: 1\nprojects: [kerfcalc] # mine\n---\n\nBody.\n');
  const without = '---\ntitle: A\nzeta: 1\n---\n';
  assert.equal(mergeFrontMatter(without, { title: 'A', projects: 'jig' }, 'zeta: 1\n', fields), '---\ntitle: A\nzeta: 1\nprojects: [jig]\n---\n');
});

test('a field is changed at its own entry, not at an earlier line with the same text', () => {
  const fields = postFields();
  for (const earlier of ['old_projects: [a]\n', 'ex:\n  projects: [a]\n', 'note: |\n  projects: [a]\n']) {
    const text = `---\ntitle: A\n${earlier}projects: [a]\n---\n`;
    const { form, more } = readFrontMatter(text, fields);
    assert.equal(mergeFrontMatter(text, { ...form, projects: 'z' }, more, fields), `---\ntitle: A\n${earlier}projects: [z]\n---\n`, earlier);
    assert.equal(mergeFrontMatter(text, { ...form, projects: '' }, more, fields), `---\ntitle: A\n${earlier}---\n`, earlier);
  }
  // Two placed fields, the second with a key that ends an earlier one.
  const places = /** @type {import('../../src/plugins/api.js').EditorField[]} */ ([{ key: 'kind', type: 'string' }, { key: 'place', type: 'string' }]);
  const text = '---\nkind: a\nbirthplace: X\nplace: X\n---\n';
  const { form, more } = readFrontMatter(text, places);
  assert.equal(mergeFrontMatter(text, { ...form, place: 'Y' }, more, places), '---\nkind: a\nbirthplace: X\nplace: Y\n---\n');
});

test('an edited YAML box never gets an entry inside one of its lines', () => {
  const fields = /** @type {import('../../src/plugins/api.js').EditorField[]} */ ([{ key: 'place', type: 'string' }]);
  const text = '---\nzeta: 1\nplace: A\nname: X\n---\n';
  const { form } = readFrontMatter(text, fields);
  // The box now ends with the text of the line that followed the entry, as the tail of another key.
  assert.equal(mergeFrontMatter(text, form, 'surname: X\n', fields), '---\nsurname: X\nplace: A\n---\n');
});

test('a value that a control cannot show stays in the YAML box', () => {
  const fields = postFields();
  for (const yaml of ['projects: {a: 1}\n', 'projects: a\n', 'projects: ["a, b"]\n', 'projects: [a]\nprojects: [b]\n', 'projects: &p [a]\nother: *p\n']) {
    const text = `---\ntitle: A\n${yaml}---\n`;
    const { form, more } = readFrontMatter(text, fields);
    assert.deepEqual([form.projects, more], ['', yaml], yaml);
    assert.equal(mergeFrontMatter(text, form, more, fields), text, yaml);
  }
  // A key typed into the box stays there.
  const typed = mergeFrontMatter('---\ntitle: A\n---\n', { title: 'A', projects: '' }, 'projects: [a]\n', fields);
  assert.equal(typed, '---\ntitle: A\nprojects: [a]\n---\n');
});

test('each type of field reads and writes its value', () => {
  /** @type {import('../../src/plugins/api.js').EditorField[]} */
  const fields = [
    { key: 'text', type: 'text' },
    { key: 'pages', type: 'number' },
    { key: 'read', type: 'boolean' },
    { key: 'open', type: 'boolean', default: true },
    { key: 'years', type: 'list', of: 'number' },
    { key: 'when', type: 'date' },
    { key: 'kind', type: 'enum', values: ['a', 'b'], default: 'b' },
  ];
  const text = '---\ntext: |\n  one\n\n  two\npages: 3.50\nread: false\nyears: [ 2000 ]\nwhen: 2026-01-10\n---\n';
  const { form, more } = readFrontMatter(text, fields);
  assert.deepEqual(form, { text: 'one\n\ntwo', pages: '3.5', read: false, open: true, years: '2000', when: '2026-01-10', kind: 'b' });
  assert.equal(more, '');
  assert.equal(mergeFrontMatter(text, form, more, fields), text);
  const changed = mergeFrontMatter(text, { text: 'x\ny', pages: '4', read: true, open: false, years: '1, 2', when: '2026-02-01', kind: 'a' }, more, fields);
  assert.equal(changed, '---\ntext: |-\n  x\n  y\npages: 4\nread: true\nyears: [1, 2]\nwhen: 2026-02-01\nopen: false\nkind: a\n---\n');
  assert.equal(mergeFrontMatter(changed, { ...readFrontMatter(changed, fields).form, read: false }, '', fields).split('\n')[5], 'read: false');
});

/** @type {import('../../src/plugins/api.js').EditorField[]} */
const EXTRAS = [{ key: 'extras', type: 'amounts' }];

test('amounts are one line for each name, and keep names, order and a missing number', () => {
  const text = '---\nzeta: 1\nextras: { "Box: large": 12, Engraving: }\nalpha: 2\n---\n';
  const { form, more } = readFrontMatter(text, EXTRAS);
  assert.equal(form.extras, 'Box: large: 12\nEngraving:');
  assert.equal(more, 'zeta: 1\nalpha: 2\n');
  assert.equal(mergeFrontMatter(text, form, more, EXTRAS), text);
  // Written by the form alone, it is the same value.
  assert.equal(mergeFrontMatter('---\n---\n', form, '', EXTRAS), '---\nextras: { "Box: large": 12, Engraving: }\n---\n');
  assert.equal(
    mergeFrontMatter(text, { extras: `Wax: 0.5\r\n\n  ${form.extras}\nBow` }, more, EXTRAS),
    '---\nzeta: 1\nextras: { Wax: 0.5, "Box: large": 12, Engraving:, Bow: }\nalpha: 2\n---\n',
  );
  assert.equal(mergeFrontMatter(text, { extras: '' }, more, EXTRAS), '---\nzeta: 1\nalpha: 2\n---\n');
});

test('a line of amounts that is wrong keeps its text and its place', () => {
  const typed = 'Lid: three\n12: 4\n: 5\nBox (a, b: 1\nLid: 6\n#1: 7';
  const text = mergeFrontMatter('---\n---\n', { extras: typed }, '', EXTRAS);
  const { form, locked } = readFrontMatter(text, EXTRAS);
  assert.deepEqual([form.extras, locked], [typed, []]);
  assert.deepEqual(repeatedAmounts(text, EXTRAS), [{ field: 'extras', message: 'extras: the name "Lid" is there more than once' }]);
});

test('amounts that the lines cannot show stay in the YAML box', () => {
  for (const value of ['[a, b]', 'Lid', '{ Lid: "3" }', '{ Lid: [1] }', '{ Lid: { a: 1 } }', '{ " Lid": 1 }', '{ "a\\nb": 1 }', '{ a: "b:c" }', '{ Lid: &x 3 }', '\n  # mine\n  Lid: 3']) {
    const text = `---\nextras: ${value}\n---\n`;
    const { form, more, locked } = readFrontMatter(text, EXTRAS);
    assert.deepEqual([form.extras, more, locked], ['', `extras: ${value}\n`, ['extras']], value);
    assert.equal(mergeFrontMatter(text, form, more, EXTRAS), text, value);
  }
});

test('a "name" is the label of a field, before its "label"', () => {
  const words = /** @type {any} */ ({ t: (/** @type {string} */ key) => `t(${key})` });
  const html = frontMatterForm(
    [
      { key: 'a', type: 'string', name: 'Care & use', label: 'x.a' },
      { key: 'b', type: 'string', label: 'x.b' },
      { key: 'c', type: 'amounts', name: 'Extras', default: { Lid: 3 }, extra: true },
    ],
    words,
  );
  assert.match(html, /Care &amp; use <input/);
  assert.match(html, /t\(x\.b\) <input/);
  assert.doesNotMatch(html, /x\.a/);
  assert.ok(html.includes(escapeHtml(JSON.stringify({ c: { label: 'Extras', unset: 'Lid: 3' } }))));
});

test('a date picker falls back to text for a value that it cannot show, and a select keeps an unknown one', () => {
  /** A date input of a browser: it empties a value of another format. */
  const picker = {
    type: 'datetime-local',
    dataset: { picker: 'datetime-local' },
    held: '',
    get value() {
      return this.held;
    },
    set value(value) {
      this.held = this.type === 'text' || /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value) ? value : '';
    },
  };
  showValue(picker, '2026-01-10 12:30');
  assert.deepEqual([picker.type, picker.value, valueOf(picker)], ['datetime-local', '2026-01-10T12:30', '2026-01-10 12:30']);
  showValue(picker, '2026-01-10T12:30:00+02:00');
  assert.deepEqual([picker.type, valueOf(picker)], ['text', '2026-01-10T12:30:00+02:00']);
  const select = {
    options: [{ value: '' }],
    value: '',
    ownerDocument: { defaultView: { Option: class { constructor(/** @type {string} */ label, /** @type {string} */ value) { this.value = value; } } } },
    add(/** @type {any} */ option) {
      this.options.push(option);
    },
  };
  showValue(select, 'gone.jpg');
  assert.deepEqual([select.options.length, select.value], [2, 'gone.jpg']);
});

const CONFIG = `sites:
  - id: pro
    baseUrl: https://pro.example
    typography: { enabled: false }
    timezone: UTC
    title: Pro
    blogs:
      - { id: devlog, dir: content/devlog, prefix: devlog }
    shelf:
      - { id: books }
`;

/** A field of every type. @type {import('../../src/plugins/api.js').EditorField[]} */
const EVERY = [
  { key: 'title', type: 'string', required: true },
  ...FIELD_TYPES.filter((type) => type !== 'string').map((type) => ({
    key: `the_${type}`,
    type,
    ...(type === 'enum' && { values: ['one', 'two'] }),
    ...(type === 'list' && { of: /** @type {const} */ ('string') }),
  })),
];

const book = (/** @type {string} */ dir) => ({
  label: 'shelf.kind.book',
  list: () => [{ id: 'dune', title: 'Dune' }],
  locate: () => {
    const file = join(dir, 'content/books/dune/index.md');
    return { file, mediaDir: join(dir, 'content/books/dune'), pageUrl: '/books/dune/', surface: 'post-body', body: /** @type {const} */ ('none'), files: () => [file] };
  },
  fields: () => EVERY,
});

/** A plugin that adds a key to the posts. */
const extra = definePlugin({
  name: 'extra',
  apiVersion: 1,
  instances: 'one',
  trigger: 'always',
  uses: [{ name: 'posts' }],
  postKeys: ['mood'],
  discover: (ctx) => {
    ctx.services.extend('posts').forEach((/** @type {any} */ blog) => blog.frontMatter.add({ key: 'mood', type: 'enum', values: ['calm', 'wild'], label: 'Mood' }));
  },
});

/** @type {string} */
let dir;
/** @type {ReturnType<typeof createEditorHandler>} */
let editor;
/** @type {import('node:http').Server} */
let server;
/** @type {string} */
let url;
/** @type {import('../../src/config.js').CofferConfig} */
let config;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-fields-'));
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  mkdirSync(join(dir, 'content/devlog/live'), { recursive: true });
  writeFileSync(join(dir, 'content/devlog/live/index.md'), '---\ntitle: A post\ndate: 2026-01-10\n---\n\nText.\n');
  mkdirSync(join(dir, 'content/books/dune'), { recursive: true });
  writeFileSync(join(dir, 'content/books/dune/index.md'), '---\ntitle: Dune\n---\n');
  const shelf = definePlugin({ name: 'shelf', apiVersion: 1, instances: 'many', editor: { kinds: { book: book(dir) } } });
  config = loadConfig({ configPath: join(dir, 'coffer.yaml'), plugins: [shelf, extra] });
  editor = createEditorHandler({ token: 'secret', site: config.sites[0], root: dir, config: () => config });
  server = createServer((request, response) => {
    editor(request, response, new URL(request.url ?? '/', 'http://localhost'));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', () => done(undefined)));
  url = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/__coffer/edit`;
});

after(async () => {
  editor.close();
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  rmSync(dir, { recursive: true, force: true });
});

const page = async (/** @type {string} */ path) => (await fetch(`${url}/${path}`, { headers: { Cookie: 'coffer_editor=secret' } })).text();

/** Asks the front-matter route as the page does: with the field set that the page carries. */
async function askForm(/** @type {string} */ path, /** @type {string} */ html, /** @type {object} */ body) {
  return fetch(`${url}/api/${path}/front-matter`, {
    method: 'POST',
    headers: { Cookie: 'coffer_editor=secret', 'X-Coffer-Editor': '1', Origin: new URL(url).origin },
    body: JSON.stringify({ fields: fieldsOfPage(html), ...body }),
  });
}

test('the form of a post has a control for every key of a post but images', async () => {
  const html = await page('blogs/devlog/post/live');
  assert.deepEqual(
    [...new Set([...html.matchAll(/data-field="([^"]+)"/g)].map((match) => match[1]))].sort(),
    [...POST_KEYS.filter((key) => key !== 'images'), 'projects'].sort(),
  );
  // The main fields first; the others are folded.
  const main = html.slice(html.indexOf('id="front-matter"'), html.indexOf('data-fm-extra'));
  assert.deepEqual([...main.matchAll(/data-field="([^"]+)"/g)].map((match) => match[1]), ['title', 'date', 'tags', 'summary', 'draft', 'projects']);
  assert.match(main, /<div class="fm-field" data-rename>.*\n.*id="fm-id" value="live"/);
  for (const part of [
    '<label class="fm-field fm-title">Title <input type="text" data-field="title" autocomplete="off" disabled><span class="fm-typeset"',
    '<input type="datetime-local" data-picker="datetime-local" data-field="date" autocomplete="off" disabled><button type="button" data-time-toggle hidden>',
    '<span>Tags</span> <input type="text" data-field="tags" placeholder="woodworking/boxes, joinery" autocomplete="off" disabled>',
    '<label class="fm-field fm-summary">Summary <input type="text" data-field="summary" autocomplete="off" disabled>',
    '<label class="fm-check"><input type="checkbox" data-field="draft" disabled> Draft<span',
    '<span>Projects</span> <input type="text" data-field="projects" autocomplete="off" disabled>',
    '<input type="text" data-field="cover" list="fm-offers-cover" data-offers="image" autocomplete="off" disabled>',
    '<select data-field="location" disabled><option value=""></option><option value="strip">',
    '<select data-field="typography" data-sub="enabled" disabled><option value=""></option><option value="true">true</option>',
    '<summary>More front matter (YAML)</summary>',
  ]) {
    assert.ok(html.includes(part), part);
  }
});

test('a key that a plugin adds to the posts is in the form after a build', async () => {
  await buildSites(config, { out: join(dir, 'dist'), dev: true, drafts: true });
  const [post] = editorKinds({ site: config.sites[0], config, root: dir });
  assert.deepEqual(post.fields('live').slice(5, 7).map(({ key, type, label }) => [key, type, label]), [
    ['projects', 'list', 'editor.field.projects'],
    ['mood', 'enum', 'Mood'],
  ]);
});

test('a page whose field set differs from the server is refused, and nothing is written', async () => {
  // A configuration that is not built yet has `projects` only; a built one also `mood`.
  const fresh = loadConfig({ configPath: join(dir, 'coffer.yaml'), plugins: [definePlugin({ name: 'shelf', apiVersion: 1, instances: 'many', editor: { kinds: { book: book(dir) } } }), extra] });
  const unbuiltEditor = createEditorHandler({ token: 'secret', site: fresh.sites[0], root: dir, config: () => fresh });
  const builtEditor = editor;
  const live = 'blogs/devlog/post/live';
  const text = '---\ntitle: A\nmood: calm\n---\n';
  const form = { title: 'B', date: '', tags: '', summary: '', draft: false, projects: '' };
  const built = await page(live);
  assert.ok(built.includes('data-field="mood"'));
  try {
    editor = unbuiltEditor;
    const unbuilt = await page(live);
    assert.ok(!unbuilt.includes('data-field="mood"'));
    // The server has `mood`, the page does not; then the other way round.
    for (const [handler, html, body] of /** @type {const} */ ([
      [builtEditor, unbuilt, { text, form, more: 'mood: calm\n' }],
      [unbuiltEditor, built, { text, form: { ...form, mood: 'calm' }, more: '' }],
      [unbuiltEditor, built, { text }],
    ])) {
      editor = handler;
      const response = await askForm(live, html, body);
      assert.equal(response.status, 409);
      const answer = /** @type {any} */ (await response.json());
      assert.match(answer.error, /Reload the page/);
      assert.equal(answer.text, undefined);
    }
  } finally {
    editor = builtEditor;
    unbuiltEditor.close();
  }
  const same = /** @type {any} */ (await (await askForm(live, built, { text, form: { ...form, mood: 'calm' }, more: '' })).json());
  assert.equal(same.text, '---\ntitle: B\nmood: calm\n---\n');
});

test('a test kind has a control for every field type, and no Markdown pane for body none', async () => {
  const html = await page('shelf/books/book/dune');
  assert.ok(html.includes('data-body="none">'));
  assert.ok(html.includes('<div class="panes" data-pane="preview">'));
  /** @type {Record<string, string>} */
  const controls = {
    title: '<input type="text" data-field="title"',
    the_text: '<textarea data-field="the_text"',
    the_markdown: '<textarea data-field="the_markdown"',
    the_date: '<input type="date" data-picker="date" data-field="the_date"',
    the_datetime: '<input type="datetime-local" data-picker="datetime-local" data-field="the_datetime"',
    the_number: '<input type="text" data-field="the_number" inputmode="decimal"',
    the_boolean: '<input type="checkbox" data-field="the_boolean"',
    the_url: '<input type="url" data-field="the_url"',
    the_image: '<select data-field="the_image" data-media="image"',
    the_file: '<select data-field="the_file" data-media="file"',
    the_enum: '<select data-field="the_enum" disabled><option value=""></option><option value="one">one</option>',
    the_list: '<input type="text" data-field="the_list"',
    the_amounts: '<textarea data-field="the_amounts" placeholder="name: number"',
  };
  assert.equal(Object.keys(controls).length, FIELD_TYPES.length);
  for (const [key, control] of Object.entries(controls)) {
    assert.ok(html.includes(control), control);
    assert.ok(html.includes(`data-error-for="${key}"`), key);
  }
});

test('the front-matter route shows a wrong amount at its field', async () => {
  const response = await askForm('shelf/books/book/dune', await page('shelf/books/book/dune'), {
    text: '---\ntitle: Dune\n---\n',
    form: { title: 'Dune', the_amounts: 'Lid: three\n12: 4' },
    more: '',
  });
  const answer = /** @type {any} */ (await response.json());
  assert.deepEqual(answer.problems, [
    { field: 'the_amounts', message: 'the_amounts: the name "12" must have a character that is not a digit' },
    { field: 'the_amounts', message: 'the_amounts: the value of "Lid" must be a number or empty' },
  ]);
  assert.equal(answer.form.the_amounts, 'Lid: three\n12: 4');
});

test('the front-matter route of a test kind merges its fields and reports problems by field', async () => {
  const response = await askForm('shelf/books/book/dune', await page('shelf/books/book/dune'), {
    text: '---\ntitle: Dune\nextra: 1\n---\n',
    form: { title: '', the_number: '412' },
    more: 'extra: 1\n',
  });
  const answer = /** @type {any} */ (await response.json());
  assert.equal(answer.text, '---\nextra: 1\nthe_number: 412\n---\n');
  assert.deepEqual(answer.problems, [{ field: 'title', message: 'title: is required' }]);
});

test('a field of the form that the host cannot show is refused', () => {
  const shelf = (/** @type {any[]} */ fields) =>
    definePlugin({ name: 'shelf', apiVersion: 1, instances: 'many', editor: { kinds: { book: { ...book(dir), fields: () => fields } } } });
  for (const [fields, message] of /** @type {[any[], RegExp][]} */ ([
    [[{ key: 'a', type: 'colour' }], /fields: "a" has no known "type"/],
    [[{ key: 'more', type: 'string' }], /the key "more" is the name of the YAML box/],
    [[{ key: 'a', type: 'string', first: 1 }], /"first" of "a" must be true or false/],
    [[{ key: 'a', type: 'string', hidden: true }], /"a" has the unknown member "hidden"/],
    [[{ key: 'a', type: 'string', repeat: true }], /"repeat" of "a" is for a "list" only/],
    [[{ key: 'a', type: 'list', repeat: 'yes' }], /"repeat" of "a" is for a "list" only, and must be true or false/],
  ])) {
    const loaded = loadConfig({ configPath: join(dir, 'coffer.yaml'), plugins: [shelf(fields), extra] });
    const target = editorKinds({ site: loaded.sites[0], config: loaded, root: dir }).find((other) => other.plugin === 'shelf');
    assert.throws(() => target?.fields('dune'), message);
  }
});

test('every request of the page names the field set that the page carries', async () => {
  // Imported by address: the type check has no DOM for the browser code.
  const { mountFrontMatterForm } = await import(new URL('../../src/editor/assets/front-matter-dom.js', import.meta.url).href);
  /** @type {any[]} */
  const sent = [];
  const element = () => ({ dataset: {}, value: '', addEventListener() {}, setAttribute() {}, removeAttribute() {} });
  const root = /** @type {any} */ ({ dataset: { fields: 'the set' }, querySelector: (/** @type {string} */ selector) => (selector === '[data-more]' ? element() : null), querySelectorAll: () => [] });
  const form = mountFrontMatterForm({
    root,
    call: async (/** @type {any} */ request) => {
      sent.push(request);
      throw new Error('refused');
    },
    getText: () => 'text',
    replaceText: () => {},
  });
  await form.load();
  form.edit({ title: 'x' });
  await form.flush();
  assert.deepEqual(sent.map(({ fields, text }) => [fields, text]), [['the set', 'text'], ['the set', 'text']]);
});

/** The test kind with other members of its document. @param {object} members */
async function openWith(members) {
  const kind = book(dir);
  const shelf = definePlugin({ name: 'shelf', apiVersion: 1, instances: 'many', editor: { kinds: { book: { ...kind, locate: () => ({ ...kind.locate(), ...members }) } } } });
  const loaded = loadConfig({ configPath: join(dir, 'coffer.yaml'), plugins: [shelf, extra] });
  const usual = editor;
  editor = createEditorHandler({ token: 'secret', site: loaded.sites[0], root: dir, config: () => loaded });
  try {
    const html = await page('shelf/books/book/dune');
    const response = await askForm('shelf/books/book/dune', html, { text: '---\ntitle: Dune\n---\n' });
    return { html, status: response.status, body: /** @type {any} */ (await response.json()) };
  } finally {
    editor.close();
    editor = usual;
  }
}

test('the warnings of a document come with their field and kind, after the errors', async () => {
  const { body } = await openWith({ check: () => ['title: is short'], warnings: () => ['the_list[0]: is unusual', 'other: is unknown', 'a note'] });
  assert.deepEqual(body.problems, [
    { field: 'title', message: 'title: is short' },
    { field: 'the_list', message: 'the_list[0]: is unusual', kind: 'warning' },
    { field: 'more', message: 'other: is unknown', kind: 'warning' },
    { field: null, message: 'a note', kind: 'warning' },
  ]);
});

test('wrong warnings of a plugin are refused with its name', async () => {
  for (const [warnings, message] of /** @type {[any, RegExp][]} */ ([
    [() => 'text', /plugin "shelf".*warnings must return a list of texts/],
    [async () => [], /plugin "shelf".*warnings must return a list of texts/],
  ])) {
    const { status, body } = await openWith({ warnings });
    assert.ok(status >= 400);
    assert.match(body.error, message);
  }
  const kind = book(dir);
  const shelf = definePlugin({ name: 'shelf', apiVersion: 1, instances: 'many', editor: { kinds: { book: { ...kind, locate: () => /** @type {any} */ ({ ...kind.locate(), warnings: ['x'] }) } } } });
  const loaded = loadConfig({ configPath: join(dir, 'coffer.yaml'), plugins: [shelf, extra] });
  const target = editorKinds({ site: loaded.sites[0], config: loaded, root: dir }).find((other) => other.plugin === 'shelf');
  assert.throws(() => target?.locate('dune'), /"warnings" must be a function/);
});

test('a warning is shown apart from the errors, and does not mark its control as invalid', async (t) => {
  const { mountFrontMatterForm } = await import(new URL('../../src/editor/assets/front-matter-dom.js', import.meta.url).href);
  /** @type {import('../../src/plugins/api.js').EditorField[]} */
  const fields = [{ key: 'title', type: 'string' }, { key: 'price', type: 'number' }, { key: 'unit', type: 'string', extra: true }];
  const document = new FakeDocument(frontMatterForm(fields, new Translator({ lang: 'en', themeDir: null })));
  Object.assign(globalThis, { document });
  t.after(() => Reflect.deleteProperty(globalThis, 'document'));
  const find = (/** @type {string} */ selector) => /** @type {any} */ (document.querySelector(selector));
  /** @type {any[]} */
  let problems = [
    { field: 'price', message: 'price: is wrong' },
    { field: 'unit', message: 'unit: has no effect', kind: 'warning' },
  ];
  const form = mountFrontMatterForm({
    root: find('[data-fields]'),
    call: async () => ({ text: '', parsed: true, form: { title: 'A', price: 'x', unit: 'kg' }, more: '', problems }),
    getText: () => '',
    replaceText: () => {},
  });
  await form.load();
  assert.equal(find('[data-warning-for="unit"]').textContent, 'unit: has no effect');
  assert.equal(find('[data-warning-for="unit"]').hidden, false);
  assert.equal(find('[data-error-for="unit"]').hidden, true);
  assert.equal(find('[data-field="unit"]').getAttribute('aria-invalid'), null);
  assert.equal(find('[data-field="price"]').getAttribute('aria-invalid'), 'true');
  assert.equal(find('[data-warning-for="price"]').hidden, true);
  assert.equal(find('[data-fm-errors]').textContent, 'price: is wrong');
  assert.equal(find('[data-fm-warnings]').textContent, 'unit: has no effect');
  // A folded field with a warning is not hidden.
  assert.equal(find('[data-fm-extra]').open, true);
  problems = [];
  await form.load();
  assert.equal(find('[data-warning-for="unit"]').hidden, true);
  assert.equal(find('[data-fm-warnings]').hidden, true);
});
