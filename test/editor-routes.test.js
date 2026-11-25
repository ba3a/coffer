import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { startDev } from '../src/dev.js';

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
/** @type {import('../src/dev.js').RunningDev | undefined} */
let dev;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-routes-'));
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  mkdirSync(join(dir, 'content/devlog/live'), { recursive: true });
  writeFileSync(join(dir, 'content/devlog/live/index.md'), '---\ntitle: A post\ndate: 2026-01-10\n---\n\nText.\n');
});

afterEach(async () => {
  await dev?.close();
  dev = undefined;
  rmSync(dir, { recursive: true, force: true });
});

/**
 * @param {boolean} edit
 * @returns {Promise<{ url: string, token: string }>}
 */
async function start(edit) {
  /** @type {string[]} */
  const lines = [];
  dev = await startDev({
    configPath: join(dir, 'coffer.yaml'),
    port: 0,
    watch: false,
    edit,
    io: { out: (text) => lines.push(text), err: () => {} },
  });
  const link = lines.join('').match(/editor: (\S+)/)?.[1] ?? '';
  return { url: dev.sites[0].url, token: new URL(link || 'http://x/?token=').searchParams.get('token') ?? '' };
}

/** Gets the cookie by opening the link with the token. */
async function login(/** @type {string} */ url, /** @type {string} */ token) {
  const response = await fetch(`${url}/__coffer/edit/?token=${token}`, { redirect: 'manual' });
  return { response, cookie: (response.headers.get('set-cookie') ?? '').split(';')[0] };
}

test('without a cookie every editor route answers 403', async () => {
  const { url } = await start(true);
  for (const path of ['/__coffer/edit/', '/__coffer/edit', '/__coffer/edit/api/posts', '/__coffer/edit/assets/x.js', '/__coffer/edit/nope']) {
    for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
      const response = await fetch(`${url}${path}`, { method });
      assert.equal(response.status, 403, `${method} ${path}`);
    }
  }
});

test('a wrong token or a wrong cookie answers 403', async () => {
  const { url } = await start(true);
  const bad = await fetch(`${url}/__coffer/edit/?token=nope`, { redirect: 'manual' });
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.get('set-cookie'), null);
  const forged = await fetch(`${url}/__coffer/edit/`, { headers: { Cookie: 'coffer_editor=nope' } });
  assert.equal(forged.status, 403);
});

test('the token sets an HttpOnly SameSite=Strict cookie and redirects without the token', async () => {
  const { url, token } = await start(true);
  const { response } = await login(url, token);
  assert.equal(response.status, 303);
  const cookie = response.headers.get('set-cookie') ?? '';
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  const location = response.headers.get('location') ?? '';
  assert.equal(location, '/__coffer/edit/');
  assert.ok(!location.includes(token));
  const deep = await fetch(`${url}/__coffer/edit/a/b?x=1&token=${token}`, { redirect: 'manual' });
  assert.equal(deep.headers.get('location'), '/__coffer/edit/a/b?x=1');
  assert.ok(!(deep.headers.get('location') ?? '').includes(token));
});

test('with the cookie, GET of the root returns the placeholder page', async () => {
  const { url, token } = await start(true);
  const { cookie } = await login(url, token);
  const response = await fetch(`${url}/__coffer/edit/`, { headers: { Cookie: cookie } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /text\/html/);
  assert.match(await response.text(), /coffer editor/);
  const unknown = await fetch(`${url}/__coffer/edit/nope`, { headers: { Cookie: cookie } });
  assert.equal(unknown.status, 404);
});

test('writes need the header and the same origin', async () => {
  const { url, token } = await start(true);
  const { cookie } = await login(url, token);
  const origin = new URL(url).origin;
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const target = `${url}/__coffer/edit/api/posts`;
    const base = { method, headers: { Cookie: cookie } };
    assert.equal((await fetch(target, base)).status, 403, `${method} bare`);
    assert.equal((await fetch(target, { method, headers: { Cookie: cookie, Origin: origin } })).status, 403, `${method} no header`);
    assert.equal((await fetch(target, { method, headers: { Cookie: cookie, 'X-Coffer-Editor': '1' } })).status, 403, `${method} no origin`);
    assert.equal(
      (await fetch(target, { method, headers: { Cookie: cookie, 'X-Coffer-Editor': '1', Origin: 'http://evil.example' } })).status,
      403,
      `${method} wrong origin`,
    );
    const ok = await fetch(target, { method, headers: { Cookie: cookie, 'X-Coffer-Editor': '1', Origin: origin } });
    assert.equal(ok.status, 404, `${method} passes the guard`);
  }
});

test('a token in a write request does not set a cookie', async () => {
  const { url, token } = await start(true);
  const response = await fetch(`${url}/__coffer/edit/?token=${token}`, { method: 'POST', redirect: 'manual' });
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('set-cookie'), null);
});

test('without --edit the editor paths are plain 404s', async () => {
  const { url } = await start(false);
  for (const path of ['/__coffer/edit/', '/__coffer/edit/api/posts', '/__coffer/edit/?token=abc']) {
    const response = await fetch(`${url}${path}`, { redirect: 'manual' });
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get('set-cookie'), null);
  }
  const post = await fetch(`${url}/__coffer/edit/api/posts`, { method: 'POST' });
  assert.equal(post.status, 405);
});
