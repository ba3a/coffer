/** Publish for the document of any kind (specs/plugins.md, sections 11.2 and 11.3). */

import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { loadConfig } from '../../src/config.js';
import { documentChecksApi, publishApi } from '../../src/editor/api-publish.js';
import { runPublish } from '../../src/editor/publish.js';
import { runPublish as publishPost } from '../helpers/post-publish.js';
import { editorKinds } from '../../src/editor/kinds.js';
import { linkedAway, restoreIndex } from '../../src/editor/publish-names.js';
import { createEditorHandler } from '../../src/editor/routes.js';
import { versionOf } from '../../src/editor/save.js';
import { normalizeMediaConfig } from '../../src/media/config.js';
import { definePlugin } from '../../src/plugins/api.js';

const CONFIG = `sites:
  - id: pro
    baseUrl: https://pro.example
    typography: { enabled: false }
    timezone: UTC
    title: Pro
    shelf:
      - { id: books }
`;

const TEXT = '---\ntitle: Dune\ndraft: true\n---\n\nSand.\n';
const DOCUMENT = 'content/books/dune/index.md';

/** @type {string} */
let base;
/** @type {string} */
let repo;
/** @type {string} */
let remote;
/** What `locate` of the test kind gives instead of its own document. */
let change = /** @type {Record<string, unknown>} */ ({});
/** What `files()` gives, as paths below the repository. */
let listed = /** @type {string[]} */ ([]);
/** @type {(() => unknown) | undefined} */
let checks;

const at = (/** @type {string} */ path) => join(repo, path);

/** @type {import('../../src/plugins/api.js').EditorKind} */
const book = {
  label: 'shelf.kind.book',
  list: () => [{ id: 'dune', title: 'Dune' }],
  locate: () => ({
    file: at(DOCUMENT),
    mediaDir: at('content/books/dune'),
    pageUrl: '/books/dune/',
    surface: 'post-body',
    body: 'optional',
    files: () => listed.map((path) => at(path)),
    ...change,
  }),
  fields: () => [],
  publishChecks: () => /** @type {any} */ (checks === undefined ? [] : checks()),
};

const shelf = definePlugin({ name: 'shelf', apiVersion: 1, instances: 'many', editor: { kinds: { book } } });

/**
 * @param {string} cwd
 * @param {...string} args
 */
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** @param {string} path @param {string} [text] */
function write(path, text = 'x') {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), text);
}

/** @param {string} [rev] */
const committed = (rev = 'HEAD') => git(repo, 'show', '--name-only', '--format=', rev).trim().split('\n').sort();

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'coffer-publish-kinds-'));
  remote = join(base, 'remote.git');
  repo = join(base, 'work');
  mkdirSync(repo);
  git(base, 'init', '--bare', '-b', 'main', remote);
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'core.autocrlf', 'false');
  git(repo, 'config', 'user.name', 't');
  git(repo, 'config', 'user.email', 't@example.com');
  write('coffer.yaml', CONFIG);
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'first');
  git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'push', '-u', 'origin', 'main');
  write(DOCUMENT, TEXT);
  change = {};
  listed = [DOCUMENT];
  checks = undefined;
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

/**
 * @param {string} [root]
 * @returns {Parameters<typeof documentChecksApi>[0]}
 */
function request(root = repo) {
  const config = loadConfig({ configPath: at('coffer.yaml'), plugins: [shelf] });
  const site = config.sites[0];
  return { site, targets: editorKinds({ site, config, root }), address: ['shelf', 'books', 'book', 'dune'], root };
}

/** @param {object} [extra] @returns {Promise<{ status: number, body: any }>} */
const check = async (extra = {}) => /** @type {any} */ (documentChecksApi({ ...request(), ...extra }));

/** @param {object} [data] @param {object} [extra] */
function publish(data = {}, extra = {}) {
  const { site, targets, address, root } = request();
  const version = versionOf(readFileSync(at(DOCUMENT)));
  return publishApi({ open: () => ({ site, targets, address }), data: { message: 'Publish: Dune', baseVersion: version, ...data }, root, ...extra });
}

