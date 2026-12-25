/** The editor kind `item` of the collections (specs/plugins.md, section 11.6). */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { buildSites } from '../../src/build.js';
import { loadConfig } from '../../src/config.js';
import { createEditorHandler } from '../../src/editor/routes.js';
import { slugify } from '../../src/slugify.js';
import { TINY_PNG } from '../helpers/images.js';
import { listen } from '../helpers/listen.js';

const CONFIG = `sites:
  - id: main
    baseUrl: https://example.org/sub
    title: Main
    timezone: UTC
    typography: { enabled: false }
    collections:
      - id: gallery
        prefix: photos
        item:
          fields:
            - { key: title, type: string }
            - { key: date, type: date, required: true }
            - { key: kind, type: enum, values: [oil, ink], required: true }
            - { key: place, type: string }
            - { key: picture, type: image }
        sort: { by: date, order: desc }
        index: { pageSize: 10 }
      - id: notes
        item:
          fields:
            - { key: title, type: string }
            - { key: text, type: text }
            - { key: story, type: markdown }
            - { key: day, type: date }
            - { key: moment, type: datetime }
            - { key: count, type: number }
            - { key: done, type: boolean, default: true }
            - { key: link, type: url }
            - { key: cover, type: image, required: true }
            - { key: download, type: file }
            - { key: mood, type: enum, values: [calm, wild] }
            - { key: words, type: list }
            - { key: files, type: list, of: file, required: true }
          body: none
      - id: news
        item: { fields: [ { key: title, type: string }, { key: date, type: date } ], body: required }
        sort: { by: date }
        feed: true
`;

/** @type {string} */
let base;
/** @type {string} */
let repo;
/** @type {ReturnType<typeof createEditorHandler>} */
let editor;
/** @type {import('node:http').Server} */
let server;
/** @type {string} */
let url;

const at = (/** @type {string} */ path) => join(repo, ...path.split('/'));
const read = (/** @type {string} */ path) => readFileSync(at(path), 'utf8');

/** @param {string} path @param {string | Buffer} [content] */
function write(path, content = 'x') {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), content);
}

/** @param {string[]} fields @param {string} [body] */
const item = (fields, body) => ['---', ...fields, '---', ...(body === undefined ? [] : ['', body]), ''].join('\n');

/** A junction needs no rights on Windows; elsewhere the type is ignored. */
const link = (/** @type {string} */ path, /** @type {string} */ target) => {
  mkdirSync(dirname(at(path)), { recursive: true });
  symlinkSync(target, at(path), 'junction');
};

const git = (/** @type {string} */ cwd, /** @type {string[]} */ ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), 'coffer-items-editor-'));
  repo = join(base, 'work');
  mkdirSync(repo);
  write('coffer.yaml', CONFIG);
  write('content/gallery/old/index.md', item(['title: Old boat', 'date: 2024-01-01', 'kind: oil']));
  write('content/gallery/new.md', item(['title: New <boat>', 'date: 2025-01-01', 'kind: ink', 'draft: true']));
  mkdirSync(at('content/notes'), { recursive: true });
  mkdirSync(at('content/news'), { recursive: true });
  const config = loadConfig({ configPath: at('coffer.yaml') });
  editor = createEditorHandler({ token: 'secret', site: config.sites[0], root: repo, config: () => config });
  server = createServer((request, response) => {
    editor(request, response, new URL(request.url ?? '/', 'http://localhost'));
  });
  url = await listen(server);
});

afterEach(async () => {
  editor.close();
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  rmSync(base, { recursive: true, force: true });
});

/** @param {string} path @param {RequestInit} [init] */
async function call(path, init = {}) {
  const writes = init.method !== undefined;
  const response = await fetch(`${url}/__coffer/edit/${path}`, {
    ...init,
    headers: { Cookie: 'coffer_editor=secret', ...(writes ? { 'X-Coffer-Editor': '1', Origin: url } : {}) },
  });
  const text = await response.text();
  const type = response.headers.get('content-type') ?? '';
  return { status: response.status, text, body: /** @type {any} */ (type.startsWith('application/json') ? JSON.parse(text) : undefined) };
}

/** @param {string} path @param {unknown} body @param {string} [method] */
const send = (path, body, method = 'POST') => call(path, { method, body: JSON.stringify(body) });

