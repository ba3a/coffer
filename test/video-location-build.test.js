import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildSites } from '../src/build.js';
import { checkOutput } from '../src/check/index.js';
import { loadConfig } from '../src/config.js';
import { formatExactLocations } from '../src/report.js';
import { applyPolicy as applyMp4Policy } from '../src/video/location-mp4.js';
import { applyPolicy as applyWebmPolicy } from '../src/video/location-webm.js';
import { solidImage } from './helpers/images.js';
import { mp4Bytes, webmBytes } from './helpers/media.js';

const NOW = new Date('2026-06-01T12:00:00Z');

/** Where the made-up videos were taken; the digits must never reach a message. */
const POSITION = '+48.858370+002.294481+035.000/';
const SECRET_DIGITS = ['48.858', '2.294', '48.86', '2.29'];

const MP4 = mp4Bytes('clip', { location: POSITION });
const WEBM = webmBytes('clip', { location: POSITION });
const PLAIN_MP4 = mp4Bytes('plain');
const PLAIN_WEBM = webmBytes('plain');

/** @type {Record<'.mp4' | '.webm', { bytes: Buffer, apply: typeof applyMp4Policy }>} */
const FORMATS = {
  '.mp4': { bytes: MP4, apply: applyMp4Policy },
  '.webm': { bytes: WEBM, apply: applyWebmPolicy },
};

const CARD = await solidImage(400, 300, 'jpeg');

/**
 * @param {string} location Site-wide location policy.
 * @returns {string}
 */
function config(location) {
  return [
    'sites:',
    '  - id: demo',
    '    baseUrl: https://demo.example',
    '    typography: { enabled: false }',
    '    lang: en',
    '    title: Demo',
    '    description: A demo site.',
    '    contentDir: content',
    `    location: { default: ${location} }`,
    '    blogs:',
    '      - { id: journal, dir: content/journal, prefix: journal, title: Journal }',
    '    projects: { dir: content/projects }',
    '',
  ].join('\n');
}

/**
 * A site with a home page, a post and a game whose page shows `page`.
 *
 * @param {object} parts
 * @param {string} [parts.location] Site-wide policy (default strip).
 * @param {string} [parts.post] Body of the post.
 * @param {string} [parts.front] More front matter of the post.
 * @param {string} [parts.page] Body of the project page.
 * @param {string} [parts.game] More fields of the game.
 * @param {Record<string, Uint8Array>} [parts.files]
 * @returns {Record<string, string | Uint8Array>}
 */
function site({ location = 'strip', post = 'Text.', front = '', page = 'About.', game = '', files = {} }) {
  return {
    'coffer.yaml': config(location),
    'content/home.md': '---\ntitle: Demo\n---\n\nAbout the demo.\n',
    'content/journal/walk/index.md': `---\ntitle: Walk\ndate: 2026-05-01\n${front}---\n\n${post}\n`,
    'content/projects/tumble/project.yaml': `name: Tumble\npitch: Falling joints.\nkind: game\nstatus: in-development\ncard: card.jpg\n${game}`,
    'content/projects/tumble/index.md': page,
    'content/projects/tumble/card.jpg': CARD,
    ...files,
  };
}

/**
 * @template T
 * @param {Record<string, string | Uint8Array>} files
 * @param {(root: string) => Promise<T>} body
 * @returns {Promise<T>}
 */
async function inTree(files, body) {
  const root = mkdtempSync(join(tmpdir(), 'coffer-video-location-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      const target = join(root, ...name.split('/'));
      mkdirSync(join(target, '..'), { recursive: true });
      writeFileSync(target, content);
    }
    return await body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** @param {string} root */
function build(root) {
  return buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
    out: join(root, 'out'),
    now: NOW,
    videoFetch: { fetch: async () => new Response('', { status: 404 }) },
  });
}

/** @param {string} root */
function check(root) {
  return checkOutput(loadConfig({ configPath: join(root, 'coffer.yaml') }), { out: join(root, 'out'), cwd: root });
}

/**
 * The position a video file carries, read back with the module of its format.
 *
 * @param {Buffer} bytes
 * @param {'.mp4' | '.webm'} extension
 */
function carried(bytes, extension) {
  return FORMATS[extension].apply(bytes, 'keep').original;
}

