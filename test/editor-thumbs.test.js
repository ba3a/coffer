import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

import { startDev } from '../src/dev.js';
import { THUMB_VERSION, thumbnailOf } from '../src/editor/thumbs.js';
import { solidImage } from './helpers/images.js';

const HEIC = fileURLToPath(new URL('./fixtures/sideways.heic', import.meta.url));

/** @type {string} */
let dir;
/** @type {string} */
let post;
/** @type {import('../src/dev.js').RunningDev | undefined} */
let dev;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-thumbs-'));
  post = join(dir, 'content', 'devlog', 'deck');
  mkdirSync(join(post, 'sub'), { recursive: true });
  writeFileSync(join(dir, 'coffer.yaml'), `sites:
  - id: pro
    baseUrl: https://pro.example
    typography: { enabled: false }
    lang: en
    timezone: UTC
    title: Pro
    contentDir: content
    blogs:
      - { id: devlog, dir: content/devlog, prefix: devlog }
`);
  writeFileSync(join(post, 'index.md'), '---\ntitle: Deck\ndate: 2026-01-10\n---\n\nText\n');
  writeFileSync(join(post, 'big.jpg'), await solidImage(800, 400, 'jpeg'));
  writeFileSync(join(post, 'sub', 'tall.png'), await solidImage(300, 900, 'png'));
  writeFileSync(join(post, 'fake.jpg'), 'not an image');
  copyFileSync(HEIC, join(post, 'phone.heic'));
});

afterEach(async () => {
  await dev?.close();
  dev = undefined;
  rmSync(dir, { recursive: true, force: true });
});

test('thumbnailOf makes a 240 px WebP and keys the cache by content hash', async () => {
  const cacheDir = join(dir, '.cache');
  const file = join(post, 'big.jpg');
  const first = await thumbnailOf({ file, cacheDir });
  assert.ok(first && !first.cached);
  const meta = await sharp(first.bytes).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height], ['webp', 240, 120]);
  const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
  assert.equal(first.hash, hash);
  assert.deepEqual(readdirSync(join(cacheDir, 'editor-thumbs')), [`${hash}.v${THUMB_VERSION}.webp`]);
  const second = await thumbnailOf({ file, cacheDir });
  assert.ok(second?.cached);
  assert.deepEqual(second.bytes, first.bytes);
  // The same bytes under another name share the entry.
  copyFileSync(file, join(post, 'copy.jpg'));
  assert.ok((await thumbnailOf({ file: join(post, 'copy.jpg'), cacheDir }))?.cached);
  assert.equal(readdirSync(join(cacheDir, 'editor-thumbs')).length, 1);
  assert.equal(await thumbnailOf({ file: join(post, 'fake.jpg'), cacheDir }), null);
  assert.ok(!existsSync(join(cacheDir, 'images')));
});

test('HEIC thumbnails work', async () => {
  const thumb = await thumbnailOf({ file: join(post, 'phone.heic'), cacheDir: join(dir, '.cache') });
  assert.ok(thumb);
  const meta = await sharp(thumb.bytes).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(Math.max(meta.width ?? 0, meta.height ?? 0), 240);
  // The sideways fixture is upright at 48 x 64.
  assert.ok((meta.height ?? 0) > (meta.width ?? 0));
});

test('GET .../images/{name}/thumb serves the WebP and writes nothing to .cache/images', async () => {
  /** @type {string[]} */
  const lines = [];
  dev = await startDev({
    configPath: join(dir, 'coffer.yaml'),
    port: 0,
    watch: false,
    edit: true,
    io: { out: (text) => lines.push(text), err: () => {} },
  });
  const url = dev.sites[0].url;
  const token = new URL(lines.join('').match(/editor: (\S+)/)?.[1] ?? 'http://x/').searchParams.get('token');
  const login = await fetch(`${url}/__coffer/edit/?token=${token}`, { redirect: 'manual' });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  const base = `${url}/__coffer/edit/api/blogs/devlog/post/deck/images`;
  const get = (/** @type {string} */ name) => fetch(`${base}/${name}/thumb`, { headers: { Cookie: cookie } });

  const images = join(dir, '.cache', 'images');
  const listing = () => (existsSync(images) ? readdirSync(images).sort() : []);
  const before = listing();

  const ok = await get('big.jpg');
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'image/webp');
  assert.equal((await sharp(Buffer.from(await ok.arrayBuffer())).metadata()).width, 240);

  const heic = await get('phone.heic');
  assert.equal(heic.status, 200);
  assert.equal((await sharp(Buffer.from(await heic.arrayBuffer())).metadata()).format, 'webp');

  const nested = await get(encodeURIComponent('sub/tall.png'));
  assert.equal(nested.status, 200);
  assert.equal((await sharp(Buffer.from(await nested.arrayBuffer())).metadata()).height, 240);

  assert.equal((await get('missing.jpg')).status, 404);
  assert.equal((await get('fake.jpg')).status, 404);
  assert.equal((await get(encodeURIComponent('..%2Fx'))).status, 400);
  assert.equal((await get(encodeURIComponent('../index.md'))).status, 400);
  assert.equal((await fetch(`${base}/big.jpg/thumb`)).status, 403);

  const thumbs = readdirSync(join(dir, '.cache', 'editor-thumbs'));
  assert.equal(thumbs.length, 3);
  assert.deepEqual(listing(), before);
});
