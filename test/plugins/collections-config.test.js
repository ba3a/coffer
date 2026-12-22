/** The configuration of the built-in plugin `collections` (specs/plugins.md, sections 4 and 10.2). */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';

import { buildSites } from '../../src/build.js';
import { ConfigError, loadConfig, normalizeConfig } from '../../src/config.js';
import { SURFACES } from '../../src/core/surfaces.js';
import collections from '../../src/plugins/collections/index.js';

const BASE = { id: 'main', baseUrl: 'https://example.org', title: 'Main' };
const TITLE = { key: 'title', type: 'string' };
const DATE = { key: 'date', type: 'date' };
const ENTRY = { id: 'gallery', dir: 'content/gallery', item: { fields: [TITLE] } };
const NAMED = ' (collection "gallery")';

/** @type {string[]} */
const directories = [];
after(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
});

const temporary = () => {
  const directory = mkdtempSync(join(tmpdir(), 'coffer-collections-'));
  directories.push(directory);
  return directory;
};

/** @param {Record<string, unknown>} site @param {string} [dir] Folder of the configuration. */
const load = (site, dir = '.') =>
  /** @type {any} */ (normalizeConfig({ sites: [{ ...BASE, ...site }] }, { file: resolve(dir, 'coffer.yaml') }).sites[0]);

/** @param {Record<string, unknown>} site @param {string} [dir] */
const errorsOf = (site, dir) => {
  try {
    load(site, dir);
  } catch (error) {
    assert.ok(error instanceof ConfigError, String(error));
    return error.errors.map((line) => line.replace('coffer.yaml: sites[0].', ''));
  }
  assert.fail('expected a ConfigError');
};

/** @param {Record<string, unknown>} changes @returns {any} The options of the one collection. */
const optionsOf = (changes) => load({ collections: [{ ...ENTRY, ...changes }] }).instances.find((/** @type {any} */ i) => i.plugin === 'collections').options;

/** The one problem of an entry, without the path of the entry and the name of the collection. @param {Record<string, unknown>} changes */
const problemsOf = (changes) =>
  errorsOf({ collections: [{ ...ENTRY, ...changes }] }).map((line) => {
    assert.ok(line.startsWith('collections[0].') && line.endsWith(NAMED), line);
    return line.slice('collections[0].'.length, -NAMED.length);
  });

