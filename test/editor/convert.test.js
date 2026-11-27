import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildSites } from '../../src/build.js';
import { loadConfig } from '../../src/config.js';
import { startDev } from '../../src/dev.js';
import { ConvertError, convertPost } from '../../src/editor/convert.js';
import { liftReferences } from '../../src/editor/rewrite-references.js';
import { versionOf } from '../../src/editor/save.js';
import { createDeck } from '../../src/editor/assets/deck.js';
import { solidImage } from '../helpers/images.js';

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
title: Dovetails
date: 2026-01-10
cover: gauge.jpg
images:
  gauge.jpg:
    location: keep # keep the place
---

![A gauge](gauge.jpg "Caption")

![Spaces](<my photo.jpg>) ![Dot](./gauge.jpg) ![Far](https://x.example/a.jpg)

[a link](other.md) and [ref] and [![In a link](gauge.jpg)](other.md) and [a web link](https://x.example/) and a note[^1]

[^1]: a note

[ref]: gauge.jpg
[page]: other.md

::video[Glue]{src="glue.mp4" poster="gauge.jpg"}

\`\`\`
![Code](gauge.jpg)
\`\`\`
`;

/** The post as it is on disk: no video file exists beside it. */
const FILE_POST = POST.replace('::video[Glue]{src="glue.mp4" poster="gauge.jpg"}\n\n', '');

/** @type {string} */
let dir;
/** @type {import('../../src/dev.js').RunningDev | undefined} */
let dev;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-convert-'));
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  mkdirSync(join(dir, 'content/devlog'), { recursive: true });
  writeFileSync(join(dir, 'content/devlog/dovetails.md'), FILE_POST);
  writeFileSync(join(dir, 'content/devlog/gauge.jpg'), await solidImage(8, 6));
  writeFileSync(join(dir, 'content/devlog/my photo.jpg'), await solidImage(8, 6, 'jpeg', '#a33'));
  writeFileSync(join(dir, 'content/devlog/other.md'), '---\ntitle: Other\ndate: 2026-01-09\n---\n\nText\n');
});

afterEach(async () => {
  await dev?.close();
  dev = undefined;
  rmSync(dir, { recursive: true, force: true });
});

const blog = () => join(dir, 'content/devlog');
const flat = () => ({ file: join(blog(), 'dovetails.md'), slug: 'dovetails', kind: /** @type {'file'} */ ('file'), dir: blog() });

test('lifting moves relative references one folder up and leaves the rest', () => {
  const text = liftReferences(POST);
  assert.match(text, /^cover: \.\.\/gauge\.jpg$/m);
  assert.match(text, /^ {2}\.\.\/gauge\.jpg:$/m);
  assert.match(text, /location: keep # keep the place/);
  assert.match(text, /^!\[A gauge\]\(\.\.\/gauge\.jpg "Caption"\)$/m);
  assert.match(text, /!\[Spaces\]\(<\.\.\/my photo\.jpg>\)/);
  assert.match(text, /!\[Dot\]\(\.\.\/gauge\.jpg\)/);
  assert.match(text, /!\[Far\]\(https:\/\/x\.example\/a\.jpg\)/);
  assert.match(text, /\[a link\]\(\.\.\/other\.md\)/);
  assert.match(text, /\[!\[In a link\]\(\.\.\/gauge\.jpg\)\]\(\.\.\/other\.md\)/);
  assert.match(text, /\[a web link\]\(https:\/\/x\.example\/\)/);
  assert.match(text, /^\[\^1\]: a note$/m);
  assert.match(text, /^\[ref\]: \.\.\/gauge\.jpg$/m);
  assert.match(text, /^\[page\]: \.\.\/other\.md$/m);
  assert.match(text, /src="\.\.\/glue\.mp4" poster="\.\.\/gauge\.jpg"/);
  assert.match(text, /!\[Code\]\(gauge\.jpg\)/);
});

test('conversion makes slug/index.md, keeps the images in place and removes the flat file', () => {
  const before = readFileSync(flat().file);
  const result = convertPost({ source: flat(), baseVersion: versionOf(before), timezone: 'UTC' });
  assert.ok(result.ok);
  assert.equal(result.source.kind, 'folder');
  assert.equal(result.source.slug, 'dovetails');
  assert.equal(existsSync(flat().file), false);
  assert.equal(readFileSync(join(blog(), 'dovetails/index.md'), 'utf8'), result.text);
  assert.ok(existsSync(join(blog(), 'gauge.jpg')), 'the image is not moved');
  assert.deepEqual(readdirSync(join(blog(), 'dovetails')), ['index.md']);
  assert.deepEqual(result.problems, []);
});

test('BOM and CRLF line ends are kept', () => {
  writeFileSync(flat().file, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(FILE_POST.replaceAll('\n', '\r\n'))]));
  const result = convertPost({ source: flat() });
  assert.ok(result.ok);
  const bytes = readFileSync(join(blog(), 'dovetails/index.md'));
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.match(bytes.toString('utf8'), /cover: \.\.\/gauge\.jpg\r\n/);
});

