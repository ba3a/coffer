/**
 * Every command that a refusal of Publish gives is safe to run as it is: it
 * leaves untracked drafts, staged changes and modified files of others alone.
 */

import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, execSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { checkPublish } from '../../src/editor/publish-checks.js';
import { runPublish } from '../../src/editor/publish.js';
import { versionOf } from '../../src/editor/save.js';
import { envLocalWarning } from '../../src/media/credentials.js';

const TEXT = '---\ntitle: Dune\ndate: 2026-05-01\n---\n\nSand.\n';
const DOCUMENT = 'content/books/dune/index.md';
/** Work of the user that is not part of the document. */
const BYSTANDERS = ['drafts', 'content/books/secret-draft', 'staged.txt', 'staged-new.txt', 'modified.txt', 'content/books/emma'];

/** @type {string} */
let base;
/** @type {string} */
let repo;
/** @type {string} */
let remote;

const at = (/** @type {string} */ path) => join(repo, path);

/** @param {string} cwd @param {...string} args */
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** @param {string} path @param {string} [text] */
function write(path, text = `${path}\n`) {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), text);
}

/** @param {...string} paths */
function commit(...paths) {
  for (const path of paths) write(path, path === DOCUMENT ? TEXT : undefined);
  git(repo, 'add', '--', ...paths);
  git(repo, 'commit', '-qm', 'more', '--', ...paths);
  git(repo, 'push', '-q');
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'coffer-publish-advice-'));
  remote = join(base, 'remote.git');
  repo = join(base, 'work');
  mkdirSync(repo);
  git(base, 'init', '-q', '--bare', '-b', 'main', remote);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'core.autocrlf', 'false');
  git(repo, 'config', 'user.name', 't');
  git(repo, 'config', 'user.email', 't@example.com');
  for (const path of [DOCUMENT, 'content/books/emma/index.md', 'staged.txt', 'modified.txt']) write(path, path === DOCUMENT ? TEXT : undefined);
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'first');
  git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'push', '-qu', 'origin', 'main');
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

function disturb() {
  write('drafts/idea.md');
  write('content/books/secret-draft/index.md');
  write('staged.txt', 'staged\n');
  write('staged-new.txt');
  git(repo, 'add', 'staged.txt', 'staged-new.txt');
  write('modified.txt', 'modified\n');
  write('content/books/emma/index.md', 'modified\n');
}

/** What git says about the work of others, and its text. Names in any case. */
const bystanders = () => {
  const specs = BYSTANDERS.map((path) => `:(icase)${path}`);
  return [
    git(repo, 'status', '--porcelain', '-uall', '--', ...specs).toLowerCase(),
    git(repo, 'diff', '--cached', '--', ...specs).toLowerCase(),
    ...['drafts/idea.md', 'content/books/secret-draft/index.md', 'staged.txt', 'staged-new.txt', 'modified.txt', 'content/books/emma/index.md'].map((path) =>
      readFileSync(at(path), 'utf8'),
    ),
  ];
};

/** @param {string[]} [paths] */
const source = (paths = ['content/books/dune']) => ({
  document: { id: 'dune', noun: 'book', file: at(DOCUMENT), paths: paths.map(at), checks: () => [] },
  root: repo,
});

/** @param {string} code @param {string[]} [paths] @returns {Promise<string>} The message of the refusal. */
async function refusal(code, paths) {
  const result = await checkPublish(source(paths));
  assert.equal(!result.ok && result.code, code, JSON.stringify(result));
  return result.ok ? '' : result.message;
}

/** @param {string[]} [paths] Publish works, and takes nothing of others with it. */
async function publishes(paths) {
  write(DOCUMENT, `${TEXT}More.\n`);
  const before = bystanders();
  const head = git(repo, 'rev-parse', 'HEAD').trim();
  const done = await runPublish({ ...source(paths), message: 'Publish: Dune', baseVersion: versionOf(readFileSync(at(DOCUMENT))) });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.pushed, true, String(done.body.output));
  for (const name of git(repo, 'diff', '--name-only', head, 'HEAD').trim().split('\n')) assert.match(name, /^content\/books\/dune\//i);
  assert.deepEqual(bystanders(), before);
}

/** Runs the command of a message as it is, in the shell of the system. @param {string} message */
function follow(message) {
  const command = /run: (git .+)$/.exec(message)?.[1] ?? /run "(git [^"]+)"/.exec(message)?.[1];
  assert.ok(command, message);
  const before = bystanders();
  execSync(command, { cwd: repo, stdio: 'pipe' });
  assert.deepEqual(bystanders(), before, command);
}

/** @param {string} message */
const noCommand = (message) => assert.doesNotMatch(message, /\bgit (rm|add|mv|commit|update-index|checkout|restore|reset|stash|merge|rebase|cherry-pick)\b/);

test('the command for a file that git is told to ignore', async () => {
  const photo = 'content/books/dune/a (1) [x] & y\'s.txt';
  commit(photo);
  git(repo, 'update-index', '--assume-unchanged', photo);
  write(photo, 'changed\n');
  disturb();
  follow(await refusal('not-staged'));
  await publishes();
});

test('no command is given for a path that a shell would read something into', async () => {
  const photo = 'content/books/dune/$(x).txt';
  commit(photo);
  git(repo, 'update-index', '--skip-worktree', photo);
  write(photo, 'changed\n');
  noCommand(await refusal('not-staged'));
});

const insensitive = { skip: process.platform === 'linux' };