/** @param {string} instance @param {string} title @param {Record<string, unknown>} [values] */
const create = (instance, title, values = {}) => send('api/documents', { plugin: 'collections', kind: 'item', instance, title, values });

/** @param {string} instance @param {string} id @param {string} [rest] */
const api = (instance, id, rest = 'document') => `api/collections/${instance}/item/${id}/${rest}`;

/** @param {string} instance */
const entries = async (instance) => (await call('api/documents')).body.groups.find((/** @type {any} */ group) => group.instance === instance).entries;

describe('a field of amounts', () => {
  it('is created from its lines, and written in their order', async () => {
    restart(CONFIG.replace('- { key: place, type: string }', '- { key: extras, type: amounts, required: true }'));
    const done = await create('gallery', 'Box', { date: '2026-02-03', kind: 'oil', extras: 'Wax: 2\nBox: large: 12\nBow:' });
    assert.ok(done.status < 300, done.text);
    assert.match(read('content/gallery/box/index.md'), /^extras: \{ Wax: 2, "Box: large": 12, Bow: \}$/m);
    const got = await call(api('gallery', 'box'));
    assert.equal(got.status, 200, got.text);
  });
});

describe('the list of a collection', () => {
  it('shows the items in the sort order of the collection, with the draft badge, then those that cannot be read', async () => {
    write('content/gallery/broken.md', item(['title: [']));
    write('content/gallery/untitled.md', item(['date: 2026-01-01', 'kind: oil']));
    write('content/gallery/wrong.md', item(['title: Wrong', 'date: 2023-01-01', 'kind: chalk']));
    const list = await entries('gallery');
    assert.deepEqual(
      list.map((/** @type {any} */ entry) => [entry.id, entry.title, entry.badge, entry.error !== undefined]),
      [
        ['new', 'New <boat>', 'Draft', false],
        ['old', 'Old boat', null, false],
        // A wrong value is mended in the form, so the item can be opened.
        ['wrong', 'Wrong', null, false],
        ['broken', undefined, undefined, true],
        ['untitled', undefined, undefined, true],
      ],
    );
    const page = (await call('')).text;
    assert.ok(page.includes('<a href="/__coffer/edit/collections/gallery/item/old">Old boat</a>'));
    assert.ok(page.includes('New &lt;boat&gt;'));
    assert.ok(page.includes('<summary>New item</summary>'));
  });
});