describe('the collections plugin', () => {
  it('has many instances and the surface collection-item, with the options of post-body', () => {
    assert.equal(collections.instances, 'many');
    assert.equal(collections.shortForm, false);
    assert.deepEqual(collections.keys, ['collections']);
    assert.deepEqual(Object.keys(collections.surfaces), ['collection-item']);
    assert.deepEqual(/** @type {any} */ (SURFACES)['collection-item'], SURFACES['post-body']);
  });

  it('gives each key its default', () => {
    assert.deepEqual(optionsOf({}), {
      id: 'gallery',
      dir: resolve('content/gallery'),
      prefix: 'gallery',
      title: 'gallery',
      item: { fields: [TITLE], body: 'optional' },
      sort: { by: 'title', order: 'asc' },
      index: { pageSize: null },
      feed: false,
      search: false,
      nav: false,
      drafts: true,
    });
  });

  it('takes {contentDir}/{id} as dir when none is written', () => {
    const entry = { id: 'gallery', item: ENTRY.item };
    const dirOf = (/** @type {any} */ site) => site.instances.find((/** @type {any} */ i) => i.plugin === 'collections').options.dir;
    for (const dir of [undefined, null]) assert.equal(dirOf(load({ collections: [{ ...entry, dir }] })), resolve('content/gallery'));
    assert.equal(dirOf(load({ contentDir: 'pages/text', collections: [entry] })), resolve('pages/text/gallery'));
    // The configuration in a subfolder, with the content below it or beside it.
    assert.equal(dirOf(load({ collections: [entry] }, 'site')), resolve('site/content/gallery'));
    assert.equal(dirOf(load({ contentDir: '../posts', collections: [entry] }, 'site')), resolve('posts/gallery'));
    // A written value stays relative to the configuration file.
    assert.equal(dirOf(load({ contentDir: '../posts', collections: [{ ...entry, dir: '../posts/art' }] }, 'site')), resolve('posts/art'));
  });

  it('names the resolved folder when it is not inside contentDir', () => {
    assert.deepEqual(errorsOf({ contentDir: '../posts', collections: [{ ...ENTRY, dir: 'x/../gallery' }] }, 'site'), [
      'collections[0].dir: must be a folder inside contentDir, which "gallery" is not' + NAMED,
    ]);
  });

  it('keeps every key that is written', () => {
    const written = {
      prefix: 'photos/all',
      title: 'Photographs',
      item: { fields: [TITLE, DATE, { key: 'place', type: 'string' }, { key: 'picture', type: 'image', required: true }], body: 'none' },
      sort: { by: 'date', order: 'desc' },
      index: { pageSize: 24 },
      feed: true,
      search: true,
      nav: true,
      drafts: false,
    };
    assert.deepEqual(optionsOf(written), { id: 'gallery', dir: resolve('content/gallery'), ...written });
  });

  it('fills the other half of a sort', () => {
    assert.deepEqual(optionsOf({ sort: { order: 'desc' } }).sort, { by: 'title', order: 'desc' });
    assert.deepEqual(optionsOf({ item: { fields: [TITLE, DATE] }, sort: { by: 'date' } }).sort, { by: 'date', order: 'asc' });
  });

  it('sorts by a string, date, datetime or number', () => {
    for (const type of ['string', 'date', 'datetime', 'number']) {
      assert.equal(optionsOf({ item: { fields: [TITLE, { key: 'rank', type }] }, sort: { by: 'rank' } }).sort.by, 'rank');
    }
    for (const type of ['text', 'markdown', 'boolean', 'url', 'image', 'file', 'list']) {
      assert.deepEqual(problemsOf({ item: { fields: [TITLE, { key: 'rank', type }] }, sort: { by: 'rank' } }), [
        'sort.by: must name a field of type string, date, datetime or number; "rank" is of type ' + type,
      ]);
    }
  });

  it('takes a feed with a datetime sort', () => {
    assert.equal(optionsOf({ item: { fields: [TITLE, { key: 'at', type: 'datetime' }] }, sort: { by: 'at' }, feed: true }).feed, true);
  });
});

