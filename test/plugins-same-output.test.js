import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';

import { BINARY, REFERENCE_FILE, TEXT, addPlatform, differences, hashTree, makeReference, normalize, withBuilds } from './plugins/same-output.js';

/** @type {import('./plugins/same-output.js').Reference} */
const reference = JSON.parse(readFileSync(REFERENCE_FILE, 'utf8'));

test('the output of every site is the same as listed, and a changed byte names its file', async () => {
  await withBuilds((out) => {
    const hashes = hashTree(out);
    assert.deepEqual(differences(reference, hashes), []);

    // Neither the commit of the repository around a docs source nor its state may reach a hash.
    const sources = [...hashes.keys()]
      .filter((name) => name.endsWith('/.coffer-manifest.json'))
      .flatMap((name) => JSON.parse(readFileSync(join(out, ...name.split('/')), 'utf8')).projects ?? [])
      .flatMap((project) => (project.docs ? [project.docs.source] : []));
    assert.ok(sources.length > 0);
    for (const source of sources) assert.deepEqual([source.sha, source.dirty], [null, null], source.path);

    const changed = 'plain/plain/index.html';
    const file = join(out, ...changed.split('/'));
    const bytes = readFileSync(file);
    bytes[0] ^= 1;
    writeFileSync(file, bytes);
    assert.deepEqual(differences(reference, hashTree(out)), [`${changed}: changed`]);
  });
});

test('a missing and an added file are named', () => {
  const list = { platform: 'win32', files: { 'a.html': '1' } };
  assert.deepEqual(differences(list, new Map([['b.html', '1']])), ['a.html: not written', 'b.html: not in the list']);
});

test('the version of the engine does not count', () => {
  for (const [file, content] of [
    ['manifest.json', (/** @type {string} */ v) => `{ "version": "${v}", "engineVersion": "${v}" }`],
    ['feed.xml', (/** @type {string} */ v) => `<generator version="${v}">coffer</generator>`],
  ]) {
    const [name, of] = /** @type {[string, (v: string) => string]} */ ([file, content]);
    assert.deepEqual(normalize(name, Buffer.from(of('1.2.3')), '1.2.3'), normalize(name, Buffer.from(of('4.5.6')), '4.5.6'));
  }
});

test('every extension in the list is either text or binary', () => {
  const unknown = Object.keys(reference.files).filter((file) => !TEXT.has(extname(file)) && !BINARY.has(extname(file)));
  assert.deepEqual(unknown, []);
  assert.deepEqual([...TEXT].filter((extension) => BINARY.has(extension)), []);
});

test('a new list keeps the hashes of other platforms for unchanged files and names what it drops', () => {
  const previous = {
    platform: 'win32',
    files: { 'a.webp': { win32: '1', linux: '2' }, 'b.webp': { win32: '3', linux: '4' }, 'c.webp': { win32: '5', linux: '6' } },
  };
  const made = makeReference(previous, new Map([['b.webp', '9'], ['a.webp', '1']]), 'win32');
  assert.deepEqual(made.reference, { platform: 'win32', files: { 'a.webp': { win32: '1', linux: '2' }, 'b.webp': '9' } });
  assert.deepEqual(made.dropped, ['b.webp: dropped the hashes of linux', 'c.webp: dropped the hashes of linux']);
});

test('only a binary file and an asset of Pagefind can have a hash for each platform', () => {
  const list = { platform: 'win32', files: { 'a.webp': '1', 'b.html': '2' } };
  const added = addPlatform(list, new Map([['a.webp', '3'], ['b.html', '2']]), 'linux');
  assert.deepEqual(added.files, { 'a.webp': { win32: '1', linux: '3' }, 'b.html': '2' });
  assert.deepEqual(differences(added, new Map([['a.webp', '3'], ['b.html', '2']]), 'linux'), []);
  assert.deepEqual(differences(added, new Map([['a.webp', '1'], ['b.html', '2']]), 'darwin'), ['a.webp: no hash for darwin']);
  assert.throws(() => addPlatform(list, new Map([['a.webp', '1'], ['b.html', '9']]), 'linux'), /b\.html: changed/);
  const asset = 's/pagefind/pagefind-ui.js';
  assert.deepEqual(addPlatform({ platform: 'win32', files: { [asset]: '1' } }, new Map([[asset, '2']]), 'linux').files, {
    [asset]: { win32: '1', linux: '2' },
  });
  for (const file of ['a.md', 'a.geojson', 'a.new', 'a.js', 's/pagefind/own.js', 's/assets/pagefind-ui.js']) {
    const one = { platform: 'win32', files: { [file]: '1' } };
    assert.throws(() => addPlatform(one, new Map([[file, '2']]), 'linux'), /only binary files and assets of Pagefind may differ/);
  }
  assert.throws(() => addPlatform(list, new Map([['a.webp', '3'], ['b.html', '2']]), 'win32'), /win32 made the list/);
});