describe('creating an item', () => {
  it('writes {dir}/{slug}/index.md from the title and the required fields, as a draft', async () => {
    const made = await create('gallery', ' Красная Лодка! ', { date: '2026-02-03', kind: 'oil' });
    assert.equal(made.status, 201, made.text);
    assert.equal(made.body.id, slugify('Красная Лодка!'));
    assert.equal(made.body.page, `/__coffer/edit/collections/gallery/item/${made.body.id}`);
    assert.equal(read(`content/gallery/${made.body.id}/index.md`), item(['title: Красная Лодка!', 'date: 2026-02-03', 'kind: oil', 'draft: true']));
  });

  it('asks no file and no field with a default, and writes a list and a boolean', async () => {
    const page = (await call('')).text;
    assert.ok(!/data-value="(cover|files|download|done|picture)"/.test(page));
    assert.ok(page.includes('<input type="date" name="value:date"'));
    const made = await create('notes', 'A note');
    assert.equal(made.status, 201, made.text);
    assert.equal(read('content/notes/a-note/index.md'), item(['title: A note', 'draft: true']));
  });

  it('never overwrites an item, whatever its shape or letter case', async () => {
    write('content/gallery/Media/photo.png', TINY_PNG);
    const before = [read('content/gallery/old/index.md'), read('content/gallery/new.md')];
    for (const [title, slug] of [['Old', 'old'], ['new', 'new'], ['Media', 'media']]) {
      const answer = await create('gallery', title, { date: '2026-02-03', kind: 'oil' });
      assert.equal(answer.status, 409, answer.text);
      assert.equal(answer.body.error, `an item with the slug "${slug}" already exists in "gallery"`);
    }
    assert.deepEqual([read('content/gallery/old/index.md'), read('content/gallery/new.md')], before);
    assert.deepEqual(readdirSync(at('content/gallery/Media')), ['photo.png']);
    assert.ok(!existsSync(at('content/gallery/new/index.md')));
  });

  it('writes a draft also when "draft" is a required field, and quotes a list value that needs it', async () => {
    write('coffer.yaml', CONFIG.replace('- { key: words, type: list }', '- { key: words, type: list, required: true }\n            - { key: draft, type: boolean, required: true }'));
    const config = loadConfig({ configPath: at('coffer.yaml') });
    editor.close();
    editor = createEditorHandler({ token: 'secret', site: config.sites[0], root: repo, config: () => config });
    assert.ok(!(await call('')).text.includes('data-value="draft"'));
    const made = await create('notes', 'A note', { words: [':)', '(a)', 'x, y'] });
    assert.equal(made.status, 201, made.text);
    assert.equal(read('content/notes/a-note/index.md'), item(['title: A note', 'words: [":)", (a), "x, y"]', 'draft: true']));
  });

  it('refuses a bad value, a title without a slug and the address of the index pages, and writes nothing', async () => {
    const before = readdirSync(at('content/gallery'));
    for (const [title, values, message] of /** @type {[string, Record<string, unknown>, RegExp][]} */ ([
      ['Boat', { date: 'soon', kind: 'oil' }, /date: must be a date/],
      ['Boat', { kind: 'oil' }, /"date" is required/],
      ['!!!', { date: '2026-02-03', kind: 'oil' }, /cannot make a slug/],
      [' ', { date: '2026-02-03', kind: 'oil' }, /title must not be empty/],
      ['Page', { date: '2026-02-03', kind: 'oil' }, /pages of the index/],
    ])) {
      const answer = await create('gallery', title, values);
      assert.equal(answer.status, 400, answer.text);
      assert.match(answer.body.error, message);
    }
    assert.deepEqual(readdirSync(at('content/gallery')), before);
  });

  it('refuses a write without the Origin of the editor', async () => {
    const response = await fetch(`${url}/__coffer/edit/api/documents`, {
      method: 'POST',
      headers: { Cookie: 'coffer_editor=secret', 'X-Coffer-Editor': '1', Origin: 'https://evil.example' },
      body: JSON.stringify({ plugin: 'collections', kind: 'item', instance: 'notes', title: 'Evil' }),
    });
    assert.equal(response.status, 403);
    assert.ok(!existsSync(at('content/notes/evil')));
  });
});