describe('a wrong collection', () => {
  const allowed = 'id, dir, prefix, title, item, sort, index, feed, search, nav, drafts';
  /** @type {[string, Record<string, unknown>, string][]} */
  const cases = [
    ['an unknown key', { colour: 'red' }, 'colour: unknown key (expected one of: ' + allowed + ')'],
    ['an unknown key that looks like a path', { 'urls.cv': 'x' }, 'urls.cv: unknown key (expected one of: ' + allowed + ')'],
    ['dir that is no string', { dir: 7 }, 'dir: must be a non-empty string'],
    ['dir outside contentDir', { dir: 'elsewhere' }, 'dir: must be a folder inside contentDir, which "elsewhere" is not'],
    ['dir that is contentDir', { dir: 'content' }, 'dir: must be a folder inside contentDir, which "content" is not'],
    ['prefix that is no string', { prefix: 7 }, 'prefix: must be a string'],
    ['an empty prefix', { prefix: '' }, 'prefix: must not be empty'],
    ['a prefix with a slash at the end', { prefix: 'a/' }, 'prefix: must not start or end with a slash'],
    ['title that is no string', { title: 7 }, 'title: must be a non-empty string'],
    ['no item', { item: undefined }, 'item: is required'],
    ['item that is no mapping', { item: [] }, 'item: must be a mapping'],
    ['an unknown key of item', { item: { fields: [TITLE], text: 1 } }, 'item.text: unknown key (expected one of: fields, body)'],
    ['no fields', { item: {} }, 'item.fields: is required'],
    ['fields that are no list', { item: { fields: {} } }, 'item.fields: must be a list'],
    ['a field that is no mapping', { item: { fields: [TITLE, 'x'] } }, 'item.fields[1]: the field must be an object'],
    ['a wrong field', { item: { fields: [TITLE, { key: 'a', type: 'colour' }] } }, 'item.fields[1].type: "type" of "a" must be one of string, text, markdown, date, datetime, number, boolean, url, image, file, enum, list'],
    ['a field listed twice', { item: { fields: [TITLE, TITLE] } }, 'item.fields[1].key: the field "title" is listed twice'],
    ['the key more', { item: { fields: [TITLE, { key: 'more', type: 'string' }] } }, 'item.fields[1].key: "more" is taken by the editor'],
    ['no title field', { item: { fields: [DATE] } }, 'item.fields: must have the field "title" of type string'],
    ['title of another type', { item: { fields: [{ key: 'title', type: 'text' }] } }, 'item.fields[0].type: the field "title" must be of type string'],
    ['date of another type', { item: { fields: [TITLE, { key: 'date', type: 'string' }] } }, 'item.fields[1].type: the field "date" must be of type date or datetime'],
    ['draft of another type', { item: { fields: [TITLE, { key: 'draft', type: 'string' }] } }, 'item.fields[1].type: the field "draft" must be of type boolean'],
    ['slug of another type', { item: { fields: [TITLE, { key: 'slug', type: 'number' }] } }, 'item.fields[1].type: the field "slug" must be of type string'],
    ['a wrong body', { item: { fields: [TITLE], body: 'some' } }, 'item.body: must be one of: required, optional, none'],
    ['sort that is no mapping', { sort: 'title' }, 'sort: must be a mapping'],
    ['an unknown key of sort', { sort: { at: 1 } }, 'sort.at: unknown key (expected one of: by, order)'],
    ['a wrong order', { sort: { order: 'up' } }, 'sort.order: must be one of: asc, desc'],
    ['a sort by no field', { sort: { by: 'date' } }, 'sort.by: "date" is not a field of "item.fields"'],
    ['index that is no mapping', { index: 'full' }, 'index: must be a mapping'],
    ['an unknown key of index', { index: { type: 'full' } }, 'index.type: unknown key (expected one of: pageSize)'],
    ['a page size of zero', { index: { pageSize: 0 } }, 'index.pageSize: must be a positive whole number'],
    ['a page size that is no whole number', { index: { pageSize: 1.5 } }, 'index.pageSize: must be a positive whole number'],
    ['a feed without a date sort', { feed: true }, 'feed: needs a "sort.by" field of type date or datetime'],
    ['feed that is no switch', { feed: 'yes' }, 'feed: must be true or false'],
    ['search that is no switch', { search: 1 }, 'search: must be true or false'],
    ['nav that is no switch', { nav: 'no' }, 'nav: must be true or false'],
    ['drafts that is no switch', { drafts: 'no' }, 'drafts: must be true or false'],
  ];
  for (const [name, changes, problem] of cases) {
    it('refuses ' + name, () => assert.deepEqual(problemsOf(changes), [problem]));
  }

  it('refuses an id that makes no prefix', () => {
    assert.deepEqual(errorsOf({ collections: [{ ...ENTRY, id: '_a' }] }), [
      'collections[0].id: must be made of letters, digits, ".", "_" and "-"',
      'collections[0].prefix: must be made of letters, digits, ".", "_" and "-", separated by single slashes (collection "_a")',
    ]);
  });

  it('needs an id and a list', () => {
    const { id, ...rest } = ENTRY;
    assert.ok(errorsOf({ collections: [rest] }).includes('collections[0].id: is required'));
    assert.deepEqual(errorsOf({ collections: ENTRY }), ['collections: must be a list']);
  });

  it('refuses the prefix of another collection, whatever the letter case', () => {
    assert.deepEqual(errorsOf({ collections: [ENTRY, { ...ENTRY, id: 'other', prefix: 'Gallery' }] }), [
      'collections[1].prefix: duplicates sites[0].collections[0].prefix (collection "other")',
    ]);
  });
});

