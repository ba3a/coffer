import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadConfig } from '../../src/config.js';
import { publishChecksApi } from '../../src/editor/api-publish.js';
import { checkPublish } from '../../src/editor/publish-checks.js';

const NOW = new Date('2026-06-01T12:00:00Z');

const CONFIG = [
  'sites:',
  '  - id: demo',
  '    baseUrl: https://demo.example',
  '    typography: { enabled: false }',
  '    lang: en',
  '    title: Demo',
  '    contentLicense: Some rights reserved',
  '    contentDir: notes',
  '    blogs:',
  '      - { id: notes, dir: notes, prefix: log, title: Notes }',
  '',
].join('\n');

/** @type {string} */
let base;
/** @type {string} */
let repo;
/** @type {string} The temporary directory of the running test. */
let temporary;

/** The variables that `tmpdir()` reads. */
const TMP_VARIABLES = ['TMPDIR', 'TMP', 'TEMP'];
/** @type {Record<string, string | undefined>} */
let savedVariables;

/**
 * @param {string} cwd
 * @param {...string} args
 */
function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' },
  });
}

/** A host that answers every request with 404, so that no test reaches the network. */
const offline = async () => new Response('', { status: 404 });

/**
 * @param {string} body
 * @param {string} [extra] More front matter lines.
 * @param {string} [date]
 */
function writePost(body, extra = '', date = '2026-05-01') {
  mkdirSync(join(repo, 'notes/glue'), { recursive: true });
  writeFileSync(join(repo, 'notes/glue/index.md'), `---\ntitle: Glue-up\ndate: ${date}\n${extra}---\n\n${body}\n`);
}

/** @param {object} [extra] */
function check(extra = {}) {
  const config = loadConfig({ configPath: join(repo, 'coffer.yaml') });
  return checkPublish({
    source: { file: join(repo, 'notes/glue/index.md'), slug: 'glue', kind: 'folder', dir: join(repo, 'notes/glue') },
    root: repo,
    timezone: 'UTC',
    config,
    siteId: 'demo',
    now: NOW,
    buildOptions: { videoFetch: { fetch: offline } },
    ...extra,
  });
}

/** @returns {string[]} The build folders in the temporary directory of this test. */
function buildFolders() {
  // Other test files build for publishing at the same time: the shared directory holds their folders too.
  assert.equal(tmpdir(), temporary, 'the test has its own temporary directory');
  return readdirSync(temporary).filter((name) => name.startsWith('coffer-publish-build-'));
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'coffer-publish-b-'));
  const remote = join(base, 'remote.git');
  repo = join(base, 'work');
  mkdirSync(repo);
  git(base, 'init', '--bare', '-b', 'main', remote);
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'core.autocrlf', 'false');
  writeFileSync(join(repo, 'coffer.yaml'), CONFIG);
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'first');
  git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'push', '-u', 'origin', 'main');
  temporary = join(base, 'tmp');
  mkdirSync(temporary);
  savedVariables = Object.fromEntries(TMP_VARIABLES.map((name) => [name, process.env[name]]));
  for (const name of TMP_VARIABLES) process.env[name] = temporary;
});