describe('editing an item', () => {
  it('loads and saves the text, with the problems of the build, and previews the item page', async () => {
    const got = await call(api('gallery', 'old'));
    assert.equal(got.status, 200, got.text);
    assert.equal(got.body.file, 'content/gallery/old/index.md');
    assert.equal(got.body.pageUrl, '/sub/photos/old/');
    const text = item(['title: Old boat', 'date: 2024-01-01', 'kind: chalk'], 'Text.');
    const saved = await send(api('gallery', 'old'), { text, baseVersion: got.body.version }, 'PUT');
    assert.equal(saved.status, 200, saved.text);
    assert.deepEqual(saved.body.problems, ['kind: must be one of "oil", "ink"']);
    assert.equal(read('content/gallery/old/index.md'), text);
    const stale = await send(api('gallery', 'old'), { text: 'x', baseVersion: got.body.version }, 'PUT');
    assert.equal(stale.status, 409);
    assert.equal(read('content/gallery/old/index.md'), text);
  });

  it('reports a missing required text of the body, and text where there is none', async () => {
    await create('news', 'Hello');
    assert.match((await call(api('news', 'hello'))).body.problems.join('\n'), /"item.body" is "required"/);
    write('content/notes/n.md', item(['title: N', 'cover: a.png', 'files: [a.zip]'], 'Text.'));
    assert.match((await call(api('notes', 'n'))).body.problems.join('\n'), /"item.body" is "none"/);
  });

  it('shows a control for every field type, and no Markdown pane for body none', async () => {
    await create('notes', 'A note');
    const { status, text } = await call('collections/notes/item/a-note');
    assert.equal(status, 200, text);
    for (const control of [
      '<input type="text" data-field="title"',
      '<textarea data-field="text"',
      '<textarea data-field="story"',
      '<input type="date" data-picker="date" data-field="day"',
      '<input type="datetime-local" data-picker="datetime-local" data-field="moment"',
      '<input type="text" data-field="count" inputmode="decimal"',
      '<input type="checkbox" data-field="done"',
      '<input type="url" data-field="link"',
      '<select data-field="cover" data-media="image"',
      '<select data-field="download" data-media="file"',
      '<select data-field="mood"',
      '<input type="text" data-field="words"',
      '<input type="text" data-field="files"',
    ]) {
      assert.ok(text.includes(control), control);
    }
    assert.ok(text.includes('data-body="none"'));
    assert.ok(text.includes('<div class="panes" data-pane="preview">'));
    assert.ok(text.includes('src="/sub/notes/a-note/"'));
    assert.ok(text.includes('data-noun="item"'));
    assert.ok((await call('collections/gallery/item/old')).text.includes('data-body="optional"'));
  });

  it('writes the form into the front matter, and the built item holds it', async () => {
    const { body } = await create('gallery', 'Boat', { date: '2026-02-03', kind: 'oil' });
    write('content/gallery/boat/a.png', TINY_PNG);
    const page = (await call(`collections/gallery/item/${body.id}`)).text;
    const fields = /** @type {string} */ (/data-fields="([^"]*)"/.exec(page)?.[1]).replaceAll('&quot;', '"');
    const got = await call(api('gallery', 'boat'));
    const merged = await send(api('gallery', 'boat', 'front-matter'), {
      text: got.body.text,
      fields,
      form: { title: 'Boat', date: '2026-02-03', kind: 'ink', place: 'Pier', picture: 'a.png' },
      more: 'draft: true\n',
    });
    assert.equal(merged.status, 200, merged.text);
    assert.deepEqual(merged.body.problems, []);
    await send(api('gallery', 'boat'), { text: merged.body.text, baseVersion: got.body.version }, 'PUT');
    await buildSites(loadConfig({ configPath: at('coffer.yaml') }), { out: join(base, 'out'), cacheDir: join(base, 'cache'), drafts: true });
    const built = readFileSync(join(base, 'out', 'main', 'photos', 'boat', 'index.html'), 'utf8');
    assert.match(built, /Pier/);
    // The value of the field, not a part of another word of the page.
    assert.match(built, />\s*ink\s*</);
    assert.match(built, /<img[^>]+alt="Boat"/);
  });

  it('keeps the keys that are not fields, their comments and the body when the form is saved', async () => {
    const text = item(['title: Old boat', 'date: 2024-01-01', 'kind: oil', '# Why it is here', 'owner: me # not a field'], 'The *body*.\n\nTwo.');
    write('content/gallery/old/index.md', text);
    const page = (await call('collections/gallery/item/old')).text;
    const fields = /** @type {string} */ (/data-fields="([^"]*)"/.exec(page)?.[1]).replaceAll('&quot;', '"');
    const got = await call(api('gallery', 'old'));
    const read1 = await send(api('gallery', 'old', 'front-matter'), { text, fields });
    const merged = await send(api('gallery', 'old', 'front-matter'), { text, fields, form: { ...read1.body.form, kind: 'ink' }, more: read1.body.more });
    assert.equal(merged.status, 200, merged.text);
    assert.equal((await send(api('gallery', 'old'), { text: merged.body.text, baseVersion: got.body.version }, 'PUT')).status, 200);
    assert.equal(read('content/gallery/old/index.md'), text.replace('kind: oil', 'kind: ink'));
  });

  it('gives a flat item no folder for uploads', async () => {
    const answer = await call(api('gallery', 'new', 'images'), { method: 'POST', body: TINY_PNG });
    assert.equal(answer.status, 409, answer.text);
    assert.equal(answer.body.error, 'A flat item has no folder for images. Convert it to a folder item first.');
    assert.deepEqual(readdirSync(at('content/gallery')).sort(), ['new.md', 'old']);
  });

  it('uploads into the folder of the item', async () => {
    const answer = await call(api('gallery', 'old', 'images'), { method: 'POST', body: TINY_PNG });
    assert.equal(answer.status, 201, answer.text);
    assert.equal(readdirSync(at('content/gallery/old')).length, 2);
  });
});

const version = async (/** @type {string} */ instance, /** @type {string} */ id) => (await call(api(instance, id))).body.version;

/** @param {string} instance @param {string} id @param {string} name @param {Buffer | string} content */
const upload = (instance, id, name, content) =>
  fetch(`${url}/__coffer/edit/${api(instance, id, 'images')}`, {
    method: 'POST',
    headers: { Cookie: 'coffer_editor=secret', 'X-Coffer-Editor': '1', Origin: url, 'X-File-Name': name },
    body: content,
  });