for (const extension of /** @type {const} */ (['.mp4', '.webm'])) {
  const { bytes: original } = FORMATS[extension];
  for (const [surface, files, address] of /** @type {const} */ ([
    ['a post', { post: `::video{src="clip${extension}"}`, files: { [`content/journal/walk/clip${extension}`]: original } }, 'journal/walk/clip'],
    ['a project page', { page: `::video{src="clip${extension}"}\n`, files: { [`content/projects/tumble/clip${extension}`]: original } }, 'tumble/clip'],
    ['a trailer', { game: `trailer: clip${extension}\n`, files: { [`content/projects/tumble/clip${extension}`]: original } }, 'tumble/trailer'],
  ])) {
    test(`${extension}: strip removes the position of a video on ${surface}; only location data changes`, async () => {
      await inTree(site({ location: 'strip', ...files }), async (root) => {
        const [result] = await build(root);
        const entry = result.manifest.videoFiles.find((file) => file.url.endsWith(`/${address}${extension}`));
        assert.ok(entry, JSON.stringify(result.manifest.videoFiles));
        const published = readFileSync(join(result.outDir, ...entry.file.split('/')));
        assert.equal(published.length, original.length);
        assert.notDeepEqual(published, original);
        assert.equal(carried(published, extension), null);
        assert.deepEqual(published, Buffer.from(FORMATS[extension].apply(original, 'strip').bytes));
        assert.equal(entry.policy.location.value, 'strip');
        assert.equal(entry.gps, null);
        assert.deepEqual(result.exactLocations, []);
        assert.deepEqual((await check(root)).sites[0]?.failures, []);
      });
    });

    test(`${extension}: coarse rounds the position of a video on ${surface}`, async () => {
      await inTree(site({ location: 'coarse', ...files }), async (root) => {
        const [result] = await build(root);
        const entry = result.manifest.videoFiles.find((file) => file.url.endsWith(`/${address}${extension}`));
        assert.ok(entry, JSON.stringify(result.manifest.videoFiles));
        const published = readFileSync(join(result.outDir, ...entry.file.split('/')));
        assert.equal(published.length, original.length);
        assert.deepEqual(carried(published, extension), { latitude: 48.86, longitude: 2.29 });
        assert.equal(entry.policy.location.value, 'coarse');
        assert.deepEqual(entry.gps, { latitude: 48.86, longitude: 2.29, precision: 'coarse' });
        assert.deepEqual(result.exactLocations, []);
        assert.deepEqual((await check(root)).sites[0]?.failures, []);
      });
    });

    test(`${extension}: keep publishes a video on ${surface} byte for byte, and the report lists its page`, async () => {
      await inTree(site({ location: 'keep', ...files }), async (root) => {
        const [result] = await build(root);
        const entry = result.manifest.videoFiles.find((file) => file.url.endsWith(`/${address}${extension}`));
        assert.ok(entry, JSON.stringify(result.manifest.videoFiles));
        const published = readFileSync(join(result.outDir, ...entry.file.split('/')));
        assert.deepEqual(published, original);
        assert.deepEqual(entry.gps, { latitude: 48.85837, longitude: 2.294481, precision: 'exact' });
        const shown = surface === 'a post' ? 'content/journal/walk/index.md' : 'content/projects/tumble/index.md';
        assert.deepEqual(result.exactLocations, [{ site: 'demo', file: shown, images: 0, videos: 1 }]);
        assert.deepEqual((await check(root)).sites[0]?.failures, []);
      });
    });
  }
}

test('the policy of a video comes from the post and from its images: entry, as for a photo', async () => {
  await inTree(
    site({
      location: 'strip',
      front: 'location: keep\nimages:\n  hidden.mp4:\n    location: strip\n',
      post: '::video{src="shown.mp4"}\n\n::video{src="hidden.mp4"}',
      files: { 'content/journal/walk/shown.mp4': MP4, 'content/journal/walk/hidden.mp4': mp4Bytes('other', { location: POSITION }) },
    }),
    async (root) => {
      const [result] = await build(root);
      const files = Object.fromEntries(result.manifest.videoFiles.map((file) => [file.url, file]));
      assert.equal(files['/journal/walk/shown.mp4']?.policy.location.value, 'keep');
      assert.deepEqual(files['/journal/walk/shown.mp4']?.policy.location.source, { level: 'post', origin: 'content/journal/walk/index.md' });
      assert.equal(files['/journal/walk/hidden.mp4']?.policy.location.value, 'strip');
      assert.deepEqual(files['/journal/walk/hidden.mp4']?.policy.location.source, { level: 'image', origin: 'hidden.mp4' });
      assert.equal(carried(readFileSync(join(result.outDir, 'journal', 'walk', 'hidden.mp4')), '.mp4'), null);
      // The entry is used, so it does not warn.
      assert.deepEqual(result.warnings.filter((warning) => warning.includes('images:')), []);
      assert.deepEqual(result.exactLocations, [{ site: 'demo', file: 'content/journal/walk/index.md', images: 0, videos: 1 }]);
      assert.match(formatExactLocations(result.exactLocations), /content\/journal\/walk\/index\.md: 1 video\(s\)\n/);
    },
  );
});