test('the command for a deleted file that files() names in another case', insensitive, async () => {
  commit('content/books/dune/Sub/deep.txt');
  rmSync(at('content/books/dune/Sub'), { recursive: true });
  disturb();
  const paths = [DOCUMENT, 'content/books/dune/sub/deep.txt'];
  const head = git(repo, 'rev-parse', 'HEAD').trim();
  follow(await refusal('name-mismatch', paths));
  assert.equal(git(repo, 'diff', '--name-status', head, 'HEAD').trim(), 'D\tcontent/books/dune/Sub/deep.txt');
  await publishes(paths);
});

for (const [what, from, to] of /** @type {const} */ ([
  ['a folder above the document', 'content', 'Content'],
  ['the folder of the document', 'content/books/dune', 'content/books/Dune'],
])) {
  test(`renaming ${what} back commits no draft`, insensitive, async () => {
    disturb();
    renameSync(at(from), at(to));
    const file = DOCUMENT.replace(from, to);
    const message = await refusal('name-mismatch', [file]);
    noCommand(message);
    const [, now, old] = /Rename "([^"]+)" back to "([^"]+)"/.exec(message) ?? [];
    assert.deepEqual([now, old], [to, from], message);
    renameSync(at(now), at(old));
    await publishes();
  });
}

test('a rename that is staged but not committed gets no command', insensitive, async () => {
  disturb();
  git(repo, 'mv', 'content/books', 'content/other');
  git(repo, 'mv', 'content/other', 'content/Books');
  const message = await refusal('name-mismatch', [DOCUMENT.replace('books', 'Books')]);
  noCommand(message);
  assert.match(message, /staged but not committed/);
});

/** git records both names, as after a commit on a machine that tells them apart. @param {string} name @param {string} like */
function stray(name, like) {
  const blob = git(repo, 'rev-parse', `HEAD:${like}`).trim();
  git(repo, '-c', 'core.ignorecase=false', 'update-index', '--add', '--cacheinfo', `100644,${blob},${name}`);
  git(repo, 'commit', '-qm', 'stray');
  git(repo, 'push', '-q');
}

for (const [what, name, like] of /** @type {const} */ ([
  ['beside a folder above the document', 'Content/about.md', 'modified.txt'],
  ['of the document itself', 'Content/books/dune/index.md', DOCUMENT],
])) {
  test(`a leftover in another case ${what} does not stop Publish`, async () => {
    stray(name, like);
    // Where the disk does not tell the names apart, this is the file of both.
    write(name, readFileSync(at(like), 'utf8'));
    disturb();
    await publishes();
  });
}

test('the command for a branch without an upstream', async () => {
  git(repo, 'switch', '-qc', 'feature/one');
  disturb();
  follow(await refusal('no-upstream'));
  await publishes();
});

test('no command is given for a branch name that a shell would read something into', async () => {
  git(repo, 'switch', '-qc', 'a;b');
  noCommand(await refusal('no-upstream'));
});

test('the command for a branch that is behind', async () => {
  const other = join(base, 'other');
  git(base, 'clone', '-q', remote, other);
  writeFileSync(join(other, 'new.txt'), 'x');
  git(other, 'add', '.');
  git(other, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'elsewhere');
  git(other, 'push', '-q');
  disturb();
  follow(await refusal('behind'));
  await publishes();
});

test('the command for a bisect', async () => {
  git(repo, 'bisect', 'start');
  disturb();
  follow(await refusal('in-progress'));
  await publishes();
});

test('a merge gets no command, because "--abort" throws staged changes away', async () => {
  writeFileSync(at('.git/MERGE_HEAD'), `${git(repo, 'rev-parse', 'HEAD')}`);
  noCommand(await refusal('in-progress'));
});

test('the command for a detached HEAD, with the name of the branch', async () => {
  git(repo, 'checkout', '-q', '--detach');
  disturb();
  follow((await refusal('detached-head')).replace('<branch>', 'main'));
  await publishes();
});

test('the command for a folder without a repository stages nothing', async () => {
  rmSync(at('.git'), { recursive: true, force: true });
  write('drafts/idea.md');
  const message = await refusal('not-repository');
  execSync(/run "(git [^"]+)"/.exec(message)?.[1] ?? 'exit 1', { cwd: repo, stdio: 'pipe' });
  assert.equal(git(repo, 'ls-files'), '');
  assert.equal(readFileSync(at('drafts/idea.md'), 'utf8'), 'drafts/idea.md\n');
});

test('the command for an ignored post changes nothing', async () => {
  write('.gitignore', 'content/books/dune/\n');
  git(repo, 'rm', '-q', '-r', '--cached', 'content/books/dune');
  disturb();
  const index = git(repo, 'ls-files', '--stage');
  await refusal('ignored');
  // The message names the command without a path: the user adds the folder.
  execSync('git check-ignore -v content/books/dune', { cwd: repo, stdio: 'pipe' });
  assert.equal(git(repo, 'ls-files', '--stage'), index);
});

test('the command of the warning about a tracked ".env.local" stages only that file', async () => {
  commit('.env.local');
  disturb();
  const warning = (await envLocalWarning(repo, process.env)) ?? '';
  follow(warning.replace('Run "', 'run "'));
  assert.equal(git(repo, 'diff', '--cached', '--name-only', '--diff-filter=D').trim(), '.env.local');
  assert.equal(readFileSync(at('.env.local'), 'utf8'), '.env.local\n');
});
