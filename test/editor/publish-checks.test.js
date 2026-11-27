import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { checkPublish } from '../../src/editor/publish-checks.js';
import { publishChecksApi } from '../../src/editor/api-publish.js';

/** @type {string} */
let base;
/** @type {string} */
let repo;
/** @type {string} */
let remote;

/**
 * @param {string} cwd
 * @param {...string} args
 * @returns {string}
 */
function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' },
  });
}

const POST = '---\ntitle: Dovetails\ndate: 2026-05-01\n---\n\nText.\n';

function source() {
  return { file: join(repo, 'content/journal/dovetails/index.md'), slug: 'dovetails', kind: /** @type {const} */ ('folder'), dir: join(repo, 'content/journal/dovetails') };
}

/** @param {object} [extra] */
const check = (extra = {}) => checkPublish({ source: source(), root: repo, timezone: 'UTC', ...extra });

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'coffer-publish-'));
  remote = join(base, 'remote.git');
  repo = join(base, 'work');
  mkdirSync(repo);
  git(base, 'init', '--bare', '-b', 'main', remote);
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'core.autocrlf', 'false');
  mkdirSync(join(repo, 'content/journal/dovetails'), { recursive: true });
  writeFileSync(join(repo, 'README.md'), 'hi\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'first');
  git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'push', '-u', 'origin', 'main');
  writeFileSync(join(repo, 'content/journal/dovetails/index.md'), POST);
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

test('lists only the files of the post folder, other changes apart', async () => {
  writeFileSync(join(repo, 'content/journal/dovetails/a.jpg'), 'x');
  mkdirSync(join(repo, 'content/journal/dovetails/sub'));
  writeFileSync(join(repo, 'content/journal/dovetails/sub/b.jpg'), 'x');
  writeFileSync(join(repo, 'README.md'), 'changed\n');
  writeFileSync(join(repo, 'other.txt'), 'x');
  git(repo, 'add', 'other.txt');
  const result = await check();
  assert.equal(result.ok, true);
  assert.ok(result.ok);
  assert.deepEqual(result.files.map((file) => file.path).sort(), [
    'content/journal/dovetails/a.jpg',
    'content/journal/dovetails/index.md',
    'content/journal/dovetails/sub/b.jpg',
  ]);
  assert.deepEqual(result.others.map((file) => file.path).sort(), ['README.md', 'other.txt']);
  assert.equal(result.branch, 'main');
  assert.equal(result.upstream, 'origin/main');
  assert.equal(git(repo, 'status', '--porcelain').includes('other.txt'), true, 'nothing was staged or unstaged by the check');
});

test('the message says Publish for a post never committed and Update after', async () => {
  const first = await check();
  assert.ok(first.ok);
  assert.equal(first.prefix, 'Publish');
  assert.equal(first.message, 'Publish: Dovetails');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'post');
  const second = await check();
  assert.ok(second.ok);
  assert.equal(second.prefix, 'Update');
  assert.equal(second.message, 'Update: Dovetails');
});

test('the lock file of the media originals is listed with the post', async () => {
  const media = /** @type {any} */ ({ lockFile: join(repo, 'media.lock.json') });
  const result = await check({ media });
  assert.ok(result.ok);
  assert.deepEqual(result.files.find((file) => file.path === 'media.lock.json'), { path: 'media.lock.json', status: 'lock' });
  writeFileSync(join(repo, 'media.lock.json'), '{}\n');
  const changed = await check({ media });
  assert.ok(changed.ok);
  assert.deepEqual(changed.files.find((file) => file.path === 'media.lock.json'), { path: 'media.lock.json', status: 'new' });
  assert.equal(changed.others.some((file) => file.path === 'media.lock.json'), false);
});

test('refuses outside a repository', async () => {
  const outside = join(base, 'plain');
  mkdirSync(join(outside, 'p'), { recursive: true });
  writeFileSync(join(outside, 'p/index.md'), POST);
  const result = await checkPublish({ source: { file: join(outside, 'p/index.md'), slug: 'p', kind: 'folder', dir: join(outside, 'p') }, root: outside });
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.code, 'not-repository');
  assert.match(!result.ok ? result.message : '', /git init/);
});

test('refuses when git ignores the post', async () => {
  writeFileSync(join(repo, '.gitignore'), 'content/journal/\n');
  const result = await check();
  assert.equal(!result.ok && result.code, 'ignored');
});