/** @param {object} options */
function media(options = {}) {
  const { value, problems } = normalizeMediaConfig(
    { store: { type: 'fs', dir: '../store' }, ...options },
    { dir: repo, file: at('coffer.yaml'), contentDirs: [at('content')] },
  );
  assert.deepEqual(problems, []);
  return value;
}

test('the routes of a test kind run the checks with the build, then commit and push exactly its files()', async () => {
  write('content/books/dune/a.txt');
  write('content/books/dune/left.txt');
  write('content/books/dune/maps/b.txt');
  write('content/books/dune/*.txt'.replace('*', 'x[1]'));
  write('other.txt');
  git(repo, 'add', 'other.txt');
  listed = [DOCUMENT, 'content/books/dune/a.txt', 'content/books/dune/maps', 'content/books/dune/x[1].txt'];
  const config = loadConfig({ configPath: at('coffer.yaml'), plugins: [shelf] });
  const handler = createEditorHandler({ token: 'secret', site: config.sites[0], root: repo, config: () => config });
  const server = createServer((req, res) => void handler(req, res, new URL(req.url ?? '/', 'http://localhost')));
  await new Promise((done) => server.listen(0, '127.0.0.1', () => done(undefined)));
  const url = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  try {
    const route = `${url}/__coffer/edit/api/shelf/books/book/dune/publish`;
    const headers = { Cookie: 'coffer_editor=secret', 'X-Coffer-Editor': '1', Origin: url, 'Content-Type': 'application/json' };
    const seen = /** @type {any} */ (await (await fetch(route, { headers })).json());
    assert.equal(seen.message, 'Publish: dune', JSON.stringify(seen));
    const wanted = [`content/books/dune/a.txt`, DOCUMENT, 'content/books/dune/maps/b.txt', 'content/books/dune/x[1].txt'].sort();
    assert.deepEqual(seen.files.map((/** @type {any} */ file) => file.path).sort(), wanted);
    assert.deepEqual(seen.others.map((/** @type {any} */ file) => file.path).sort(), ['content/books/dune/left.txt', 'other.txt']);
    const body = JSON.stringify({ message: seen.message, baseVersion: versionOf(Buffer.from(TEXT)) });
    const text = await (await fetch(route, { method: 'POST', headers, body })).text();
    assert.match(text, /"pushed":true/);
    assert.deepEqual(committed(), wanted);
    assert.equal(git(remote, 'rev-parse', 'main'), git(repo, 'rev-parse', 'HEAD'));
    assert.equal(git(repo, 'diff', '--cached', '--name-only').trim(), 'other.txt');
  } finally {
    handler.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});

test('the checks of a kind give the title, the draft state and the date', async () => {
  checks = () => [{ title: 'The book' }, { draft: true, date: '2031-01-02T00:00:00Z' }];
  const { body } = await check({ now: new Date('2026-01-01T00:00:00Z') });
  assert.equal(body.message, 'Publish: The book');
  assert.equal(body.draft, true);
  assert.equal(body.scheduled, '2031-01-02T00:00:00.000Z');
  const past = await check({ now: new Date('2032-01-01T00:00:00Z') });
  assert.equal(past.body.scheduled, null);

  const done = await publish({ removeDraft: true });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(git(repo, 'show', `HEAD:${DOCUMENT}`), TEXT.replace('draft: true\n', ''));
});

test('a kind refuses after the checks of the editor, and removes none of them', async () => {
  checks = () => [{ refuse: 'No cover.' }, {}, { refuse: 'No author.' }];
  const refused = await publish({ removeDraft: true });
  assert.equal(refused.status, 409);
  assert.deepEqual(refused.body, { refused: 'kind-check', error: 'No cover.\nNo author.' });
  assert.equal(readFileSync(at(DOCUMENT), 'utf8'), TEXT);
  git(repo, 'checkout', '--detach');
  assert.equal((await check()).body.refused, 'detached-head');
});

test('a check of a kind that fails or is wrong stops Publish', async () => {
  const head = git(repo, 'rev-parse', 'HEAD');
  class Refusal {
    get refuse() {
      return 'no';
    }
  }
  /** @type {[() => unknown, RegExp][]} */
  const wrong = [
    [() => undefined, /publishChecks must return a list/],
    [async () => [], /publishChecks must not be async/],
    [() => ['no'], /every check must be a plain object/],
    [() => [new Refusal()], /every check must be a plain object/],
    [() => new Array(1), /every check must be a plain object/],
    [() => [{ error: 'no' }], /unknown member "error"/],
    [() => [{ refuse: '' }], /"refuse" must be a non-empty string/],
    [() => [{ refuse: false }], /"refuse" must be a non-empty string/],
    [() => [{ title: 1 }], /"title" must be a string/],
    [() => [{ draft: 'yes' }], /"draft" must be true or false/],
    [() => [{ date: 'soon' }], /"date" must be an ISO 8601 date/],
    [
      () => {
        throw new Error('the check broke');
      },
      /the check broke/,
    ],
  ];
  for (const [made, message] of wrong) {
    checks = made;
    await assert.rejects(publish({ removeDraft: true }), message);
  }
  assert.equal(git(repo, 'rev-parse', 'HEAD'), head);
  assert.equal(readFileSync(at(DOCUMENT), 'utf8'), TEXT);
});

test('files() can name only the document and what is in its own media folder', async () => {
  write('secret.txt');
  write('content/books/emma/index.md');
  write('content/books/dune/a.txt');
  /** @type {[unknown, RegExp, Record<string, unknown>?][]} */
  const wrong = [
    [undefined, /must return a list/, { files: () => undefined }],
    [undefined, /must return a list/, { files: () => [] }],
    [undefined, /must not be async/, { files: async () => [at(DOCUMENT)] }],
    [undefined, /must be an absolute path/, { files: () => [DOCUMENT] }],
    [undefined, /must be an absolute path/, { files: () => [at(DOCUMENT), 1] }],
    [undefined, /must be an absolute path/, { files: () => [at(DOCUMENT), '--all'] }],
    [undefined, /has "\.\."/, { files: () => [at(DOCUMENT), `${at('content/books/dune')}/../emma`] }],
    [[DOCUMENT, DOCUMENT], /named twice/],
    [[DOCUMENT, 'secret.txt'], /not the file of the document or in its own media folder/],
    [[DOCUMENT, 'content/books/emma/index.md'], /not the file of the document/],
    [['content/books'], /not the file of the document/],
    [['.'], /not the file of the document/],
    [['content/books/dune/a.txt'], /must hold the file of the document/],
    [[DOCUMENT, 'content/books/dune/.git/config'], /part of a git repository/],
    [[DOCUMENT, 'content/books/dune/a.txt'], /not the file of the document/, { flat: true }],
    [[DOCUMENT, 'coffer.yaml'], /the media folder holds the whole project/, { mediaDir: undefined }],
  ];
  for (const [paths, message, extra = {}] of wrong) {
    listed = /** @type {string[]} */ (paths ?? [DOCUMENT]);
    change = { ...extra };
    if (Object.hasOwn(extra, 'mediaDir')) {
      // A document at the top of the project.
      write('index.md', TEXT);
      change = { file: at('index.md'), mediaDir: repo };
      listed = ['index.md', 'coffer.yaml'];
    }
    await assert.rejects(publish(), message, `${message}`);
  }
  assert.equal(git(repo, 'log', '-1', '--format=%s').trim(), 'first');
});

test('a name in another case is refused, not left out', { skip: process.platform === 'linux' }, async () => {
  write('content/books/dune/Photo.txt');
  listed = [DOCUMENT, 'content/books/dune/photo.txt'];
  await assert.rejects(publish(), /differs in case from the name on disk/);
});

test('an ignored file that files() names is refused', async () => {
  write('content/books/dune/key.pem');
  write('content/books/dune/private/key.txt');
  write('.gitignore', '*.pem\nprivate/\n');
  for (const path of ['content/books/dune/key.pem', 'content/books/dune/private', 'content/books/dune/private/key.txt']) {
    listed = [DOCUMENT, path];
    const { status, body } = await publish();
    assert.equal(status, 409, path);
    assert.equal(body.refused, 'ignored', path);
    assert.match(String(body.error), /the files of this document/);
  }
  // In a folder that is named, git leaves an ignored file out, as for a post.
  listed = ['content/books/dune'];
  const done = await publish();
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(committed(), [DOCUMENT]);
});

test('a named media original that git ignores is left to the store', async () => {
  write('content/books/dune/photo.jpg', 'not a jpeg');
  write('.gitignore', '*.jpg\n');
  listed = [DOCUMENT, 'content/books/dune/photo.jpg'];
  const done = await publish({}, { media: media() });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.pushed, true);
  assert.deepEqual(committed(), [DOCUMENT, 'media.lock.json']);
  assert.match(git(remote, 'show', 'main:media.lock.json'), /photo\.jpg/);
});