describe('the folder of a collection, links followed', () => {
  // A junction needs no rights on Windows; elsewhere the type is ignored.
  const link = (/** @type {string} */ target, /** @type {string} */ path) => symlinkSync(target, path, 'junction');
  const site = () => {
    const root = temporary();
    mkdirSync(join(root, 'content'));
    mkdirSync(join(root, 'outside'));
    return root;
  };
  const refused = (dir = 'content/gallery') => [`collections[0].dir: must be a folder inside contentDir, but a link in "${dir}" leads elsewhere${NAMED}`];

  it('refuses a link that leads outside contentDir, also above a folder that is not there', () => {
    const root = site();
    link(join(root, 'outside'), join(root, 'content', 'gallery'));
    assert.deepEqual(errorsOf({ collections: [ENTRY] }, root), refused());
    assert.deepEqual(errorsOf({ collections: [{ id: 'gallery', item: ENTRY.item }] }, root), refused());
    assert.deepEqual(errorsOf({ collections: [{ ...ENTRY, dir: 'content/gallery/new' }] }, root), refused('content/gallery/new'));
  });

  it('refuses a link to nothing', () => {
    const root = site();
    mkdirSync(join(root, 'gone'));
    link(join(root, 'gone'), join(root, 'content', 'gallery'));
    rmSync(join(root, 'gone'), { recursive: true });
    assert.deepEqual(errorsOf({ collections: [ENTRY] }, root), refused());
  });

  it('takes a link that stays inside, and a contentDir that is a link', () => {
    const root = site();
    mkdirSync(join(root, 'content', 'pictures'));
    link(join(root, 'content', 'pictures'), join(root, 'content', 'gallery'));
    assert.ok(load({ collections: [ENTRY] }, root));
    link(join(root, 'content'), join(root, 'alias'));
    assert.ok(load({ contentDir: 'alias', collections: [{ ...ENTRY, dir: 'alias/pictures' }] }, root));
  });
});

describe('a configured collection', () => {
  /** @param {string[]} lines More lines of the site. */
  const project = (lines) => {
    const root = temporary();
    mkdirSync(join(root, 'content', 'gallery'), { recursive: true });
    writeFileSync(
      join(root, 'coffer.yaml'),
      ['sites:', '  - id: main', '    baseUrl: https://example.org', '    title: Main', ...lines.map((line) => '    ' + line), ''].join('\n'),
    );
    return root;
  };
  const gallery = 'collections: [{ id: gallery, dir: content/gallery, item: { fields: [{ key: title, type: string }] } }]';
  /** @param {string} root */
  const build = (root) => buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), { out: join(root, 'out'), cacheDir: temporary() });

  it('fails the build until collections are built', async () => {
    await assert.rejects(build(project([gallery])), {
      message: /content\/gallery collection "gallery": this version of coffer does not build collections yet; remove it from "collections", or add "collections" to "disable"/,
    });
  });

  it('needs no dir with the default settings', async () => {
    const root = project(['collections: [{ id: gallery, item: { fields: [{ key: title, type: string }] } }]']);
    // The configuration is valid; only the build of collections is missing.
    await assert.rejects(build(root), { message: /content\/gallery collection "gallery": this version of coffer does not build/ });
  });

  it('does not stop a build when the plugin is disabled, or the list is empty', async () => {
    for (const lines of [[gallery, 'disable: [collections]'], ['collections: []']]) {
      const root = project(lines);
      await build(root);
      assert.ok(existsSync(join(root, 'out')));
    }
  });
});
