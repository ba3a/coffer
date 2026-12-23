import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { startDev } from '../src/dev.js';
import { versionOf } from '../src/editor/save.js';
import { loadPost, savePost } from './helpers/post-save.js';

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
/** @type {string} */
let postDir;
/** @type {string} */
let file;
/** @type {import('../src/dev.js').RunningDev | undefined} */
let dev;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-save-'));
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  postDir = join(dir, 'content/devlog/live');
  mkdirSync(postDir, { recursive: true });
  file = join(postDir, 'index.md');
});

afterEach(async () => {
  await dev?.close();
  dev = undefined;
  rmSync(dir, { recursive: true, force: true });
});

/** @param {string | Buffer} content */
function write(content) {
  writeFileSync(file, content);
}

const source = () => ({ file, slug: 'live', kind: /** @type {'folder'} */ ('folder'), dir: postDir });
const leftovers = () => readdirSync(postDir).filter((name) => name !== 'index.md');

const LF = '---\ntitle: A post\ndate: 2026-01-10\n---\n\nText é.\n';

test('a round trip keeps LF bytes', () => {
  write(LF);
  const before = readFileSync(file);
  const loaded = loadPost(source(), 'UTC');
  assert.equal(loaded.version, versionOf(before));
  const saved = savePost(source(), loaded.text, loaded.version);
  assert.ok(saved.ok);
  assert.ok(readFileSync(file).equals(before));
  assert.deepEqual(leftovers(), []);
});

test('a round trip keeps CRLF and a BOM, also after a change', () => {
  const crlf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(LF.replace(/\n/g, '\r\n'))]);
  write(crlf);
  const loaded = loadPost(source(), 'UTC');
  assert.ok(!loaded.text.includes('\r') && !loaded.text.startsWith('﻿'));
  assert.ok(savePost(source(), loaded.text, loaded.version).ok);
  assert.ok(readFileSync(file).equals(crlf));
  const changed = savePost(source(), `${loaded.text}More.\n`, loaded.version);
  assert.ok(changed.ok);
  const after = readFileSync(file);
  assert.ok(after.equals(Buffer.concat([crlf, Buffer.from('More.\r\n')])));
  assert.equal(changed.ok && changed.version, versionOf(after));
});

test('a file with mixed line ends keeps its bytes when the text is unchanged', () => {
  const mixed = Buffer.from('---\r\ntitle: A post\r\ndate: 2026-01-10\r\n---\n\nText.\n');
  write(mixed);
  const loaded = loadPost(source(), 'UTC');
  assert.ok(savePost(source(), loaded.text, loaded.version).ok);
  assert.ok(readFileSync(file).equals(mixed));
});

test('a stale baseVersion is refused and the file is untouched', () => {
  write(LF);
  const before = readFileSync(file);
  const result = savePost(source(), 'other text', 'stale');
  assert.deepEqual(result, { ok: false, version: versionOf(before) });
  assert.ok(readFileSync(file).equals(before));
  assert.deepEqual(leftovers(), []);
});

test('text with front matter errors is saved and the problems come back', () => {
  write(LF);
  const loaded = loadPost(source(), 'UTC');
  const bad = '---\ndate: 2026-01-10\n---\n\nNo title.\n';
  const result = savePost(source(), bad, loaded.version);
  assert.ok(result.ok);
  assert.ok(result.ok && result.problems.length > 0);
  assert.ok(result.ok && result.problems.every((problem) => !problem.includes(dir)));
  assert.equal(readFileSync(file, 'utf8'), bad);
  assert.equal(loadPost(source(), 'UTC').problems.length, result.ok ? result.problems.length : -1);
});

test('a failed write leaves the file and no temporary file', () => {
  write(LF);
  const before = readFileSync(file);
  const loaded = loadPost(source(), 'UTC');
  assert.throws(
    () =>
      savePost(source(), `${loaded.text}x\n`, loaded.version, {
        rename: () => {
          throw new Error('disk full');
        },
      }),
    /disk full/,
  );
  assert.ok(readFileSync(file).equals(before));
  assert.deepEqual(leftovers(), []);
});

