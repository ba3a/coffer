import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parseDevArgs } from '../src/cli.js';
import { startDev } from '../src/dev.js';
import { generateToken, isLoopbackHost, tokensEqual } from '../src/editor/token.js';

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
  - id: personal
    baseUrl: https://my.example
    typography: { enabled: false }
    lang: en
    timezone: UTC
    title: Personal
    contentDir: content-personal
    blogs:
      - { id: notes, dir: content-personal/notes, prefix: "" }
`;

/** @type {string} */
let dir;
/** @type {import('../src/dev.js').RunningDev | undefined} */
let dev;
/** @type {string[]} */
let stdout;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-edit-'));
  stdout = [];
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  for (const path of ['content/devlog/live', 'content-personal/notes/one']) {
    mkdirSync(join(dir, path), { recursive: true });
    writeFileSync(join(dir, path, 'index.md'), '---\ntitle: A post\ndate: 2026-01-10\n---\n\nText.\n');
  }
});

afterEach(async () => {
  await dev?.close();
  dev = undefined;
  rmSync(dir, { recursive: true, force: true });
});

/** @param {Partial<import('../src/dev.js').DevOptions>} options */
async function start(options) {
  dev = await startDev({
    configPath: join(dir, 'coffer.yaml'),
    port: 0,
    watch: false,
    now: new Date('2026-06-01T12:00:00Z'),
    io: { out: (text) => stdout.push(text), err: () => {} },
    ...options,
  });
  return dev;
}

test('a token has 43 base64url characters and differs on every call', () => {
  const tokens = new Set(Array.from({ length: 20 }, () => generateToken()));
  assert.equal(tokens.size, 20);
  for (const token of tokens) assert.match(token, /^[A-Za-z0-9_-]{43}$/);
});

test('tokensEqual accepts only the same string', () => {
  const token = generateToken();
  assert.equal(tokensEqual(token, token), true);
  assert.equal(tokensEqual(`${token}x`, token), false);
  assert.equal(tokensEqual(token.slice(1), token), false);
  assert.equal(tokensEqual('', token), false);
  assert.equal(tokensEqual(undefined, token), false);
  assert.equal(tokensEqual(['a'], token), false);
});

test('loopback hosts are told from the others', () => {
  for (const host of [undefined, 'localhost', '127.0.0.1', '127.1.2.3', '::1', '[::1]', 'dev.localhost']) {
    assert.equal(isLoopbackHost(host), true, String(host));
  }
  for (const host of ['0.0.0.0', '::', '192.168.1.5', 'example.org', '127.0.0.1.example.org']) {
    assert.equal(isLoopbackHost(host), false, host);
  }
});

test('--edit is parsed and is not a value flag', () => {
  assert.deepEqual(parseDevArgs(['--edit', '--port', '0']), { port: 0, edit: true });
  assert.equal('edit' in parseDevArgs(['--port', '0']), false);
  assert.deepEqual(parseDevArgs(['--port', '0', '--edit']), { port: 0, edit: true });
});

test('without --edit coffer dev prints no editor line and no warning', async () => {
  await start({ host: '127.0.0.1' });
  assert.doesNotMatch(stdout.join(''), /editor|token/);
  stdout.length = 0;
  await dev?.close();
  await start({ host: '0.0.0.0' });
  assert.doesNotMatch(stdout.join(''), /editor|token|any device/);
});

test('with --edit every site prints an editor line with a token', async () => {
  const running = await start({ edit: true });
  const text = stdout.join('');
  const lines = text.split('\n').filter((line) => line.includes(' editor: '));
  assert.equal(lines.length, 2);
  const tokens = [];
  for (const site of running.sites) {
    const expected = new RegExp(`^${site.id} editor: ${site.url.replace(/[.]/g, '\\.')}/__coffer/edit/\\?token=([A-Za-z0-9_-]{43})$`);
    const line = lines.find((entry) => entry.startsWith(`${site.id} editor:`));
    assert.ok(line, site.id);
    const match = expected.exec(line);
    assert.ok(match, line);
    tokens.push(match[1]);
  }
  assert.equal(tokens[0], tokens[1]);
  assert.doesNotMatch(text, /any device/);
  // The editor line comes right after its site line.
  const all = text.split('\n');
  assert.match(all[all.findIndex((line) => line.startsWith('pro: '))+ 1], /^pro editor: /);
});

test('the token differs on every run', async () => {
  await start({ edit: true });
  const first = /token=([\w-]+)/.exec(stdout.join(''))?.[1];
  await dev?.close();
  stdout.length = 0;
  await start({ edit: true });
  const second = /token=([\w-]+)/.exec(stdout.join(''))?.[1];
  assert.ok(first && second);
  assert.notEqual(first, second);
});

test('a non-loopback host prints the warning once, a loopback host does not', async () => {
  await start({ edit: true, host: '0.0.0.0' });
  const warning = 'The editor accepts changes from any device on this network that has the link.';
  assert.equal(stdout.join('').split(warning).length - 1, 1);
  await dev?.close();
  stdout.length = 0;
  await start({ edit: true, host: '127.0.0.1' });
  assert.doesNotMatch(stdout.join(''), /any device/);
});