const restart = (/** @type {string} */ yaml) => {
  write('coffer.yaml', yaml);
  const config = loadConfig({ configPath: at('coffer.yaml') });
  editor.close();
  editor = createEditorHandler({ token: 'secret', site: config.sites[0], root: repo, config: () => config });
};

describe('the cover of an item', () => {
  it('is the first image field: an upload can be set as cover, and removed, and nothing else changes', async () => {
    const lines = ['title: Old boat', 'date: 2024-01-01', 'kind: oil', '# Why it is here', 'owner: me # not a field'];
    write('content/gallery/old/index.md', item(lines, 'The *body*.'));
    assert.equal((await upload('gallery', 'old', 'boat.png', TINY_PNG)).status, 201);
    const set = await send(api('gallery', 'old', 'cover'), { name: 'boat.png', baseVersion: await version('gallery', 'old') });
    assert.equal(set.status, 200, set.text);
    assert.equal(read('content/gallery/old/index.md'), item([...lines, 'picture: boat.png'], 'The *body*.'));
    const [card] = (await call(api('gallery', 'old', 'images'))).body.images;
    assert.deepEqual([card.name, card.cover, card.noCover], ['boat.png', true, undefined]);
    const held = await call(api('gallery', 'old', 'images/boat.png'), { method: 'DELETE' });
    assert.equal(held.status, 409, held.text);
    const unset = await send(api('gallery', 'old', 'cover'), { name: null, baseVersion: set.body.version });
    assert.equal(unset.status, 200, unset.text);
    assert.equal(read('content/gallery/old/index.md'), item(lines, 'The *body*.'));
  });

  it('is not offered by a collection without an image field', async () => {
    await create('news', 'Hello');
    write('content/news/hello/a.png', TINY_PNG);
    const [card] = (await call(api('news', 'hello', 'images'))).body.images;
    assert.equal(card.noCover, true);
    const set = await send(api('news', 'hello', 'cover'), { name: 'a.png', baseVersion: await version('news', 'hello') });
    assert.equal(set.status, 409, set.text);
    assert.equal(set.body.error, 'This item has no cover.');
  });

  it('refuses a file behind a link that leads out of the item folder', async () => {
    write('outside/secret.png', TINY_PNG);
    link('content/gallery/old/linked', at('outside'));
    const before = read('content/gallery/old/index.md');
    for (const [path, body] of /** @type {[string, object][]} */ ([
      ['cover', { name: 'linked/secret.png' }],
      ['images/linked%2Fsecret.png/rename', { to: 'mine.png' }],
    ])) {
      const answer = await send(api('gallery', 'old', path), { ...body, baseVersion: await version('gallery', 'old') });
      assert.equal(answer.status, 400, answer.text);
    }
    assert.equal(read('content/gallery/old/index.md'), before);
    assert.deepEqual(readdirSync(at('outside')), ['secret.png']);
    assert.deepEqual((await call(api('gallery', 'old', 'images'))).body.images, []);
  });
});

describe('renaming a file of an item', () => {
  /** @param {string} name @param {string} to */
  const rename = async (name, to) => send(api('notes', 'n', `images/${encodeURIComponent(name)}/rename`), { to, baseVersion: await version('notes', 'n') });

  it('updates the image and file field values, comments and unknown keys stay', async () => {
    const text = (/** @type {string} */ name) =>
      item(['title: N', `cover: ${name}.png # the face`, `download: "${name}.png"`, 'files:', `  - ${name}.png`, '  # kept', 'other: kept']);
    write('content/notes/n/index.md', text('a'));
    write('content/notes/n/a.png', TINY_PNG);
    const renamed = await rename('a.png', 'b.png');
    assert.equal(renamed.status, 200, renamed.text);
    assert.equal(read('content/notes/n/index.md'), text('b'));
    assert.deepEqual(readdirSync(at('content/notes/n')).sort(), ['b.png', 'index.md']);
  });

  it('refuses, and changes nothing, when a field names the file in a way it cannot rewrite', async () => {
    const text = item(['title: N', 'cover: a#1.png', 'files: [a#1.png]']);
    write('content/notes/n/index.md', text);
    write('content/notes/n/a#1.png', TINY_PNG);
    const renamed = await rename('a#1.png', 'b.png');
    assert.equal(renamed.status, 409, renamed.text);
    assert.match(renamed.body.error, /"cover" would not point at the file after the rename/);
    assert.equal(read('content/notes/n/index.md'), text);
    assert.deepEqual(readdirSync(at('content/notes/n')).sort(), ['a#1.png', 'index.md']);
  });
});