test('a path with nothing for git is passed over, and a deleted file is committed', async () => {
  write('content/books/dune/old.txt');
  write('content/books/dune/gone.txt');
  write('content/books/dune/sub/deep.txt');
  git(repo, 'add', 'content/books/dune');
  git(repo, 'commit', '-m', 'book');
  git(repo, 'push');
  unlinkSync(at('content/books/dune/old.txt'));
  rmSync(at('content/books/dune/sub'), { recursive: true });
  git(repo, 'rm', '-q', 'content/books/dune/gone.txt');
  write(DOCUMENT, `${TEXT}More.\n`);
  mkdirSync(at('content/books/dune/empty'));
  write('content/books/dune/ignored/a.log');
  write('content/books/dune/quiet/a.log');
  write('.gitignore', '*.log\n');
  listed = [DOCUMENT, 'content/books/dune/old.txt', 'content/books/dune/gone.txt', 'content/books/dune/never.txt', 'content/books/dune/sub/deep.txt', 'content/books/dune/empty', 'content/books/dune/quiet'];
  const done = await publish();
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(committed(), ['content/books/dune/gone.txt', DOCUMENT, 'content/books/dune/old.txt', 'content/books/dune/sub/deep.txt']);
  assert.ok(existsSync(at('content/books/dune/ignored/a.log')));
});

