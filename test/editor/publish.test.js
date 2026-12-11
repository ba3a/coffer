import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runPublish } from '../../src/editor/publish.js';
import { normalizeMediaConfig } from '../../src/media/config.js';
import { versionOf } from '../../src/editor/save.js';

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
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' },
  });
}

const POST_FILE = () => join(repo, 'content/journal/dovetails/index.md');
const POST = '---\ntitle: Dovetails\ndate: 2026-05-01\ndraft: true\n---\n\nText.\n';

function source() {
  return { file: POST_FILE(), slug: 'dovetails', kind: /** @type {const} */ ('folder'), dir: join(repo, 'content/journal/dovetails') };
}

/** @param {object} [extra] */
function publish(extra = {}) {
  return runPublish({
    source: source(),
    root: repo,
    timezone: 'UTC',
    message: 'Publish: Dovetails',
    baseVersion: versionOf(readFileSync(POST_FILE())),
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' },
    ...extra,
  });
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'coffer-publish-run-'));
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
  writeFileSync(POST_FILE(), POST);
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

test('commits and pushes only the post folder while another file is staged', async () => {
  writeFileSync(join(repo, 'other.txt'), 'x');
  git(repo, 'add', 'other.txt');
  writeFileSync(join(repo, 'content/journal/dovetails/a.txt'), 'a');
  const steps = /** @type {string[]} */ ([]);
  const { status, body } = await publish({ onProgress: (/** @type {string} */ step) => steps.push(step) });
  assert.equal(status, 200);
  assert.equal(body.pushed, true);
  assert.equal(body.branch, 'main');
  assert.equal(body.remote, 'origin');
  assert.equal(body.commit, git(repo, 'rev-parse', 'HEAD').trim());
  assert.deepEqual(git(repo, 'show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort(), [
    'content/journal/dovetails/a.txt',
    'content/journal/dovetails/index.md',
  ]);
  assert.equal(git(repo, 'diff', '--cached', '--name-only').trim(), 'other.txt', 'the other staged file stays staged');
  assert.equal(git(remote, 'rev-parse', 'main').trim(), body.commit);
  assert.equal(git(repo, 'log', '-1', '--format=%s').trim(), 'Publish: Dovetails');
  assert.deepEqual(steps.filter((step, index) => steps.indexOf(step) === index), ['check', 'commit', 'push']);
});

test('removing the draft key is written before the commit', async () => {
  const { status, body } = await publish({ removeDraft: true });
  assert.equal(status, 200);
  assert.doesNotMatch(readFileSync(POST_FILE(), 'utf8'), /draft/);
  assert.doesNotMatch(git(repo, 'show', 'HEAD:content/journal/dovetails/index.md'), /draft/);
  assert.equal(body.pushed, true);
});

test('the draft key stays without removeDraft', async () => {
  await publish();
  assert.match(git(repo, 'show', 'HEAD:content/journal/dovetails/index.md'), /draft: true/);
});

test('a stale baseVersion answers 409 and writes nothing', async () => {
  const before = git(repo, 'rev-parse', 'HEAD');
  const { status, body } = await publish({ baseVersion: 'stale', removeDraft: true });
  assert.equal(status, 409);
  assert.equal(body.refused, 'conflict');
  assert.equal(git(repo, 'rev-parse', 'HEAD'), before);
  assert.match(readFileSync(POST_FILE(), 'utf8'), /draft: true/);
});

test('refuses on a detached HEAD', async () => {
  git(repo, 'checkout', '--detach');
  const before = git(repo, 'rev-parse', 'HEAD');
  const { status, body } = await publish();
  assert.equal(status, 409);
  assert.equal(body.refused, 'detached-head');
  assert.equal(git(repo, 'rev-parse', 'HEAD'), before);
});

test('refuses without an upstream', async () => {
  git(repo, 'checkout', '-b', 'feature');
  const { status, body } = await publish();
  assert.equal(status, 409);
  assert.equal(body.refused, 'no-upstream');
});

test('refuses when the branch is behind its upstream', async () => {
  const other = join(base, 'other');
  git(base, 'clone', remote, other);
  writeFileSync(join(other, 'new.txt'), 'n');
  git(other, 'add', '.');
  git(other, 'commit', '-m', 'elsewhere');
  git(other, 'push');
  const { status, body } = await publish({ removeDraft: true });
  assert.equal(status, 409);
  assert.equal(body.refused, 'behind');
  assert.match(readFileSync(POST_FILE(), 'utf8'), /draft: true/, 'nothing was written');
});

test('refuses during a rebase', async () => {
  mkdirSync(join(repo, '.git/rebase-merge'));
  const { status, body } = await publish();
  assert.equal(status, 409);
  assert.equal(body.refused, 'in-progress');
});

