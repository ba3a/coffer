import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { startDev } from '../../src/dev.js';
import { videoMarkdown } from '../../src/editor/assets/deck.js';
import { postDocument } from '../helpers/post-document.js';
import { listDeck } from '../../src/editor/deck.js';
import { ACCEPT_ATTRIBUTE } from '../../src/editor/names.js';
import { UploadError, saveUpload } from '../../src/editor/upload.js';
import { solidImage } from '../helpers/images.js';
import { mp4Bytes, webmBytes } from '../helpers/media.js';

/** @param {string} [extra] More site keys. */
const config = (extra = '') => `sites:
  - id: pro
    baseUrl: https://pro.example
    typography: { enabled: false }
    lang: en
    timezone: UTC
    title: Pro
    contentDir: content
${extra}    blogs:
      - { id: devlog, dir: content/devlog, prefix: devlog }
`;

/** @type {string} */
let dir;
/** @type {import('../../src/dev.js').RunningDev | undefined} */
let dev;

const mp4 = mp4Bytes('walk');
const webm = webmBytes('tour');
const LFS = Buffer.from('version https://git-lfs.github.com/spec/v1\noid sha256:4d7a214614ab2935c943f9e0ff69d22eadbb8f32b1258daaa5e2ca24d17e2393\nsize 12345\n');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-video-upload-'));
  writeFileSync(join(dir, 'coffer.yaml'), config());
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

test('an MP4 and a WebM are saved unchanged beside the post, under a safe name that keeps the extension', async () => {
  assert.deepEqual(await saveUpload({ folder: folder(), fileName: 'My Walk.MP4', body: body(mp4) }), {
    name: 'my-walk.mp4',
    existing: false,
    kind: 'video',
    bytes: mp4.length,
  });
  assert.deepEqual(await saveUpload({ folder: folder(), fileName: 'tour.webm', body: body(webm) }), {
    name: 'tour.webm',
    existing: false,
    kind: 'video',
    bytes: webm.length,
  });
  assert.ok(readFileSync(join(folder(), 'my-walk.mp4')).equals(mp4));
  assert.ok(readFileSync(join(folder(), 'tour.webm')).equals(webm));
  // The same bytes write nothing; another file never overwrites one that exists.
  assert.deepEqual(await saveUpload({ folder: folder(), fileName: 'again.mp4', body: body(mp4) }), {
    name: 'my-walk.mp4',
    existing: true,
    kind: 'video',
    bytes: mp4.length,
  });
  const other = mp4Bytes('other');
  assert.equal((await saveUpload({ folder: folder(), fileName: 'my-walk.mp4', body: body(other) })).name, 'my-walk-2.mp4');
  assert.ok(readFileSync(join(folder(), 'my-walk.mp4')).equals(mp4));
  assert.deepEqual(names(), ['index.md', 'my-walk-2.mp4', 'my-walk.mp4', 'tour.webm']);
});

test('a file with a video name and other content is refused with the reason, and leaves nothing', async () => {
  const jpeg = await solidImage(8, 6, 'jpeg');
  /** @type {[string, Buffer, string][]} */
  const cases = [
    ['walk.mp4', jpeg, 'walk.mp4: this is not an MP4 file: its content does not start with an ftyp box'],
    ['walk.webm', mp4, 'walk.webm: this is not a WebM file: its content does not start with an EBML header'],
    ['walk.mp4', webm, 'walk.mp4: this is not an MP4 file: its content does not start with an ftyp box'],
    ['walk.mp4', LFS, 'walk.mp4: this is a Git LFS pointer, not the file it stands for; fetch the real file (git lfs pull) and add it again'],
    ['clip.mkv', webm, 'clip.mkv: this is a video; a video file must have the extension .mp4 or .webm of its format'],
    [
      'notes.txt',
      Buffer.from('hello world, not an image at all, and not a video either'),
      'notes.txt: this is not an image or video coffer accepts; coffer accepts JPEG, PNG, APNG, WebP, GIF and HEIC images and MP4 and WebM videos',
    ],
  ];
  for (const [name, bytes, message] of cases) {
    await assert.rejects(
      saveUpload({ folder: folder(), fileName: name, body: body(bytes) }),
      (error) => error instanceof UploadError && error.status === 415 && error.message === message,
      name,
    );
  }
  // A short file is judged by what it has.
  await assert.rejects(saveUpload({ folder: folder(), fileName: 'tiny.webm', body: body(Buffer.from('abc')) }), /not a WebM file/);
  assert.deepEqual(names(), ['index.md']);
});

test('the upload limit holds for a video', async () => {
  await assert.rejects(
    saveUpload({ folder: folder(), fileName: 'big.mp4', body: body(mp4), maxBytes: mp4.length - 1 }),
    (error) => error instanceof UploadError && error.status === 413,
  );
  assert.deepEqual(names(), ['index.md']);
});

