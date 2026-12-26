/** The editor kind `item` of the catalogs (specs/catalogs.md, section 11). */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { loadConfig } from '../../src/config.js';
import { createEditorHandler } from '../../src/editor/routes.js';
import { ITEM_FIELDS } from '../../src/plugins/catalogs/items.js';
import { listen } from '../helpers/listen.js';
import { FakeDocument } from '../helpers/dom.js';

const CONFIG = `sites:
  - id: main
    baseUrl: https://example.org/sub
    title: Main
    timezone: UTC
    typography: { enabled: false }
    catalogs:
      - id: shop
        prefix: finishes
        currency: EUR
        fields:
          - { key: storage, type: text, name: Storage }
        contacts: { telegram: lathe_example }
        basket: { send: [telegram] }
      - id: works
        currency: EUR
        entryPages: false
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

/** @param {string} path @param {string} content */
function write(path, content) {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), content);
}

/** @param {...string} fields */
const item = (...fields) => ['---', ...fields, '---', '', 'Text.', ''].join('\n');

const git = (/** @type {string} */ cwd, /** @type {string[]} */ ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const load = (/** @type {string} */ yaml) => {
  write('coffer.yaml', yaml);
  const config = loadConfig({ configPath: at('coffer.yaml') });
  editor = createEditorHandler({ token: 'secret', site: config.sites[0], root: repo, config: () => config });
};

beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), 'coffer-catalogs-editor-'));
  repo = join(base, 'work');
  write('content/shop/index.md', item('title: The shop'));
  write('content/shop/kits.md', item('title: Kits', 'order: 2'));
  write('content/shop/oils.md', item('title: Oils', 'order: 1', 'tags: [sharp things]'));
  write('content/shop/oil.md', item('title: Table oil', 'in: oils', 'price: 12.5'));
  write('content/shop/wax.md', item('title: Wax', 'in: oils', 'price: 5'));
  write('content/shop/dye.md', item('title: Dye', 'in: oils', 'price: 2', 'draft: true'));
  write('content/shop/cake.md', item('title: Cake', 'in: oils', 'rate: 8', 'unit: kg', 'min: 1'));
  write('content/shop/set/index.md', item('title: Beeswax kit', 'in: kits', 'price: 14', 'components: [oil, wax] # both', '# Why', 'owner: me'));
  write('content/works/boxes.md', item('title: Boxes'));
  write('content/works/walnut.md', item('title: Walnut box', 'in: boxes'));
  load(CONFIG);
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

/** @param {string} title @param {Record<string, unknown>} [values] @param {string} [instance] */
const create = (title, values = {}, instance = 'shop') => send('api/documents', { plugin: 'catalogs', kind: 'item', instance, title, values });

/** @param {string} id @param {string} [rest] @param {string} [instance] */
const api = (id, rest = 'document', instance = 'shop') => `api/catalogs/${instance}/item/${id}/${rest}`;

/** @param {string} id @param {string} [instance] */
const page = async (id, instance = 'shop') => {
  const { status, text } = await call(`catalogs/${instance}/item/${id}`);
  assert.equal(status, 200, text);
  return new FakeDocument(text.slice(text.indexOf('<section id="front-matter"'), text.indexOf('<div id="conflict"')));
};

/**
 * Changes controls of the form as the page does.
 *
 * @param {string} id
 * @param {Record<string, unknown>} change
 * @param {{ text?: string, instance?: string }} [options] `text` is that of the editor, else that of the file.
 */
async function edit(id, change, { text, instance = 'shop' } = {}) {
  const fields = (await page(id, instance)).querySelector('[data-fields]')?.dataset.fields;
  const before = text ?? (await call(api(id, 'document', instance))).body.text;
  const shown = await send(api(id, 'front-matter', instance), { text: before, fields });
  assert.equal(shown.status, 200, shown.text);
  const merged = await send(api(id, 'front-matter', instance), { text: before, fields, form: { ...shown.body.form, ...change }, more: shown.body.more });
  assert.equal(merged.status, 200, merged.text);
  return merged.body;
}

/** The problems of a text, by its front matter. @param {string} id @param {string[]} lines @param {string} [instance] */
const problems = async (id, lines, instance) => (await edit(id, {}, { text: item(...lines), ...(instance && { instance }) })).problems;

describe('the list of the catalogs', () => {
  it('has a group for each catalog, with every entry after its card, and no introduction', async () => {
    write('content/shop/broken.md', item('title: ['));
    write('content/shop/lost.md', item('title: Lost', 'in: gone', 'price: 1'));
    const { groups } = (await call('api/documents')).body;
    /** @param {string} instance */
    const entries = (instance) => groups.find((/** @type {any} */ group) => group.instance === instance).entries;
    assert.deepEqual(
      entries('shop').map((/** @type {any} */ entry) => [entry.id, entry.title, entry.badge]),
      [
        ['oils', 'Oils', null],
        ['cake', 'Oils / Cake', null],
        ['dye', 'Oils / Dye', 'Draft'],
        ['oil', 'Oils / Table oil', null],
        ['wax', 'Oils / Wax', null],
        ['kits', 'Kits', null],
        ['set', 'Kits / Beeswax kit', null],
        ['lost', 'gone / Lost', null],
        ['broken', undefined, undefined],
      ],
    );
    assert.match(entries('shop').at(-1).error, /YAML|front matter/);
    assert.deepEqual(entries('works').map((/** @type {any} */ entry) => entry.title), ['Boxes', 'Boxes / Walnut box']);
    assert.ok((await call('')).text.includes('<summary>New item</summary>'));
  });
});

describe('creating an item', () => {
  it('writes "in" with a card and none without one, as a draft', async () => {
    const entry = await create('Beeswax', { in: 'oils' });
    assert.equal(entry.status, 201, entry.text);
    assert.equal(read('content/shop/beeswax/index.md'), '---\ntitle: Beeswax\nin: oils\ndraft: true\n---\n');
    assert.equal((await create('Brushes', { in: '' })).status, 201);
    assert.equal(read('content/shop/brushes/index.md'), '---\ntitle: Brushes\ndraft: true\n---\n');
    assert.equal((await create('Rags', { in: 'oil' })).status, 400);
    assert.ok(!existsSync(at('content/shop/rags')));
  });

  it('asks for no card in an empty catalog', async () => {
    rmSync(at('content/works'), { recursive: true });
    assert.equal((await create('Bowls', {}, 'works')).status, 201);
    assert.equal(read('content/works/bowls/index.md'), '---\ntitle: Bowls\ndraft: true\n---\n');
  });

  it('refuses an existing slug and one that the build refuses, and overwrites nothing', async () => {
    const before = readdirSync(at('content/shop'));
    const oil = read('content/shop/oil.md');
    const taken = await create('Oil');
    assert.equal(taken.status, 409);
    assert.equal(taken.body.error, 'an item with the slug "oil" already exists in "shop"');
    const basket = await create('Basket');
    assert.equal(basket.status, 400);
    assert.equal(basket.body.error, '"basket" is the address of the basket; use another title');
    assert.equal(read('content/shop/oil.md'), oil);
    assert.deepEqual(readdirSync(at('content/shop')), before);
    assert.equal((await create('Basket', {}, 'works')).status, 201);
    assert.match((await create('Main', { in: 'boxes' }, 'works')).body.error, /is an id that every page has/);
    editor.close();
    load(CONFIG.replace('prefix: finishes', 'prefix: ""'));
    assert.match((await create('Assets')).body.error, /is a name that coffer writes itself/);
  });
});

describe('a new item', () => {
  it('can have the title "Index" beside an introduction, and is opened, but not made twice', async () => {
    const introduction = read('content/shop/index.md');
    const made = await create('Index', { in: 'oils' });
    assert.equal(made.status, 201, made.text);
    assert.equal(read('content/shop/index.md'), introduction);
    assert.equal((await call(api('index'))).body.text, '---\ntitle: Index\nin: oils\ndraft: true\n---\n');
    assert.equal((await create('Index')).status, 409);
  });

  it('has a warning, and no error, while it has no price in a catalog with a basket', async () => {
    assert.equal((await create('Beeswax')).status, 201);
    const { text } = (await call(api('beeswax'))).body;
    assert.deepEqual((await edit('beeswax', {})).problems, [{ field: null, kind: 'warning', message: 'the item has no price; write one, or "ask: true", before you publish it' }]);
    assert.deepEqual((await edit('beeswax', {}, { text: text.replace('draft: true\n', '') })).problems, [{ field: null, message: 'the item has no price; write one, or "ask: true"' }]);
  });
});

describe('the form of an item', () => {
  it('has a control for every key and every configured field, the rarer ones under More fields', async () => {
    const form = await page('oil');
    const keys = form.querySelectorAll('[data-field]').map(({ dataset }) => dataset.field);
    assert.deepEqual([...keys].sort(), [...ITEM_FIELDS.map(({ key }) => key), 'storage'].sort());
    const folded = form.querySelector('[data-fm-extra]')?.querySelectorAll('[data-field]').map(({ dataset }) => dataset.field) ?? [];
    for (const key of ['order', 'rate', 'order_by', 'notice']) assert.ok(folded.includes(key), key);
    for (const key of ['title', 'in', 'price', 'sizes', 'extras', 'components', 'optional', 'storage']) assert.ok(!folded.includes(key), key);
    const control = (/** @type {string} */ key) => form.querySelector(`[data-field="${key}"]`);
    assert.deepEqual(control('in')?.querySelectorAll('option').map(({ value }) => value), ['', 'oils', 'kits']);
    assert.equal(control('sizes')?.localName, 'textarea');
    assert.equal(control('order_by')?.getAttribute('type'), 'date');
    assert.equal(control('date')?.getAttribute('type'), 'datetime-local');
    const { components, tags } = Object.fromEntries(['components', 'tags'].map((key) => [key, control(key)?.parentNode?.dataset ?? {}]));
    assert.equal(components.repeat, '');
    assert.equal(tags.repeat, undefined);
    // A kit holds neither itself, nor another kit, nor an item without a fixed price.
    assert.deepEqual(JSON.parse(components.suggestions), [
      { value: 'dye', label: 'Dye' },
      { value: 'wax', label: 'Wax' },
    ]);
    assert.deepEqual(JSON.parse(tags.suggestions), [{ value: 'sharp things' }]);
  });

  it('offers an item no card that is itself', async () => {
    const own = (await page('oils')).querySelector('[data-field="in"]');
    assert.deepEqual(own?.querySelectorAll('option').map(({ value }) => value), ['', 'kits']);
    assert.equal((await page('boxes', 'works')).querySelector('[data-field="in"]')?.localName, 'input');
  });

  it('changes prices, extras, components and the card, and no other line', async () => {
    const text = read('content/shop/set/index.md');
    const changed = await edit('set', { price: '20.5', components: 'oil, oil, wax', optional: 'wax: 3\noil:', extras: 'Lid: 3\nEngraving:', in: 'oils' });
    assert.deepEqual(changed.problems, [{ field: 'more', message: 'owner: unknown front-matter key; it is ignored', kind: 'warning' }]);
    const expected = text
      .replace('in: kits', 'in: oils')
      .replace('price: 14', 'price: 20.5')
      .replace('components: [oil, wax] # both', 'components: [oil, oil, wax]');
    assert.equal(changed.text, expected.replace('owner: me\n', 'owner: me\nextras: { Lid: 3, Engraving: }\noptional: { wax: 3, oil: }\n'));
    assert.equal((await edit('set', {})).text, text);

    const sized = await edit('oil', { price: '', sizes: 'Small: 12\nLarge: 20' });
    assert.equal(sized.text, read('content/shop/oil.md').replace('price: 12.5\n', 'sizes: { Small: 12, Large: 20 }\n'));
    assert.deepEqual(sized.problems, []);
    assert.equal((await edit('oil', { in: '' })).text, read('content/shop/oil.md').replace('in: oils\n', ''));
  });

  it('writes a box that is on without its key only when it is off', async () => {
    const off = await edit('oil', { listed: false, available: false });
    assert.match(off.text, /price: 12\.5\nlisted: false\navailable: false\n---/);
    assert.equal((await edit('oil', { listed: true, available: true })).text, read('content/shop/oil.md'));
  });
});

describe('the problems beside the form', () => {
  const warning = (/** @type {string | null} */ field, /** @type {string} */ message) => ({ field, message, kind: 'warning' });

  it('shows the warning of an incomplete price at its key, and no error', async () => {
    assert.deepEqual(await problems('oil', ['title: Table oil', 'in: oils', 'unit: kg']), [warning('unit', 'unit: has no effect without "rate"; the price is hidden')]);
  });

  it('shows the other warnings of one file', async () => {
    const set = ['title: Set', 'in: kits', 'components: [oil, wax]'];
    assert.deepEqual(await problems('set', [...set, 'price: 30']), [warning(null, 'the kit costs €30, and its components €17.50: there is no saving')]);
    assert.deepEqual(await problems('oil', ['title: Oil', 'price: 1', 'optional: { wax: 1 }', 'colour: red']), [
      warning('more', 'colour: unknown front-matter key; it is ignored'),
      warning('optional', 'optional: has no effect without "components"'),
    ]);
  });

  it('shows each error at its field', async () => {
    write('content/shop/beside.md', item('title: Beside', 'price: 1'));
    for (const [lines, field, message] of /** @type {[string[], string | null, string][]} */ ([
      [['in: gone', 'price: 1'], 'in', 'in: no card "gone" in the catalog "shop"'],
      [['in: wax', 'price: 1'], 'in', 'in: "wax" is an entry itself; name a card'],
      [['price: -1'], 'price', 'price: must not be negative'],
      [['price: 1.234'], 'price', 'price: has more than 2 decimals'],
      [['price: 5', 'up_to: 4'], 'up_to', 'up_to: must be more than "price"'],
      [['rate: 5', 'unit: kg'], 'min', 'min: is required with "rate"'],
      [['rate: 5', 'min: 1'], 'unit', 'unit: is required with "rate"'],
      [['price: 5', 'sizes: { Small: 3 }'], null, 'the price has two forms: price, sizes'],
      [[], null, 'the item has no price; write one, or "ask: true"'],
      [['price: 5', 'order_from: 2026-05-02', 'order_by: 2026-05-01'], 'order_by', 'order_by: must not be before "order_from"'],
      [['price: 5', 'notice: 1.5'], 'notice', 'notice: must be a whole number of days, not negative'],
      [['price: 5', 'components: [gone]'], 'components', 'components: no item "gone" in the catalog "shop"'],
      [['price: 5', 'components: [set]'], 'components', 'components: "set" is a kit itself'],
      [['price: 5', 'components: [cake]'], 'components', 'components: "cake" needs a fixed price'],
      [['price: 5', 'components: [dye]'], 'components', 'components: "dye" is a draft or scheduled, and the kit is published'],
      [['price: 5', 'components: [oil]', 'optional: { gone: 1 }'], 'optional', 'optional: no item "gone" in the catalog "shop"'],
      [['price: soon'], 'price', 'price: must be a number'],
      [['price: ['], 'more', ''],
    ])) {
      const found = await problems('beside', ['title: Beside', ...lines]);
      const errors = found.filter((/** @type {any} */ problem) => problem.kind === undefined);
      if (message === '') assert.equal(errors[0].field, field);
      else assert.deepEqual(errors, [{ field, message }], lines.join(', '));
    }
    assert.deepEqual(await problems('walnut', ['title: Walnut box', 'in: boxes', 'tags: [box]'], 'works'), [
      { field: 'tags', message: 'tags: the item has no page, because "entryPages" is false' },
    ]);
  });
});

describe('the files of an item', () => {
  it('previews an entry without a page on the page of its card', async () => {
    assert.equal((await call(api('oil'))).body.pageUrl, '/sub/finishes/oil/');
    assert.equal((await call(api('walnut', 'document', 'works'))).body.pageUrl, '/sub/works/boxes/#walnut');
  });

  it('does not open the introduction', async () => {
    assert.equal((await call(api('index'))).status, 404);
  });

  it('gives a flat item a folder', async () => {
    const text = read('content/shop/oil.md');
    const done = await send(api('oil', 'convert'), { baseVersion: (await call(api('oil'))).body.version });
    assert.equal(done.status, 200, done.text);
    assert.equal(read('content/shop/oil/index.md'), text);
    assert.ok(!existsSync(at('content/shop/oil.md')));
  });

  it('publishes the item only, also with an incomplete price', async () => {
    const remote = join(base, 'remote.git');
    git(base, 'init', '--bare', '-b', 'main', remote);
    git(repo, 'init', '-b', 'main');
    for (const [key, value] of [['core.autocrlf', 'false'], ['user.name', 't'], ['user.email', 't@example.com']]) git(repo, 'config', key, value);
    write('.gitignore', '.cache/\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-m', 'first');
    git(repo, 'remote', 'add', 'origin', remote);
    git(repo, 'push', '-u', 'origin', 'main');

    assert.equal((await create('Balm', { in: 'oils' })).status, 201);
    write('content/shop/balm/index.md', item('title: Balm', 'in: oils', 'unit: kg', 'draft: true'));
    write('content/shop/oils.md', item('title: Oils and waxes', 'order: 1'));
    const { version } = (await call(api('balm'))).body;
    const checks = await call(api('balm', 'publish'));
    assert.equal(checks.status, 200, checks.text);
    const done = await send(api('balm', 'publish'), { message: checks.body.message, removeDraft: checks.body.draft, baseVersion: version });
    assert.match(done.text, /"pushed":true/);
    assert.deepEqual(git(repo, 'show', '--name-only', '--format=', 'HEAD').trim().split('\n'), ['content/shop/balm/index.md']);
  });
});
