/** The shared code for the items of a folder, with an owner that is not a collection. */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { convertItem, createItem, findItem, itemPublishChecks, listItems, locateItem } from '../../src/core/item-editor.js';
import { itemMediaLookup } from '../../src/core/item-media.js';
import { fileTypeOf, listItemFiles, readItems, sortItems } from '../../src/core/items.js';

/** @typedef {import('../../src/core/items.js').ItemFolder} ItemFolder */

/** @type {string} */
let base;
/** @type {string[]} */
let errors;
/** @type {string[]} */
let warnings;

const at = (/** @type {string} */ path) => join(base, ...path.split('/'));

/** @param {string} path @param {string[]} lines @param {string} [body] */
function write(path, lines, body = '') {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), ['---', ...lines, '---', body].join('\n'));
}

/** A junction needs no rights on Windows; elsewhere the type is ignored. @param {string} path @param {string} target */
const link = (path, target) => symlinkSync(at(target), at(path), 'junction');

/** @param {Partial<ItemFolder>} [more] @returns {ItemFolder} */
const shelf = (more = {}) => ({
  noun: 'shelf',
  id: 'tools',
  dir: at('content/tools'),
  specs: [
    { key: 'title', type: 'string', required: true },
    { key: 'in', type: 'string' },
    { key: 'rank', type: 'number' },
    { key: 'manual', type: 'file' },
  ],
  drafts: true,
  body: 'optional',
  url: (slug, values) => {
    const { in: parent } = values();
    return parent === undefined ? `/tools/${slug}/` : `/tools/${parent}/#${slug}`;
  },
  ...more,
});

const paths = () => ({ configDir: base, contentDir: at('content'), outDir: at('dist'), cacheDir: at('cache') });
const site = { lang: 'en', timezone: 'UTC', theme: null, baseUrl: 'https://example.org/sub' };
const mode = { drafts: false, now: new Date('2026-01-01T00:00:00Z'), dev: true, edit: true };

const buildContext = () => ({
  paths: paths(),
  site,
  mode,
  report: {
    error: (/** @type {string | undefined} */ file, /** @type {string} */ message) => errors.push(file === undefined ? message : `${file}: ${message}`),
    warning: (/** @type {string} */ file, /** @type {string} */ message) => warnings.push(`${file}: ${message}`),
  },
});

/** @returns {import('../../src/plugins/api.js').EditorContext} */
const editorContext = () => ({ paths: paths(), site, mode, instance: { plugin: 'shelves', id: 'tools', options: {} } });

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'coffer-items-')));
  errors = [];
  warnings = [];
  write('content/tools/plane.md', ['title: Plane'], 'Flat.');
  write('content/tools/iron/index.md', ['title: Iron', 'in: plane', 'rank: 1'], 'Sharp.');
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

describe('the items of a folder', () => {
  it('are read with the address that the owner gives them', () => {
    const items = readItems(buildContext(), shelf());
    assert.deepEqual(items.map(({ slug, kind, url, published }) => ({ slug, kind, url, published })), [
      { slug: 'iron', kind: 'folder', url: '/tools/plane/#iron', published: true },
      { slug: 'plane', kind: 'file', url: '/tools/plane/', published: true },
    ]);
    assert.deepEqual(errors, []);
  });

  it('have an index.md of the folder among them, unless the owner ignores it', () => {
    write('content/tools/index.md', ['title: Introduction']);
    const slugs = (/** @type {ItemFolder} */ folder) => listItemFiles(folder, assert.fail).map(({ slug }) => slug);
    assert.deepEqual(slugs(shelf()), ['index', 'iron', 'plane']);
    assert.deepEqual(slugs(shelf({ ignore: ['index.md'] })), ['iron', 'plane']);
  });

  it('are checked with messages that have the word of the owner', () => {
    write('outside/index.md', ['title: Outside']);
    writeFileSync(at('content/manual.pdf'), 'x');
    link('content/tools/away', 'outside');
    write('content/tools/iron.md', ['title: Second iron']);
    write('content/tools/saw.md', ['title: Saw', 'manual: ../manual.pdf', 'colour: red']);
    readItems(buildContext(), shelf());
    assert.deepEqual(errors, [
      'content/tools/away: is a link that leads outside the folder of the shelf, or to nothing',
      'content/tools/iron.md: slug: "iron" is already used by content/tools/iron/index.md; slugs must be unique within a shelf',
      'content/tools/saw.md: manual: the file "../manual.pdf" is outside the folder of the shelf, or a link in its path leads elsewhere',
    ]);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /^content\/tools\/saw\.md: .*colour/);
  });

  it('are none in a folder that cannot be used, and the message names the owner', () => {
    assert.deepEqual(readItems(buildContext(), shelf({ dir: at('content/none') })), []);
    mkdirSync(at('elsewhere'));
    link('content/linked', 'elsewhere');
    assert.deepEqual(readItems(buildContext(), shelf({ dir: at('content/linked') })), []);
    assert.deepEqual(errors, [
      'content/none: shelf "tools": the folder does not exist',
      'content/linked: shelf "tools": a link leads the folder outside contentDir',
    ]);
  });

  it('are checked by the rule of the owner too', () => {
    readItems(buildContext(), shelf({ problemsOf: ({ values, body }) => (body.trim() === 'Flat.' ? [`${values.title} is flat`] : []) }));
    assert.deepEqual(errors, ['content/tools/plane.md: Plane is flat']);
  });

  it('are sorted by a field, then by slug, those without a value last', () => {
    const items = [{ slug: 'c', values: {} }, { slug: 'b', values: { rank: 2 } }, { slug: 'a', values: { rank: 2 } }, { slug: 'd', values: { rank: 1 } }];
    const slugs = (/** @type {'asc' | 'desc'} */ order) => sortItems(items, { by: 'rank', order }, shelf().specs, site).map(({ slug }) => slug);
    assert.deepEqual(slugs('asc'), ['d', 'a', 'b', 'c']);
    assert.deepEqual(slugs('desc'), ['a', 'b', 'd', 'c']);
  });

  it('have fields that name files, also in a list', () => {
    assert.equal(fileTypeOf({ key: 'a', type: 'image' }), 'image');
    assert.equal(fileTypeOf({ key: 'a', type: 'list', of: 'file' }), 'file');
    assert.equal(fileTypeOf({ key: 'a', type: 'list' }), undefined);
  });
});

