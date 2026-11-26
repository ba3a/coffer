import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import sharp from 'sharp';

import { startDev } from '../../src/dev.js';
import { freeName, pastedName, sanitizeName } from '../../src/editor/names.js';
import { UploadError, saveUpload } from '../../src/editor/upload.js';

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

/** @type {Buffer} */
let jpeg;
/** @type {Buffer} */
let png;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-upload-'));
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  mkdirSync(join(dir, 'content/devlog/live'), { recursive: true });
  writeFileSync(join(dir, 'content/devlog/live/index.md'), '---\ntitle: A post\ndate: 2026-01-10\n---\n\nText.\n');
  writeFileSync(join(dir, 'content/devlog/flat.md'), '---\ntitle: Flat\ndate: 2026-01-10\n---\n\nText.\n');
  const base = { create: { width: 8, height: 6, channels: /** @type {3} */ (3), background: '#a33' } };
  jpeg = await sharp(base).jpeg().toBuffer();
  png = await sharp(base).png().toBuffer();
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

test('names are made safe', () => {
  assert.equal(sanitizeName('IMG 4021.HEIC'), 'img-4021.heic');
  assert.equal(sanitizeName('C:\\photos\\My Photo (1).JPG'), 'my-photo--1-.jpg');
  assert.equal(sanitizeName('../.hidden.png'), 'hidden.png');
  assert.equal(pastedName(new Date(2026, 5, 1, 9, 5, 7)), 'pasted-20260601-090507.png');
  assert.equal(freeName('a.jpg', (n) => n === 'a.jpg' || n === 'a-2.jpg'), 'a-3.jpg');
});

test('IMG 4021.HEIC is saved as img-4021.heic', async () => {
  // A HEIC `ftyp` box is enough for the content check.
  const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(12)]);
  const result = await saveUpload({ folder: folder(), fileName: 'IMG 4021.HEIC', body: body(heic) });
  assert.deepEqual(result, { name: 'img-4021.heic', existing: false });
  assert.deepEqual(readFileSync(join(folder(), 'img-4021.heic')), heic);
  assert.deepEqual(names(), ['img-4021.heic', 'index.md']);
});

test('a nameless paste is called pasted-{stamp}.png', async () => {
  const result = await saveUpload({ folder: folder(), fileName: undefined, body: body(png), now: new Date(2026, 5, 1, 14, 30, 9) });
  assert.equal(result.name, 'pasted-20260601-143009.png');
});

test('a name clash gets -2, -3 and never overwrites', async () => {
  const other = await sharp({ create: { width: 9, height: 9, channels: /** @type {3} */ (3), background: '#33a' } }).jpeg().toBuffer();
  const third = await sharp({ create: { width: 7, height: 9, channels: /** @type {3} */ (3), background: '#3a3' } }).jpeg().toBuffer();
  await saveUpload({ folder: folder(), fileName: 'a.jpg', body: body(jpeg) });
  assert.equal((await saveUpload({ folder: folder(), fileName: 'A.JPG', body: body(other) })).name, 'a-2.jpg');
  assert.equal((await saveUpload({ folder: folder(), fileName: 'a.jpg', body: body(third) })).name, 'a-3.jpg');
  assert.deepEqual(readFileSync(join(folder(), 'a.jpg')), jpeg);
});

test('a name never clashes with a video file', async () => {
  writeFileSync(join(folder(), 'clip.mp4'), 'video');
  writeFileSync(join(folder(), 'clip.jpg.mp4'), 'video');
  writeFileSync(join(folder(), 'photo.jpg'), 'not an image');
  const result = await saveUpload({ folder: folder(), fileName: 'photo.jpg', body: body(jpeg) });
  assert.equal(result.name, 'photo-2.jpg');
  assert.equal(readFileSync(join(folder(), 'clip.mp4'), 'utf8'), 'video');
});

test('same bytes write nothing and name the existing file', async () => {
  await saveUpload({ folder: folder(), fileName: 'first.png', body: body(png) });
  const before = names();
  const again = await saveUpload({ folder: folder(), fileName: 'second.png', body: body(png) });
  assert.deepEqual(again, { name: 'first.png', existing: true });
  assert.deepEqual(names(), before);
});

test('GIF and video files are refused with the reasons of the spec', async () => {
  const gif = Buffer.from('GIF89a\u0001\u0000\u0001\u0000', 'latin1');
  await assert.rejects(
    saveUpload({ folder: folder(), fileName: 'photo.gif', body: body(gif) }),
    (error) => error instanceof UploadError && error.status === 415 && error.message === 'photo.gif: GIF is not accepted; coffer accepts JPEG, PNG, WebP and HEIC',
  );
  // A GIF under a JPEG name is still a GIF: the bytes decide.
  await assert.rejects(saveUpload({ folder: folder(), fileName: 'photo.jpg', body: body(gif) }), /GIF is not accepted/);
  for (const name of ['walk.mp4', 'walk.webm']) {
    await assert.rejects(
      saveUpload({ folder: folder(), fileName: name, body: body(jpeg) }),
      (error) =>
        error instanceof UploadError &&
        error.status === 415 &&
        error.message === `${name}: the editor does not add videos yet; copy the file beside the post and write ::video[What it shows]{src="${name}"}`,
    );
  }
  await assert.rejects(saveUpload({ folder: folder(), fileName: 'notes.txt', body: body(Buffer.from('hello world, not an image at all, no')) }), /not an image coffer accepts/);
  assert.deepEqual(names(), ['index.md']);
});

