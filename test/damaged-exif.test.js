import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { buildSites } from '../src/build.js';
import { loadConfig } from '../src/config.js';
import { readOriginalMetadata } from '../src/images/metadata.js';
import { geotaggedBareWebp, geotaggedPhoto, solidImage } from './helpers/images.js';
import { ANIMATION, gifBytes } from './helpers/media.js';

const NOW = new Date('2026-06-01T12:00:00Z');

/**
 * A geotagged JPEG whose Exif block is still there but whose tags are
 * garbage, so that no reader finds a position or a camera field in it.
 *
 * @returns {Promise<Buffer>}
 */
async function damagedPhoto() {
  const jpeg = Buffer.from(await geotaggedPhoto({ width: 64, height: 48 }));
  const tiff = jpeg.indexOf('Exif\0\0', 0, 'latin1') + 6;
  assert.ok(tiff > 6, 'the photo has an Exif block');
  for (let i = tiff + 8; i < tiff + 120; i++) jpeg[i] = (i * 37) & 255;
  return jpeg;
}

test('an Exif block that cannot be read is reported as damaged, not as absent', async () => {
  assert.equal((await readOriginalMetadata(await damagedPhoto())).damagedExif, true);
});

test('a readable Exif block, a file without one and a GIF are not damaged', async () => {
  assert.equal((await readOriginalMetadata(await geotaggedPhoto({ width: 64, height: 48 }))).damagedExif, false);
  assert.equal((await readOriginalMetadata(await solidImage(8, 6, 'jpeg'))).damagedExif, false);
  assert.equal((await readOriginalMetadata(await geotaggedBareWebp())).damagedExif, false);
  assert.equal((await readOriginalMetadata(gifBytes(ANIMATION))).damagedExif, false);
});

/**
 * @param {string} root
 * @param {string} location
 * @param {Buffer} photo
 */
function writeSite(root, location, photo) {
  const files = {
    'coffer.yaml': [
      'sites:',
      '  - id: workshop',
      '    baseUrl: https://demo.example',
      '    lang: en',
      '    title: Demo',
      '    description: A demo site.',
      '    blogs:',
      '      - { id: journal, dir: content/journal, prefix: journal, title: Journal }',
      '',
    ].join('\n'),
    'content/home.md': '---\ntitle: Demo\n---\n\nAbout.\n',
    'content/journal/tags.yaml': `trips/mountains:\n  name: Mountains\n  location: ${location}\n  camera: keep\n`,
    'content/journal/mountain-weekend.md':
      '---\ntitle: A weekend\ndate: 2025-02-20\ntags: [trips/mountains]\nsummary: Two days of walking.\n---\n\n![A ridge.](photos/ridge.jpg)\n',
    'content/journal/photos/ridge.jpg': photo,
  };
  for (const [name, content] of Object.entries(files)) {
    const target = join(root, ...name.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
}

/**
 * @param {string} root
 */
async function build(root) {
  const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), { out: join(root, 'dist'), now: NOW });
  return result;
}

test('the build warns once per picture with damaged Exif data, also when the pictures come from the cache', async () => {
  const root = mkdtempSync(join(tmpdir(), 'coffer-damaged-exif-'));
  try {
    writeSite(root, 'keep', await damagedPhoto());
    for (const run of ['first build', 'cached build']) {
      const result = await build(root);
      const found = result.warnings.filter((message) => /damaged Exif/.test(message));
      assert.equal(found.length, 1, `${run}: ${JSON.stringify(result.warnings)}`);
      assert.match(found[0], /ridge\.jpg/);
      assert.match(found[0], /no position or camera field is published/);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the build does not warn about a picture with readable Exif data', async () => {
  const root = mkdtempSync(join(tmpdir(), 'coffer-sound-exif-'));
  try {
    writeSite(root, 'keep', await geotaggedPhoto({ width: 64, height: 48 }));
    const result = await build(root);
    assert.deepEqual(result.warnings.filter((message) => /Exif/.test(message)), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
