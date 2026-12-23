/**
 * Writes `test/fixtures/same-output.json` from the current code. Run it only
 * when the output is meant to change:
 *
 *     node test/plugins/make-reference.js
 *
 * When the test fails on another platform only for binary files and assets of
 * Pagefind, add the hashes of that platform, on that platform:
 *
 *     node test/plugins/make-reference.js --add-platform
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';

import { REFERENCE_FILE, addPlatform, hashTree, makeReference, withBuilds } from './same-output.js';

const hashes = await withBuilds(hashTree);
/** @type {import('./same-output.js').Reference | undefined} */
const previous = existsSync(REFERENCE_FILE) ? JSON.parse(readFileSync(REFERENCE_FILE, 'utf8')) : undefined;
let reference;
if (process.argv.includes('--add-platform')) {
  if (!previous) throw new Error(`no list to add to: ${REFERENCE_FILE}`);
  reference = addPlatform(previous, hashes, process.platform);
} else {
  const made = makeReference(previous, hashes, process.platform);
  for (const line of made.dropped) console.log(line);
  reference = made.reference;
}
writeFileSync(REFERENCE_FILE, `${JSON.stringify(reference, null, 2)}\n`);
console.log(`${Object.keys(reference.files).length} files listed in ${REFERENCE_FILE}`);
