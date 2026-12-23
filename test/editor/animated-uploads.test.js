import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import sharp from 'sharp';

import { startDev } from '../../src/dev.js';
import { THUMB_QUERY, markersOf, thumbUrl } from '../../src/editor/assets/deck.js';
import { postDocument } from '../helpers/post-document.js';
import { listDeck } from '../../src/editor/deck.js';
import { ACCEPT_ATTRIBUTE } from '../../src/editor/names.js';
import { versionOf } from '../../src/editor/save.js';
import { THUMB_VERSION, thumbnailOf } from '../../src/editor/thumbs.js';
import { UploadError, saveUpload } from '../../src/editor/upload.js';
import { IMAGE_EXTENSIONS } from '../../src/images/defaults.js';
import { solidImage } from '../helpers/images.js';
import { ANIMATION, animatedWebpBytes, apngBytes, apngWithSkippedDefault, gifBytes } from '../helpers/media.js';

const CONFIG = `sites:
  - id: pro
    baseUrl: https://pro.example
    typography: { enabled: false }
    lang: en
    timezone: UTC
    title: Pro
    contentDir: content
    blogs:
      - { id: devlog, dir: content/devlog, prefix: devlog }
`;

/** @type {string} */
let dir;
/** @type {import('../../src/dev.js').RunningDev | undefined} */
let dev;

const gif = gifBytes(ANIMATION);
const apng = apngBytes(ANIMATION);
/** An APNG cut off before its last chunk. */
const damaged = apng.subarray(0, apng.length - 12);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-animated-'));
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  mkdirSync(join(dir, 'content/devlog/live'), { recursive: true });
  writeFileSync(join(dir, 'content/devlog/live/index.md'), '---\ntitle: A post\ndate: 2026-01-10\n---\n\nText.\n');
});

afterEach(async () => {
  await dev?.close();
  dev = undefined;
  rmSync(dir, { recursive: true, force: true });
});

const folder = () => join(dir, 'content/devlog/live');
const names = () => readdirSync(folder()).sort();
/** @param {Buffer} bytes */
const body = (bytes) => Readable.from([bytes]);
/** @param {string} name */
const card = (name) => ({ name, bytes: 1, width: 1, height: 1, used: [], cover: false, gps: false });

test('a GIF and an APNG are saved unchanged, with the extension of their format', async () => {
  assert.deepEqual(await saveUpload({ folder: folder(), fileName: 'Spin.GIF', body: body(gif) }), { name: 'spin.gif', existing: false, kind: 'image', bytes: gif.length });
  assert.deepEqual(await saveUpload({ folder: folder(), fileName: 'walk.png', body: body(apng) }), { name: 'walk.png', existing: false, kind: 'image', bytes: apng.length });
  assert.ok(readFileSync(join(folder(), 'spin.gif')).equals(gif));
  assert.ok(readFileSync(join(folder(), 'walk.png')).equals(apng));
  // The .apng extension stays; a name without an image extension gets that of the format.
  const other = apngBytes({ ...ANIMATION, plays: 0 });
  assert.equal((await saveUpload({ folder: folder(), fileName: 'loop.apng', body: body(other) })).name, 'loop.apng');
  const still = gifBytes({ ...ANIMATION, frames: [/** @type {Buffer} */ (ANIMATION.frames[0])], delays: [0] });
  assert.equal((await saveUpload({ folder: folder(), fileName: 'dot', body: body(still) })).name, 'dot.gif');
  assert.match((await saveUpload({ folder: folder(), fileName: '', body: body(gifBytes({ ...ANIMATION, plays: 0 })) })).name, /^pasted-\d{8}-\d{6}\.gif$/);
  // The same bytes write nothing.
  assert.deepEqual(await saveUpload({ folder: folder(), fileName: 'again.gif', body: body(gif) }), { name: 'spin.gif', existing: true, kind: 'image', bytes: gif.length });
});

test('a damaged APNG is refused with the problem the build would report, and leaves nothing', async () => {
  await assert.rejects(
    saveUpload({ folder: folder(), fileName: 'walk.png', body: body(damaged) }),
    (error) =>
      error instanceof UploadError && error.status === 422 && error.message === 'walk.png: cannot read the APNG: the file is cut off: there is no IEND chunk',
  );
  await assert.rejects(
    saveUpload({ folder: folder(), fileName: 'walk.png', body: body(apng), maxAnimationPixels: 100 }),
    (error) => error instanceof UploadError && error.status === 422 && /over the limit of 100 pixels/.test(error.message),
  );
  assert.deepEqual(names(), ['index.md']);
});

