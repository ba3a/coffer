import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { startDev } from '../src/dev.js';
import { parseLocated, problemsOfFile } from '../src/editor/problems.js';
import { cursorPosition, describeProblem, problemsTitle } from '../src/editor/assets/problems.js';

const REPORT = {
  reportVersion: 1,
  errors: [{ site: 'pro', file: 'content/devlog/a/index.md', line: 3, column: 1, message: "image 'x.jpg' does not exist" }],
  warnings: [
    { site: 'pro', message: 'content/devlog/a/index.md:9:1: VK Video videos cannot stop at a given time; end="1:00" is ignored' },
    { site: 'pro', message: 'content/devlog/b/index.md:2:1: VK Video videos cannot stop at a given time; end="1:00" is ignored' },
    { site: 'pro', message: 'content/devlog/a/index.md:5: unpaired quote "' },
    { site: 'pro', message: 'content/devlog/a/index.md:7:12: the image "p.jpg" has no alt text' },
    { site: 'other', message: 'content/devlog/a/index.md:1: not of this site' },
    { site: 'pro', message: 'content/devlog/ab/index.md:1: another file with a longer name' },
    { site: 'pro', message: 'no location at all' },
  ],
  exactLocations: [],
  largeAnimations: [],
  headingChanges: [
    { site: 'pro', file: 'content/devlog/a/index.md', line: 11, before: 'a heading', after: 'A Heading' },
    { site: 'pro', file: 'content/devlog/b/index.md', line: 1, before: 'x', after: 'X' },
  ],
  info: [],
};

test('parseLocated reads file, line, column and message', () => {
  assert.deepEqual(parseLocated('a/b.md:3:4: text: more'), { file: 'a/b.md', line: 3, column: 4, message: 'text: more' });
  assert.deepEqual(parseLocated('a/b.md:3: text'), { file: 'a/b.md', line: 3, message: 'text' });
  assert.deepEqual(parseLocated('a/b.md: text'), { file: 'a/b.md', message: 'text' });
  assert.equal(parseLocated('no location'), undefined);
});

test('the problems of a post are its own errors, warnings and heading changes, by line', () => {
  const problems = problemsOfFile(REPORT, 'content/devlog/a/index.md', 'pro');
  assert.deepEqual(
    problems.map((problem) => [problem.kind, problem.line, problem.column]),
    [
      ['error', 3, 1],
      ['warning', 5, undefined],
      ['warning', 7, 12],
      ['warning', 9, 1],
      ['heading', 11, undefined],
    ],
  );
  assert.match(problems[1].message, /unpaired quote/);
  assert.match(problems[3].message, /cannot stop at a given time/);
  assert.match(problems[4].message, /"a heading".*"A Heading"/);
});

test('no report, or another post, gives no problems', () => {
  assert.deepEqual(problemsOfFile(null, 'content/devlog/a/index.md'), []);
  assert.deepEqual(problemsOfFile(REPORT, 'content/devlog/c/index.md', 'pro'), []);
});

test('the panel moves the cursor to the line and column, kept inside the text', () => {
  const lines = [{ from: 0, to: 5 }, { from: 6, to: 8 }, { from: 9, to: 20 }];
  const doc = { lines: 3, line: (/** @type {number} */ n) => lines[n - 1] };
  assert.equal(cursorPosition(doc, 3, 4), 12);
  assert.equal(cursorPosition(doc, 2), 6);
  assert.equal(cursorPosition(doc, 2, 50), 8);
  assert.equal(cursorPosition(doc, 99, 1), 9);
  assert.equal(cursorPosition(doc, 0, 1), 0);
  assert.deepEqual(describeProblem({ kind: 'warning', line: 4, column: 2, message: 'm' }), { kind: 'Warning', place: '4:2', message: 'm' });
  assert.equal(describeProblem({ kind: 'error', message: 'm' }).place, '');
  assert.equal(problemsTitle([{ kind: 'error', message: 'a' }], 'post'), '1 problem in this post');
});

const CONFIG = `sites:
  - id: pro
    baseUrl: https://pro.example
    lang: en
    timezone: UTC
    title: Pro
    contentDir: content
    blogs:
      - { id: devlog, dir: content/devlog, prefix: devlog }
`;

const POST = (/** @type {string} */ title, /** @type {string} */ body) => `---\ntitle: ${title}\ndate: 2026-01-10\n---\n\n${body}\n`;

/** @type {string} */
let dir;
/** @type {import('../src/dev.js').RunningDev | undefined} */
let dev;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-problems-'));
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  for (const slug of ['mine', 'other']) mkdirSync(join(dir, 'content/devlog', slug), { recursive: true });
  writeFileSync(
    join(dir, 'content/devlog/mine/index.md'),
    POST('Mine', 'He said "hello and left.\n\n::video{src="https://vkvideo.ru/video-12345_456239017" end="1:00"}'),
  );
  writeFileSync(
    join(dir, 'content/devlog/other/index.md'),
    POST('Other', 'Another "unpaired quote here.\n\n::video{src="https://vkvideo.ru/video-12345_456239017" end="1:00"}'),
  );
});

afterEach(async () => {
  await dev?.close();
  dev = undefined;
  rmSync(dir, { recursive: true, force: true });
});

test('the editor shows a typography and a video warning of the open post only, and writes no report file', async () => {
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

  const get = async (/** @type {string} */ slug) => {
    const response = await fetch(`${url}/__coffer/edit/api/blogs/devlog/post/${slug}/problems`, { headers: { Cookie: cookie } });
    assert.equal(response.status, 200, await response.clone().text());
    return /** @type {any} */ (await response.json()).problems;
  };
  /** @type {any[]} */
  const mine = await get('mine');
  assert.ok(mine.some((p) => p.kind === 'warning' && /unpaired quote/.test(p.message) && p.line === 6), JSON.stringify(mine));
  assert.ok(mine.some((p) => p.kind === 'warning' && /cannot stop at a given time/.test(p.message) && p.line === 8 && p.column === 1), JSON.stringify(mine));
  assert.equal(mine.length, 2, JSON.stringify(mine));
  const other = await get('other');
  assert.equal(other.length, 2);
  // Each list holds only the findings of its own post: the lines differ from no other file's text.
  assert.ok(mine.every((p) => !/Another/.test(p.message)));

  const page = await (await fetch(`${url}/__coffer/edit/devlog/mine`, { headers: { Cookie: cookie } })).text();
  assert.match(page, /id="problems"/);
  const stream = await fetch(`${url}/__coffer/edit/api/blogs/devlog/post/mine/events`, { headers: { Cookie: cookie } });
  const reader = /** @type {ReadableStream<Uint8Array>} */ (stream.body).getReader();
  let text = '';
  while (!text.includes('event: problems')) text += new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
  const frame = text.split('event: problems\ndata: ')[1].split('\n')[0];
  assert.equal(JSON.parse(frame).length, 2);

  assert.equal(existsSync(join(dir, '.coffer', 'report.json')), false);
  const denied = await fetch(`${url}/__coffer/edit/api/blogs/devlog/post/mine/problems`);
  assert.equal(denied.status, 403);
});

test('a build without --edit still writes the report file', async () => {
  dev = await startDev({ configPath: join(dir, 'coffer.yaml'), port: 0, watch: false, io: { out: () => {}, err: () => {} } });
  assert.equal(existsSync(join(dir, '.coffer', 'report.json')), true);
});