test('an ignored document is found when the configuration is below the top of the repository', async () => {
  const site = join(repo, 'site');
  write('site/coffer.yaml', CONFIG);
  write(`site/${DOCUMENT}`, TEXT);
  write('site/.gitignore', '/content/books/\n');
  const config = loadConfig({ configPath: join(site, 'coffer.yaml'), plugins: [shelf] });
  change = { file: join(site, DOCUMENT), mediaDir: join(site, 'content/books/dune'), files: () => [join(site, DOCUMENT)] };
  const { status, body } = await check({ site: config.sites[0], targets: editorKinds({ site: config.sites[0], config, root: site }), root: site });
  assert.equal(status, 409);
  assert.equal(body.refused, 'ignored');
});

// Names that git records must be the names on disk.

const insensitive = { skip: process.platform === 'linux' };
const PHOTO = 'content/books/dune/Photo.txt';

/** @param {string} from @param {string} to */
const rename = (from, to) => renameSync(at(from), at(to));

/** @param {...string} paths */
function commit(...paths) {
  for (const path of paths) write(path, path === DOCUMENT ? TEXT : path.endsWith('.json') ? '{ "version": 1, "files": {} }\n' : path);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-m', 'book');
  git(repo, 'push');
}

/** HEAD, the remote, the index, the working copy and the draft key. */
const state = () => [
  git(repo, 'rev-parse', 'HEAD'),
  git(remote, 'rev-parse', 'main'),
  git(repo, 'ls-files', '--stage'),
  git(repo, 'status', '--porcelain', '-uall'),
  readFileSync(at(DOCUMENT), 'utf8'),
  existsSync(at('media.lock.json')),
];

