/** The media actions of a document of any kind (specs/plugins.md, section 11.2). */

import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadConfig } from '../src/config.js';
import { panelModel } from '../src/editor/assets/location-panel.js';
import { readFrontMatter } from '../src/core/front-matter.js';
import { createEditorHandler } from '../src/editor/routes.js';
import { versionOf } from '../src/editor/save.js';
import { findImageOverride, readImageOverrides } from '../src/images/policy.js';
import { NotFoundError, convertToFolder, definePlugin } from '../src/plugins/api.js';
import { geotaggedPhoto, solidImage } from './helpers/images.js';

const CONFIG = `sites:
  - id: pro
    baseUrl: https://pro.example
    typography: { enabled: false }
    timezone: UTC
    title: Pro
    contentDir: content
    location: { default: coarse }
    shelf:
      - { id: books }
`;

const TEXT = `---
title: Dune
picture: media/cover.jpg
pages:
  - media/map.jpg
note: "![n](media/note.jpg)"
---

![a](media/a.jpg)
`;

/** @type {string} */
let dir;
/** A folder outside the project. */
let outside = '';
/** What `locate` of the test kind gives instead of its own document. */
let change = /** @type {Record<string, unknown>} */ ({});

const books = () => join(dir, 'content/books');
const folder = () => join(books(), 'dune');
const index = () => join(folder(), 'index.md');
const media = () => join(folder(), 'media');
const version = () => versionOf(readFileSync(index()));

/** @type {import('../src/plugins/api.js').EditorKind} */
const book = {
  label: 'shelf.kind.book',
  list: () => [{ id: 'dune', title: 'Dune' }],
  locate: (_ectx, id) => {
    const flat = existsSync(join(books(), `${id}.md`));
    const file = flat ? join(books(), `${id}.md`) : join(books(), id, 'index.md');
    if (!existsSync(file)) throw new NotFoundError('No such book.');
    return { file, mediaDir: flat ? books() : join(books(), id, 'media'), pageUrl: `/books/${id}/`, surface: 'post-body', body: 'required', flat, files: () => [file], ...change };
  },
  fields: () => [
    { key: 'picture', type: 'image' },
    { key: 'pages', type: 'list', of: 'file' },
    { key: 'note', type: 'markdown' },
  ],
  cover: { field: 'picture' },
  convert: (_ectx, id) => {
    convertToFolder({ file: join(books(), `${id}.md`), fields: ['picture'] });
    return { id };
  },
};

/** A kind without cover and convert. @type {import('../src/plugins/api.js').EditorKind} */
const plain = { label: 'shelf.kind.plain', list: book.list, locate: book.locate, fields: () => [] };

/** A kind that gives the policy of its texts: a tag that keeps the position. @type {import('../src/plugins/api.js').EditorKind} */
const tagged = {
  ...book,
  policy: (_ectx, _id, text) => ({
    tags: ['map'],
    tagPolicies: new Map([['map', { location: 'keep', camera: null }]]),
    location: null,
    camera: null,
    images: new Map(text.includes('location: strip') ? [['media/gps.jpg', { location: 'strip', camera: null }]] : []),
  }),
};

const shelf = definePlugin({ name: 'shelf', apiVersion: 1, instances: 'many', editor: { kinds: { book, plain, tagged } } });

/** @type {ReturnType<typeof createEditorHandler>} */
let editor;
/** @type {import('node:http').Server} */
let server;
/** @type {string} */
let url;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-media-'));
  outside = mkdtempSync(join(tmpdir(), 'coffer-outside-'));
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  mkdirSync(books(), { recursive: true });
  const config = loadConfig({ configPath: join(dir, 'coffer.yaml'), plugins: [shelf] });
  editor = createEditorHandler({ token: 'secret', site: config.sites[0], root: dir, config: () => config });
  server = createServer((request, response) => {
    editor(request, response, new URL(request.url ?? '/', 'http://localhost'));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', () => done(undefined)));
  url = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
});