describe('the media lookup of an item', () => {
  it('refuses a file outside the folder, with the word of the owner', () => {
    writeFileSync(at('content/other.png'), 'x');
    writeFileSync(at('content/tools/own.png'), 'x');
    const contentLookup = (/** @type {string} */ file) => ({ shown: 'shown', locate: (/** @type {string} */ address) => ({ file: join(dirname(file), address) }) });
    const { locate } = itemMediaLookup({ paths: paths(), media: { contentLookup } }, shelf(), at('content/tools/plane.md'));
    assert.deepEqual(locate('own.png', 'image'), { file: at('content/tools/own.png') });
    assert.deepEqual(locate('../other.png', 'image'), {
      error: '"../other.png" (content/other.png) is outside the folder of the shelf, or a link in its path leads elsewhere',
    });
  });
});

describe('the editor of the items of a folder', () => {
  it('lists the items in the order and with the titles that the owner gives', () => {
    write('content/tools/broken.md', ['rank: 1']);
    const entries = listItems(editorContext(), shelf(), (items) =>
      sortItems(items, { by: 'title', order: 'desc' }, shelf().specs, site).map((item) => (item.values.in === undefined ? item : { ...item, title: `Plane / ${item.title}` })),
    );
    assert.deepEqual(entries.map(({ id, title }) => ({ id, title })), [
      { id: 'plane', title: 'Plane' },
      { id: 'iron', title: 'Plane / Iron' },
      { id: 'broken', title: undefined },
    ]);
    assert.ok(entries[2].error);
  });

  it('names the owner in its messages', () => {
    const missing = shelf({ dir: at('content/none') });
    assert.deepEqual(listItems(editorContext(), missing, (items) => items), [{ id: '', file: 'content/none', error: 'shelf "tools": the folder does not exist' }]);
    assert.throws(() => findItem(editorContext(), missing, 'plane'), { name: 'NotFoundError', message: 'shelf "tools": the folder does not exist' });
    assert.throws(() => findItem(editorContext(), shelf(), 'saw'), { name: 'NotFoundError', message: 'Item "saw" not found in shelf "tools".' });

    write('outside/index.md', ['title: Outside']);
    link('content/tools/away', 'outside');
    assert.throws(() => findItem(editorContext(), shelf(), 'away'), {
      name: 'UnsafePathError',
      message: 'content/tools/away is a link that leads outside the folder of the shelf, or to nothing',
    });
    link('content/linked', 'outside');
    assert.throws(() => createItem(editorContext(), shelf({ dir: at('content/linked') }), { title: 'Saw', values: {} }), {
      name: 'EditorInputError',
      message: 'shelf "tools": a link leads the folder outside contentDir',
    });
  });

  it('locates an item with its address, surface and checks', () => {
    const document = locateItem(editorContext(), shelf({ body: 'none', problemsOf: ({ body }) => (body.trim() === '' ? [] : ['has a text']) }), 'iron', 'shelf-item');
    assert.equal(document.pageUrl, '/sub/tools/plane/#iron');
    assert.equal(document.surface, 'shelf-item');
    assert.equal(document.body, 'none');
    assert.equal(document.mediaDir, at('content/tools/iron'));
    assert.deepEqual(document.check?.('---\ntitle: Iron\n---\nText'), ['has a text']);
  });

  it('creates an item with the extra keys, and refuses a slug that the owner refuses', () => {
    const options = { extra: { draft: true }, slugProblem: (/** @type {string} */ slug) => (slug === 'basket' ? 'taken' : undefined) };
    assert.deepEqual(createItem(editorContext(), shelf(), { title: 'Saw', values: { rank: 3, in: 'plane' } }, options), { id: 'saw' });
    assert.equal(readFileSync(at('content/tools/saw/index.md'), 'utf8'), '---\ntitle: Saw\nin: plane\nrank: 3\ndraft: true\n---\n');
    assert.throws(() => createItem(editorContext(), shelf(), { title: 'Basket', values: {} }, options), { name: 'EditorInputError', message: 'taken' });
    assert.ok(!existsSync(at('content/tools/basket')));
    assert.throws(() => createItem(editorContext(), shelf(), { title: 'Plane', values: {} }, options), { name: 'EditorInputError', status: 409 });
  });

  it('converts an item, and checks its links before Publish', () => {
    assert.deepEqual(convertItem(editorContext(), shelf(), 'plane'), { id: 'plane' });
    assert.ok(existsSync(at('content/tools/plane/index.md')));
    assert.deepEqual(itemPublishChecks(editorContext(), shelf(), 'plane'), [{ title: 'Plane', draft: false }]);
    mkdirSync(at('outside'));
    link('content/tools/plane/away', 'outside');
    assert.match(itemPublishChecks(editorContext(), shelf(), 'plane')[0].refuse ?? '', /^"content\/tools\/plane\/away" is a link that leads outside/);
  });
});