/** @param {string} code @param {RegExp} message @param {object} [extra] */
async function refused(code, message, extra = { media: media() }) {
  const before = state();
  const seen = await check(extra);
  assert.equal(seen.body.refused, code, JSON.stringify(seen.body));
  const done = await publish({ removeDraft: true }, extra);
  assert.equal(done.status, 409, JSON.stringify(done.body));
  assert.equal(done.body.refused, code);
  assert.match(String(done.body.error), message);
  assert.deepEqual(state(), before);
}

/** The user commits a rename by hand: the refusal gives no command for it. @param {string} from @param {string} to */
function commitRename(from, to) {
  git(repo, 'rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', from);
  git(repo, 'add', '--', to);
  git(repo, 'commit', '-m', 'rename');
}

const tree = () => git(repo, 'ls-tree', '-r', '--name-only', 'HEAD', 'content').trim().split('\n').sort();

for (const [what, ignoreCase] of /** @type {const} */ ([['on', 'true'], ['off', 'false']])) {
  test(`a second path renamed in case only is refused (core.ignorecase ${what})`, insensitive, async () => {
    git(repo, 'config', 'core.ignorecase', ignoreCase);
    commit(DOCUMENT, PHOTO);
    rename(PHOTO, 'content/books/dune/photo.txt');
    write(DOCUMENT, `${TEXT}More.\n`);
    listed = [DOCUMENT, 'content/books/dune/photo.txt'];
    await refused('name-mismatch', /git has "content\/books\/dune\/Photo\.txt", but the name is now "content\/books\/dune\/photo\.txt"/);
    listed = ['content/books/dune'];
    await refused('name-mismatch', /Photo\.txt/);
    commitRename(PHOTO, 'content/books/dune/photo.txt');
    const done = await publish();
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.deepEqual(tree(), [DOCUMENT, 'content/books/dune/photo.txt']);
  });
}

test('"git mv" of a case only rename is refused until it is committed', insensitive, async () => {
  commit(DOCUMENT, PHOTO);
  git(repo, 'mv', '-f', PHOTO, 'content/books/dune/photo.txt');
  write(DOCUMENT, `${TEXT}More.\n`);
  listed = ['content/books/dune'];
  await refused('name-mismatch', /Photo\.txt/);
  commitRename(PHOTO, 'content/books/dune/photo.txt');
  assert.deepEqual(tree(), [DOCUMENT, 'content/books/dune/photo.txt']);
});

test('a folder above the document renamed in case only is refused, also for a new document', insensitive, async () => {
  commit('content/books/emma/index.md');
  rename('content/books', 'content/Books');
  listed = [DOCUMENT];
  await refused('name-mismatch', /git has "content\/books", but the name is now "content\/Books"/);
  commitRename('content/books', 'content/Books');
  assert.deepEqual(tree(), ['content/Books/dune/index.md', 'content/Books/emma/index.md']);
});

test('a deleted file that git has in another case than files() is refused', insensitive, async () => {
  commit(DOCUMENT, 'content/books/dune/Sub/deep.txt');
  rmSync(at('content/books/dune/Sub'), { recursive: true });
  listed = [DOCUMENT, 'content/books/dune/sub/deep.txt'];
  await refused('name-mismatch', /content\/books\/dune\/Sub/);
});

test('a name whose Unicode form changed is committed as it is on disk, or refused', async () => {
  const [composed, decomposed] = ['content/books/dune/\u00e9.txt', 'content/books/dune/e\u0301.txt'];
  commit(DOCUMENT, composed);
  rename(composed, decomposed);
  listed = ['content/books/dune'];
  if (process.platform === 'darwin') return;
  const done = await publish();
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(git(repo, '-c', 'core.quotepath=false', 'ls-tree', '-r', '--name-only', 'HEAD', 'content').trim().split('\n').sort(), [decomposed, DOCUMENT].sort());
});