/** @returns {Promise<{ url: string, headers: Record<string, string> }>} */
async function start() {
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
  const token = new URL(lines.join('').match(/editor: (\S+)/)?.[1] ?? '').searchParams.get('token');
  const login = await fetch(`${url}/__coffer/edit/?token=${token}`, { redirect: 'manual' });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  return { url, headers: { Cookie: cookie, 'X-Coffer-Editor': '1', Origin: new URL(url).origin, 'Content-Type': 'application/json' } };
}

test('GET and PUT of a post over HTTP', async () => {
  write(LF);
  const { url, headers } = await start();
  const api = `${url}/__coffer/edit/api/blogs/devlog/post/live/document`;
  const got = await fetch(api, { headers });
  assert.equal(got.status, 200);
  const body = /** @type {any} */ (await got.json());
  assert.equal(body.file, 'content/devlog/live/index.md');
  assert.equal(body.text, LF);
  assert.deepEqual(body.problems, []);
  assert.equal(body.version, versionOf(Buffer.from(LF)));

  const put = await fetch(api, { method: 'PUT', headers, body: JSON.stringify({ text: `${LF}More.\n`, baseVersion: body.version }) });
  assert.equal(put.status, 200);
  const saved = /** @type {any} */ (await put.json());
  assert.equal(readFileSync(file, 'utf8'), `${LF}More.\n`);
  assert.equal(saved.version, versionOf(readFileSync(file)));

  const stale = await fetch(api, { method: 'PUT', headers, body: JSON.stringify({ text: 'x', baseVersion: body.version }) });
  assert.equal(stale.status, 409);
  assert.deepEqual(await stale.json(), { version: saved.version });
  assert.equal(readFileSync(file, 'utf8'), `${LF}More.\n`);
  assert.deepEqual(leftovers(), []);

  const bad = await fetch(api, { method: 'PUT', headers, body: JSON.stringify({ text: 'no front matter', baseVersion: saved.version }) });
  assert.equal(bad.status, 200);
  assert.ok(/** @type {any} */ (await bad.json()).problems.length > 0);
  assert.equal(readFileSync(file, 'utf8'), 'no front matter');
});

test('the post API answers 404 and 400 for bad names and 400 for a bad body', async () => {
  write(LF);
  const { url, headers } = await start();
  const base = `${url}/__coffer/edit/api/blogs`;
  const at = (/** @type {string} */ path) => `${base}/${path.replace('/', '/post/')}/document`;
  assert.equal((await fetch(at('devlog/nope'), { headers })).status, 404);
  assert.equal((await fetch(at('nope/live'), { headers })).status, 404);
  assert.equal((await fetch(at('devlog/.hidden'), { headers })).status, 400);
  assert.equal((await fetch(at('devlog/a%2Fb'), { headers })).status, 400);
  assert.equal((await fetch(at('devlog/live'), { method: 'PUT', headers, body: '{' })).status, 400);
  assert.equal((await fetch(at('devlog/live'), { method: 'PUT', headers, body: '{"text":1}' })).status, 400);
  assert.equal(readFileSync(file, 'utf8'), LF);
});

test('a post with broken front matter can be loaded and fixed', async () => {
  write('---\ntitle: [oops\n---\n\nText.\n');
  const { url, headers } = await start();
  const api = `${url}/__coffer/edit/api/blogs/devlog/post/live/document`;
  const body = /** @type {any} */ (await (await fetch(api, { headers })).json());
  assert.ok(body.problems.length > 0);
  const put = await fetch(api, { method: 'PUT', headers, body: JSON.stringify({ text: LF, baseVersion: body.version }) });
  assert.deepEqual(/** @type {any} */ (await put.json()).problems, []);
});