test('a file over the cap is refused and leaves nothing', async () => {
  await assert.rejects(
    saveUpload({ folder: folder(), fileName: 'big.jpg', body: body(Buffer.concat([jpeg, Buffer.alloc(1000)])), maxBytes: 500 }),
    (error) => error instanceof UploadError && error.status === 413,
  );
  await assert.rejects(saveUpload({ folder: folder(), fileName: 'big.jpg', body: body(jpeg), contentLength: 600, maxBytes: 500 }), /over the limit/);
  assert.deepEqual(names(), ['index.md']);
});

test('a failing stream leaves no file', async () => {
  async function* broken() {
    yield jpeg;
    throw new Error('aborted');
  }
  await assert.rejects(saveUpload({ folder: folder(), fileName: 'cut.jpg', body: broken() }), /aborted/);
  assert.deepEqual(names(), ['index.md']);
});

/**
 * @returns {Promise<{ url: string, cookie: string }>}
 */
async function start() {
  /** @type {string[]} */
  const lines = [];
  dev = await startDev({ configPath: join(dir, 'coffer.yaml'), port: 0, watch: false, edit: true, io: { out: (t) => lines.push(t), err: () => {} } });
  const token = new URL(lines.join('').match(/editor: (\S+)/)?.[1] ?? 'http://x/').searchParams.get('token');
  const url = dev.sites[0].url;
  const login = await fetch(`${url}/__coffer/edit/?token=${token}`, { redirect: 'manual' });
  return { url, cookie: (login.headers.get('set-cookie') ?? '').split(';')[0] };
}

/**
 * @param {{ url: string, cookie: string }} session
 * @param {string} path
 * @param {Buffer} bytes
 * @param {Record<string, string>} [headers]
 */
function post(session, path, bytes, headers = {}) {
  return fetch(`${session.url}/__coffer/edit/api/posts/devlog/${path}/images`, {
    method: 'POST',
    headers: { Cookie: session.cookie, 'X-Coffer-Editor': '1', Origin: new URL(session.url).origin, ...headers },
    body: bytes,
  });
}

test('the route saves an image, returns its card, and the same bytes return the existing card', async () => {
  const session = await start();
  const first = await post(session, 'live', jpeg, { 'X-File-Name': encodeURIComponent('IMG 4021.JPG') });
  assert.equal(first.status, 201);
  const card = /** @type {any} */ (await first.json());
  assert.equal(card.name, 'img-4021.jpg');
  assert.equal(card.width, 8);
  assert.equal(card.existing, false);
  const again = await post(session, 'live', jpeg, { 'X-File-Name': 'other.jpg' });
  assert.equal(again.status, 200);
  const existing = /** @type {any} */ (await again.json());
  assert.equal(existing.name, 'img-4021.jpg');
  assert.equal(existing.existing, true);
  assert.deepEqual(names(), ['img-4021.jpg', 'index.md']);
});

test('the route refuses GIF with 415 and a flat post with 409', async () => {
  const session = await start();
  const gif = await post(session, 'live', Buffer.from('GIF89a\u0001\u0000\u0001\u0000', 'latin1'), { 'X-File-Name': 'photo.gif' });
  assert.equal(gif.status, 415);
  assert.match(/** @type {any} */ (await gif.json()).error, /GIF is not accepted/);
  const video = await post(session, 'live', jpeg, { 'X-File-Name': 'walk.mp4' });
  assert.equal(video.status, 415);
  assert.match(/** @type {any} */ (await video.json()).error, /does not add videos yet/);
  assert.equal((await post(session, 'flat', jpeg, { 'X-File-Name': 'a.jpg' })).status, 409);
  assert.equal((await post(session, 'missing', jpeg, { 'X-File-Name': 'a.jpg' })).status, 404);
  assert.deepEqual(names(), ['index.md']);
});

test('the route refuses an announced size over 100 MB without reading the body', async () => {
  const session = await start();
  const status = await new Promise((resolve, reject) => {
    const target = new URL(`${session.url}/__coffer/edit/api/posts/devlog/live/images`);
    const request = httpRequest(
      target,
      {
        method: 'POST',
        headers: {
          Cookie: session.cookie,
          'X-Coffer-Editor': '1',
          Origin: target.origin,
          'X-File-Name': 'huge.jpg',
          'Content-Length': String(101 * 1024 * 1024),
        },
      },
      (response) => {
        response.resume();
        resolve(response.statusCode);
        request.destroy();
      },
    );
    request.on('error', (error) => (/** @type {NodeJS.ErrnoException} */ (error).code === 'ECONNRESET' ? undefined : reject(error)));
    request.flushHeaders();
  });
  assert.equal(status, 413);
  assert.deepEqual(names(), ['index.md']);
});

test('an interrupted upload leaves no file', async () => {
  const session = await start();
  const target = new URL(`${session.url}/__coffer/edit/api/posts/devlog/live/images`);
  await new Promise((resolve) => {
    const request = httpRequest(target, {
      method: 'POST',
      headers: {
        Cookie: session.cookie,
        'X-Coffer-Editor': '1',
        Origin: target.origin,
        'X-File-Name': 'cut.jpg',
        'Content-Length': String(jpeg.length + 5000),
      },
    });
    request.on('error', () => {});
    request.on('close', resolve);
    request.write(jpeg, () => setTimeout(() => request.destroy(), 100));
  });
  // The server cleans up when it sees the broken connection.
  for (let i = 0; i < 40 && names().length > 1; i += 1) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(names(), ['index.md']);
});