describe('the picker of a file field', () => {
  it('gets the other files of the item folder too, such as a PDF copied there', async () => {
    write('content/notes/n/index.md', item(['title: N']));
    write('content/notes/n/manual.pdf', '%PDF-1.4');
    write('content/notes/n/.hidden');
    write('content/notes/n/draft.md');
    assert.deepEqual((await call(api('notes', 'n', 'images'))).body.files, ['manual.pdf']);
    write('content/gallery/old/manual.pdf');
    assert.equal((await call(api('gallery', 'old', 'images'))).body.files, undefined);
  });
});

describe('converting a flat item', () => {
  /** @param {string} instance @param {string} id */
  const convert = async (instance, id) => send(api(instance, id, 'convert'), { baseVersion: await version(instance, id) });

  it('turns {slug}.md into {slug}/index.md and lifts the fields, the images of the body and links', async () => {
    const fields = (/** @type {string} */ up) => [
      'title: N',
      `cover: ${up}a.png # the face`,
      `download: ${up}manual.pdf`,
      `files: [${up}a.png, ${up}manual.pdf]`,
      'other: kept',
    ];
    write('content/gallery/flat.md', item(['title: Flat', 'date: 2025-01-01', 'kind: ink', 'picture: a.png # it', 'owner: me'], '![x](a.png) and [y](a.png).'));
    write('content/gallery/a.png', TINY_PNG);
    assert.equal((await call(api('gallery', 'flat', 'images'))).body.flat, true);
    const done = await convert('gallery', 'flat');
    assert.equal(done.status, 200, done.text);
    const text = item(['title: Flat', 'date: 2025-01-01', 'kind: ink', 'picture: ../a.png # it', 'owner: me'], '![x](../a.png) and [y](../a.png).');
    assert.equal(done.body.text, text);
    assert.equal(read('content/gallery/flat/index.md'), text);
    assert.ok(!existsSync(at('content/gallery/flat.md')));
    assert.ok(existsSync(at('content/gallery/a.png')));
    assert.equal((await upload('gallery', 'flat', 'new.png', TINY_PNG)).status, 201);

    write('content/notes/n.md', item(fields('')));
    write('content/notes/a.png', TINY_PNG);
    write('content/notes/manual.pdf');
    assert.equal((await convert('notes', 'n')).status, 200);
    assert.equal(read('content/notes/n/index.md'), item(fields('../')));
  });

  it('refuses, and changes nothing, when it would lose a reference or a folder is there', async () => {
    write('content/notes/a.png', TINY_PNG);
    for (const [name, lines, message] of /** @type {[string, string[], RegExp][]} */ ([
      ['story', ['title: N', 'story: "![x](a.png)"'], /the field "story"/],
      ['other', ['title: N', 'photo: a.png'], /the field "photo"/],
      ['taken', ['title: N'], /exists beside the item already/],
    ])) {
      if (name === 'taken') mkdirSync(at('content/notes/taken'));
      write(`content/notes/${name}.md`, item(lines));
      const done = await convert('notes', name);
      assert.equal(done.status, 409, done.text);
      assert.match(done.body.error, message);
      assert.equal(read(`content/notes/${name}.md`), item(lines));
      assert.ok(!existsSync(at(`content/notes/${name}/index.md`)));
    }
  });

  it('refuses when a field takes its default file, which the new folder would not find', async () => {
    restart(CONFIG.replace('- { key: download, type: file }', '- { key: download, type: file, default: manual.pdf }'));
    write('content/notes/manual.pdf');
    write('content/notes/n.md', item(['title: N']));
    const done = await convert('notes', 'n');
    assert.equal(done.status, 409, done.text);
    assert.match(done.body.error, /"download" takes its default file "manual.pdf"/);
    assert.ok(existsSync(at('content/notes/n.md')));
    write('content/notes/n.md', item(['title: N', 'download: manual.pdf']));
    assert.equal((await convert('notes', 'n')).status, 200);
    assert.equal(read('content/notes/n/index.md'), item(['title: N', 'download: ../manual.pdf']));
  });

  it('refuses a folder item', async () => {
    const done = await convert('gallery', 'old');
    assert.equal(done.status, 409, done.text);
    assert.equal(done.body.error, '"old" is a folder item already.');
  });
});

