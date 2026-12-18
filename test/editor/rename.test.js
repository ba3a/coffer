import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

import { startDev } from '../../src/dev.js';
import { postDocument } from '../helpers/post-document.js';
import { RenameError, renameImage } from '../../src/editor/rename.js';
import { rewriteReferences } from '../../src/editor/rewrite-references.js';
import { versionOf } from '../../src/editor/save.js';
import { looksLikeCameraName, prefillName } from '../../src/editor/assets/insert.js';
import { slugify } from '../../src/slugify.js';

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

const POST = `---
title: A post
date: 2026-01-10
cover: img-4021.jpg
images:
  img-4021.jpg:
    location: keep
  "other.jpg":
    location: strip
---

![A gauge](img-4021.jpg "Caption")

:::carousel[Two]
![One](./img-4021.jpg)

![Other](other.jpg)
:::

::video[Glue]{src="glue.mp4" poster="img-4021.jpg"}

:::video[Glue again]{src="glue.mp4" poster='img-4021.jpg'}
:::

<!-- ![Hidden](img-4021.jpg) -->

\`\`\`
![Code](img-4021.jpg)
\`\`\`
`;

/** @type {string} */
let dir;
/** @type {import('../../src/dev.js').RunningDev | undefined} */
let dev;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-rename-'));
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  mkdirSync(join(dir, 'content/devlog/live'), { recursive: true });
  writeFileSync(join(dir, 'content/devlog/live/index.md'), POST);
  const base = { width: 8, height: 6, channels: /** @type {3} */ (3) };
  writeFileSync(join(dir, 'content/devlog/live/img-4021.jpg'), await sharp({ create: { ...base, background: '#a33' } }).jpeg().toBuffer());
  writeFileSync(join(dir, 'content/devlog/live/other.jpg'), await sharp({ create: { ...base, background: '#33a' } }).jpeg().toBuffer());
  writeFileSync(join(dir, 'content/devlog/live/glue.mp4'), 'video');
});

afterEach(async () => {
  await dev?.close();
  dev = undefined;
  rmSync(dir, { recursive: true, force: true });
});

const folder = () => join(dir, 'content/devlog/live');
const source = () => postDocument(join(folder(), 'index.md'));
const version = () => versionOf(readFileSync(join(folder(), 'index.md')));

test('rewriting changes text, carousel, both poster forms, cover, images keys and comments', () => {
  const text = rewriteReferences(POST, 'img-4021.jpg', 'a-gauge.jpg');
  assert.match(text, /^cover: a-gauge\.jpg$/m);
  assert.match(text, /^ {2}a-gauge\.jpg:$/m);
  assert.match(text, /^ {2}"other\.jpg":$/m);
  assert.match(text, /^!\[A gauge\]\(a-gauge\.jpg "Caption"\)$/m);
  assert.match(text, /^!\[One\]\(\.\/a-gauge\.jpg\)$/m);
  assert.match(text, /^!\[Other\]\(other\.jpg\)$/m);
  assert.match(text, /::video\[Glue\]\{src="glue\.mp4" poster="a-gauge\.jpg"\}/);
  assert.match(text, /:::video\[Glue again\]\{src="glue\.mp4" poster='a-gauge\.jpg'\}/);
  assert.match(text, /<!-- !\[Hidden\]\(a-gauge\.jpg\) -->/);
  // Code is text, not a reference; the video source is never touched.
  assert.match(text, /!\[Code\]\(img-4021\.jpg\)/);
  assert.match(text, /src="glue\.mp4"/);
});

test('a reference to another file stays as it is', () => {
  const text = '![a](img-4021.jpg.bak)\n\n![b](sub/img-4021.jpg)\n\n![c](https://x.example/img-4021.jpg)\n';
  assert.equal(rewriteReferences(text, 'img-4021.jpg', 'new.jpg'), text);
});

test('rename moves the file and rewrites the post in one save', () => {
  const result = renameImage({ document: source(), name: 'img-4021.jpg', to: 'A Gauge', baseVersion: version() });
  assert.equal(result.ok, true);
  assert.ok(result.ok);
  assert.equal(result.name, 'a-gauge.jpg');
  assert.equal(existsSync(join(folder(), 'img-4021.jpg')), false);
  assert.equal(existsSync(join(folder(), 'a-gauge.jpg')), true);
  const saved = readFileSync(join(folder(), 'index.md'), 'utf8');
  assert.equal(saved, result.text);
  assert.equal(result.version, version());
  assert.doesNotMatch(saved.replace(/```[\s\S]*?```/, ''), /img-4021/);
});

