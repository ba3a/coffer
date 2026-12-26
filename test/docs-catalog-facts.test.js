/** Facts that the documentation states about the manifest and the catalogs, against the code. */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';

import { parse } from 'yaml';

import { checkPrice } from '../src/plugins/catalogs/prices.js';

/** @param {string} path */
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

it('the documentation of the manifest names every use of an image', () => {
  const [, type] = /@property \{([^}]*)\} use /.exec(read('src/build.js')) ?? assert.fail('no type of "use"');
  const uses = [...type.matchAll(/'([^']+)'/g)].map(([, use]) => use);
  assert.ok(uses.length >= 4, type);
  const [row] = /^\| `images` .*$/m.exec(read('docs/build.md')) ?? assert.fail('no row "images"');
  const [text] = /^`source` is relative .*$/m.exec(read('docs/images.md')) ?? assert.fail('no text about "use"');
  for (const use of uses) for (const place of [row, text]) assert.ok(place.includes(`\`${use}\``), `"${use}" in: ${place}`);
});

it('the size without a price that docs/catalogs.md shows fails the build', () => {
  const [, sample] = /A size without one, such as `([^`]+)`, fails the build/.exec(read('docs/catalogs.md')) ?? assert.fail('no sample');
  assert.deepEqual(checkPrice(parse(sample), 2).errors, ['sizes: must have a price for each size ("Large")']);
});

it('docs/catalogs.md shows the address of a heading in an entry with and without a page', () => {
  const text = read('docs/catalogs.md');
  for (const link of ['`bowl.md#care`', '`bowl.md#bowl:care`']) assert.ok(text.includes(link), link);
});
