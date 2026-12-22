import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { startDev } from '../src/dev.js';
import { postDocument } from './helpers/post-document.js';
import { listDeck } from '../src/editor/deck.js';
import { thumbnailOf } from '../src/editor/thumbs.js';
import { solidImage } from './helpers/images.js';
import { ANIMATION, gifBytes } from './helpers/media.js';

const HEIC = fileURLToPath(new URL('./fixtures/sideways.heic', import.meta.url));

/** @type {string} */
let dir;
/** @type {string} */
let post;
/** @type {import('../src/dev.js').RunningDev | undefined} */
let dev;

/**
 * @param {string} front Extra front matter lines.
 * @param {string} body
 */
function writePost(front, body) {
  writeFileSync(join(post, 'index.md'), `---\ntitle: Deck\ndate: 2026-01-10\n${front}---\n\n${body}`);
}

function source() {
  return postDocument(join(post, 'index.md'));
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-deck-'));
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
  for (const name of ['a.jpg', 'b.png', 'poster.jpg', 'cover.jpg', 'commented.jpg', 'sub/c.webp']) {
    const format = name.endsWith('.png') ? 'png' : name.endsWith('.webp') ? 'webp' : 'jpeg';
    writeFileSync(join(post, name), await solidImage(40, 30, format));
  }
  copyFileSync(HEIC, join(post, 'phone.heic'));
  copyFileSync(HEIC, join(post, 'disguised.jpg'));
  writeFileSync(join(post, 'clip.mp4'), 'not really a video');
  writeFileSync(join(post, 'sub', 'clip2.webm'), 'x');
  writeFileSync(join(post, 'fake.jpg'), 'not an image');
  writeFileSync(join(post, 'notes.txt'), 'x');
});

afterEach(async () => {
  await dev?.close();
  dev = undefined;
  rmSync(dir, { recursive: true, force: true });
});

test('used comes from the engine: images, carousels, posters and cover', async () => {
  writePost(
    'cover: cover.jpg\n',
    '![one](a.jpg)\n\n:::carousel\n![two](b.png)\n![three](sub/c.webp)\n:::\n\n::video[Clip]{src=clip.mp4 poster=poster.jpg}\n',
  );
  const { images } = await listDeck({ document: source() });
  const byName = Object.fromEntries(images.map((card) => [card.name, card]));
  assert.deepEqual(byName['a.jpg'].used, [7]);
  assert.deepEqual(byName['b.png'].used, [10]);
  assert.deepEqual(byName['sub/c.webp'].used, [11]);
  assert.deepEqual(byName['poster.jpg'].used, [14]);
  assert.deepEqual(byName['cover.jpg'].used, [4]);
  assert.equal(byName['cover.jpg'].cover, true);
  assert.equal(byName['a.jpg'].cover, false);
  assert.deepEqual(byName['commented.jpg'].used, []);
});

test('a reference only inside an HTML comment does not make an image used', async () => {
  writePost('', '<!-- ![gone](commented.jpg) -->\n\n![shown](a.jpg)\n');
  const { images } = await listDeck({ document: source() });
  assert.deepEqual(images.find((card) => card.name === 'commented.jpg')?.used, []);
  assert.equal(images.find((card) => card.name === 'a.jpg')?.used.length, 1);
});

test('images: keys count as use', async () => {
  writePost('images:\n  b.png: { location: keep }\n', 'Text\n');
  const { images } = await listDeck({ document: source() });
  const card = images.find((entry) => entry.name === 'b.png');
  assert.deepEqual(card?.used, [5]);
  assert.deepEqual(card?.policy, { location: 'keep', camera: 'strip' });
});

test('files are judged by content; unused come first, then by name', async () => {
  writePost('', '![x](a.jpg)\n');
  const { images } = await listDeck({ document: source() });
  const names = images.map((card) => card.name);
  assert.deepEqual(names, ['b.png', 'commented.jpg', 'cover.jpg', 'disguised.jpg', 'phone.heic', 'poster.jpg', 'sub/c.webp', 'a.jpg']);
  assert.ok(!names.includes('fake.jpg'));
  assert.ok(!names.includes('notes.txt'));
  const heic = images.find((card) => card.name === 'disguised.jpg');
  assert.deepEqual([heic?.width, heic?.height], [48, 64]);
  const a = images.find((card) => card.name === 'a.jpg');
  assert.deepEqual([a?.width, a?.height, a?.gps, (a?.bytes ?? 0) > 0], [40, 30, false, true]);
});

test('video files are listed apart and are not cards', async () => {
  writePost('', '![x](a.jpg)\n');
  const deck = await listDeck({ document: source() });
  assert.deepEqual(deck.videos, [{ name: 'clip.mp4', bytes: 18, used: [] }, { name: 'sub/clip2.webm', bytes: 1, used: [] }]);
  assert.ok(deck.images.every((card) => !/\.(mp4|webm)$/.test(card.name)));
});

test('a video is used on the lines of its ::video directive', async () => {
  writePost('', 'Text\n\n::video[A walk]{src="clip.mp4"}\n');
  const deck = await listDeck({ document: source() });
  assert.deepEqual(deck.videos, [{ name: 'clip.mp4', bytes: 18, used: [8] }, { name: 'sub/clip2.webm', bytes: 1, used: [] }]);
});

test('a flat post has no deck', async () => {
  writePost('', 'Text\n');
  const deck = await listDeck({ document: { ...source(), flat: true } });
  assert.deepEqual(deck, { images: [], videos: [] });
});

test('GET api/{plugin}/{instance}/{kind}/{id}/images answers with the deck', async () => {
  writePost('', '![x](a.jpg)\n');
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
  const response = await fetch(`${url}/__coffer/edit/api/blogs/devlog/post/deck/images`, { headers: { Cookie: cookie } });
  assert.equal(response.status, 200);
  const deck = /** @type {{ images: { name: string, used: number[] }[], videos: unknown[] }} */ (await response.json());
  assert.equal(deck.images.find((card) => card.name === 'a.jpg')?.used[0], 6);
  assert.equal(deck.videos.length, 2);
  assert.equal((await fetch(`${url}/__coffer/edit/api/blogs/devlog/post/nope/images`, { headers: { Cookie: cookie } })).status, 404);
  assert.equal((await fetch(`${url}/__coffer/edit/api/blogs/devlog/post/deck/images`)).status, 403);
});

test('the deck lists a GIF, which the build accepts, with the size of one frame and a thumbnail', async () => {
  writeFileSync(join(post, 'spin.gif'), gifBytes(ANIMATION));
  writePost('', '![spin](spin.gif)' + String.fromCharCode(10));
  const { images } = await listDeck({ document: source() });
  const card = images.find((entry) => entry.name === 'spin.gif');
  assert.deepEqual([card?.width, card?.height, card?.used], [ANIMATION.width, ANIMATION.height, [6]]);
  assert.ok(await thumbnailOf({ file: join(post, 'spin.gif'), cacheDir: join(dir, '.cache') }));
});

test('an images: entry is found by its key, not by a name inside another key', async () => {
  writeFileSync(join(post, 'ba.jpg'), await solidImage(40, 30, 'jpeg'));
  writePost('images:\n  ba.jpg: { location: keep }\n  "a.jpg": { location: keep }\n  ./b.png: { location: keep }\n', 'Text\n');
  const { images } = await listDeck({ document: source() });
  const used = Object.fromEntries(images.map((card) => [card.name, card.used]));
  assert.deepEqual([used['ba.jpg'], used['a.jpg'], used['b.png']], [[5], [6], [7]]);
});
