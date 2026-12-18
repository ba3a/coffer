/**
 * Every operation that changes what a name applies to either keeps what applies
 * to each file, or refuses with advice that works when it is followed literally.
 */

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { readFrontMatter } from '../../src/core/front-matter.js';
import { convertToFolder } from '../../src/editor/folderize.js';
import { deleteImage, setCover } from '../../src/editor/image-actions.js';
import { setImagePolicy } from '../../src/editor/location.js';
import { renameImage } from '../../src/editor/rename.js';
import { versionOf } from '../../src/editor/save.js';
import { createPolicyResolver, readImageOverrides } from '../../src/images/policy.js';
import { postDocument } from '../helpers/post-document.js';
import { solidImage } from '../helpers/images.js';

/** @type {string} */
let root;
/** @type {Buffer} */
let photo;
let count = 0;

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'coffer-advice-'));
  photo = await solidImage(8, 6);
});

after(() => rmSync(root, { recursive: true, force: true }));

/**
 * A post with `x.jpg` and `sub/x.jpg`.
 *
 * @param {{ images: string, body: string, flat?: boolean }} options `images` has the lines of the map.
 */
function makePost({ images, body, flat = false }) {
  count += 1;
  const blog = join(root, `c${count}`, 'devlog');
  const folder = flat ? blog : join(blog, 'live');
  mkdirSync(join(folder, 'sub'), { recursive: true });
  for (const name of ['x.jpg', 'sub/x.jpg']) writeFileSync(join(folder, name), photo);
  const file = join(folder, flat ? 'live.md' : 'index.md');
  writeFileSync(file, `---\ntitle: A post\ndate: 2026-01-10\n${images === '' ? '' : `images:\n${images}`}---\n\n${body}\n`);
  return { folder, file };
}

/**
 * What the build applies to each address.
 *
 * @param {string} text
 * @param {string} site The site default of the location.
 * @param {string[]} addresses
 */
function effective(text, site, addresses) {
  const data = readFrontMatter('t.md', text, [])?.data;
  assert.ok(data, text);
  const images = readImageOverrides(data.images, (_field, message) => assert.fail(`${message}\n${text}`));
  const resolve = createPolicyResolver({ site: { default: site, camera: 'strip' } });
  return addresses.map((address) => {
    const found = resolve({ file: 't.md', tags: [], location: null, camera: null, images }, address);
    return `${found.location.value} ${found.camera.value}`;
  });
}

/**
 * Does what a refusal says, by editing lines as an author would.
 *
 * @param {string} text
 * @param {string} message
 * @returns {string}
 */
function follow(text, message) {
  let lines = text.split('\n');
  const close = () => lines.indexOf('---', 1);
  const at = (/** @type {string} */ key) => lines.findIndex((line, index) => index < close() && line.startsWith(`  ${key}:`));
  const remove = (/** @type {string} */ key) => {
    const from = at(key);
    assert.ok(from >= 0, `no entry "${key}" to remove: ${message}`);
    let to = from + 1;
    while (lines[to]?.startsWith('    ')) to += 1;
    lines.splice(from, to - from);
    const map = lines.indexOf('images:');
    if (!lines[map + 1]?.startsWith('  ')) lines.splice(map, 1);
  };
  let done = false;
  const flow = /^images: \{(.*)\}$/m.exec(text);
  if (message.includes('with one entry on each line')) {
    assert.ok(flow, message);
    const entries = [...flow[1].matchAll(/([^\s,:][^:]*): (\{[^}]*\})/g)].map(([, key, value]) => `  ${key}: ${value}`);
    lines.splice(lines.indexOf(flow[0]), 1, 'images:', ...entries);
    done = true;
  }
  const gone = /Remove from "images:" first: (.*?) \(no file takes it\)/.exec(message);
  for (const [, key] of gone?.[1].matchAll(/"([^"]+)"/g) ?? []) {
    remove(key);
    done = true;
  }
  const held = /has (?:an|the) "images:" entry(?: "([^"]+)")? in the front matter\. Remove it first/.exec(message);
  if (held !== null) {
    remove(held[1] ?? /^"([^"]+)"/.exec(message)?.[1] ?? '');
    done = true;
  }
  const write = /Write under "images:" first: (.*)\. Then try again\./.exec(message);
  for (const [, key, value] of write?.[1].matchAll(/"([^"]+?): (\{[^{}]*\})"/g) ?? []) {
    if (!lines.includes('images:')) lines.splice(close(), 0, 'images:');
    if (at(key) >= 0) remove(key);
    if (!lines.includes('images:')) lines.splice(close(), 0, 'images:');
    lines.splice(lines.indexOf('images:') + 1, 0, `  ${key}: ${value}`);
    done = true;
  }
  assert.ok(done, `no advice to follow: ${message}`);
  return lines.join('\n');
}

