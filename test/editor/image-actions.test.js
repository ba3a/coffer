import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

import { startDev } from '../../src/dev.js';
import { setFrontMatterKey } from '../../src/editor/front-matter.js';
import { postDocument } from '../helpers/post-document.js';
import { ImageActionError, deleteImage, setCover } from '../../src/editor/image-actions.js';
import { versionOf } from '../../src/editor/save.js';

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
# keep this comment
summary: Short
---

![A gauge](used.jpg)

::video[Glue]{src="glue.mp4" poster="poster.jpg"}

<!-- ![Hidden](hidden.jpg) -->
`;

/** @type {string} */
let dir;
/** @type {import('../../src/dev.js').RunningDev | undefined} */
let dev;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-actions-'));
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  mkdirSync(join(dir, 'content/devlog/live'), { recursive: true });
  writeFileSync(join(dir, 'content/devlog/live/index.md'), POST);
  const base = { width: 8, height: 6, channels: /** @type {3} */ (3) };
  for (const name of ['used', 'poster', 'hidden', 'free']) {
    writeFileSync(join(dir, `content/devlog/live/${name}.jpg`), await sharp({ create: { ...base, background: '#a33' } }).jpeg().toBuffer());
  }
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

test('a key is set, replaced and removed; the rest of the YAML stays', () => {
  const set = /** @type {string} */ (setFrontMatterKey(POST, 'cover', 'used.jpg'));
  assert.match(set, /^cover: used\.jpg$/m);
  assert.match(set, /# keep this comment/);
  assert.match(set, /^summary:/m);
  assert.ok(set.endsWith(POST.slice(POST.indexOf('\n---\n') + 1)));
  const replaced = /** @type {string} */ (setFrontMatterKey(set, 'cover', 'free.jpg'));
  assert.equal(replaced.match(/^cover:/gm)?.length, 1);
  assert.match(replaced, /^cover: free\.jpg$/m);
  assert.equal(setFrontMatterKey(replaced, 'cover', null), POST);
  assert.equal(setFrontMatterKey('no front matter', 'cover', 'a.jpg'), null);
});

test('set and remove cover change the front matter', () => {
  const set = setCover({ document: source(), name: 'free.jpg', baseVersion: version() });
  assert.ok(set.ok);
  assert.match(readFileSync(join(folder(), 'index.md'), 'utf8'), /^cover: free\.jpg$/m);
  assert.equal(set.version, version());
  assert.match(set.text, /^cover: free\.jpg$/m);
  const removed = setCover({ document: source(), name: null, baseVersion: version() });
  assert.ok(removed.ok);
  assert.equal(readFileSync(join(folder(), 'index.md'), 'utf8'), POST);
});

test('cover refuses a video, a missing file and a stale version', () => {
  assert.throws(() => setCover({ document: source(), name: 'glue.mp4', baseVersion: version() }), ImageActionError);
  assert.throws(() => setCover({ document: source(), name: 'none.jpg', baseVersion: version() }), ImageActionError);
  assert.equal(setCover({ document: source(), name: 'free.jpg', baseVersion: 'old' }).ok, false);
  assert.equal(readFileSync(join(folder(), 'index.md'), 'utf8'), POST);
});

test('delete is refused while used, a poster included', async () => {
  for (const name of ['used.jpg', 'poster.jpg']) {
    await assert.rejects(
      deleteImage({ document: source(), name }),
      (error) => error instanceof ImageActionError && error.status === 409 && /** @type {any} */ (error.extra).used.length > 0,
      name,
    );
    assert.equal(existsSync(join(folder(), name)), true);
  }
});

test('a cover is used, and a commented reference is not', async () => {
  setCover({ document: source(), name: 'free.jpg', baseVersion: version() });
  await assert.rejects(deleteImage({ document: source(), name: 'free.jpg' }), (error) => error instanceof ImageActionError && error.status === 409);
  await deleteImage({ document: source(), name: 'hidden.jpg' });
  assert.equal(existsSync(join(folder(), 'hidden.jpg')), false);
});

test('the routes set the cover, refuse a used image and a video, and delete a free image', async () => {
  /** @type {string[]} */
  const lines = [];
  dev = await startDev({ configPath: join(dir, 'coffer.yaml'), port: 0, watch: false, edit: true, io: { out: (t) => lines.push(t), err: () => {} } });
  const token = /token=([\w-]{43})/.exec(lines.join('\n'))?.[1];
  const url = dev.sites[0].url;
  const login = await fetch(`${url}/__coffer/edit/?token=${token}`, { redirect: 'manual' });
  const cookie = /** @type {string} */ (login.headers.get('set-cookie')).split(';')[0];
  const headers = { Cookie: cookie, 'X-Coffer-Editor': '1', Origin: new URL(url).origin, 'Content-Type': 'application/json' };
  const api = `${url}/__coffer/edit/api/blogs/devlog/post/live`;
  const remove = (/** @type {string} */ name) => fetch(`${api}/images/${encodeURIComponent(name)}`, { method: 'DELETE', headers });
  const cover = (/** @type {object} */ body) => fetch(`${api}/cover`, { method: 'POST', headers, body: JSON.stringify(body) });

  const set = await cover({ name: 'free.jpg', baseVersion: version() });
  assert.equal(set.status, 200);
  assert.match(/** @type {any} */ (await set.json()).text, /^cover: free\.jpg$/m);
  assert.equal((await remove('free.jpg')).status, 409, 'cover is used');
  const cleared = await cover({ name: null, baseVersion: version() });
  assert.equal(cleared.status, 200);
  assert.doesNotMatch(readFileSync(join(folder(), 'index.md'), 'utf8'), /^cover:/m);

  const used = await remove('used.jpg');
  assert.equal(used.status, 409);
  assert.deepEqual(/** @type {any} */ (await used.json()).used, [8]);
  assert.equal((await remove('poster.jpg')).status, 409);
  assert.equal((await remove('glue.mp4')).status, 400);
  assert.equal(readFileSync(join(folder(), 'glue.mp4'), 'utf8'), 'video');
  assert.equal((await remove('..%2Findex.md')).status, 400);
  assert.equal(existsSync(join(folder(), 'index.md')), true);

  assert.equal((await remove('free.jpg')).status, 200);
  assert.equal(existsSync(join(folder(), 'free.jpg')), false);
  const noHeader = await fetch(`${api}/images/hidden.jpg`, { method: 'DELETE', headers: { Cookie: cookie, Origin: headers.Origin } });
  assert.ok(noHeader.status >= 400);
  assert.equal(existsSync(join(folder(), 'hidden.jpg')), true);
});
