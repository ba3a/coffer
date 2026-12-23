import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { startDev } from '../../src/dev.js';
import { ImageActionError } from '../../src/editor/image-actions.js';
import { postDocument } from '../helpers/post-document.js';
import { describeLocation, setImagePolicy, withImagePolicy } from '../../src/editor/location.js';
import { versionOf } from '../../src/editor/save.js';
import { menuItems, runMenuAction } from '../../src/editor/assets/deck.js';
import { panelModel } from '../../src/editor/assets/location-panel.js';
import { PHOTO_POSITION, TINY_JPEG, geotaggedCopy, geotaggedHeic, geotaggedPhoto } from '../helpers/images.js';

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
tags: [wood]
summary: Short
---

![A gauge](gps.jpg)
`;

/** @type {string} */
let dir;
/** @type {import('../../src/dev.js').RunningDev | undefined} */
let dev;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-location-'));
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  mkdirSync(join(dir, 'content/devlog/live'), { recursive: true });
  writeFileSync(join(dir, 'content/devlog/live/index.md'), POST);
  writeFileSync(join(dir, 'content/devlog/live/gps.jpg'), await geotaggedPhoto());
  writeFileSync(join(dir, 'content/devlog/live/plain.jpg'), TINY_JPEG);
  writeFileSync(join(dir, 'content/devlog/live/glue.mp4'), 'video');
});

afterEach(async () => {
  await dev?.close();
  dev = undefined;
  rmSync(dir, { recursive: true, force: true });
});

const folder = () => join(dir, 'content/devlog/live');
const index = () => join(folder(), 'index.md');
const source = () => postDocument(index());
const version = () => versionOf(readFileSync(index()));
const describe = (/** @type {string} */ name = 'gps.jpg', /** @type {any} */ site = {}) =>
  describeLocation({ document: source(), name, site: { timezone: 'UTC', ...site }, root: dir });

test('the answer reads the position of a HEIC and a WebP photo, as the build does', async () => {
  writeFileSync(join(folder(), 'gps.heic'), await geotaggedHeic());
  writeFileSync(join(folder(), 'gps.webp'), await geotaggedCopy('webp'));
  for (const name of ['gps.heic', 'gps.webp']) {
    const answer = await describe(name, { location: { default: 'keep', camera: 'keep' } });
    assert.ok(answer.position, name);
    assert.ok(Math.abs(answer.position.latitude - PHOTO_POSITION.latitude) < 1e-4, name);
    assert.equal(answer.published.location, 'exact', name);
    assert.equal(answer.camera, true, name);
  }
});

test('the answer for a photo with GPS follows the resolver at each level', async () => {
  const site = await describe();
  assert.ok(site.position);
  assert.ok(Math.abs(site.position.latitude - PHOTO_POSITION.latitude) < 1e-4);
  assert.equal(site.location.level, 'site');
  assert.equal(site.location.value, 'strip');
  assert.equal(site.published.location, 'nothing');
  assert.equal(site.published.position, null);
  assert.equal(site.camera, true);
  assert.equal(site.published.camera, false);

  const keepSite = await describe('gps.jpg', { location: { default: 'keep', camera: 'keep' } });
  assert.equal(keepSite.published.location, 'exact');
  assert.equal(keepSite.published.camera, true);
  assert.ok(Math.abs((keepSite.published.position?.latitude ?? 0) - PHOTO_POSITION.latitude) < 1e-4);

  writeFileSync(join(dir, 'content/devlog/tags.yaml'), 'wood:\n  location: coarse\n');
  const tag = await describe();
  assert.equal(tag.location.level, 'tag');
  assert.equal(tag.location.origin, 'wood');
  assert.match(tag.location.source, /tag "wood"/);
  assert.equal(tag.published.location, 'coarse');
  assert.notEqual(tag.published.position?.latitude, PHOTO_POSITION.latitude);

  writeFileSync(index(), POST.replace('summary: Short', 'summary: Short\nlocation: keep'));
  const post = await describe();
  assert.equal(post.location.level, 'post');
  assert.equal(post.published.location, 'exact');

  const saved = setImagePolicy({ document: source(), name: 'gps.jpg', setting: 'location', value: 'strip', baseVersion: version() });
  assert.ok(saved.ok);
  const image = await describe();
  assert.equal(image.location.level, 'image');
  assert.match(image.location.source, /images entry "gps\.jpg"/);
  assert.equal(image.published.location, 'nothing');
  assert.deepEqual(image.override, { location: 'strip', camera: null });
});

test('a photo without GPS has no position to publish', async () => {
  const answer = await describe('plain.jpg', { location: { default: 'keep', camera: 'strip' } });
  assert.equal(answer.position, null);
  assert.equal(answer.published.location, 'nothing');
});

test('an images override is written and removed; the YAML keeps its comments', () => {
  const first = setImagePolicy({ document: source(), name: 'gps.jpg', setting: 'location', value: 'coarse', baseVersion: version() });
  assert.ok(first.ok);
  const written = readFileSync(index(), 'utf8');
  assert.match(written, /# keep this comment/);
  assert.match(written, /^images:\n {2}gps\.jpg:\n {4}location: coarse$/m);

  const second = setImagePolicy({ document: source(), name: 'gps.jpg', setting: 'camera', value: 'keep', baseVersion: version() });
  assert.ok(second.ok);
  assert.match(readFileSync(index(), 'utf8'), /location: coarse\n {4}camera: keep/);

  setImagePolicy({ document: source(), name: 'gps.jpg', setting: 'location', value: null, baseVersion: version() });
  const half = readFileSync(index(), 'utf8');
  assert.doesNotMatch(half, /location: coarse/);
  assert.match(half, /camera: keep/);

  const last = setImagePolicy({ document: source(), name: 'gps.jpg', setting: 'camera', value: null, baseVersion: version() });
  assert.ok(last.ok);
  assert.equal(readFileSync(index(), 'utf8'), POST);
});

test('an existing key with a comment is kept when its setting changes', () => {
  const text = POST.replace('summary: Short', 'summary: Short\nimages:\n  # the gauge\n  gps.jpg:\n    location: keep # shown on purpose');
  const changed = /** @type {string} */ (withImagePolicy(text, 'gps.jpg', 'location', 'coarse'));
  assert.match(changed, /# the gauge/);
  assert.match(changed, /location: coarse # shown on purpose/);
  assert.equal((changed.match(/gps\.jpg:/g) ?? []).length, 1);
});

test('a stale version, a bad value and a video are refused', () => {
  assert.equal(setImagePolicy({ document: source(), name: 'gps.jpg', setting: 'location', value: 'strip', baseVersion: 'old' }).ok, false);
  assert.equal(readFileSync(index(), 'utf8'), POST);
  for (const args of [
    { name: 'gps.jpg', setting: 'location', value: 'maybe' },
    { name: 'gps.jpg', setting: 'camera', value: 'coarse' },
    { name: 'gps.jpg', setting: 'other', value: 'keep' },
    { name: 'glue.mp4', setting: 'location', value: 'keep' },
    { name: 'none.jpg', setting: 'location', value: 'keep' },
  ]) {
    assert.throws(() => setImagePolicy({ document: source(), ...args, baseVersion: version() }), ImageActionError, JSON.stringify(args));
  }
});

test('the panel model names the policy, its source and the published result', async () => {
  const model = panelModel(await describe('gps.jpg', { location: { default: 'coarse', camera: 'strip' } }));
  assert.match(model.original, /holds the position/);
  assert.equal(model.location.policy, 'coarse');
  assert.equal(model.location.source, 'the site configuration');
  assert.match(model.location.published, /^A rounded position/);
  assert.deepEqual(model.location.choices.map((c) => [c.value, c.active]), [[null, true], ['strip', false], ['coarse', false], ['keep', false]]);
  assert.deepEqual(model.camera.choices.map((c) => c.value), [null, 'strip', 'keep']);
  assert.equal(model.camera.published, 'No camera data.');
});

test('the menu offers the panel for a GPS card only', async () => {
  assert.deepEqual(menuItems(/** @type {any} */ ({ cover: false, gps: true })).map((i) => i.id), ['cover', 'location', 'delete']);
  assert.deepEqual(menuItems(/** @type {any} */ ({ cover: false, gps: false })).map((i) => i.id), ['cover', 'delete']);
  /** @type {string[]} */
  const opened = [];
  const deck = { refuse: () => {}, refresh: async () => {} };
  const ran = await runMenuAction(deck, /** @type {any} */ ({ name: 'gps.jpg' }), 'location', {
    onCover: async () => {},
    onDelete: async () => {},
    onLocation: (name) => opened.push(name),
    confirm: () => false,
  });
  assert.equal(ran, true);
  assert.deepEqual(opened, ['gps.jpg']);
});

test('the routes answer and write', async () => {
  /** @type {string[]} */
  const lines = [];
  dev = await startDev({ configPath: join(dir, 'coffer.yaml'), port: 0, watch: false, edit: true, io: { out: (t) => lines.push(t), err: () => {} } });
  const token = /token=([\w-]{43})/.exec(lines.join('\n'))?.[1];
  const url = dev.sites[0].url;
  const login = await fetch(`${url}/__coffer/edit/?token=${token}`, { redirect: 'manual' });
  const cookie = /** @type {string} */ (login.headers.get('set-cookie')).split(';')[0];
  const headers = { Cookie: cookie, 'X-Coffer-Editor': '1', Origin: new URL(url).origin, 'Content-Type': 'application/json' };
  const api = `${url}/__coffer/edit/api/blogs/devlog/post/live/images/gps.jpg/location`;

  const read = await fetch(api, { headers });
  assert.equal(read.status, 200);
  assert.equal(/** @type {any} */ (await read.json()).location.level, 'site');
  assert.equal((await fetch(api)).status, 403);

  const set = await fetch(api, { method: 'POST', headers, body: JSON.stringify({ setting: 'location', value: 'keep', baseVersion: version() }) });
  assert.equal(set.status, 200);
  assert.match(readFileSync(index(), 'utf8'), /location: keep/);
  const again = /** @type {any} */ (await (await fetch(api, { headers })).json());
  assert.equal(again.location.level, 'image');
  assert.equal(again.published.location, 'exact');

  const stale = await fetch(api, { method: 'POST', headers, body: JSON.stringify({ setting: 'location', value: null, baseVersion: 'old' }) });
  assert.equal(stale.status, 409);
  const bad = await fetch(api, { method: 'POST', headers, body: JSON.stringify({ setting: 'location', value: 'maybe', baseVersion: version() }) });
  assert.equal(bad.status, 400);
  const cleared = await fetch(api, { method: 'POST', headers, body: JSON.stringify({ setting: 'location', value: null, baseVersion: version() }) });
  assert.equal(cleared.status, 200);
  assert.equal(readFileSync(index(), 'utf8'), POST);
});

const HOLDER = POST.replace('![A gauge](gps.jpg)', '![A](gps.jpg) ![B](sub/gps.jpg)');

/** @param {string} front Lines of `images:`, or none. */
async function twoImages(front) {
  mkdirSync(join(folder(), 'sub'));
  writeFileSync(join(folder(), 'sub/gps.jpg'), await geotaggedPhoto());
  writeFileSync(index(), HOLDER.replace('summary: Short\n', `summary: Short\n${front}`));
}

const set = (/** @type {string} */ name, /** @type {string | null} */ value, /** @type {'location' | 'camera'} */ setting = 'location') =>
  setImagePolicy({ document: source(), name, setting, value, baseVersion: version() });
const policyOf = async (/** @type {string} */ name) => {
  const answer = await describe(name, { location: { default: 'coarse', camera: 'strip' } });
  return [answer.location.value, answer.cameraPolicy.value];
};

test('a setting of an image in a folder never edits the bare entry, and starts with its settings', async () => {
  await twoImages('images:\n  gps.jpg: {location: strip, camera: keep}\n');
  assert.ok(set('sub/gps.jpg', 'keep').ok);
  assert.deepEqual(await policyOf('sub/gps.jpg'), ['keep', 'keep']);
  assert.deepEqual(await policyOf('gps.jpg'), ['strip', 'keep']);
});

test('"use the post\'s policy" for an image in a folder keeps the bare entry off it', async () => {
  await twoImages('images:\n  gps.jpg: {location: keep}\n');
  assert.ok(set('sub/gps.jpg', null).ok);
  assert.match(readFileSync(index(), 'utf8'), /sub\/gps\.jpg: \{\}/);
  assert.deepEqual(await policyOf('sub/gps.jpg'), ['coarse', 'strip']);
  assert.deepEqual(await policyOf('gps.jpg'), ['keep', 'strip']);
  assert.ok(set('sub/gps.jpg', 'strip').ok);
  assert.deepEqual(await policyOf('sub/gps.jpg'), ['strip', 'strip']);
});

test('a setting that would also apply to another image is refused, until that one has its own entry', async () => {
  await twoImages('');
  const before = readFileSync(index(), 'utf8');
  assert.throws(() => set('gps.jpg', 'keep'), /also change the settings of "sub\/gps\.jpg".*"sub\/gps\.jpg: \{\}"/);
  assert.equal(readFileSync(index(), 'utf8'), before);
  writeFileSync(index(), before.replace('summary: Short\n', 'summary: Short\nimages:\n  sub/gps.jpg: {}\n'));
  assert.ok(set('gps.jpg', 'keep').ok);
  assert.deepEqual(await policyOf('sub/gps.jpg'), ['coarse', 'strip']);
  assert.deepEqual(await policyOf('gps.jpg'), ['keep', 'strip']);
});

test('an entry that others alias is not changed through them', async () => {
  await twoImages('images:\n  gps.jpg: &g {location: strip}\n  sub/gps.jpg: *g\n');
  assert.ok(set('sub/gps.jpg', 'keep').ok);
  assert.deepEqual(await policyOf('gps.jpg'), ['strip', 'strip']);
  assert.deepEqual(await policyOf('sub/gps.jpg'), ['keep', 'strip']);
});

test('a setting the address of the text would miss is refused', async () => {
  writeFileSync(index(), POST.replace('(gps.jpg)', '(GPS.JPG)'));
  const same = existsSync(join(folder(), 'GPS.JPG'));
  if (same) assert.throws(() => set('gps.jpg', 'strip'), /refers to "gps\.jpg" as "GPS\.JPG"/);
  else assert.ok(set('gps.jpg', 'strip').ok);
});
