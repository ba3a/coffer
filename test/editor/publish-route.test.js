import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createEditorHandler } from '../../src/editor/routes.js';
import { formerPaths } from '../../src/editor/former-paths.js';
import { versionOf } from '../../src/editor/save.js';
import { listen } from '../helpers/listen.js';

const TOKEN = 'a'.repeat(32);
const POST = '---\ntitle: Dovetails\ndate: 2026-05-01\ndraft: true\n---\n\nText.\n';

/** @type {string} */
let base;
/** @type {string} */
let repo;
/** @type {string} */
let remote;
/** @type {import('node:http').Server} */
let server;
/** @type {number} */
let port;

/**
 * @param {string} cwd
 * @param {...string} args
 * @returns {string}
 */
function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

const postFile = () => join(repo, 'content/journal/dovetails/index.md');

/**
 * @param {object} [options]
 * @param {Record<string, string>} [options.headers] Replaces the default headers.
 * @param {unknown} [options.body]
 * @returns {Promise<Response>}
 */
function post(options = {}) {
  const defaults = {
    'Content-Type': 'application/json',
    Cookie: `coffer_editor=${TOKEN}`,
    'X-Coffer-Editor': '1',
    Origin: `http://127.0.0.1:${port}`,
  };
  const body = options.body ?? { message: 'Publish: Dovetails', removeDraft: false, baseVersion: versionOf(readFileSync(postFile())) };
  return fetch(`http://127.0.0.1:${port}/__coffer/edit/api/blogs/journal/post/dovetails/publish`, {
    method: 'POST',
    headers: options.headers ?? defaults,
    body: JSON.stringify(body),
  });
}

/**
 * @param {string} text
 * @returns {{ event: string, data: any }[]}
 */
function parseEvents(text) {
  return text
    .split('\n\n')
    .filter((chunk) => chunk.trim() !== '')
    .map((chunk) => {
      const lines = chunk.split('\n');
      return {
        event: /** @type {string} */ (lines.find((line) => line.startsWith('event: '))).slice(7),
        data: JSON.parse(/** @type {string} */ (lines.find((line) => line.startsWith('data: '))).slice(6)),
      };
    });
}

beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), 'coffer-publish-route-'));
  remote = join(base, 'remote.git');
  repo = join(base, 'work');
  mkdirSync(repo);
  git(base, 'init', '--bare', '-b', 'main', remote);
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'core.autocrlf', 'false');
  git(repo, 'config', 'user.name', 't');
  git(repo, 'config', 'user.email', 't@example.com');
  mkdirSync(join(repo, 'content/journal/dovetails'), { recursive: true });
  writeFileSync(join(repo, 'README.md'), 'hi\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'first');
  git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'push', '-u', 'origin', 'main');
  writeFileSync(postFile(), POST);

  const handler = createEditorHandler({
    token: TOKEN,
    root: repo,
    site: { id: 'site', timezone: 'UTC', blogs: [{ id: 'journal', dir: join(repo, 'content/journal') }] },
  });
  server = createServer((request, response) => {
    if (!handler(request, response, new URL(request.url ?? '/', `http://${request.headers.host}`))) {
      response.writeHead(404).end();
    }
  });
  port = Number(new URL(await listen(server)).port);
});

afterEach(async () => {
  await new Promise((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve(undefined));
  });
  rmSync(base, { recursive: true, force: true });
});

test('streams progress events and then the result', async () => {
  const response = await post();
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^text\/event-stream/);
  const events = parseEvents(await response.text());
  assert.ok(events.filter((entry) => entry.event === 'progress').length >= 1);
  const last = events[events.length - 1];
  assert.equal(last.event, 'result');
  assert.equal(last.data.commit, git(repo, 'rev-parse', 'HEAD').trim());
  assert.equal(last.data.branch, 'main');
  assert.equal(last.data.remote, 'origin');
  assert.equal(last.data.pushed, true);
  assert.equal(typeof last.data.output, 'string');
  assert.equal(git(remote, 'rev-parse', 'main').trim(), last.data.commit);
});

test('a refusal before streaming answers plain JSON with 409', async () => {
  git(repo, 'checkout', '--detach');
  const response = await post();
  assert.equal(response.status, 409);
  assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
  assert.equal(/** @type {{ refused: string }} */ (await response.json()).refused, 'detached-head');
});

test('a body without message or baseVersion answers 400', async () => {
  const response = await post({ body: { removeDraft: true } });
  assert.equal(response.status, 400);
  assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
});

test('a request without the cookie is refused', async () => {
  const response = await post({ headers: { 'Content-Type': 'application/json', 'X-Coffer-Editor': '1', Origin: `http://127.0.0.1:${port}` } });
  assert.equal(response.status, 403);
  assert.equal(git(repo, 'log', '-1', '--format=%s').trim(), 'first');
});

test('a request without the X-Coffer-Editor header is refused', async () => {
  const response = await post({ headers: { 'Content-Type': 'application/json', Cookie: `coffer_editor=${TOKEN}`, Origin: `http://127.0.0.1:${port}` } });
  assert.equal(response.status, 403);
  assert.equal(git(repo, 'log', '-1', '--format=%s').trim(), 'first');
});

test('a request with a foreign Origin is refused', async () => {
  const response = await post({
    headers: { 'Content-Type': 'application/json', Cookie: `coffer_editor=${TOKEN}`, 'X-Coffer-Editor': '1', Origin: 'http://evil.example' },
  });
  assert.equal(response.status, 403);
  assert.equal(git(repo, 'log', '-1', '--format=%s').trim(), 'first');
});

test('Publish after a rename commits the removal of the old folder, once', async () => {
  assert.equal((await post()).status, 200);
  const headers = { Cookie: `coffer_editor=${TOKEN}`, 'X-Coffer-Editor': '1', Origin: `http://127.0.0.1:${port}` };
  const api = `http://127.0.0.1:${port}/__coffer/edit/api/blogs/journal/post`;
  const renamed = await fetch(`${api}/dovetails/rename`, { method: 'POST', headers, body: JSON.stringify({ to: 'tails', baseVersion: versionOf(readFileSync(postFile())) }) });
  assert.equal(renamed.status, 200);
  const file = join(repo, 'content/journal/tails/index.md');
  const response = await fetch(`${api}/tails/publish`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ message: 'Update: Dovetails', removeDraft: false, baseVersion: versionOf(readFileSync(file)) }),
  });
  assert.equal(parseEvents(await response.text()).at(-1)?.event, 'result');
  assert.deepEqual(git(remote, 'ls-tree', '-r', '--name-only', 'main').trim().split('\n'), ['README.md', 'content/journal/tails/index.md']);
  assert.deepEqual(formerPaths(repo, file), []);
});