test('a renamed and a deleted file, spaces and pathspec characters are all committed', async () => {
  commit(DOCUMENT, 'content/books/dune/old name.txt', 'content/books/dune/gone.txt');
  rename('content/books/dune/old name.txt', 'content/books/dune/new [1] !name.txt');
  unlinkSync(at('content/books/dune/gone.txt'));
  write('content/books/dune/(top) x/-a.txt');
  listed = ['content/books/dune'];
  const done = await publish();
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(tree(), ['content/books/dune/(top) x/-a.txt', DOCUMENT, 'content/books/dune/new [1] !name.txt']);
});

test('a repository inside a named folder is refused', async () => {
  write('content/books/dune/sub/a.txt');
  const inner = at('content/books/dune/sub');
  git(inner, 'init', '-q');
  listed = ['content/books/dune'];
  // Without a commit git cannot add it at all; with one, git records a link to the commit.
  await refused('not-staged', /does not have a commit checked out/);
  git(inner, 'add', '.');
  git(inner, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'inner');
  await refused('not-staged', /"content\/books\/dune\/sub\/a\.txt" out of the commit/);
});

for (const flag of ['--assume-unchanged', '--skip-worktree']) {
  test(`a changed file with ${flag} is refused`, async () => {
    commit(DOCUMENT, PHOTO);
    git(repo, 'update-index', flag, PHOTO);
    write(PHOTO, 'changed');
    listed = [DOCUMENT, PHOTO];
    await refused('not-staged', /ignore the changes of "content\/books\/dune\/Photo\.txt"/);
  });
}

test('a named original that the store would leave out is refused', async () => {
  write('content/books/dune/node_modules/photo.jpg');
  write('.gitignore', '*.jpg\n');
  listed = [DOCUMENT, 'content/books/dune/node_modules/photo.jpg'];
  await refused('ignored', /git ignores the files/);
});

test('an ignored lock file is refused before anything changes', async () => {
  write('.gitignore', 'media.lock.json\n');
  await refused('ignored', /lock file of the media originals/);
});

test('a document that is a link to a file elsewhere is refused', { skip: process.platform === 'win32' }, async () => {
  write('elsewhere.md', TEXT);
  unlinkSync(at(DOCUMENT));
  symlinkSync(at('elsewhere.md'), at(DOCUMENT));
  const before = state();
  const outside = { name: 'UnsafePathError', message: /outside its folder/ };
  await assert.rejects(async () => check({ media: media() }), outside);
  await assert.rejects(async () => publish({ removeDraft: true }, { media: media() }), outside);
  assert.deepEqual(state(), before);
  // Publish itself refuses the link too, for a caller that opens the document another way.
  assert.match(String(linkedAway(repo, at(DOCUMENT), [at('content/books/dune')])?.message), /is a link/);
});

test('a name that changes during Publish is refused, and everything is put back', insensitive, async () => {
  write('.gitignore', '.coffer/\n');
  commit(DOCUMENT, PHOTO, 'media.lock.json');
  write(DOCUMENT, `${TEXT}More.\n`);
  listed = ['content/books/dune'];
  const before = state();
  const onProgress = (/** @type {string} */ step) => {
    if (step === 'draft') rename(PHOTO, 'content/books/dune/photo.txt');
  };
  const done = await publish({ removeDraft: true }, { media: media(), onProgress });
  assert.equal(done.status, 409, JSON.stringify(done.body));
  assert.equal(done.body.refused, 'name-mismatch');
  rename('content/books/dune/photo.txt', PHOTO);
  assert.deepEqual(state(), before);
});

test('a junction inside a named folder is committed as the files below it', { skip: process.platform !== 'win32' }, async () => {
  write('elsewhere/a.txt');
  write('content/books/dune/b.txt');
  symlinkSync(at('elsewhere'), at('content/books/dune/linked'), 'junction');
  listed = ['content/books/dune'];
  const done = await publish();
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(committed(), ['content/books/dune/b.txt', DOCUMENT, 'content/books/dune/linked/a.txt']);
});