test('deck cards of GIF, APNG and animated WebP files are marked animated; stills are not', async () => {
  writeFileSync(join(folder(), 'spin.gif'), gif);
  writeFileSync(join(folder(), 'walk.png'), apng);
  writeFileSync(join(folder(), 'roll.webp'), await animatedWebpBytes(ANIMATION));
  writeFileSync(join(folder(), 'one.png'), apngWithSkippedDefault(ANIMATION));
  writeFileSync(join(folder(), 'photo.jpg'), await solidImage(40, 30, 'jpeg'));
  writeFileSync(join(folder(), 'flat.webp'), await solidImage(40, 30, 'webp'));
  const { images } = await listDeck({ document: postDocument(join(folder(), 'index.md')) });
  const animated = Object.fromEntries(images.map((entry) => [entry.name, entry.animated]));
  assert.deepEqual(animated, { 'flat.webp': false, 'one.png': false, 'photo.jpg': false, 'roll.webp': true, 'spin.gif': true, 'walk.png': true });
  for (const name of ['spin.gif', 'walk.png', 'roll.webp']) {
    const entry = images.find((image) => image.name === name);
    assert.deepEqual([entry?.width, entry?.height], [ANIMATION.width, ANIMATION.height], name);
  }
  assert.deepEqual(markersOf({ ...card('spin.gif'), animated: true }), ['animated']);
  assert.deepEqual(markersOf(card('photo.jpg')), []);
});

test('the thumbnail of an animation is a still of its first frame, cached under the new version', async () => {
  const cacheDir = join(dir, '.cache');
  const files = { 'spin.gif': gif, 'walk.png': apng, 'roll.webp': await animatedWebpBytes(ANIMATION), 'one.png': apngWithSkippedDefault(ANIMATION) };
  for (const [name, bytes] of Object.entries(files)) {
    writeFileSync(join(folder(), name), bytes);
    const thumb = await thumbnailOf({ file: join(folder(), name), cacheDir });
    assert.ok(thumb, name);
    const meta = await sharp(thumb.bytes).metadata();
    assert.equal(meta.format, 'webp', name);
    assert.equal(meta.pages ?? 1, 1, name);
    // The first frame is red. The default image of one.png is green and is not a frame.
    const [red, green, blue] = (await sharp(thumb.bytes).stats()).channels;
    assert.ok((red?.mean ?? 0) > (green?.mean ?? 0) && (red?.mean ?? 0) > (blue?.mean ?? 0), name);
    assert.ok(existsSync(join(cacheDir, 'editor-thumbs', `${thumb.hash}.v${THUMB_VERSION}.webp`)), name);
  }
  writeFileSync(join(folder(), 'broken.png'), damaged);
  assert.equal(await thumbnailOf({ file: join(folder(), 'broken.png'), cacheDir }), null);
});

test('the browser asks for the thumbnails of the current version', () => {
  assert.equal(THUMB_QUERY, `v=${THUMB_VERSION}`);
  assert.equal(thumbUrl('/api', 'sub/a b.gif'), `/api/images/sub%2Fa%20b.gif/thumb?v=${THUMB_VERSION}`);
});

test('the file picker accepts every image extension of the build, GIF and APNG included', () => {
  const accepted = ACCEPT_ATTRIBUTE.split(',');
  for (const extension of IMAGE_EXTENSIONS) assert.ok(accepted.includes(extension), extension);
  for (const type of ['image/gif', 'image/apng', 'image/png']) assert.ok(accepted.includes(type), type);
});

/**
 * @returns {Promise<{ url: string, headers: Record<string, string> }>}
 */
async function start() {
  /** @type {string[]} */
  const lines = [];
  dev = await startDev({ configPath: join(dir, 'coffer.yaml'), port: 0, watch: false, edit: true, io: { out: (t) => lines.push(t), err: () => {} } });
  const token = new URL(lines.join('').match(/editor: (\S+)/)?.[1] ?? 'http://x/').searchParams.get('token');
  const url = dev.sites[0].url;
  const login = await fetch(`${url}/__coffer/edit/?token=${token}`, { redirect: 'manual' });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  return { url, headers: { Cookie: cookie, 'X-Coffer-Editor': '1', Origin: new URL(url).origin } };
}

/** @returns {string} */
const version = () => versionOf(readFileSync(join(folder(), 'index.md')));