test('the deck lists videos with the lines that play them, and the line the editor inserts plays the file', async () => {
  writeFileSync(join(folder(), 'walk.mp4'), mp4);
  writeFileSync(join(folder(), 'tour.webm'), webm);
  writeFileSync(join(folder(), 'index.md'), `---\ntitle: A post\ndate: 2026-01-10\n---\n\n${videoMarkdown('walk.mp4')}\n`);
  const source = postDocument(join(folder(), 'index.md'));
  const deck = await listDeck({ document: source });
  assert.deepEqual(deck.videos, [
    { name: 'tour.webm', bytes: webm.length, used: [] },
    { name: 'walk.mp4', bytes: mp4.length, used: [6] },
  ]);
  assert.deepEqual(deck.images, []);
  assert.equal(videoMarkdown('walk.mp4'), '::video{src="walk.mp4"}');
  assert.equal(videoMarkdown('sub/clip.webm'), '::video{src="sub/clip.webm"}');
});

test('the file picker offers MP4 and WebM', () => {
  const accepted = ACCEPT_ATTRIBUTE.split(',');
  for (const entry of ['video/mp4', 'video/webm', '.mp4', '.webm']) assert.ok(accepted.includes(entry), entry);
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
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  return { url, headers: { Cookie: cookie, 'X-Coffer-Editor': '1', Origin: new URL(url).origin } };
}

test('the route returns a video entry, and the preview plays the video the inserted line names', async () => {
  const { url, headers } = await start();
  const api = `${url}/__coffer/edit/api/blogs/devlog/post/live`;
  const answer = await fetch(`${api}/images`, { method: 'POST', headers: { ...headers, 'X-File-Name': 'walk.mp4' }, body: mp4 });
  assert.equal(answer.status, 201);
  assert.deepEqual(await answer.json(), { kind: 'video', name: 'walk.mp4', bytes: mp4.length, used: [], existing: false });
  const again = await fetch(`${api}/images`, { method: 'POST', headers: { ...headers, 'X-File-Name': 'copy.mp4' }, body: mp4 });
  assert.equal(again.status, 200);
  assert.equal(/** @type {any} */ (await again.json()).name, 'walk.mp4');
  const refused = await fetch(`${api}/images`, { method: 'POST', headers: { ...headers, 'X-File-Name': 'fake.webm' }, body: mp4 });
  assert.equal(refused.status, 415);
  assert.equal(/** @type {any} */ (await refused.json()).error, 'fake.webm: this is not a WebM file: its content does not start with an EBML header');
  assert.deepEqual(names(), ['index.md', 'walk.mp4']);

  writeFileSync(join(folder(), 'index.md'), `---\ntitle: A post\ndate: 2026-01-10\n---\n\nText.\n\n${videoMarkdown('walk.mp4')}\n`);
  await dev?.rebuild();
  const html = await (await fetch(`${url}/devlog/live/`)).text();
  const src = /<video[^>]*>\s*<source src="([^"]+)" type="video\/mp4">/.exec(html)?.[1];
  assert.ok(src, 'the page has the video');
  const shown = Buffer.from(await (await fetch(new URL(src, `${url}/devlog/live/`))).arrayBuffer());
  assert.ok(shown.equals(mp4), 'the preview serves the file unchanged');
  const deck = /** @type {any} */ (await (await fetch(`${api}/images`, { headers })).json());
  assert.deepEqual(deck.videos, [{ name: 'walk.mp4', bytes: mp4.length, used: [8] }]);
});

test('a video over maxMediaFileBytes is saved with a warning that names the limit', async () => {
  writeFileSync(join(dir, 'coffer.yaml'), config(`    maxMediaFileBytes: ${mp4.length - 1}\n`));
  const { url, headers } = await start();
  const api = `${url}/__coffer/edit/api/blogs/devlog/post/live`;
  const answer = await fetch(`${api}/images`, { method: 'POST', headers: { ...headers, 'X-File-Name': 'walk.mp4' }, body: mp4 });
  assert.equal(answer.status, 201);
  const saved = /** @type {any} */ (await answer.json());
  assert.equal(saved.name, 'walk.mp4');
  assert.match(saved.warning, /^walk\.mp4 is \d+ bytes, over the limit of \d+ bytes \(site setting maxMediaFileBytes; .*\)\. The file is saved, but the build fails while a text uses it\.$/);
  assert.ok(readFileSync(join(folder(), 'walk.mp4')).equals(mp4));
  const small = webmBytes('x');
  assert.ok(small.length < mp4.length - 1);
  const fits = /** @type {any} */ (await (await fetch(`${api}/images`, { method: 'POST', headers: { ...headers, 'X-File-Name': 'x.webm' }, body: small })).json());
  assert.equal(fits.warning, undefined);
});