test('a failing pre-push keeps the commit and reports the push failure', async () => {
  const hook = join(repo, '.git/hooks/pre-push');
  writeFileSync(hook, '#!/bin/sh\necho "upload of originals failed" >&2\nexit 1\n');
  chmodSync(hook, 0o755);
  const { status, body } = await publish();
  assert.equal(status, 200);
  assert.equal(body.pushed, false);
  assert.match(String(body.output), /upload of originals failed/);
  assert.equal(body.commit, git(repo, 'rev-parse', 'HEAD').trim());
  assert.equal(git(repo, 'log', '-1', '--format=%s').trim(), 'Publish: Dovetails');
  assert.notEqual(git(remote, 'rev-parse', 'main').trim(), body.commit);
  // Push again: the same call now has nothing to commit and pushes the kept commit.
  rmSync(hook);
  const again = await publish();
  assert.equal(again.status, 200);
  assert.equal(again.body.pushed, true);
  assert.equal(git(remote, 'rev-parse', 'main').trim(), body.commit);
});

test('a failing pre-commit stops before the commit', async () => {
  const hook = join(repo, '.git/hooks/pre-commit');
  writeFileSync(hook, '#!/bin/sh\necho nope >&2\nexit 1\n');
  chmodSync(hook, 0o755);
  const before = git(repo, 'rev-parse', 'HEAD');
  const { status, body } = await publish();
  assert.equal(status, 500);
  assert.equal(body.step, 'commit');
  assert.equal(git(repo, 'rev-parse', 'HEAD'), before);
});

/** Adds a `media` block with a store beside the repository, and an original in the post. */
function withMedia() {
  const { value: media, problems } = normalizeMediaConfig(
    { store: { type: 'fs', dir: '../store' }, include: ['content/**/*.jpg'] },
    { dir: repo, file: join(repo, 'coffer.yaml'), contentDirs: [join(repo, 'content')] },
  );
  assert.deepEqual(problems, []);
  writeFileSync(join(repo, '.gitignore'), '*.jpg\n');
  git(repo, 'add', '.gitignore');
  git(repo, 'commit', '-m', 'ignore originals');
  git(repo, 'push');
  writeFileSync(join(repo, 'content/journal/dovetails/photo.jpg'), 'not really a jpeg');
  return /** @type {import('../../src/media/config.js').MediaConfig} */ (media);
}

test('with a media block and no hooks the lock file is committed and the originals are in the store', async () => {
  const media = withMedia();
  const { status, body } = await publish({ media });
  assert.equal(status, 200);
  assert.equal(body.pushed, true);
  assert.deepEqual(git(repo, 'show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort(), [
    'content/journal/dovetails/index.md',
    'media.lock.json',
  ]);
  const store = join(base, 'store', 'originals');
  assert.equal(existsSync(store), true);
  assert.equal(readdirSync(store).length, 1);
  assert.match(git(remote, 'show', 'main:media.lock.json'), /photo\.jpg/);
});

test('a failure of the media push stops before git push and keeps the commit', async () => {
  const media = withMedia();
  // The store path is a file, so no object can be written.
  rmSync(join(base, 'store'), { recursive: true, force: true });
  writeFileSync(join(base, 'store'), 'in the way');
  const { status, body } = await publish({ media });
  assert.equal(status, 200);
  assert.equal(body.pushed, false);
  assert.equal(body.commit, git(repo, 'rev-parse', 'HEAD').trim());
  assert.notEqual(git(remote, 'rev-parse', 'main').trim(), body.commit);
  assert.ok(String(body.output).length > 0);
});

test('an uploaded video is a media original: locked and stored, not committed', async () => {
  const { saveUpload } = await import('../../src/editor/upload.js');
  const { mp4Bytes } = await import('../helpers/media.js');
  const { Readable } = await import('node:stream');
  // The default patterns of `media.include` take the videos below the content folders.
  const { value: media, problems } = normalizeMediaConfig(
    { store: { type: 'fs', dir: '../store' } },
    { dir: repo, file: join(repo, 'coffer.yaml'), contentDirs: [join(repo, 'content')] },
  );
  assert.deepEqual(problems, []);
  writeFileSync(join(repo, '.gitignore'), '*.mp4\n*.webm\n');
  git(repo, 'add', '.gitignore');
  git(repo, 'commit', '-m', 'ignore videos');
  git(repo, 'push');
  const saved = await saveUpload({ folder: source().dir, fileName: 'walk.mp4', body: Readable.from([mp4Bytes('walk')]) });
  assert.equal(saved.kind, 'video');
  const { status, body } = await publish({ media: /** @type {import('../../src/media/config.js').MediaConfig} */ (media) });
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.pushed, true);
  assert.deepEqual(git(repo, 'show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort(), [
    'content/journal/dovetails/index.md',
    'media.lock.json',
  ]);
  assert.match(git(remote, 'show', 'main:media.lock.json'), /content\/journal\/dovetails\/walk\.mp4/);
  assert.equal(readdirSync(join(base, 'store', 'originals')).length, 1);
});