test('a submodule inside a named folder is committed as one entry', async () => {
  const library = join(base, 'library');
  git(base, 'init', '-q', '-b', 'main', library);
  writeFileSync(join(library, 'a.txt'), 'x');
  git(library, 'add', '.');
  git(library, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'library');
  git(repo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', library, 'content/books/dune/sub');
  git(repo, 'commit', '-qm', 'submodule', '--', '.gitmodules', 'content/books/dune/sub');
  listed = ['content/books/dune'];
  const done = await publish();
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(committed(), [DOCUMENT]);
});

test('everything is put back when a check throws during Publish', async () => {
  commit(DOCUMENT, 'media.lock.json');
  write(DOCUMENT, `${TEXT}More.\n`);
  const head = git(repo, 'rev-parse', 'HEAD').trim();
  const index = git(repo, 'ls-files', '--stage');
  // Without the branch, "git ls-tree HEAD" fails after "git add".
  const onProgress = (/** @type {string} */ step) => {
    if (step === 'draft') git(repo, 'update-ref', '-d', 'refs/heads/main');
  };
  await assert.rejects(publish({ removeDraft: true }, { media: media(), onProgress }), /git ls-tree failed/);
  git(repo, 'update-ref', 'refs/heads/main', head);
  assert.equal(git(repo, 'ls-files', '--stage'), index);
  assert.equal(readFileSync(at(DOCUMENT), 'utf8'), `${TEXT}More.\n`);
  assert.equal(readFileSync(at('media.lock.json'), 'utf8'), '{ "version": 1, "files": {} }\n');
});

test('the index is not written while another git command holds its lock', async () => {
  const index = at('.git/index');
  const before = readFileSync(index);
  write('a.txt');
  git(repo, 'add', 'a.txt');
  const now = readFileSync(index);
  write('.git/index.lock', 'held');
  assert.equal(restoreIndex(index, before), false);
  assert.deepEqual(readFileSync(index), now);
  const done = await publish({ removeDraft: true });
  assert.equal(done.status, 500, JSON.stringify(done.body));
  assert.match(String(done.body.error), /index\.lock/);
  assert.equal(readFileSync(at('.git/index.lock'), 'utf8'), 'held');
  assert.equal(readFileSync(at(DOCUMENT), 'utf8'), TEXT);
  unlinkSync(at('.git/index.lock'));
  assert.equal(restoreIndex(index, before), true);
  assert.deepEqual(readFileSync(index), before);
});

for (const [kind, path] of /** @type {const} */ ([
  ['folder', 'content/journal/Dune/index.md'],
  ['file', 'content/journal/Dune.md'],
])) {
  test(`a case only rename of a ${kind} post with a media block is refused, and nothing is committed`, insensitive, async () => {
    const text = '---\ntitle: Dune\ndate: 2026-05-01\ndraft: true\n---\n\nSand.\n';
    write(path, text);
    git(repo, 'add', '-A');
    git(repo, 'commit', '-m', 'post');
    git(repo, 'push');
    const [from, to] = kind === 'folder' ? ['content/journal/Dune', 'content/journal/dune'] : [path, 'content/journal/dune.md'];
    rename(from, to);
    const now = path.replace('Dune', 'dune');
    write(now, `${text}More.\n`);
    const head = git(repo, 'rev-parse', 'HEAD');
    const done = await publishPost({
      source: { file: at(now), slug: 'dune', kind, dir: dirname(at(now)) },
      root: repo,
      timezone: 'UTC',
      message: 'Update: Dune',
      removeDraft: true,
      baseVersion: versionOf(readFileSync(at(now))),
      media: media(),
    });
    assert.equal(done.status, 409, JSON.stringify(done.body));
    assert.equal(done.body.refused, 'name-mismatch');
    assert.equal(git(repo, 'rev-parse', 'HEAD'), head);
    assert.equal(git(remote, 'rev-parse', 'main'), head);
    assert.equal(git(repo, 'diff', '--cached', '--name-only'), '');
    assert.equal(readFileSync(at(now), 'utf8'), `${text}More.\n`);
    assert.equal(existsSync(at('media.lock.json')), false);
  });
}