/**
 * Runs an operation; each time it is refused, follows the advice and runs it
 * again. Following an advice must leave what applies to every file as it was.
 *
 * @param {object} options
 * @param {string} options.file
 * @param {string} options.site
 * @param {string[]} options.addresses Of the files whose settings must not change.
 * @param {() => unknown} options.run
 * @returns {Promise<string[]>} The refusals.
 */
async function withAdvice({ file, site, addresses, run }) {
  /** @type {string[]} */
  const refusals = [];
  for (;;) {
    const text = readFileSync(file, 'utf8');
    const applied = effective(text, site, addresses);
    try {
      await run();
      return refusals;
    } catch (error) {
      const message = /** @type {Error} */ (error).message;
      assert.equal(readFileSync(file, 'utf8'), text, 'a refusal changes nothing');
      assert.ok(refusals.length < 3, [...refusals, message].join('\n'));
      refusals.push(message);
      const next = follow(text, message);
      assert.deepEqual(effective(next, site, addresses), applied, `${message}\n${next}`);
      writeFileSync(file, next);
    }
  }
}

const version = (/** @type {string} */ file) => versionOf(readFileSync(file));

/** The `images:` maps of the table. `other` is a setting that differs from the site default. */
const MAPS = /** @type {Record<string, (other: string) => string>} */ ({
  'no key': () => '',
  'a bare key': (other) => `  x.jpg: {location: ${other}}\n`,
  'a full key': (other) => `  sub/x.jpg: {location: ${other}, camera: keep}\n`,
  'both keys': (other) => `  x.jpg: {location: ${other}}\n  sub/x.jpg: {}\n`,
});

const BOTH = ['x.jpg', 'sub/x.jpg'];
const BODY = '![a](x.jpg) ![s](sub/x.jpg)';

for (const site of ['keep', 'strip']) {
  const other = site === 'keep' ? 'strip' : 'keep';
  for (const [map, lines] of Object.entries(MAPS)) {
    const images = lines(other);
    for (const [from, renamed] of [['x.jpg', 'y.jpg'], ['sub/x.jpg', 'sub/y.jpg']]) {
      const kept = BOTH.find((name) => name !== from) ?? '';
      const title = `${from} with ${map} and a site default of ${site}`;

      test(`rename of ${title}`, async () => {
        const { file } = makePost({ images, body: BODY });
        const before = effective(readFileSync(file, 'utf8'), site, [from, kept]);
        await withAdvice({ file, site, addresses: BOTH, run: () => renameImage({ document: postDocument(file), name: from, to: 'y', baseVersion: version(file) }) });
        assert.deepEqual(effective(readFileSync(file, 'utf8'), site, [renamed, kept]), before, readFileSync(file, 'utf8'));
      });

      test(`delete of ${title}`, async () => {
        const { file, folder } = makePost({ images, body: `![k](${kept})` });
        const before = effective(readFileSync(file, 'utf8'), site, [kept]);
        await withAdvice({ file, site, addresses: [kept], run: () => deleteImage({ document: postDocument(file), name: from }) });
        assert.equal(existsSync(join(folder, from)), false);
        assert.deepEqual(effective(readFileSync(file, 'utf8'), site, [kept]), before);
      });

      test(`cover set to ${title}`, async () => {
        const { file } = makePost({ images, body: BODY });
        const before = effective(readFileSync(file, 'utf8'), site, BOTH);
        await withAdvice({ file, site, addresses: BOTH, run: () => setCover({ document: postDocument(file), name: from, baseVersion: version(file) }) });
        assert.deepEqual(effective(readFileSync(file, 'utf8'), site, BOTH), before);
      });

      for (const value of [other, site, null]) {
        test(`panel: ${value ?? "the post's policy"} for ${title}`, async () => {
          const { file } = makePost({ images, body: BODY });
          const before = effective(readFileSync(file, 'utf8'), site, [kept]);
          const run = () => setImagePolicy({ document: postDocument(file), name: from, setting: 'location', value, baseVersion: version(file) });
          await withAdvice({ file, site, addresses: BOTH, run });
          const text = readFileSync(file, 'utf8');
          assert.deepEqual(effective(text, site, [kept]), before, text);
          assert.equal(effective(text, site, [from])[0]?.split(' ')[0], value ?? site, text);
        });
      }
    }

    test(`convert with ${map} and a site default of ${site}`, async () => {
      const { file, folder } = makePost({ images, body: BODY, flat: true });
      const before = effective(readFileSync(file, 'utf8'), site, BOTH);
      let next = '';
      await withAdvice({ file, site, addresses: BOTH, run: () => (next = convertToFolder({ file })) });
      assert.equal(dirname(next), join(folder, 'live'));
      assert.deepEqual(effective(readFileSync(next, 'utf8'), site, BOTH.map((name) => `../${name}`)), before, readFileSync(next, 'utf8'));
    });
  }
}

