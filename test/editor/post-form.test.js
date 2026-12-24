/** The post form: groups, suggestions, and giving a post another slug. */

import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { changeFor, createFrontMatterForm, showValue, toggleTime, valueFor, valueOf } from '../../src/editor/assets/front-matter.js';
import { forgetRenames, formerPaths, recordRename } from '../../src/editor/former-paths.js';
import { mergeFrontMatter, readFrontMatter } from '../../src/editor/front-matter.js';
import { editorKinds } from '../../src/editor/kinds.js';
import { createEditorHandler } from '../../src/editor/routes.js';
import { versionOf } from '../../src/editor/save.js';
import { listen } from '../helpers/listen.js';

const NOW = new Date('2026-06-01T00:00:00Z');

/** @type {string} */
let root;
const at = (/** @type {string} */ path) => join(root, 'content/journal', path);
const put = (/** @type {string} */ path, /** @type {string} */ text) => {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), text);
};
const post = (/** @type {string} */ yaml, body = 'Text.\n') => `---\ntitle: A\ndate: 2026-05-01\n${yaml}---\n\n${body}`;
const site = () => ({ id: 'site', timezone: 'UTC', lang: 'en', blogs: [{ id: 'journal', dir: join(root, 'content/journal'), prefix: 'journal' }] });
const kind = () => editorKinds({ site: site(), root, now: NOW })[0];
const rename = (/** @type {string} */ id, /** @type {string} */ to) => /** @type {NonNullable<ReturnType<typeof kind>['rename']>} */ (kind().rename)(id, to);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'coffer-post-form-'));
  mkdirSync(join(root, 'content/journal'), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** @param {string} yaml @param {Record<string, any>} [change] */
function edited(yaml, change = {}) {
  put('a/index.md', post(yaml));
  const fields = kind().fields('a');
  const text = post(yaml);
  const read = readFrontMatter(text, fields);
  return { ...read, text: mergeFrontMatter(text, { ...read.form, ...change }, read.more, fields), same: text };
}

test('an unchanged form keeps every key of a post as it is written', () => {
  for (const yaml of [
    'typography: { enabled: false, keep: [iPhone, "a b"] } # mine\nlang: ru\n',
    'typography:\n  # a comment\n  enabled: false\n',
    'typography: false\n',
    'tracks: []\naliases: [ old ]\nmap: false\n',
    'tracks:\n  - { file: a.gpx, title: Day }\nimages: { a.jpg: { location: strip } }\n',
    'seriesPosition: 2\nseries: x\ncover: a.jpg\nindex: full\nlocation: coarse\ncamera: strip\n',
  ]) {
    const { text, same } = edited(yaml);
    assert.equal(text, same, yaml);
  }
});

test('a group writes only the keys that have a value, and goes when it has none', () => {
  const { form, locked } = edited('typography: { enabled: false }\n');
  assert.equal(form.typography.enabled, 'false');
  assert.deepEqual(locked, []);
  assert.match(edited('', { typography: { enabled: 'true', keep: 'a, b' } }).text, /\ntypography: \{ enabled: true, keep: \[a, b\] \}\n/);
  assert.doesNotMatch(edited('typography: { enabled: false }\n', { typography: { enabled: '' } }).text, /typography/);
});

test('a value that no control can show is locked and stays in the YAML box', () => {
  const { locked, more } = edited('typography: false\ntracks:\n  - { file: a.gpx }\n');
  assert.deepEqual([...locked].sort(), ['tracks', 'typography']);
  assert.match(more, /typography: false/);
  assert.match(more, /file: a\.gpx/);
});

test('emptied tracks stay as an empty list, since no key means every track', () => {
  assert.match(edited('tracks: [a.gpx]\n', { tracks: '' }).text, /\ntracks: \[\]\n/);
  assert.doesNotMatch(edited('').text, /tracks/);
  assert.doesNotMatch(edited('aliases: [x]\n', { aliases: '' }).text, /aliases/);
});

test('the form offers the tags, series, languages and tracks there are', () => {
  put('tags.yaml', 'joinery: { name: Joinery }\nlater: { name: Later }\n');
  put('a/index.md', post('tags: [Joinery, trips/alps]\nseries: Boxes\n'));
  put('b.md', post('tags: [joinery]\nlang: sr\n'));
  put('broken.md', '---\ntags: [x\n---\n');
  put('a/walk.gpx', '');
  const offers = kind().suggestions('a');
  assert.deepEqual(offers.tags, [
    { value: 'joinery', label: 'Joinery \u00b7 2 posts' },
    { value: 'later', label: 'Later \u00b7 not used yet' },
    { value: 'trips', label: '1 post' },
    { value: 'trips/alps', label: '1 post' },
  ]);
  assert.deepEqual(offers.series, [{ value: 'boxes', label: '1 post' }]);
  assert.deepEqual(offers.lang.slice(0, 2), [{ value: 'en', label: 'English' }, { value: 'sr', label: 'Serbian' }]);
  assert.deepEqual(offers.tracks, [{ value: 'walk.gpx' }]);
  assert.deepEqual(kind().suggestions().tracks, []);
});

test('a tag with spaces is one tag with its hyphen form, and is offered as it is written', () => {
  put('a.md', post('tags: [Sharp things/planes]\n'));
  put('b.md', post('tags: [sharp-things]\n'));
  assert.deepEqual(kind().suggestions().tags, [
    { value: 'sharp things', label: '2 posts' },
    { value: 'sharp things/planes', label: '1 post' },
  ]);
  kind().create({ title: 'New', values: { tags: ['Sharp  Things', 'sharp-things', 'old saws'] } });
  assert.match(readFileSync(at('new/index.md'), 'utf8'), /\ntags: \[sharp things, old saws\]\n/);
});

test('a new slug moves a published post with its files, and the old one leads to it', () => {
  put('a/index.md', post('aliases: [older, b]\n'));
  put('a/pic.jpg', 'x');
  put('other.md', post('', 'See [it](a/) and [again](/journal/a/#x).\n'));
  put('same-start.md', post('', 'See [it](a-b/) and a.\n'));
  const { id, notes } = rename('a', ' B ');
  assert.equal(id, 'b');
  assert.equal(existsSync(at('a')), false);
  assert.equal(readFileSync(at('b/pic.jpg'), 'utf8'), 'x');
  // The new slug is no longer an alias: it would lead to itself.
  assert.equal(readFileSync(at('b/index.md'), 'utf8'), post('aliases: [older, a]\n'));
  assert.equal(notes.length, 1);
  assert.match(notes[0], /content\/journal\/other\.md$/);
});

test('a post that no reader has seen gets no alias', () => {
  put('a.md', post('draft: true\n'));
  put('later.md', post('').replace('2026-05-01', '2027-05-01'));
  rename('a', 'b');
  rename('later', 'latest');
  assert.equal(readFileSync(at('b.md'), 'utf8'), post('draft: true\n'));
  assert.doesNotMatch(readFileSync(at('latest.md'), 'utf8'), /aliases/);
});

test('a slug that cannot be used is refused, and nothing moves', () => {
  put('a/index.md', post(''));
  put('taken.md', post(''));
  put('bad.md', '---\ntitle: [\n---\n');
  for (const [from, to, message] of /** @type {[string, string, RegExp][]} */ ([
    ['a', 'taken', /"taken" already exists/],
    ['a', 'x/y', /must be made of letters/],
    ['a', '../x', /must be made of letters/],
    ['a', 'a..b', /must be made of letters/],
    ['a', '', /must be made of letters/],
    ['bad', 'good', /Correct the problems of the front matter first/],
    ['taken', 'index', /"index" is the name of the file/],
  ])) {
    assert.throws(() => rename(from, to), message, to);
  }
  assert.ok(existsSync(at('a/index.md')) && existsSync(at('taken.md')) && existsSync(at('bad.md')));
  assert.deepEqual(rename('a', 'a'), { id: 'a', notes: [] });
});

test('the rename route needs the version on disk, and gives the new page', async () => {
  put('a/index.md', post(''));
  const handler = createEditorHandler({ token: 'secret', root, site: site() });
  const server = createServer((request, response) => void handler(request, response, new URL(request.url ?? '/', 'http://localhost')));
  try {
    const { origin } = new URL(await listen(server));
    const send = (/** @type {object} */ body) =>
      fetch(`${origin}/__coffer/edit/api/blogs/journal/post/a/rename`, {
        method: 'POST',
        headers: { Cookie: 'coffer_editor=secret', 'X-Coffer-Editor': '1', Origin: origin },
        body: JSON.stringify(body),
      });
    assert.equal((await send({ to: 'b' })).status, 400);
    assert.equal((await send({ to: 'b', baseVersion: 'old' })).status, 409);
    assert.ok(existsSync(at('a')));
    const response = await send({ to: 'b', baseVersion: versionOf(readFileSync(at('a/index.md'))) });
    assert.deepEqual([response.status, await response.json()], [200, { id: 'b', page: '/__coffer/edit/blogs/journal/post/b', notes: [] }]);
    // Publish needs the old places, to commit their removal.
    assert.ok(formerPaths(root, at('b/index.md')).includes(at('a')));
  } finally {
    handler.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});

test('the old places of a post add up over several renames, until they are committed', () => {
  recordRename(root, at('a.md'), at('b.md'));
  recordRename(root, at('b.md'), at('c.md'));
  assert.deepEqual(formerPaths(root, at('c.md')), [at('a.md'), at('b.md')]);
  // A flat post that became a folder since.
  assert.deepEqual(formerPaths(root, at('c/index.md')), [at('a.md'), at('b.md')]);
  assert.deepEqual(formerPaths(root, at('b.md')), []);
  forgetRenames(root, at('c/index.md'));
  assert.deepEqual(formerPaths(root, at('c.md')), []);
});

test('a control of a group reads and changes only its own value', () => {
  const form = { a: 'x', group: { one: '1', two: '2' } };
  assert.equal(valueFor(form, { field: 'group', sub: 'one' }), '1');
  assert.equal(valueFor({}, { field: 'group', sub: 'one' }), '');
  assert.equal(valueFor(form, { field: 'a' }), 'x');
  assert.deepEqual(changeFor(form, { field: 'group', sub: 'one' }, '3'), { group: { one: '3', two: '2' } });
  assert.deepEqual(changeFor(form, { field: 'a' }, 'y'), { a: 'y' });
});

test('a day without a time stays one, until the time is added', () => {
  const picker = { type: 'datetime-local', dataset: { picker: 'datetime-local' }, value: '' };
  showValue(picker, '2026-01-10');
  assert.deepEqual([picker.type, valueOf(picker)], ['date', '2026-01-10']);
  showValue(picker, toggleTime(String(valueOf(picker))));
  assert.deepEqual([picker.type, valueOf(picker)], ['datetime-local', '2026-01-10 00:00']);
  assert.equal(toggleTime('2026-01-10 08:15'), '2026-01-10');
});

test('leaving the YAML box moves its keys to their controls, unless the YAML is broken', async () => {
  for (const [parsed, calls] of /** @type {[boolean, number][]} */ ([[true, 2], [false, 1]])) {
    /** @type {any[]} */
    const requests = [];
    let text = 'old';
    const form = createFrontMatterForm({
      call: async (request) => {
        requests.push(request);
        return { text: 'new', parsed, form: { tags: 'a' }, more: '', problems: [], locked: [] };
      },
      getText: () => text,
      replaceText: (next) => void (text = next),
      render: () => {},
    });
    form.edit({ more: 'tags: [a]\n' });
    await form.settle();
    assert.equal(requests.length, calls);
    assert.deepEqual([form.state.more, form.state.form], parsed ? ['', { tags: 'a' }] : ['tags: [a]\n', {}]);
  }
});
