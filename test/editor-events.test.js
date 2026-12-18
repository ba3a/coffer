import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { startDev } from '../src/dev.js';
import { versionOf } from '../src/editor/save.js';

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
      - { id: notes, dir: content/notes, prefix: notes }
`;

const ONE_BLOG = `sites:
  - id: pro
    baseUrl: https://pro.example
    typography: { enabled: false }
    lang: en
    timezone: UTC
    title: Pro
    contentDir: content
    blogs:
      - { id: notes, dir: content/notes, prefix: notes }
`;

const LF = '---\ntitle: A post\ndate: 2026-01-10\n---\n\nText.\n';

/** @type {string} */
let dir;
/** @type {string} */
let file;
/** @type {import('../src/dev.js').RunningDev | undefined} */
let dev;
/** @type {AbortController[]} */
let aborts = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-events-'));
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  mkdirSync(join(dir, 'content/devlog/live'), { recursive: true });
  mkdirSync(join(dir, 'content/notes/n1'), { recursive: true });
  writeFileSync(join(dir, 'content/notes/n1/index.md'), LF);
  file = join(dir, 'content/devlog/live/index.md');
  writeFileSync(file, LF);
});

afterEach(async () => {
  for (const abort of aborts) abort.abort();
  aborts = [];
  await dev?.close();
  dev = undefined;
  rmSync(dir, { recursive: true, force: true });
});

async function start() {
  /** @type {string[]} */
  const lines = [];
  dev = await startDev({
    configPath: join(dir, 'coffer.yaml'),
    port: 0,
    debounceMs: 20,
    edit: true,
    io: { out: (text) => lines.push(text), err: () => {} },
  });
  const url = dev.sites[0].url;
  const token = new URL(lines.join('').match(/editor: (\S+)/)?.[1] ?? '').searchParams.get('token');
  const login = await fetch(`${url}/__coffer/edit/?token=${token}`, { redirect: 'manual' });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  return { url, cookie, headers: { Cookie: cookie, 'X-Coffer-Editor': '1', Origin: new URL(url).origin, 'Content-Type': 'application/json' } };
}

/**
 * Opens the event stream of a post and returns a reader of its `disk` events.
 *
 * @param {string} url
 * @param {string} cookie
 * @param {string} [post]
 */
async function listen(url, cookie, post = 'devlog/post/live') {
  const abort = new AbortController();
  aborts.push(abort);
  const response = await fetch(`${url}/__coffer/edit/api/blogs/${post}/events`, { headers: { Cookie: cookie }, signal: abort.signal });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/);
  const reader = /** @type {ReadableStreamDefaultReader<Uint8Array>} */ (response.body?.getReader());
  const decoder = new TextDecoder();
  let buffer = '';
  /** @type {Promise<any> | undefined} */
  let pending;
  return {
    /** @returns {Promise<any>} The next `disk` event; rejects after 5 s. */
    async next() {
      const deadline = Date.now() + 5000;
      for (;;) {
        const match = buffer.match(/event: disk\ndata: (.*)\n\n/);
        if (match) {
          buffer = buffer.slice((match.index ?? 0) + match[0].length);
          return JSON.parse(match[1]);
        }
        if (Date.now() > deadline) throw new Error('no event');
        // Keep one read pending, so a chunk that arrives after a timeout is not lost.
        pending ??= reader.read();
        const chunk = await Promise.race([pending, new Promise((resolve) => setTimeout(resolve, 200, null))]);
        if (chunk !== null) {
          pending = undefined;
          if (/** @type {any} */ (chunk).done) throw new Error('the stream ended');
          buffer += decoder.decode(/** @type {any} */ (chunk).value);
        }
      }
    },
  };
}

test('the stream starts with the version on disk', async () => {
  const { url, cookie } = await start();
  const events = await listen(url, cookie);
  assert.deepEqual(await events.next(), { state: 'file', version: versionOf(readFileSync(file)) });
});

test('the stream needs the cookie', async () => {
  const { url } = await start();
  const response = await fetch(`${url}/__coffer/edit/api/blogs/devlog/post/live/events`);
  assert.equal(response.status, 403);
});

test('an external edit is reported with the new version, without a save', async () => {
  const { url, cookie } = await start();
  const events = await listen(url, cookie);
  await events.next();
  const changed = `${LF}Changed outside.\n`;
  writeFileSync(file, changed);
  assert.deepEqual(await events.next(), { state: 'file', version: versionOf(Buffer.from(changed)) });
});

test('the editor own save reports the version the save returned', async () => {
  const { url, cookie, headers } = await start();
  const api = `${url}/__coffer/edit/api/blogs/devlog/post/live`;
  const loaded = /** @type {any} */ (await (await fetch(`${api}/document`, { headers })).json());
  const events = await listen(url, cookie);
  await events.next();
  const put = await fetch(`${api}/document`, { method: 'PUT', headers, body: JSON.stringify({ text: `${LF}Mine.\n`, baseVersion: loaded.version }) });
  const saved = /** @type {any} */ (await put.json());
  const report = await events.next();
  // The page ignores a report whose version it already holds.
  assert.deepEqual(report, { state: 'file', version: saved.version });
});

test('a deleted post is reported as missing and Save as new file writes it back', async () => {
  const { url, cookie, headers } = await start();
  const api = `${url}/__coffer/edit/api/blogs/devlog/post/live`;
  await fetch(`${api}/document`, { headers });
  const events = await listen(url, cookie);
  await events.next();
  rmSync(file);
  const report = await events.next();
  assert.equal(report.state, 'missing');
  assert.match(report.reason, /deleted/);
  const restore = await fetch(`${api}/restore`, { method: 'POST', headers, body: JSON.stringify({ text: `${LF}Kept text.\n` }) });
  assert.equal(restore.status, 200);
  const body = /** @type {any} */ (await restore.json());
  assert.equal(readFileSync(file, 'utf8'), `${LF}Kept text.\n`);
  assert.equal(body.version, versionOf(readFileSync(file)));
  assert.deepEqual(await events.next(), { state: 'file', version: body.version });
});

test('Save as new file never replaces a file that exists, and needs the write guard', async () => {
  const { url, headers } = await start();
  const api = `${url}/__coffer/edit/api/blogs/devlog/post/live`;
  await fetch(`${api}/document`, { headers });
  const clash = await fetch(`${api}/restore`, { method: 'POST', headers, body: JSON.stringify({ text: 'x' }) });
  assert.equal(clash.status, 409);
  assert.equal(readFileSync(file, 'utf8'), LF);
  const { 'X-Coffer-Editor': _drop, ...noHeader } = headers;
  assert.equal((await fetch(`${api}/restore`, { method: 'POST', headers: noHeader, body: '{"text":"x"}' })).status, 403);
  const unknown = await fetch(`${url}/__coffer/edit/api/blogs/devlog/post/never/restore`, { method: 'POST', headers, body: '{"text":"x"}' });
  assert.equal(unknown.status, 404);
});

test('a folder post is restored with its folder', async () => {
  const { url, cookie, headers } = await start();
  const api = `${url}/__coffer/edit/api/blogs/devlog/post/live`;
  await fetch(`${api}/document`, { headers });
  const events = await listen(url, cookie);
  await events.next();
  rmSync(join(dir, 'content/devlog/live'), { recursive: true });
  assert.equal((await events.next()).state, 'missing');
  assert.equal((await fetch(`${api}/restore`, { method: 'POST', headers, body: JSON.stringify({ text: LF }) })).status, 200);
  assert.ok(existsSync(file));
});

test('a blog removed from the configuration is reported as missing', async () => {
  const { url, cookie } = await start();
  const events = await listen(url, cookie);
  await events.next();
  writeFileSync(join(dir, 'coffer.yaml'), ONE_BLOG);
  const report = await events.next();
  assert.equal(report.state, 'missing');
  assert.match(report.reason, /devlog.*no longer in the configuration/);
});

test('a check that throws sends no event and never throws out of the stream', async () => {
  const { createDiskEvents } = await import('../src/editor/events.js');
  let broken = false;
  const events = createDiskEvents(() => {
    if (broken) throw new Error('unsafe path');
    return { state: 'file', version: 'a' };
  });
  /** @type {string[]} */
  const written = [];
  const response = /** @type {any} */ ({ writeHead() {}, write: (/** @type {string} */ text) => written.push(text), once() {}, end() {} });
  events.subscribe(response, 'b', 's');
  broken = true;
  assert.doesNotThrow(() => events.recheck());
  assert.equal(written.length, 1);
  const late = /** @type {any} */ ({ writeHead() {}, write: (/** @type {string} */ text) => written.push(text), once() {}, end() {} });
  assert.doesNotThrow(() => events.subscribe(late, 'b', 's'));
  broken = false;
  assert.doesNotThrow(() => events.recheck());
  assert.equal(written.length, 3);
});