test('the panel advice keeps the setting that a bare entry gives the other file', async () => {
  const { file } = makePost({ images: '  x.jpg: {location: strip, camera: keep}\n', body: BODY });
  const run = () => setImagePolicy({ document: postDocument(file), name: 'x.jpg', setting: 'location', value: 'keep', baseVersion: version(file) });
  const refusals = await withAdvice({ file, site: 'keep', addresses: BOTH, run });
  assert.match(refusals[0] ?? '', /"sub\/x\.jpg: \{location: strip, camera: keep\}"/);
  assert.deepEqual(effective(readFileSync(file, 'utf8'), 'keep', BOTH), ['keep keep', 'strip keep']);
});

test('rename keeps a bare key that belongs to another file', async () => {
  const { file } = makePost({ images: '  x.jpg: {location: keep}\n  sub/x.jpg: {}\n', body: BODY });
  renameImage({ document: postDocument(file), name: 'sub/x.jpg', to: 'y', baseVersion: version(file) });
  assert.match(readFileSync(file, 'utf8'), /^ {2}x\.jpg: \{location: keep\}\n {2}sub\/y\.jpg: \{\}$/m);
});

test('rename of an unused file leaves the photos name that means another', async () => {
  const { file } = makePost({ images: '', body: '![a](x.jpg)\n\n::map{photos="x.jpg"}' });
  renameImage({ document: postDocument(file), name: 'sub/x.jpg', to: 'y', baseVersion: version(file) });
  assert.match(readFileSync(file, 'utf8'), /photos="x\.jpg"/);
});

for (const [from, photos] of [['x.jpg', 'y.jpg, sub/x.jpg'], ['sub/x.jpg', 'x.jpg, sub/y.jpg']]) {
  test(`rename of ${from} keeps both images that one photos name chooses`, async () => {
    const { file } = makePost({ images: '', body: `${BODY}\n\n::map{photos="x.jpg"}` });
    renameImage({ document: postDocument(file), name: from, to: 'y', baseVersion: version(file) });
    assert.ok(readFileSync(file, 'utf8').includes(`photos="${photos}"`), readFileSync(file, 'utf8'));
  });
}

for (const key of ['y.jpg', 'sub/y.jpg']) {
  test(`rename to a name that the leftover key ${key} would reach says to remove it`, async () => {
    const { file } = makePost({ images: `  ${key}: {location: keep}\n`, body: BODY });
    const run = () => renameImage({ document: postDocument(file), name: 'sub/x.jpg', to: 'y', baseVersion: version(file) });
    const refusals = await withAdvice({ file, site: 'strip', addresses: BOTH, run });
    assert.equal(refusals.length, 1);
    assert.deepEqual(effective(readFileSync(file, 'utf8'), 'strip', ['x.jpg', 'sub/y.jpg']), ['strip strip', 'strip strip']);
  });
}

test('a one-line map is first to be written in lines, then every advice works', async () => {
  for (const operation of ['rename', 'convert']) {
    const flat = operation === 'convert';
    const { file, folder } = makePost({ images: '', body: BODY, flat });
    writeFileSync(file, readFileSync(file, 'utf8').replace('title: A post', 'title: A post\nimages: {x.jpg: {location: keep}}'));
    const run = () => (flat ? convertToFolder({ file }) : renameImage({ document: postDocument(file), name: 'sub/x.jpg', to: 'y', baseVersion: version(file) }));
    const refusals = await withAdvice({ file, site: 'strip', addresses: BOTH, run });
    // A conversion keeps what applies here without any change by hand.
    if (!flat) assert.match(refusals[0] ?? '', /one entry on each line/);
    const after = flat ? effective(readFileSync(join(folder, 'live/index.md'), 'utf8'), 'strip', ['../x.jpg', '../sub/x.jpg']) : effective(readFileSync(file, 'utf8'), 'strip', ['x.jpg', 'sub/y.jpg']);
    assert.deepEqual(after, ['keep strip', 'keep strip'], operation);
  }
});

test('the panel advice for an address in another spelling works', async () => {
  const { file } = makePost({ images: '  x.jpg: {location: keep}\n', body: '![s](../live/sub/x.jpg)' });
  const run = () => setImagePolicy({ document: postDocument(file), name: 'sub/x.jpg', setting: 'location', value: 'coarse', baseVersion: version(file) });
  const refusals = await withAdvice({ file, site: 'strip', addresses: ['x.jpg'], run });
  assert.match(refusals[0] ?? '', /refers to "sub\/x\.jpg" as "\.\.\/live\/sub\/x\.jpg"/);
  assert.deepEqual(effective(readFileSync(file, 'utf8'), 'strip', ['x.jpg', 'sub/x.jpg', '../live/sub/x.jpg']), ['keep strip', 'coarse strip', 'coarse strip']);
});