test('the route saves a GIF and an APNG unchanged, returns animated cards and shows a damaged APNG problem', async () => {
  const { url, headers } = await start();
  const api = `${url}/__coffer/edit/api/blogs/devlog/post/live`;
  /** @param {Buffer} bytes @param {string} name */
  const upload = (bytes, name) => fetch(`${api}/images`, { method: 'POST', headers: { ...headers, 'X-File-Name': name }, body: bytes });

  for (const [bytes, name] of /** @type {[Buffer, string][]} */ ([
    [gif, 'spin.gif'],
    [apng, 'walk.png'],
  ])) {
    const answer = await upload(bytes, name);
    assert.equal(answer.status, 201, name);
    const saved = /** @type {any} */ (await answer.json());
    assert.deepEqual([saved.name, saved.animated, saved.width, saved.height], [name, true, ANIMATION.width, ANIMATION.height]);
    assert.ok(readFileSync(join(folder(), name)).equals(bytes), name);
  }
  const refused = await upload(damaged, 'broken.png');
  assert.equal(refused.status, 422);
  assert.equal(/** @type {any} */ (await refused.json()).error, 'broken.png: cannot read the APNG: the file is cut off: there is no IEND chunk');
  assert.deepEqual(names(), ['index.md', 'spin.gif', 'walk.png']);

  const page = await (await fetch(`${url}/__coffer/edit/devlog/live`, { headers })).text();
  assert.match(page, /data-deck-input[^>]* accept="[^"]*\.gif[^"]*\.apng/);

  const thumb = await fetch(`${api}/images/spin.gif/thumb?${THUMB_QUERY}`, { headers });
  assert.equal(thumb.status, 200);
  assert.match(thumb.headers.get('etag') ?? '', new RegExp(`\\.v${THUMB_VERSION}"$`));
  assert.equal((await sharp(Buffer.from(await thumb.arrayBuffer())).metadata()).pages ?? 1, 1);
});

test('the preview shows the uploaded animations moving', async () => {
  const { url, headers } = await start();
  const api = `${url}/__coffer/edit/api/blogs/devlog/post/live`;
  for (const [bytes, name] of /** @type {[Buffer, string][]} */ ([
    [gif, 'spin.gif'],
    [apng, 'walk.png'],
  ])) {
    const answer = await fetch(`${api}/images`, { method: 'POST', headers: { ...headers, 'X-File-Name': name }, body: bytes });
    assert.equal(answer.status, 201, name);
  }
  writeFileSync(join(folder(), 'index.md'), '---\ntitle: A post\ndate: 2026-01-10\n---\n\n![A spin](spin.gif)\n\n![A walk](walk.png)\n');
  await dev?.rebuild();
  const html = await (await fetch(`${url}/devlog/live/`)).text();
  for (const stem of ['spin', 'walk']) {
    const src = new RegExp(`<img[^>]* src="([^"]*${stem}[^"]*)"`).exec(html)?.[1];
    assert.ok(src, stem);
    const shown = Buffer.from(await (await fetch(new URL(src, `${url}/devlog/live/`))).arrayBuffer());
    const meta = await sharp(shown).metadata();
    assert.equal(meta.pages, ANIMATION.frames.length, stem);
  }
});

test('rename, cover and delete work on a GIF and an APNG', async () => {
  writeFileSync(join(folder(), 'spin.gif'), gif);
  writeFileSync(join(folder(), 'walk.png'), apng);
  writeFileSync(join(folder(), 'index.md'), '---\ntitle: A post\ndate: 2026-01-10\n---\n\n![A spin](spin.gif)\n');
  const { url, headers } = await start();
  const json = { ...headers, 'Content-Type': 'application/json' };
  const api = `${url}/__coffer/edit/api/blogs/devlog/post/live`;

  const renamed = await fetch(`${api}/images/spin.gif/rename`, { method: 'POST', headers: json, body: JSON.stringify({ to: 'turn', baseVersion: version() }) });
  assert.equal(renamed.status, 200);
  assert.equal(/** @type {any} */ (await renamed.json()).name, 'turn.gif');
  assert.match(readFileSync(join(folder(), 'index.md'), 'utf8'), /!\[A spin\]\(turn\.gif\)/);
  assert.ok(readFileSync(join(folder(), 'turn.gif')).equals(gif));
  const apngRenamed = await fetch(`${api}/images/walk.png/rename`, { method: 'POST', headers: json, body: JSON.stringify({ to: 'stroll', baseVersion: version() }) });
  assert.equal(/** @type {any} */ (await apngRenamed.json()).name, 'stroll.png');

  const cover = await fetch(`${api}/cover`, { method: 'POST', headers: json, body: JSON.stringify({ name: 'stroll.png', baseVersion: version() }) });
  assert.equal(cover.status, 200);
  assert.match(readFileSync(join(folder(), 'index.md'), 'utf8'), /^cover: stroll\.png$/m);
  const deck = /** @type {any} */ (await (await fetch(`${api}/images`, { headers })).json());
  assert.deepEqual(
    deck.images.map((/** @type {any} */ entry) => [entry.name, entry.cover, entry.animated]),
    [
      ['stroll.png', true, true],
      ['turn.gif', false, true],
    ],
  );

  assert.equal((await fetch(`${api}/images/turn.gif`, { method: 'DELETE', headers })).status, 409, 'used');
  await fetch(`${api}/cover`, { method: 'POST', headers: json, body: JSON.stringify({ name: null, baseVersion: version() }) });
  assert.equal((await fetch(`${api}/images/stroll.png`, { method: 'DELETE', headers })).status, 200);
  assert.deepEqual(names(), ['index.md', 'turn.gif']);
});