test('videos without location data are published byte for byte under every policy', async () => {
  for (const location of ['strip', 'coarse', 'keep']) {
    await inTree(
      site({
        location,
        post: '::video{src="clip.mp4"}\n\n::video{src="clip.webm"}',
        files: { 'content/journal/walk/clip.mp4': PLAIN_MP4, 'content/journal/walk/clip.webm': PLAIN_WEBM },
      }),
      async (root) => {
        const [result] = await build(root);
        assert.deepEqual(readFileSync(join(result.outDir, 'journal', 'walk', 'clip.mp4')), PLAIN_MP4);
        assert.deepEqual(readFileSync(join(result.outDir, 'journal', 'walk', 'clip.webm')), PLAIN_WEBM);
        assert.ok(result.manifest.videoFiles.every((file) => file.gps === null));
        assert.deepEqual(result.exactLocations, []);
      },
    );
  }
});

test('a video whose location data cannot be changed fails the build, naming the file and the reason', async () => {
  // A ©xyz box whose text length runs past the box.
  const broken = Buffer.from(MP4);
  const at = broken.indexOf(Buffer.from('©xyz', 'latin1'));
  broken.writeUInt16BE(0x7fff, at + 4);
  await inTree(site({ location: 'coarse', post: '::video{src="clip.mp4"}', files: { 'content/journal/walk/clip.mp4': broken } }), async (root) => {
    const error = await build(root).then(
      () => assert.fail('the build succeeded'),
      (/** @type {unknown} */ failure) => failure,
    );
    assert.ok(error instanceof Error);
    assert.match(error.message, /content[\\/]journal[\\/]walk[\\/]index\.md:6:1: the local video "content\/journal\/walk\/clip\.mp4" cannot be published under the location policy "coarse": ©xyz box: its length does not fit the box/);
  });
});

test('one source under two location policies in one page folder fails the build', async () => {
  // A post and its images: entry give one file two policies through two addresses in one folder.
  await inTree(
    site({
      location: 'keep',
      front: 'images:\n  sub/../clip.mp4:\n    location: strip\n',
      post: '::video{src="clip.mp4"}\n\n::video{src="sub/../clip.mp4"}',
      files: { 'content/journal/walk/clip.mp4': MP4 },
    }),
    async (root) => {
      const error = await build(root).then(
        () => assert.fail('the build succeeded'),
        (/** @type {unknown} */ failure) => failure,
      );
      assert.ok(error instanceof Error);
      assert.match(error.message, /the local video "content\/journal\/walk\/clip\.mp4" would be published as \/journal\/walk\/clip\.mp4 under two location policies, "keep" and "strip"/);
    },
  );
});

test('coffer check fails, without coordinates, when a published video carries more location than its policy allows', async () => {
  await inTree(site({ location: 'strip', post: '::video{src="clip.webm"}', files: { 'content/journal/walk/clip.webm': WEBM } }), async (root) => {
    const [result] = await build(root);
    assert.deepEqual((await check(root)).sites[0]?.failures, []);
    // The geotagged original takes the place of the published file, and the manifest is made to agree on its hash.
    writeFileSync(join(result.outDir, 'journal', 'walk', 'clip.webm'), WEBM);
    const manifestFile = join(result.outDir, '.coffer-manifest.json');
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
    const entry = manifest.videoFiles.find((/** @type {{ url: string }} */ file) => file.url === '/journal/walk/clip.webm');
    entry.sha256 = createHash('sha256').update(WEBM).digest('hex');
    writeFileSync(manifestFile, JSON.stringify(manifest));
    const failures = (await check(root)).sites[0]?.failures ?? [];
    assert.equal(failures.length, 1, JSON.stringify(failures));
    assert.equal(failures[0]?.file, 'journal/walk/clip.webm');
    assert.match(failures[0]?.message ?? '', /carries more location data than the location policy "strip" allows/);
    for (const digits of SECRET_DIGITS) assert.ok(!failures[0]?.message.includes(digits), failures[0]?.message);
  });
});

test('coffer check fails, without coordinates, when the position of a video is not the one the manifest records', async () => {
  await inTree(site({ location: 'keep', post: '::video{src="clip.mp4"}', files: { 'content/journal/walk/clip.mp4': MP4 } }), async (root) => {
    const [result] = await build(root);
    const manifestFile = join(result.outDir, '.coffer-manifest.json');
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
    manifest.videoFiles[0].gps = { latitude: 1, longitude: 2, precision: 'exact' };
    writeFileSync(manifestFile, JSON.stringify(manifest));
    const failures = (await check(root)).sites[0]?.failures ?? [];
    assert.equal(failures.length, 1, JSON.stringify(failures));
    assert.match(failures[0]?.message ?? '', /its position is not the one the manifest records under the location policy "keep"/);
    for (const digits of SECRET_DIGITS) assert.ok(!failures[0]?.message.includes(digits), failures[0]?.message);
  });
});
