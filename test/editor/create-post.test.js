import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { startDev } from '../../src/dev.js';
import { createPost, NewPostError } from '../../src/plugins/blogs/new-post.js';

const CONFIG = `sites:
  - id: pro
    baseUrl: https://pro.example
    typography: { enabled: false }
    lang: en
    timezone: UTC
    title: Pro
    contentDir: content
    blogs:
      - { id: devlog, dir: content/devlog, prefix: devlog, newPostTemplate: template.md }
`;

/** @type {string} */
let dir;
/** @type {import('../../src/dev.js').RunningDev | undefined} */
let dev;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-create-'));
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  writeFileSync(join(dir, 'template.md'), '# {{title}}\n\nSlug {{slug}}, date {{date}}.\n');
  mkdirSync(join(dir, 'content/devlog/taken'), { recursive: true });
  writeFileSync(join(dir, 'content/devlog/taken/index.md'), '---\ntitle: Taken\ndate: 2026-01-10\n---\n\nKeep me.\n');
  writeFileSync(join(dir, 'content/devlog/flat.md'), '---\ntitle: Flat\ndate: 2026-01-10\n---\n\nKeep me too.\n');
});

afterEach(async () => {
  await dev?.close();
  dev = undefined;
  rmSync(dir, { recursive: true, force: true });
});

async function open() {
  /** @type {string[]} */
  const lines = [];
  dev = await startDev({ configPath: join(dir, 'coffer.yaml'), port: 0, watch: false, edit: true, io: { out: (text) => lines.push(text), err: () => {} } });
  const url = dev.sites[0].url;
  const token = new URL(lines.join('').match(/editor: (\S+)/)?.[1] ?? 'http://x/').searchParams.get('token');
  const login = await fetch(`${url}/__coffer/edit/?token=${token}`, { redirect: 'manual' });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  // A list is sent as it is: the server refuses a body that is not an object.
  const create = (/** @type {any} */ input) => {
    const { blog: instance, title, ...values } = input;
    return fetch(`${url}/__coffer/edit/api/documents`, {
      method: 'POST',
      headers: { Cookie: cookie, 'X-Coffer-Editor': '1', Origin: new URL(url).origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(Array.isArray(input) ? input : { plugin: 'blogs', kind: 'post', instance, title, values }),
    });
  };
  return { url, cookie, create };
}

test('POST api/documents makes the file that coffer new makes, as a folder post', async () => {
  const { url, cookie, create } = await open();
  const input = { blog: 'devlog', title: 'Hello: World', date: '2026-05-01 10:30', tags: ['Wood/Boxes', 'joinery'], slug: 'hello' };
  const response = await create(input);
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { plugin: 'blogs', instance: 'devlog', kind: 'post', id: 'hello', page: '/__coffer/edit/blogs/devlog/post/hello' });
  const made = readFileSync(join(dir, 'content/devlog/hello/index.md'), 'utf8');

  // The same input through `coffer new` gives the same file.
  const reference = join(dir, 'reference');
  const expected = createPost({
    blog: /** @type {any} */ ({ id: 'devlog', dir: reference, newPostTemplate: join(dir, 'template.md') }),
    timezone: 'UTC',
    title: input.title,
    date: input.date,
    tags: input.tags,
    slug: input.slug,
  });
  assert.equal(made, readFileSync(expected.file, 'utf8'));
  assert.match(made, /draft: true/);

  // The new post opens in the editor.
  const page = await fetch(`${url}/__coffer/edit/devlog/hello`, { headers: { Cookie: cookie } });
  assert.equal(page.status, 200);
});

test('POST api/documents makes the slug and date from the title, and takes tags as text', async () => {
  const { create } = await open();
  const response = await create({ blog: 'devlog', title: 'A Fine Day', date: '', tags: 'a, b/c', slug: '' });
  assert.equal(response.status, 201);
  assert.equal(/** @type {any} */ (await response.json()).id, 'a-fine-day');
  assert.match(readFileSync(join(dir, 'content/devlog/a-fine-day/index.md'), 'utf8'), /tags: \[a, b\/c\]/);
});

test('POST api/documents never overwrites a post and says what coffer new says', async () => {
  const { create } = await open();
  for (const slug of ['taken', 'flat']) {
    const before = readFileSync(join(dir, `content/devlog/${slug === 'taken' ? 'taken/index.md' : 'flat.md'}`), 'utf8');
    const response = await create({ blog: 'devlog', title: 'Again', slug });
    assert.equal(response.status, 409);
    const body = /** @type {any} */ (await response.json());
    /** @type {string[]} */
    let expected = [];
    try {
      createPost({ blog: /** @type {any} */ ({ id: 'devlog', dir: join(dir, 'content/devlog'), newPostTemplate: join(dir, 'template.md') }), timezone: 'UTC', title: 'Again', slug });
    } catch (error) {
      expected = /** @type {NewPostError} */ (error).errors;
    }
    assert.deepEqual(body.errors, expected);
    assert.equal(body.error, expected.join('\n'));
    assert.equal(readFileSync(join(dir, `content/devlog/${slug === 'taken' ? 'taken/index.md' : 'flat.md'}`), 'utf8'), before);
  }
  assert.equal(existsSync(join(dir, 'content/devlog/flat/index.md')), false);
});

test('POST api/documents answers 400 with the messages of coffer new, 404 for an unknown blog', async () => {
  const { create } = await open();
  let response = await create({ blog: 'devlog', title: '   ', date: 'not a date', tags: ['bad tag!'], slug: 'Bad Slug' });
  assert.equal(response.status, 400);
  const body = /** @type {any} */ (await response.json());
  assert.ok(body.errors.some((/** @type {string} */ message) => message === 'the title must not be empty'));
  assert.ok(body.errors.some((/** @type {string} */ message) => message.startsWith('--date: ')));
  assert.ok(body.errors.some((/** @type {string} */ message) => message.startsWith('--tags: ')));
  assert.ok(body.errors.some((/** @type {string} */ message) => message.includes('the slug "Bad Slug"')));
  assert.equal(existsSync(join(dir, 'content/devlog/bad slug')), false);

  response = await create({ blog: 'nope', title: 'X' });
  assert.equal(response.status, 404);
  assert.equal(/** @type {any} */ (await response.json()).error, 'Blog "nope" not found.');
  response = await create({ title: 'X' });
  assert.equal(response.status, 400);
  response = await create([]);
  assert.equal(response.status, 400);
});

test('POST api/documents is guarded like every write', async () => {
  const { url } = await open();
  const response = await fetch(`${url}/__coffer/edit/api/documents`, { method: 'POST', body: '{}' });
  assert.equal(response.status, 403);
});

test('the list page has the New post form with the blogs', async () => {
  const { url, cookie } = await open();
  const html = await (await fetch(`${url}/__coffer/edit/`, { headers: { Cookie: cookie } })).text();
  assert.match(html, /<form id="new-post-form" class="new-document-form"/);
  assert.match(html, /<option value="devlog">devlog<\/option>/);
  assert.match(html, /name="title"[^>]*required/);
});