test('refuses on a detached HEAD', async () => {
  git(repo, 'checkout', '--detach');
  const result = await check();
  assert.equal(!result.ok && result.code, 'detached-head');
  assert.match(!result.ok ? result.message : '', /git switch/);
});

test('refuses while a merge, a cherry-pick, a bisect or a rebase is in progress', async () => {
  const gitDir = join(repo, '.git');
  for (const [name, what] of [
    ['MERGE_HEAD', 'merge'],
    ['CHERRY_PICK_HEAD', 'cherry-pick'],
    ['BISECT_LOG', 'bisect'],
  ]) {
    writeFileSync(join(gitDir, name), 'x\n');
    const result = await check();
    assert.equal(!result.ok && result.code, 'in-progress', name);
    assert.match(!result.ok ? result.message : '', new RegExp(what));
    rmSync(join(gitDir, name));
  }
  mkdirSync(join(gitDir, 'rebase-merge'));
  const rebase = await check();
  assert.equal(!rebase.ok && rebase.code, 'in-progress');
  assert.match(!rebase.ok ? rebase.message : '', /rebase/);
});

test('refuses a branch without an upstream', async () => {
  git(repo, 'checkout', '-b', 'feature');
  const result = await check();
  assert.equal(!result.ok && result.code, 'no-upstream');
  assert.match(!result.ok ? result.message : '', /--set-upstream origin feature/);
});

test('refuses when the branch is behind its upstream after a fetch', async () => {
  const other = join(base, 'other');
  git(base, 'clone', remote, other);
  writeFileSync(join(other, 'new.txt'), 'x');
  git(other, 'add', '.');
  git(other, 'commit', '-m', 'elsewhere');
  git(other, 'push');
  const result = await check();
  assert.equal(!result.ok && result.code, 'behind');
  assert.match(!result.ok ? result.message : '', /Pull first; the editor never merges/);
});

test('refuses a failing fetch with the credential advice', async () => {
  git(repo, 'remote', 'set-url', 'origin', join(base, 'missing.git'));
  const result = await check();
  assert.equal(!result.ok && result.code, 'fetch-failed');
});

test('a file over 100 MB with a GitHub remote and no media block is refused', async () => {
  git(repo, 'remote', 'set-url', '--push', 'origin', remote);
  git(repo, 'config', 'url.' + remote + '.insteadOf', 'https://github.com/example/site.git');
  git(repo, 'remote', 'set-url', 'origin', 'https://github.com/example/site.git');
  const big = join(repo, 'content/journal/dovetails/walk.mp4');
  writeFileSync(big, Buffer.alloc(0));
  const { truncateSync } = await import('node:fs');
  truncateSync(big, 101 * 1024 * 1024);
  const refused = await check();
  assert.equal(!refused.ok && refused.code, 'large-file', JSON.stringify(refused));
  assert.match(!refused.ok ? refused.message : '', /walk\.mp4/);
  // With a media block the originals leave git.
  const allowed = await check({ media: /** @type {any} */ ({ lockFile: join(repo, 'media.lock.json') }) });
  assert.equal(allowed.ok, true);
});

test('a large file with another remote is not refused', async () => {
  const { truncateSync } = await import('node:fs');
  const big = join(repo, 'content/journal/dovetails/walk.mp4');
  writeFileSync(big, Buffer.alloc(0));
  truncateSync(big, 101 * 1024 * 1024);
  const result = await check();
  assert.equal(result.ok, true);
});

test('the API answers 200 with the checks and 409 with the refusal', async () => {
  const site = { timezone: 'UTC', blogs: [{ id: 'journal', dir: join(repo, 'content/journal') }] };
  const ok = await publishChecksApi({ site, blogId: 'journal', slug: 'dovetails', root: repo });
  assert.equal(ok.status, 200);
  const body = /** @type {any} */ (ok.body);
  assert.equal(body.message, 'Publish: Dovetails');
  assert.equal(body.ok, undefined);
  git(repo, 'checkout', '--detach');
  const refused = await publishChecksApi({ site, blogId: 'journal', slug: 'dovetails', root: repo });
  assert.equal(refused.status, 409);
  assert.equal(/** @type {any} */ (refused.body).refused, 'detached-head');
});