test('a stale version is a conflict and changes nothing', () => {
  const result = convertPost({ source: flat(), baseVersion: 'old' });
  assert.equal(result.ok, false);
  assert.ok(existsSync(flat().file));
  assert.equal(existsSync(join(blog(), 'dovetails')), false);
});

test('a folder post and a taken name are refused', () => {
  mkdirSync(join(blog(), 'Dovetails'));
  assert.throws(() => convertPost({ source: flat() }), (error) => error instanceof ConvertError && error.status === 409);
  assert.ok(existsSync(flat().file));
  assert.throws(
    () => convertPost({ source: { ...flat(), kind: /** @type {any} */ ('folder') } }),
    (error) => error instanceof ConvertError && /folder post already/.test(error.message),
  );
});

/**
 * @param {string} out
 * @returns {Promise<{ html: string, files: string[] }>}
 */
async function buildPost(out) {
  const config = loadConfig({ configPath: join(dir, 'coffer.yaml') });
  await buildSites(config, { out, now: new Date('2026-06-01T00:00:00Z'), cwd: dir });
  const page = join(out, 'pro/devlog/dovetails');
  return { html: readFileSync(join(page, 'index.html'), 'utf8'), files: readdirSync(page).sort() };
}

test('the address and the published images are the same after conversion, and the build finds every image', async () => {
  const before = await buildPost(join(dir, 'out-before'));
  const result = convertPost({ source: flat() });
  assert.ok(result.ok);
  const after = await buildPost(join(dir, 'out-after'));
  const sources = (/** @type {string} */ html) => [...html.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(sources(before.html).length >= 2);
  assert.deepEqual(sources(after.html), sources(before.html));
  assert.deepEqual(after.files, before.files);
});

test('POST api/posts/{blog}/{slug}/convert converts, answers with the new text and refuses a second time', async () => {
  /** @type {string[]} */
  const lines = [];
  dev = await startDev({ configPath: join(dir, 'coffer.yaml'), port: 0, watch: false, edit: true, io: { out: (text) => lines.push(text), err: () => {} } });
  const url = dev.sites[0].url;
  const token = new URL(lines.join('').match(/editor: (\S+)/)?.[1] ?? 'http://x/').searchParams.get('token');
  const login = await fetch(`${url}/__coffer/edit/?token=${token}`, { redirect: 'manual' });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  const call = (/** @type {string} */ slug, /** @type {unknown} */ body) =>
    fetch(`${url}/__coffer/edit/api/posts/devlog/${slug}/convert`, {
      method: 'POST',
      headers: { Cookie: cookie, 'X-Coffer-Editor': '1', Origin: new URL(url).origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const deckOf = async () => /** @type {any} */ (await (await fetch(`${url}/__coffer/edit/api/posts/devlog/dovetails/images`, { headers: { Cookie: cookie } })).json());
  assert.equal((await deckOf()).flat, true);
  assert.equal((await call('dovetails', { baseVersion: 'old' })).status, 409);

  const response = await call('dovetails', { baseVersion: versionOf(readFileSync(flat().file)) });
  assert.equal(response.status, 200);
  const body = /** @type {any} */ (await response.json());
  assert.equal(body.slug, 'dovetails');
  assert.equal(body.kind, 'folder');
  assert.match(body.text, /cover: \.\.\/gauge\.jpg/);
  assert.equal(body.version, versionOf(readFileSync(join(blog(), 'dovetails/index.md'))));
  assert.equal((await deckOf()).flat, undefined);
  assert.equal((await call('dovetails', {})).status, 409);
  assert.equal((await call('nope', {})).status, 404);
  assert.equal((await fetch(`${url}/__coffer/edit/api/posts/devlog/other/convert`, { method: 'POST', headers: { Cookie: cookie } })).status, 403);
});

/** @param {string} name */
const file = (name) => /** @type {File} */ (/** @type {unknown} */ ({ name }));

/**
 * @param {{ flat: boolean, agree?: boolean, fail?: boolean }} options
 */
function flatDeck({ flat: isFlat, agree = true, fail = false }) {
  /** @type {string[]} */
  const log = [];
  let flatNow = isFlat;
  const deck = createDeck({
    send: async (f) => {
      log.push(`send ${f.name}`);
      return { status: 201, body: { name: f.name, bytes: 1, width: 1, height: 1, used: [], cover: false, gps: false } };
    },
    load: async () => ({ images: [], videos: [], ...(flatNow ? { flat: true } : {}) }),
    onChange: () => {},
    confirmConvert: () => {
      log.push('ask');
      return agree;
    },
    convert: async () => {
      log.push('convert');
      if (fail) throw new Error('Cannot convert');
      flatNow = false;
    },
  });
  return { deck, log };
}

test('dropping on a flat post converts once and then continues the drop', async () => {
  const { deck, log } = flatDeck({ flat: true });
  await deck.refresh();
  assert.equal(deck.state.flat, true);
  await Promise.all([deck.add([file('a.jpg'), file('b.jpg')]), deck.add([file('c.jpg')])]);
  assert.deepEqual(log, ['ask', 'convert', 'send a.jpg', 'send b.jpg', 'send c.jpg']);
  assert.equal(deck.state.flat, false);
  assert.deepEqual(deck.state.cards.map((card) => card.name), ['a.jpg', 'b.jpg', 'c.jpg']);
});

test('declining the conversion cancels the drop; a failed conversion is shown', async () => {
  const declined = flatDeck({ flat: true, agree: false });
  await declined.deck.refresh();
  await declined.deck.add([file('a.jpg')]);
  assert.deepEqual(declined.log, ['ask']);
  assert.equal(declined.deck.state.flat, true);
  assert.deepEqual(declined.deck.state.uploads, []);

  const failed = flatDeck({ flat: true, fail: true });
  await failed.deck.refresh();
  await failed.deck.add([file('a.jpg')]);
  assert.deepEqual(failed.log, ['ask', 'convert']);
  assert.deepEqual(failed.deck.state.refusals.map((refusal) => refusal.message), ['Cannot convert']);
});

test('a folder post is never asked', async () => {
  const { deck, log } = flatDeck({ flat: false });
  await deck.refresh();
  await deck.add([file('a.jpg')]);
  assert.deepEqual(log, ['send a.jpg']);
});

test('the browser modules of the deck parse and the drop is wired to the conversion', async () => {
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { execFileSync } = await import('node:child_process');
  for (const name of ['deck-dom.js', 'deck.js', 'editor.js']) {
    const path = fileURLToPath(new URL(`../../src/editor/assets/${name}`, import.meta.url));
    execFileSync(process.execPath, ['--check', path]);
  }
  const dom = readFileSync(fileURLToPath(new URL('../../src/editor/assets/deck-dom.js', import.meta.url)), 'utf8');
  assert.match(dom, /convert: onConvert/);
  assert.match(dom, /confirmConvert: \(\) =>\s+window\.confirm\(/);
});
