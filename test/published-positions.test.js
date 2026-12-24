import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { buildSites } from '../src/build.js';
import { loadConfig } from '../src/config.js';
import { positionProblem } from '../src/core/published-positions.js';
import { geotaggedPhoto, solidImage } from './helpers/images.js';
import { mp4Bytes, webmBytes } from './helpers/media.js';

const PHOTO = await geotaggedPhoto({ width: 64, height: 48 });
const PLAIN = await solidImage(64, 48, 'jpeg');
const POSITION = '+48.858370+002.294481+035.000/';

/** @param {Buffer} picture */
const svgWith = (picture) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48"><image href="data:image/jpeg;base64,${picture.toString('base64')}"/></svg>`);

const XMP_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><metadata><x:xmpmeta xmlns:x="adobe:ns:meta/" exif:GPSLatitude="48,51.5N"/></metadata></svg>',
);

test('a position is found in a picture, a video, an SVG and a data address', async () => {
  for (const [bytes, extension] of /** @type {[Buffer, string][]} */ ([
    [PHOTO, '.jpg'],
    [PHOTO, '.woff2'],
    [mp4Bytes('a', { location: POSITION }), '.mp4'],
    [webmBytes('a', { location: POSITION }), '.webm'],
    [XMP_SVG, '.svg'],
    [svgWith(PHOTO), '.svg'],
    [Buffer.from(`.a { background: url(data:image/jpeg;base64,${PHOTO.toString('base64')}) }`), '.css'],
  ])) {
    assert.match((await positionProblem(bytes, extension, 'strip')) ?? '', /holds a location/, extension);
    assert.match((await positionProblem(bytes, extension, 'coarse')) ?? '', /holds a location/, extension);
  }
});

test('a damaged picture is reported, not a crash', async () => {
  const header = Buffer.from('89504e470d0a1a0a0000000d49484452' + '00000000'.repeat(2), 'hex');
  assert.match((await positionProblem(header, '.png', 'strip')) ?? '', /cannot be read/);
});

test('a file without a position passes, also one that only talks about one', async () => {
  for (const [bytes, extension] of /** @type {[Buffer, string][]} */ ([
    [PLAIN, '.jpg'],
    [mp4Bytes('a'), '.mp4'],
    [webmBytes('a'), '.webm'],
    [svgWith(PLAIN), '.svg'],
    [Buffer.from('const tags = ["GPSLatitude", "GPSLongitude"];'), '.js'],
    [Buffer.from('<p>Read GPSLatitude=1 from a file.</p>'), '.html'],
    [Buffer.from('plain text'), '.txt'],
  ])) {
    assert.equal(await positionProblem(bytes, extension, 'strip'), null, extension);
  }
});

/**
 * @param {string} location Site-wide location policy.
 * @returns {Promise<{ errors: string[] }>} The build of a site whose theme, font and brand hold geotagged files, and whose post shows a geotagged photo under a tag that keeps it.
 */
async function build(location) {
  const root = mkdtempSync(join(tmpdir(), 'coffer-positions-'));
  try {
    /** @type {Record<string, string | Buffer>} */
    const files = {
      'coffer.yaml': [
        'sites:',
        '  - id: demo',
        '    baseUrl: https://demo.example',
        '    lang: en',
        '    title: Demo',
        '    description: A demo site.',
        '    theme: theme',
        `    location: { default: ${location} }`,
        '    blogs:',
        '      - { id: journal, dir: content/journal, prefix: journal, title: Journal }',
        '',
      ].join('\n'),
      'content/home.md': '---\ntitle: Demo\n---\n\nAbout.\n',
      'content/journal/tags.yaml': 'trips:\n  name: Trips\n  location: keep\n',
      'content/journal/walk.md': '---\ntitle: A walk\ndate: 2025-02-20\ntags: [trips]\nsummary: A walk.\n---\n\n![A ridge.](photos/ridge.jpg)\n',
      'content/journal/photos/ridge.jpg': PHOTO,
      'theme/assets/shed.jpg': PHOTO,
      'theme/assets/mark.svg': svgWith(PHOTO),
    };
    for (const [name, content] of Object.entries(files)) {
      const target = join(root, ...name.split('/'));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
    const config = loadConfig({ cwd: root });
    try {
      await buildSites(config, { cwd: root, now: new Date('2026-06-01T12:00:00Z') });
      return { errors: [] };
    } catch (error) {
      return { errors: [error instanceof Error ? error.message : String(error)] };
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('the build fails for copied files with a position and names them, not the photo of the post', async () => {
  const { errors } = await build('strip');
  const text = errors.join('\n');
  assert.match(text, /assets\/shed\.jpg/);
  assert.match(text, /assets\/mark\.svg/);
  assert.doesNotMatch(text, /img\//);
  for (const digits of ['47.0', '11.04']) assert.ok(!text.includes(digits), 'the message must not name the place');
});

test('a site that keeps locations publishes the files as they are', async () => {
  assert.deepEqual((await build('keep')).errors, []);
});