describe('links', () => {
  it('neither lists, opens nor saves an item behind a link that leads out of the collection', async () => {
    write('outside/index.md', item(['title: Secret', 'date: 2026-01-01', 'kind: oil']));
    link('content/gallery/secret', at('outside'));
    const listed = (await entries('gallery')).find((/** @type {any} */ entry) => entry.id === 'secret');
    assert.match(listed.error, /leads outside the folder of the collection/);
    assert.equal(listed.title, undefined);
    const got = await call(api('gallery', 'secret'));
    assert.equal(got.status, 400, got.text);
    assert.ok(!got.text.includes('Secret'));
    assert.equal((await send(api('gallery', 'secret'), { text: 'x', baseVersion: 'x' }, 'PUT')).status, 400);
    assert.equal((await call(api('gallery', 'secret', 'images'), { method: 'POST', body: TINY_PNG })).status, 400);
    assert.deepEqual(readdirSync(at('outside')), ['index.md']);
  });

  it('does not open an item that is a link to another item', async () => {
    link('content/gallery/twin', at('content/gallery/old'));
    const got = await call(api('gallery', 'twin'));
    assert.equal(got.status, 400, got.text);
    assert.match(got.body.error, /reached through a link/);
  });
});

describe('Publish', () => {
  /** @param {string} [rev] */
  const committed = (rev = 'HEAD') => git(repo, 'show', '--name-only', '--format=', rev).trim().split('\n').sort();

  beforeEach(() => {
    const remote = join(base, 'remote.git');
    git(base, 'init', '--bare', '-b', 'main', remote);
    git(repo, 'init', '-b', 'main');
    for (const [key, value] of [['core.autocrlf', 'false'], ['user.name', 't'], ['user.email', 't@example.com']]) git(repo, 'config', key, value);
    write('.gitignore', '.cache/\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-m', 'first');
    git(repo, 'remote', 'add', 'origin', remote);
    git(repo, 'push', '-u', 'origin', 'main');
  });

  /** @param {string} instance @param {string} id */
  const publish = async (instance, id) => {
    const document = await call(api(instance, id));
    const checks = await call(api(instance, id, 'publish'));
    if (checks.status !== 200) return { checks, done: undefined };
    const done = await call(api(instance, id, 'publish'), {
      method: 'POST',
      body: JSON.stringify({ message: checks.body.message, removeDraft: checks.body.draft, baseVersion: document.body.version }),
    });
    return { checks, done };
  };

  it('commits the files of the item only, not the draft of another item', async () => {
    await create('gallery', 'Boat', { date: '2026-02-03', kind: 'oil' });
    write('content/gallery/boat/a.png', TINY_PNG);
    await create('gallery', 'Other', { date: '2026-02-03', kind: 'oil' });
    write('unrelated.txt');
    const { checks, done } = await publish('gallery', 'boat');
    assert.equal(checks.status, 200, checks.text);
    assert.equal(checks.body.message, 'Publish: Boat');
    assert.equal(checks.body.draft, true);
    assert.match(/** @type {any} */ (done).text, /"pushed":true/);
    assert.deepEqual(committed(), ['content/gallery/boat/a.png', 'content/gallery/boat/index.md']);
    assert.ok(!read('content/gallery/boat/index.md').includes('draft'));
    assert.ok(git(repo, 'status', '--porcelain', '--untracked-files=all').includes('content/gallery/other/index.md'));
  });

  it('commits a flat item as its file alone', async () => {
    write('content/gallery/new.md', item(['title: New', 'date: 2025-01-01', 'kind: ink']));
    write('content/gallery/beside.txt');
    const { done } = await publish('gallery', 'new');
    assert.match(/** @type {any} */ (done).text, /"pushed":true/);
    assert.deepEqual(committed(), ['content/gallery/new.md']);
  });

  it('commits the removal of {slug}.md after a convert, so the pushed site has the item once', async () => {
    write('content/gallery/new.md', item(['title: New', 'date: 2025-01-01', 'kind: ink']));
    git(repo, 'commit', '-am', 'second');
    git(repo, 'push');
    await send(api('gallery', 'new', 'convert'), { baseVersion: (await call(api('gallery', 'new'))).body.version });
    const { checks, done } = await publish('gallery', 'new');
    assert.equal(checks.body.message, 'Update: New', checks.text);
    assert.match(/** @type {any} */ (done).text, /"pushed":true/);
    assert.deepEqual(git(repo, 'ls-tree', '-r', '--name-only', 'HEAD', 'content/gallery').trim().split('\n'), [
      'content/gallery/new/index.md',
      'content/gallery/old/index.md',
    ]);
    assert.equal(git(repo, 'status', '--porcelain', '--untracked-files=all'), '');
  });

  it('does the same for a converted post', async () => {
    restart(`${CONFIG}    blogs:\n      - { id: journal, dir: content/journal, prefix: journal }\n`);
    write('content/journal/dovetails.md', item(['title: Dovetails', 'date: 2026-05-01'], 'Text.'));
    git(repo, 'add', '.');
    git(repo, 'commit', '-m', 'second');
    git(repo, 'push');
    const post = (/** @type {string} */ rest) => `api/blogs/journal/post/dovetails/${rest}`;
    const converted = await send(post('convert'), { baseVersion: (await call(post('document'))).body.version });
    assert.equal(converted.status, 200, converted.text);
    const checks = await call(post('publish'));
    assert.equal(checks.status, 200, checks.text);
    const done = await send(post('publish'), { message: checks.body.message, baseVersion: converted.body.version });
    assert.match(done.text, /"pushed":true/);
    assert.deepEqual(git(repo, 'ls-tree', '-r', '--name-only', 'HEAD', 'content/journal').trim().split('\n'), ['content/journal/dovetails/index.md']);
  });

  it('refuses a link in the item folder that leads out of it', async () => {
    await create('gallery', 'Boat', { date: '2026-02-03', kind: 'oil' });
    write('outside/secret.txt');
    for (const target of [at('outside'), at('content/gallery/old')]) {
      link('content/gallery/boat/linked', target);
      const answer = await call(api('gallery', 'boat', 'publish'));
      assert.equal(answer.status, 409, answer.text);
      assert.equal(answer.body.refused, 'kind-check');
      assert.match(answer.body.error, /content\/gallery\/boat\/linked" is a link that leads outside the folder of the item/);
      rmSync(at('content/gallery/boat/linked'));
    }
  });

  /**
   * A draft is left out of the build of the checks, so only the build without "draft" sees these.
   *
   * @param {string} instance
   * @param {string} id
   * @param {RegExp} message
   */
  const refusedWithoutDraft = async (instance, id, message) => {
    const file = `content/${instance}/${id}/index.md`;
    const before = [read(file), git(repo, 'rev-parse', 'HEAD'), git(repo, 'status', '--porcelain', '--untracked-files=all')];
    const { checks, done } = await publish(instance, id);
    assert.equal(checks.status, 200, checks.text);
    assert.match(/** @type {any} */ (done).text, /"status":409,"refused":"build-errors"/);
    assert.match(/** @type {any} */ (done).text, message);
    assert.deepEqual([read(file), git(repo, 'rev-parse', 'HEAD'), git(repo, 'status', '--porcelain', '--untracked-files=all')], before);
  };

  it('refuses a draft whose field names a file that does not exist, or one outside the collection, and commits nothing', async () => {
    write('content/elsewhere.png', TINY_PNG);
    await create('gallery', 'Boat', { date: '2026-02-03', kind: 'oil' });
    for (const [value, message] of /** @type {[string, RegExp][]} */ ([
      ['missing.jpg', /picture: the file \\"missing\.jpg\\" does not exist/],
      ['../../elsewhere.png', /is outside the folder of the collection/],
    ])) {
      write('content/gallery/boat/index.md', item(['title: Boat', 'date: 2026-02-03', 'kind: oil', `picture: ${value}`, 'draft: true']));
      await refusedWithoutDraft('gallery', 'boat', message);
    }
  });

  it('refuses a draft with a missing picture in a markdown field', async () => {
    write('content/notes/n/index.md', item(['title: N', 'story: "![x](gone.png)"', 'cover: a.png', 'files: [a.zip]', 'draft: true']));
    write('content/notes/n/a.png', TINY_PNG);
    write('content/notes/n/a.zip');
    await refusedWithoutDraft('notes', 'n', /gone\.png/);
  });

  it('refuses a draft without the date of the feed', async () => {
    await create('news', 'Hello');
    write('content/news/hello/index.md', item(['title: Hello', 'draft: true'], 'Text.'));
    await refusedWithoutDraft('news', 'hello', /which dates it in the feed/);
  });
});
