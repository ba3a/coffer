import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';

import { checkImages } from '../src/check/output-images.js';
import { readFrameFacts } from '../src/images/animation.js';
import { ANIMATION, animatedWebpBytes, gifBytes } from './helpers/media.js';

/** @type {string[]} */
const directories = [];
after(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
});

/** @returns {string} */
function temporaryDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'coffer-frames-'));
  directories.push(directory);
  return directory;
}

/**
 * @param {string} root
 * @param {Record<string, Uint8Array>} files
 */
function write(root, files) {
  for (const [name, content] of Object.entries(files)) {
    const target = join(root, ...name.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
}

const TOTAL = ANIMATION.delays.reduce((sum, delay) => sum + delay, 0);
const FRAMES = ANIMATION.frames.length;
const { width, height } = ANIMATION;

/** @param {number[]} delays @returns {Promise<Buffer>} */
const animation = (delays) => animatedWebpBytes({ ...ANIMATION, delays });
const still = () => sharp(ANIMATION.frames[0], { raw: { width, height, channels: 4 } }).webp({ lossless: true }).toBuffer();
const decision = (/** @type {string} */ value) => ({ value, source: { level: 'site', origin: null } });
const output = (/** @type {string} */ role, /** @type {string} */ name) => ({ role, url: `/img/k/${name}`, file: `img/k/${name}`, type: 'image/webp', width, height });

/**
 * Checks one animated image made of the given published files.
 *
 * @param {object} made
 * @param {Buffer} [made.variant]
 * @param {Buffer} [made.viewer]
 * @param {Buffer} [made.stand] The still.
 * @param {Buffer} [made.original] The original, written under `rootDir` and named in the manifest.
 * @returns {Promise<string[]>}
 */
async function checkMade({ variant, viewer, stand, original }) {
  const root = temporaryDirectory();
  const outDir = join(root, 'out');
  const bytes = original ?? (await animation(ANIMATION.delays));
  write(root, { 'a.webp': bytes });
  write(outDir, {
    'img/k/a.webp': variant ?? (await animation(ANIMATION.delays)),
    'img/k/a-full.webp': viewer ?? (await animation(ANIMATION.delays)),
    'img/k/a-still.webp': stand ?? (await still()),
  });
  const { createHash } = await import('node:crypto');
  const manifest = {
    images: [
      {
        source: 'a.webp',
        post: '/',
        use: 'body',
        sha256: createHash('sha256').update(await animation(ANIMATION.delays)).digest('hex'),
        width,
        height,
        frames: FRAMES,
        durationMs: TOTAL,
        policy: { location: decision('strip'), camera: decision('strip') },
        gps: null,
        camera: null,
        outputs: [output('variant', 'a.webp'), output('viewer', 'a-full.webp'), output('still', 'a-still.webp')],
      },
    ],
  };
  const { findings } = await checkImages(outDir, /** @type {any} */ (manifest), { rootDir: root });
  return findings.map((finding) => `${finding.file}: ${finding.message}`);
}

test('readFrameFacts reads frames and delays from a WebP and a GIF container', async () => {
  const webp = readFrameFacts(await animation(ANIMATION.delays));
  assert.deepEqual([webp?.frames, webp?.delays, webp?.durationMs], [FRAMES, ANIMATION.delays, TOTAL]);
  const gifDelays = [100, 20, 30, 40, 250];
  const gif = readFrameFacts(gifBytes({ ...ANIMATION, delays: gifDelays }));
  assert.deepEqual([gif?.frames, gif?.delays, gif?.durationMs], [FRAMES, gifDelays, 440]);
  const one = readFrameFacts(await still());
  assert.deepEqual([one?.frames, one?.delays, one?.durationMs], [1, [], 0]);
  assert.equal(readFrameFacts(await sharp(ANIMATION.frames[0], { raw: { width, height, channels: 4 } }).png().toBuffer()), null);
});

test('coffer check passes on an unchanged animation', async () => {
  assert.deepEqual(await checkMade({}), []);
});

test('coffer check fails when a published variant or viewer is replaced by a still, and names the file', async () => {
  const variant = await checkMade({ variant: await still() });
  assert.ok(variant.some((message) => /^img\/k\/a\.webp: has 1 frame, but .*must have 5 frames/.test(message)), variant.join('\n'));
  const viewer = await checkMade({ viewer: await still() });
  assert.ok(viewer.some((message) => /^img\/k\/a-full\.webp: has 1 frame, but .*must have 5 frames/.test(message)), viewer.join('\n'));
});

test('coffer check fails when the still has more than one frame', async () => {
  const findings = await checkMade({ stand: await animation(ANIMATION.delays) });
  assert.ok(findings.some((message) => /^img\/k\/a-still\.webp: has 5 frames, but it must have 1 frame/.test(message)), findings.join('\n'));
});

test('coffer check fails when the total duration differs', async () => {
  const findings = await checkMade({ variant: await animation([100, 0, 10, 40, 300]) });
  assert.ok(findings.some((message) => /^img\/k\/a\.webp: its frames are shown for 450 ms in all, but the manifest says 400 ms/.test(message)), findings.join('\n'));
});

test('coffer check fails when the delays differ but the total does not, with the original at hand', async () => {
  const findings = await checkMade({ viewer: await animation([0, 100, 10, 40, 250]) });
  assert.deepEqual(findings, ['img/k/a-full.webp: the delays of its frames are not the delays of the original']);
});

test('coffer check holds the manifest to the original when it is at hand', async () => {
  const stillOriginal = await still();
  const root = temporaryDirectory();
  const outDir = join(root, 'out');
  const { createHash } = await import('node:crypto');
  write(root, { 'a.webp': stillOriginal });
  const bytes = await animation(ANIMATION.delays);
  write(outDir, { 'img/k/a.webp': bytes, 'img/k/a-full.webp': bytes, 'img/k/a-still.webp': stillOriginal });
  const manifest = {
    images: [
      {
        source: 'a.webp',
        post: '/',
        use: 'body',
        sha256: createHash('sha256').update(stillOriginal).digest('hex'),
        width,
        height,
        frames: FRAMES,
        durationMs: TOTAL,
        policy: { location: decision('strip'), camera: decision('strip') },
        gps: null,
        camera: null,
        outputs: [output('variant', 'a.webp'), output('viewer', 'a-full.webp'), output('still', 'a-still.webp')],
      },
    ],
  };
  const { findings } = await checkImages(outDir, /** @type {any} */ (manifest), { rootDir: root });
  assert.ok(findings.some((finding) => /the manifest lists 5 frames and 400 ms, but the original has 1 frame and 0 ms/.test(finding.message)), JSON.stringify(findings));
});

/**
 * @param {object} download
 * @param {Buffer} published The file in the output.
 * @param {number} frames
 * @param {number} durationMs
 * @param {string} type
 * @returns {Promise<string[]>}
 */
async function checkDownload(download, published, frames, durationMs, type) {
  const root = temporaryDirectory();
  const outDir = join(root, 'out');
  write(outDir, { 'made/press-kit/shot.gif': published });
  const manifest = {
    images: [],
    projects: [
      {
        downloads: [
          {
            field: 'screenshots',
            source: 'shot.gif',
            sha256: '0'.repeat(64),
            url: '/made/press-kit/shot.gif',
            file: 'made/press-kit/shot.gif',
            fileName: 'shot.gif',
            type,
            width,
            height,
            frames,
            durationMs,
            bytes: published.length,
            policy: { location: decision('strip'), camera: decision('strip') },
            gps: null,
            camera: null,
            ...download,
          },
        ],
      },
    ],
  };
  const { findings } = await checkImages(outDir, /** @type {any} */ (manifest));
  return findings.map((finding) => `${finding.file}: ${finding.message}`);
}

test('coffer check reads the frames of a download and fails when it was replaced by a still', async () => {
  const delays = [100, 20, 30, 40, 250];
  const gif = gifBytes({ ...ANIMATION, delays });
  assert.deepEqual(await checkDownload({}, gif, FRAMES, 440, 'image/gif'), []);

  const png = await sharp(ANIMATION.frames[0], { raw: { width, height, channels: 4 } }).gif().toBuffer();
  const replaced = await checkDownload({}, png, FRAMES, 440, 'image/gif');
  assert.ok(replaced.some((message) => /^made\/press-kit\/shot\.gif: has 1 frame, but .*must have 5 frames/.test(message)), replaced.join('\n'));

  const slower = await checkDownload({}, gifBytes({ ...ANIMATION, delays: [100, 20, 30, 40, 260] }), FRAMES, 440, 'image/gif');
  assert.ok(slower.some((message) => /^made\/press-kit\/shot\.gif: its frames are shown for 450 ms in all, but the manifest says 440 ms/.test(message)), slower.join('\n'));
});