afterEach(() => {
  for (const [name, value] of Object.entries(savedVariables)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(base, { recursive: true, force: true });
});

test('an error of the production build blocks publishing', async () => {
  writePost('A [broken](missing-post.md) link.');
  const result = await check();
  assert.equal(result.ok, false);
  assert.ok(!result.ok);
  assert.equal(result.code, 'build-errors');
  assert.ok((result.errors ?? []).length > 0);
  assert.ok((result.errors ?? []).some((issue) => issue.message.includes('missing-post.md')));
});

test('the API answers 409 with the errors of the build', async () => {
  writePost('A [broken](missing-post.md) link.');
  const config = loadConfig({ configPath: join(repo, 'coffer.yaml') });
  const site = /** @type {any} */ (config.sites[0]);
  const { status, body } = await publishChecksApi({
    site,
    blogId: 'notes',
    slug: 'glue',
    root: repo,
    config,
    now: NOW,
    buildOptions: { videoFetch: { fetch: offline } },
  });
  assert.equal(status, 409);
  const answer = /** @type {{ refused: string, errors: unknown[] }} */ (body);
  assert.equal(answer.refused, 'build-errors');
  assert.ok(answer.errors.length > 0);
});

test('warnings are returned and do not block', async () => {
  writePost('![](pic.jpg)\n');
  writeFileSync(join(repo, 'notes/glue/pic.jpg'), await (await import('../helpers/images.js')).solidImage(40, 30, 'jpeg'));
  const result = await check();
  assert.ok(result.ok);
  assert.ok(result.warnings.some((issue) => issue.message.includes('no alt text')));
});

test('a failed video preview fetch is only a warning', async () => {
  writePost('::video{src="https://youtu.be/aBcD3fGh1_-"}\n');
  const result = await check();
  assert.ok(result.ok);
  assert.ok(result.warnings.some((issue) => issue.message.includes('preview not fetched')));
});

test('no report file is written and the temporary folder is removed', async () => {
  writePost('Text.\n');
  const before = buildFolders();
  const result = await check();
  assert.ok(result.ok);
  assert.deepEqual(result.warnings, []);
  assert.ok(!existsSync(join(repo, '.coffer', 'report.json')));
  assert.deepEqual(buildFolders(), before);
});

test('the temporary folder is removed also when the build fails', async () => {
  writePost('A [broken](missing-post.md) link.');
  const before = buildFolders();
  await check();
  assert.deepEqual(buildFolders(), before);
  assert.ok(!existsSync(join(repo, '.coffer', 'report.json')));
});

test('the draft state and the future-date state are returned', async () => {
  writePost('Text.\n');
  const plain = await check();
  assert.ok(plain.ok);
  assert.equal(plain.draft, false);
  assert.equal(plain.scheduled, null);

  writePost('Text.\n', 'draft: true\n');
  const draft = await check();
  assert.ok(draft.ok);
  assert.equal(draft.draft, true);

  writePost('Text.\n', '', '2026-09-01');
  const future = await check();
  assert.ok(future.ok);
  assert.equal(future.scheduled, '2026-09-01T00:00:00.000Z');
});

test('an uploaded video passes the publish checks like other originals, and the build checks its size', async () => {
  const { saveUpload } = await import('../../src/editor/upload.js');
  const { videoMarkdown } = await import('../../src/editor/assets/deck.js');
  const { mp4Bytes } = await import('../helpers/media.js');
  const { Readable } = await import('node:stream');
  const mp4 = mp4Bytes('glue');
  writePost('Text.\n');
  const saved = await saveUpload({ folder: join(repo, 'notes/glue'), fileName: 'Glue Up.mp4', body: Readable.from([mp4]) });
  writePost(`${videoMarkdown(saved.name)}\n`);
  const result = await check();
  assert.ok(result.ok, JSON.stringify(result));
  assert.deepEqual(
    result.files.map((file) => [file.path, file.status]).sort(),
    [
      ['notes/glue/glue-up.mp4', 'new'],
      ['notes/glue/index.md', 'new'],
    ],
  );
  assert.ok(!result.warnings.some((issue) => issue.message.includes('glue-up.mp4')), JSON.stringify(result.warnings));

  // A video over the media size limit of the site blocks publishing and is named.
  writeFileSync(join(repo, 'coffer.yaml'), CONFIG.replace('    contentDir: notes\n', `    contentDir: notes\n    maxMediaFileBytes: ${mp4.length - 1}\n`));
  const refused = await check();
  assert.ok(!refused.ok);
  assert.equal(refused.code, 'build-errors');
  assert.ok((refused.errors ?? []).some((issue) => issue.message.includes('glue-up.mp4') && issue.message.includes('maxMediaFileBytes')), JSON.stringify(refused.errors));
});