beforeEach(async () => {
  change = {};
  rmSync(books(), { recursive: true, force: true });
  mkdirSync(media(), { recursive: true });
  writeFileSync(index(), TEXT);
  for (const name of ['a', 'cover', 'map', 'note', 'free']) {
    writeFileSync(join(media(), `${name}.jpg`), await solidImage(8, 6, 'jpeg', `#${name.length}${name.length}3`));
  }
});

after(async () => {
  editor.close();
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  rmSync(dir, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

/**
 * @param {string} path Below the document, such as `images`.
 * @param {{ method?: string, body?: unknown, raw?: Buffer, headers?: Record<string, string>, kind?: string, id?: string }} [options]
 */
async function call(path, { method = 'GET', body, raw, headers = {}, kind = 'book', id = 'dune' } = {}) {
  const response = await fetch(`${url}/__coffer/edit/api/shelf/books/${kind}/${id}/${path}`, {
    method,
    headers: { Cookie: 'coffer_editor=secret', 'X-Coffer-Editor': '1', Origin: url, ...headers },
    ...(raw === undefined ? {} : { body: new Uint8Array(raw) }),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const type = response.headers.get('content-type') ?? '';
  return { status: response.status, type, body: /** @type {any} */ (type.startsWith('application/json') ? await response.json() : await response.arrayBuffer()) };
}

const upload = (/** @type {Buffer} */ raw, /** @type {string} */ name, /** @type {string} */ id = 'dune') =>
  call('images', { method: 'POST', raw, headers: { 'X-File-Name': name }, id });

const named = (/** @type {string} */ name) => encodeURIComponent(`media/${name}`);

test('the deck of a test kind names files as the text does, and counts its fields as use', async () => {
  const { body } = await call('images');
  const cards = Object.fromEntries(body.images.map((/** @type {any} */ card) => [card.name, card]));
  assert.deepEqual(Object.keys(cards).sort(), ['a', 'cover', 'free', 'map', 'note'].map((name) => `media/${name}.jpg`));
  assert.deepEqual(cards['media/a.jpg'].used, [9]);
  assert.deepEqual(cards['media/cover.jpg'].used, [3]);
  assert.equal(cards['media/cover.jpg'].cover, true);
  assert.deepEqual(cards['media/map.jpg'].used, [4]);
  assert.deepEqual(cards['media/note.jpg'].used, [6]);
  assert.deepEqual(cards['media/free.jpg'].used, []);
  assert.deepEqual(cards['media/free.jpg'].policy, { location: 'coarse', camera: 'strip' });
  const thumb = await call(`images/${named('a.jpg')}/thumb`);
  assert.deepEqual([thumb.status, thumb.type], [200, 'image/webp']);
  assert.equal((await call('images/a.jpg/thumb')).status, 404);
});

test('upload goes to the media folder, which is made for the first file, and never overwrites', async () => {
  rmSync(media(), { recursive: true });
  const refused = await upload(Buffer.from('not an image'), 'x.jpg');
  assert.equal(refused.status, 415);
  assert.equal(existsSync(media()), false, 'a refused upload leaves no folder');
  const first = await upload(await solidImage(8, 6), 'new.jpg');
  assert.deepEqual([first.status, first.body.name], [201, 'media/new.jpg']);
  const second = await upload(await solidImage(9, 6), 'new.jpg');
  assert.deepEqual([second.status, second.body.name], [201, 'media/new-2.jpg']);
  assert.deepEqual(readdirSync(media()).sort(), ['new-2.jpg', 'new.jpg']);
});

test('rename rewrites the body, the cover field, a list and refuses a form it cannot rewrite', async () => {
  for (const [from, to] of [['a.jpg', 'b'], ['cover.jpg', 'front'], ['map.jpg', 'plan']]) {
    const answer = await call(`images/${named(from)}/rename`, { method: 'POST', body: { to, baseVersion: version() } });
    assert.deepEqual([answer.status, answer.body.name], [200, `media/${to}.jpg`], from);
  }
  assert.equal(readFileSync(index(), 'utf8'), TEXT.replace('a.jpg', 'b.jpg').replace('cover.jpg', 'front.jpg').replace('map.jpg', 'plan.jpg'));

  const before = readFileSync(index(), 'utf8');
  const held = await call(`images/${named('note.jpg')}/rename`, { method: 'POST', body: { to: 'other', baseVersion: version() } });
  assert.equal(held.status, 409);
  assert.match(held.body.error, /cannot rewrite/);
  writeFileSync(index(), before.replace('picture: media/front.jpg', 'picture: >-\n  media/front.jpg'));
  const block = await call(`images/${named('front.jpg')}/rename`, { method: 'POST', body: { to: 'other', baseVersion: version() } });
  assert.equal(block.status, 409);
  assert.ok(existsSync(join(media(), 'note.jpg')) && existsSync(join(media(), 'front.jpg')));
  assert.equal(existsSync(join(media(), 'other.jpg')), false);
  const taken = await call(`images/${named('plan.jpg')}/rename`, { method: 'POST', body: { to: 'free', baseVersion: version() } });
  assert.equal(taken.status, 409);
  const stale = await call(`images/${named('plan.jpg')}/rename`, { method: 'POST', body: { to: 'x', baseVersion: 'old' } });
  assert.equal(stale.status, 409);
});

test('delete refuses a used image, and cover writes the field of the kind', async () => {
  for (const name of ['a.jpg', 'cover.jpg', 'map.jpg', 'note.jpg']) {
    assert.equal((await call(`images/${named(name)}`, { method: 'DELETE' })).status, 409, name);
  }
  const set = await call('cover', { method: 'POST', body: { name: 'media/free.jpg', baseVersion: version() } });
  assert.equal(set.status, 200);
  assert.match(readFileSync(index(), 'utf8'), /^picture: media\/free\.jpg$/m);
  assert.equal((await call(`images/${named('cover.jpg')}`, { method: 'DELETE' })).status, 200);
  assert.equal(existsSync(join(media(), 'cover.jpg')), false);
  assert.equal((await call('cover', { method: 'POST', body: { name: null, baseVersion: version() } })).status, 200);
  assert.doesNotMatch(readFileSync(index(), 'utf8'), /picture:/);
  assert.equal((await call(`images/${named('free.jpg')}`, { method: 'DELETE' })).status, 200);
});

test('the location panel follows the policy of the kind, and writes no setting the build would not read', async () => {
  writeFileSync(join(media(), 'gps.jpg'), await geotaggedPhoto());
  const shown = await call(`images/${named('gps.jpg')}/location`);
  assert.deepEqual([shown.status, shown.body.location.level, shown.body.published.location], [200, 'site', 'coarse']);
  assert.deepEqual(shown.body.override, { location: null, camera: null });
  assert.equal(shown.body.settable, false);
  assert.deepEqual(panelModel(shown.body).location.choices, []);
  const set = await call(`images/${named('gps.jpg')}/location`, { method: 'POST', body: { setting: 'location', value: 'strip', baseVersion: version() } });
  assert.equal(set.status, 409);
  assert.match(set.body.error, /no settings for one image/);
  assert.equal(readFileSync(index(), 'utf8'), TEXT);
});

test('a kind with a policy shows its levels and writes the setting of one image', async () => {
  writeFileSync(join(media(), 'gps.jpg'), await geotaggedPhoto());
  const path = `images/${named('gps.jpg')}/location`;
  const shown = await call(path, { kind: 'tagged' });
  assert.deepEqual([shown.body.location.level, shown.body.published.location], ['tag', 'exact']);
  const set = await call(path, { kind: 'tagged', method: 'POST', body: { setting: 'location', value: 'strip', baseVersion: version() } });
  assert.equal(set.status, 200);
  assert.match(set.body.text, /media\/gps\.jpg:\n\s+location: strip/);
  const after = await call(path, { kind: 'tagged' });
  assert.deepEqual([after.body.location.level, after.body.published.location, after.body.override.location], ['image', 'nothing', 'strip']);
});

test('a flat document is converted by its kind, then takes files', async () => {
  writeFileSync(join(books(), 'emma.md'), '---\ntitle: Emma\npicture: e.jpg\n---\n\n![e](e.jpg)\n');
  writeFileSync(join(books(), 'e.jpg'), await solidImage(8, 6));
  assert.deepEqual((await call('images', { id: 'emma' })).body, { images: [], videos: [], flat: true });
  assert.equal((await upload(await solidImage(9, 9), 'x.jpg', 'emma')).status, 409);
  const done = await call('convert', { method: 'POST', body: {}, id: 'emma' });
  assert.deepEqual([done.status, done.body.slug], [200, 'emma']);
  assert.match(done.body.text, /^picture: \.\.\/e\.jpg$/m);
  assert.match(done.body.text, /!\[e\]\(\.\.\/e\.jpg\)/);
  assert.equal((await call('convert', { method: 'POST', id: 'emma' })).status, 409);
  assert.equal((await upload(await solidImage(9, 9), 'x.jpg', 'emma')).status, 201);
});

test('convert refuses a markdown field that refers to a file beside the document', async () => {
  const text = '---\ntitle: Emma\nnote: "![e](e.jpg)"\n---\n';
  writeFileSync(join(books(), 'emma.md'), text);
  const answer = await call('convert', { method: 'POST', id: 'emma' });
  assert.equal(answer.status, 409);
  assert.match(answer.body.error, /"note"/);
  assert.equal(readFileSync(join(books(), 'emma.md'), 'utf8'), text);
  assert.equal(existsSync(join(books(), 'emma')), false);
});

test('a kind without cover and convert offers neither', async () => {
  const { body } = await call('images', { kind: 'plain' });
  assert.ok(body.images.every((/** @type {any} */ card) => card.noCover === true && card.cover === false));
  assert.equal((await call('cover', { method: 'POST', kind: 'plain', body: { name: null, baseVersion: version() } })).status, 409);
  assert.equal((await call('convert', { method: 'POST', kind: 'plain' })).status, 404);
  writeFileSync(join(books(), 'emma.md'), '---\ntitle: Emma\n---\n');
  assert.deepEqual((await call('images', { kind: 'plain', id: 'emma' })).body, { images: [], videos: [] });
});

test('media routes are guarded, and take only their own methods', async () => {
  const path = `images/${named('free.jpg')}`;
  assert.equal((await call(path, { method: 'DELETE', headers: { Cookie: '' } })).status, 403);
  assert.equal((await call(path, { method: 'DELETE', headers: { Origin: 'https://elsewhere.example' } })).status, 403);
  for (const [other, method] of [[path, 'GET'], ['cover', 'GET'], ['convert', 'GET'], ['images', 'DELETE']]) {
    assert.equal((await call(other, { method })).status, 404, `${method} ${other}`);
  }
  assert.equal((await call(`images/${encodeURIComponent('media/../../x.jpg')}`, { method: 'DELETE' })).status, 400);
  assert.ok(existsSync(join(media(), 'free.jpg')));
});

test('a media folder or a document folder that leads elsewhere is refused', async () => {
  writeFileSync(join(outside, 'keep.jpg'), await solidImage(8, 6));
  const photo = await solidImage(7, 7);
  const refused = async (/** @type {string} */ id) => {
    assert.equal((await upload(photo, 'x.jpg', id)).status, 400);
    assert.equal((await call(`images/${named('keep.jpg')}`, { method: 'DELETE', id })).status, 400);
    assert.equal((await call('images', { id })).status, 400);
    assert.deepEqual(readdirSync(outside), ['keep.jpg']);
  };
  for (const mediaDir of [outside, books(), join(folder(), '..')]) {
    change = { mediaDir };
    await refused('dune');
  }
  change = {};
  rmSync(media(), { recursive: true });
  symlinkSync(outside, media(), 'junction');
  await refused('dune');

  mkdirSync(join(outside, 'sub'));
  writeFileSync(join(outside, 'sub/index.md'), TEXT);
  symlinkSync(join(outside, 'sub'), join(books(), 'away'), 'junction');
  assert.equal((await upload(photo, 'x.jpg', 'away')).status, 400);
  assert.equal((await call('document', { id: 'away' })).status, 400);
  assert.deepEqual(readdirSync(join(outside, 'sub')), ['index.md']);
  rmSync(join(books(), 'away'), { recursive: true, force: true });
  rmSync(join(outside, 'sub'), { recursive: true, force: true });
});

/**
 * The `location` setting that the build would apply to an image of a text.
 *
 * @param {string} text
 * @param {string} address
 */
function locationFor(text, address) {
  const data = readFrontMatter('t.md', text, [])?.data;
  assert.ok(data, text);
  const images = readImageOverrides(data.images, (_field, message) => assert.fail(message));
  return findImageOverride(images, address)?.override.location;
}

/**
 * Front matter that names `media/a.jpg` in forms a line-by-line rewrite does not
 * know, or knows only in part. `strip` is the setting that must not be lost.
 */
const HELD = {
  'a flow map': 'images: {media/a.jpg: {location: strip}}',
  'a flow map with a bare key': 'images: {a.jpg: {location: strip}}',
  'a flow map in the next line': 'images:\n  { media/a.jpg: { location: strip } }',
  'an escaped quoted key': 'images:\n  "media/\\x61.jpg": {location: strip}',
  'an explicit key': 'images:\n  ? media/a.jpg\n  : {location: strip}',
  'an anchored key': 'images:\n  &k media/a.jpg: {location: strip}',
  'an alias of the whole map': 'x-map: &m {media/a.jpg: {location: strip}}\nimages: *m',
  'an aliased key': 'x-name: &n media/a.jpg\nimages:\n  *n : {location: strip}',
  'a key in a flow map of the whole front matter': '{title: Dune, images: {media/a.jpg: {location: strip}}}',
  'a key that goes around': 'images:\n  media//a.jpg : {location: strip}\n',
  'a block scalar value': 'pages:\n  - >-\n    media/a.jpg',
  'an anchored value': 'x-anchor: &p media/a.jpg\npicture: *p',
  'a folded value on the next line': 'picture:\n  media/a.jpg',
  'a value of a field the kind does not name': 'hero: media/a.jpg',
};

const heldText = (/** @type {string} */ front) => (front.startsWith('{') ? `---\n${front}\n---\n` : `---\ntitle: Dune\n${front}\n---\n`);

for (const [form, front] of Object.entries(HELD)) {
  for (const crlf of [false, true]) {
    test(`rename of a file named in ${form}${crlf ? ', with CRLF line ends,' : ''} rewrites it for certain or changes nothing`, async () => {
      const text = heldText(front).replaceAll('\n', crlf ? '\r\n' : '\n');
      writeFileSync(index(), text);
      const answer = await call(`images/${named('a.jpg')}/rename`, { method: 'POST', body: { to: 'z', baseVersion: version() } });
      if (answer.status === 200) {
        assert.doesNotMatch(readFileSync(index(), 'utf8'), /a\.jpg/);
        if (front.includes('strip')) assert.equal(locationFor(readFileSync(index(), 'utf8'), 'media/z.jpg'), 'strip');
        assert.ok(existsSync(join(media(), 'z.jpg')) && !existsSync(join(media(), 'a.jpg')));
        return;
      }
      assert.equal(answer.status, 409);
      assert.match(answer.body.error, /cannot rewrite|have errors|has errors/);
      assert.equal(readFileSync(index(), 'utf8'), text);
      assert.ok(existsSync(join(media(), 'a.jpg')) && !existsSync(join(media(), 'z.jpg')));
    });
  }
}

test('rename refuses a key it would take from, or give to, another file', async () => {
  mkdirSync(join(media(), 'sub'));
  writeFileSync(join(media(), 'sub/a.jpg'), await solidImage(8, 6));
  const cases = [
    // The bare key is for both files; rewritten, it would leave the other one.
    ['media/sub/a.jpg', 'images:\n  a.jpg: {location: strip}\n'],
    // A key of a file that is not there would start to apply to the renamed one.
    ['media/free.jpg', 'images:\n  z.jpg: {location: keep}\n'],
    ['media/sub/a.jpg', 'images: {a.jpg: {location: strip}}\n'],
  ];
  for (const [name, front] of cases) {
    const text = `---\ntitle: Dune\n${front}---\n\n![a](media/a.jpg) ![s](media/sub/a.jpg)\n`;
    writeFileSync(index(), text);
    const answer = await call(`images/${encodeURIComponent(name)}/rename`, { method: 'POST', body: { to: 'z', baseVersion: version() } });
    assert.equal(answer.status, 409, name);
    assert.match(answer.body.error, /settings of .* would change/);
    assert.equal(readFileSync(index(), 'utf8'), text);
    assert.ok(existsSync(join(folder(), name)));
  }
});

test('rename rewrites a `./` key of an image in a folder, and a unicode name in quotes', async () => {
  mkdirSync(join(media(), 'sub'));
  writeFileSync(join(media(), 'sub/x.jpg'), await solidImage(8, 6));
  writeFileSync(join(media(), 'фото.jpg'), await solidImage(8, 6));
  writeFileSync(index(), '---\ntitle: Dune\nimages:\n  ./x.jpg: {location: strip}\n  "media/фото.jpg": {location: strip}\n---\n\n![s](media/sub/x.jpg) ![ф](media/фото.jpg)\n');
  for (const [from, to] of [['sub/x.jpg', 'y'], ['фото.jpg', 'view']]) {
    const answer = await call(`images/${named(from)}/rename`, { method: 'POST', body: { to, baseVersion: version() } });
    assert.equal(answer.status, 200, answer.body.error);
  }
  const text = readFileSync(index(), 'utf8');
  assert.match(text, /^ {2}\.\/y\.jpg:/m);
  assert.equal(locationFor(text, 'media/sub/y.jpg'), 'strip');
  assert.equal(locationFor(text, 'media/view.jpg'), 'strip');
});

test('rename rewrites links, reference definitions and the photos of a map', async () => {
  writeFileSync(index(), '---\ntitle: Dune\n---\n\n![a](media/a.jpg) [full](media/a.jpg) [r]\n\n[r]: media/a.jpg\n\n::map{photos="a.jpg, media/a.jpg"}\n');
  const answer = await call(`images/${named('a.jpg')}/rename`, { method: 'POST', body: { to: 'z', baseVersion: version() } });
  assert.equal(answer.status, 200);
  assert.equal(readFileSync(index(), 'utf8'), '---\ntitle: Dune\n---\n\n![a](media/z.jpg) [full](media/z.jpg) [r]\n\n[r]: media/z.jpg\n\n::map{photos="z.jpg, media/z.jpg"}\n');
});

test('rename refuses a reference of the body that it cannot rewrite', async () => {
  for (const body of ['<img src="media/a.jpg">', '![a](media/a.jpg "t")\n\n[x][y]\n\n[y]:\nmedia/a.jpg']) {
    const text = `---\ntitle: Dune\n---\n\n${body}\n`;
    writeFileSync(index(), text);
    const answer = await call(`images/${named('a.jpg')}/rename`, { method: 'POST', body: { to: 'z', baseVersion: version() } });
    assert.equal(answer.status, 409, body);
    assert.equal(readFileSync(index(), 'utf8'), text);
  }
});

test('rename refuses when the policy of the kind would no longer apply to the file', async () => {
  writeFileSync(join(media(), 'gps.jpg'), await geotaggedPhoto());
  // This kind holds the setting of media/gps.jpg outside what a rename writes.
  const text = '---\ntitle: Dune\nx: "location: strip"\n---\n\n![g](media/gps.jpg)\n';
  writeFileSync(index(), text);
  const answer = await call(`images/${named('gps.jpg')}/rename`, { method: 'POST', kind: 'tagged', body: { to: 'z', baseVersion: version() } });
  assert.equal(answer.status, 409);
  assert.equal(readFileSync(index(), 'utf8'), text);
  assert.ok(existsSync(join(media(), 'gps.jpg')));
});

/** Front matter of a flat document that names the files beside it in forms that are hard to lift. */
const FLAT = {
  'a flow map with a folder key': 'images: {sub/e.jpg: {location: strip}}',
  'a flow map with a bare key': 'images: {e.jpg: {location: strip}}',
  'a bare block key of a file in a folder': 'images:\n  e.jpg: {location: strip}',
  'a dot block key': 'images:\n  ./sub/e.jpg: {location: strip}',
  'a quoted block key': 'images:\n  "sub/e.jpg": {location: strip}',
  'an escaped key': 'images:\n  "sub/\\x65.jpg": {location: strip}',
  'an alias of the map': 'x-map: &m {sub/e.jpg: {location: strip}}\nimages: *m',
  'a merge key': 'x-map: &m {sub/e.jpg: {location: strip}}\nimages:\n  <<: *m',
  'a block scalar cover': 'picture: >-\n  sub/e.jpg',
  'an anchored cover': 'x-anchor: &p sub/e.jpg\npicture: *p',
  'a list the kind does not pass to convert': 'pages:\n  - sub/e.jpg',
  'a track of a map': 'tracks:\n  - ride.gpx',
  'a unicode key': 'images:\n  "sub/\\u0065.jpg": {location: strip}',
};

for (const [form, front] of Object.entries(FLAT)) {
  test(`convert of a document with ${form} keeps what applies or changes nothing`, async () => {
    mkdirSync(join(books(), 'sub'));
    writeFileSync(join(books(), 'sub/e.jpg'), await solidImage(8, 6));
    writeFileSync(join(books(), 'ride.gpx'), '<gpx/>');
    const text = `---\ntitle: Emma\n${front}\n---\n\n![e](sub/e.jpg)\n`;
    writeFileSync(join(books(), 'emma.md'), text);
    const answer = await call('convert', { method: 'POST', id: 'emma' });
    if (answer.status === 200) {
      assert.match(answer.body.text, /!\[e\]\(\.\.\/sub\/e\.jpg\)/);
      assert.equal(locationFor(answer.body.text, '../sub/e.jpg'), 'strip');
      return;
    }
    assert.equal(answer.status, 409);
    assert.equal(readFileSync(join(books(), 'emma.md'), 'utf8'), text);
    assert.equal(existsSync(join(books(), 'emma')), false);
  });
}

test('convert keeps the setting of a cover that no text shows, under a bare key', async () => {
  mkdirSync(join(books(), 'sub'));
  writeFileSync(join(books(), 'sub/e.jpg'), await solidImage(8, 6));
  const text = '---\ntitle: Emma\npicture: sub/e.jpg\nimages:\n  e.jpg: {location: strip}\n---\n';
  writeFileSync(join(books(), 'emma.md'), text);
  const answer = await call('convert', { method: 'POST', id: 'emma' });
  assert.equal(answer.status, 409);
  assert.match(answer.body.error, /settings of "sub\/e\.jpg" would change/);
  assert.equal(readFileSync(join(books(), 'emma.md'), 'utf8'), text);
  assert.equal(existsSync(join(books(), 'emma')), false);
});

test('cover refuses to change what another value of the front matter refers to', async () => {
  const text = '---\ntitle: Dune\npicture: &p media/a.jpg\nhero: *p\n---\n';
  writeFileSync(index(), text);
  for (const name of ['media/free.jpg', null]) {
    const answer = await call('cover', { method: 'POST', body: { name, baseVersion: version() } });
    assert.equal(answer.status, 409, String(name));
    assert.equal(readFileSync(index(), 'utf8'), text);
  }
});

test('delete keeps a file that a text with errors still uses', async () => {
  for (const text of ['---\ntitle: Dune\n---\n\n![a](media/a.jpg)\n', '---\ntitle: [\n---\n']) {
    writeFileSync(index(), text);
    change = { mediaDir: media() };
    assert.equal((await call(`images/${named('a.jpg')}`, { method: 'DELETE', kind: 'plain' })).status, 409, text);
    assert.ok(existsSync(join(media(), 'a.jpg')));
  }
});

for (const suffix of ['?v=2', '#top']) {
  for (const [place, front, body] of [
    ['an image', '', `![e](sub/e.jpg${suffix})\n`],
    ['the cover', `picture: "sub/e.jpg${suffix}"\n`, ''],
  ]) {
    test(`convert keeps the setting of ${place} addressed with ${suffix}, which the build cuts off`, async () => {
      mkdirSync(join(books(), 'sub'));
      writeFileSync(join(books(), 'sub/e.jpg'), await solidImage(8, 6));
      const text = `---\ntitle: Emma\n${front}images:\n  e.jpg: {location: strip}\n---\n\n${body}`;
      writeFileSync(join(books(), 'emma.md'), text);
      const answer = await call('convert', { method: 'POST', id: 'emma' });
      assert.equal(answer.status, 409);
      assert.match(answer.body.error, /settings of .* would change/);
      assert.equal(readFileSync(join(books(), 'emma.md'), 'utf8'), text);
      assert.equal(existsSync(join(books(), 'emma')), false);
    });
  }
}

test('convert says what to do with a track, which it does not rewrite', async () => {
  writeFileSync(join(books(), 'ride.gpx'), '<gpx/>');
  writeFileSync(join(books(), 'emma.md'), '---\ntitle: Emma\ntracks:\n  - ride.gpx\n---\n');
  const answer = await call('convert', { method: 'POST', id: 'emma' });
  assert.equal(answer.status, 409);
  assert.match(answer.body.error, /"ride\.gpx" .* Move the track and convert the document by hand\./);
});

test('rename finds every address the build resolves to the file', async () => {
  for (const address of ['../dune/media/a.jpg', 'media/../media/a.jpg', './media/%61.jpg?v=1#top']) {
    writeFileSync(join(media(), 'a.jpg'), await solidImage(8, 6));
    rmSync(join(media(), 'z.jpg'), { force: true });
    writeFileSync(index(), `---\ntitle: Dune\n---\n\n![a](${address})\n`);
    const answer = await call(`images/${named('a.jpg')}/rename`, { method: 'POST', body: { to: 'z', baseVersion: version() } });
    assert.equal(answer.status, 200, `${address}: ${answer.body.error}`);
    assert.match(answer.body.text, /z\.jpg/, address);
    assert.doesNotMatch(answer.body.text, /a\.jpg|%61/, address);
  }
});

test('an address in another case is the file only where the file system says so', async () => {
  const text = '---\ntitle: Dune\n---\n\n![a](media/A.jpg)\n';
  writeFileSync(index(), text);
  const same = existsSync(join(media(), 'A.jpg'));
  const { body } = await call('images');
  assert.deepEqual(body.images.find((/** @type {any} */ card) => card.name === 'media/a.jpg').used, same ? [5] : []);
  const answer = await call(`images/${named('a.jpg')}/rename`, { method: 'POST', body: { to: 'z', baseVersion: version() } });
  assert.equal(answer.status, 200, answer.body.error);
  assert.equal(readFileSync(index(), 'utf8'), same ? text.replace('A.jpg', 'z.jpg') : text);
});

test('delete keeps a file that raw HTML names in a srcset or with entities', async () => {
  for (const html of ['<img srcset="media/a.jpg 1x, media/free.jpg 2x">', '<img src="media&#47;free.jpg">']) {
    writeFileSync(index(), `---\ntitle: Dune\n---\n\n${html}\n`);
    const answer = await call(`images/${named('free.jpg')}`, { method: 'DELETE' });
    assert.equal(answer.status, 409, html);
    assert.match(answer.body.error, /is used in the text/);
  }
});

test('delete of a file in a folder keeps a bare entry that another file takes too', async () => {
  mkdirSync(join(media(), 'sub'));
  writeFileSync(join(media(), 'sub/a.jpg'), await solidImage(8, 6));
  const path = `images/${encodeURIComponent('media/sub/a.jpg')}`;
  const text = '---\ntitle: Dune\nimages:\n  a.jpg: {location: strip}\n---\n';
  writeFileSync(index(), text);
  assert.equal((await call(path, { method: 'DELETE' })).status, 200);
  assert.equal(readFileSync(index(), 'utf8'), text);

  // Alone in taking it, the file is what the entry is for.
  writeFileSync(join(media(), 'sub/a.jpg'), await solidImage(8, 6));
  rmSync(join(media(), 'a.jpg'));
  const held = await call(path, { method: 'DELETE' });
  assert.equal(held.status, 409);
  assert.match(held.body.error, /"media\/sub\/a\.jpg" has the "images:" entry "a\.jpg" in the front matter\. Remove it first\./);
  writeFileSync(index(), '---\ntitle: Dune\n---\n');
  assert.equal((await call(path, { method: 'DELETE' })).status, 200);
});