test('an existing name is refused and nothing changes', () => {
  const before = readFileSync(join(folder(), 'index.md'), 'utf8');
  assert.throws(
    () => renameImage({ document: source(), name: 'img-4021.jpg', to: 'Other.jpg', baseVersion: version() }),
    (error) => error instanceof RenameError && error.status === 409 && /already exists/.test(error.message),
  );
  assert.equal(existsSync(join(folder(), 'img-4021.jpg')), true);
  assert.equal(readFileSync(join(folder(), 'index.md'), 'utf8'), before);
});

test('video files are never renamed, and no name becomes a video name', () => {
  assert.throws(() => renameImage({ document: source(), name: 'glue.mp4', to: 'x.jpg', baseVersion: version() }), RenameError);
  assert.throws(() => renameImage({ document: source(), name: 'img-4021.jpg', to: 'clip.mp4', baseVersion: version() }), RenameError);
  assert.throws(() => renameImage({ document: source(), name: 'img-4021.jpg', to: '../x.jpg', baseVersion: version() }));
  assert.equal(readFileSync(join(folder(), 'glue.mp4'), 'utf8'), 'video');
  assert.equal(existsSync(join(folder(), 'img-4021.jpg')), true);
});

test('a stale version renames nothing', () => {
  const result = renameImage({ document: source(), name: 'img-4021.jpg', to: 'new', baseVersion: 'stale' });
  assert.equal(result.ok, false);
  assert.equal(existsSync(join(folder(), 'img-4021.jpg')), true);
});

test('the route renames, refuses an existing name and refuses a video', async () => {
  /** @type {string[]} */
  const lines = [];
  dev = await startDev({ configPath: join(dir, 'coffer.yaml'), port: 0, watch: false, edit: true, io: { out: (t) => lines.push(t), err: () => {} } });
  const token = /token=([\w-]{43})/.exec(lines.join('\n'))?.[1];
  const url = dev.sites[0].url;
  const login = await fetch(`${url}/__coffer/edit/?token=${token}`, { redirect: 'manual' });
  const cookie = /** @type {string} */ (login.headers.get('set-cookie')).split(';')[0];
  /** @param {string} name @param {object} body */
  const call = (name, body) =>
    fetch(`${url}/__coffer/edit/api/blogs/devlog/post/live/images/${encodeURIComponent(name)}/rename`, {
      method: 'POST',
      headers: { Cookie: cookie, 'X-Coffer-Editor': '1', Origin: new URL(url).origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  assert.equal((await call('img-4021.jpg', { to: 'other.jpg', baseVersion: version() })).status, 409);
  assert.equal((await call('glue.mp4', { to: 'x.jpg', baseVersion: version() })).status, 400);
  const ok = await call('img-4021.jpg', { to: 'a-gauge', baseVersion: version() });
  assert.equal(ok.status, 200);
  const body = /** @type {any} */ (await ok.json());
  assert.equal(body.name, 'a-gauge.jpg');
  assert.match(body.text, /cover: a-gauge\.jpg/);
  assert.equal(body.version, version());
  const stale = await call('a-gauge.jpg', { to: 'again', baseVersion: 'old' });
  assert.equal(stale.status, 409);
  assert.equal(/** @type {any} */ (await stale.json()).version, version());
});

test('camera-like names are pre-filled from the alt text, others are not', () => {
  for (const name of ['img-4021', 'IMG_4021.JPG', 'dsc01234', 'pxl_20260101_120000', 'pasted-20260601-143009.png', 'sub/DSC_0042.jpg']) {
    assert.equal(looksLikeCameraName(name), true, name);
  }
  for (const name of ['a-marking-gauge', 'ridge.jpg', 'images-of-mist', 'dovetail-2']) {
    assert.equal(looksLikeCameraName(name), false, name);
  }
  assert.equal(prefillName({ current: 'img-4021', alt: 'A marking gauge on the bench.', slugify }), 'a-marking-gauge-on-the-bench');
  assert.equal(prefillName({ current: 'ridge', alt: 'A marking gauge', slugify }), null);
  assert.equal(prefillName({ current: 'img-4021', alt: '!!!', slugify }), null);
});
