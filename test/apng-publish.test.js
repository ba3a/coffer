import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';

import { buildSites } from '../src/build.js';
import { loadConfig } from '../src/config.js';
import { readAnimation, readFrameFacts, readWebpInfo } from '../src/images/animation.js';
import { encodeApng, readApng, readApngInfo } from '../src/images/apng.js';
import { pngChunks, rewritePng } from '../src/images/containers.js';
import { readPublishedMetadata } from '../src/images/metadata.js';
import { createImagePipeline } from '../src/images/pipeline.js';
import { PHOTO_CAMERA, PHOTO_POSITION, geotaggedTiff } from './helpers/images.js';
import { ANIMATION, apngBytes, apngWithChunks, apngWithSkippedDefault, readWebpContainer } from './helpers/media.js';

// APNG originals are published as animations, and their downloads stay APNG files
// (specs/media-parity.md, sections 4.1 to 4.4).

const { width: WIDTH, height: HEIGHT, frames: FRAMES, delays: DELAYS, plays: PLAYS } = ANIMATION;
const PIXELS = WIDTH * HEIGHT * FRAMES.length;

/** Chunk types an APNG download may hold when its policy allows Exif data. */
const ALLOWED = new Set(['IHDR', 'acTL', 'fcTL', 'IDAT', 'fdAT', 'IEND', 'eXIf']);

/**
 * @template T
 * @param {Record<string, string | Uint8Array>} files Relative path (forward slashes) to content.
 * @param {(root: string) => Promise<T>} body
 * @returns {Promise<T>}
 */
async function inTemp(files, body) {
  const root = mkdtempSync(join(tmpdir(), 'coffer-apng-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      const target = join(root, ...name.split('/'));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
    return await body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/**
 * @param {Buffer} actual RGBA pixels of all frames.
 * @param {readonly Buffer[]} frames
 */
function assertSamePixels(actual, frames) {
  const expected = Buffer.concat([...frames]);
  assert.equal(actual.length, expected.length);
  for (let at = 0; at < expected.length; at += 4) {
    assert.equal(actual[at + 3], expected[at + 3], `transparency of pixel ${at / 4}`);
    if (expected[at + 3] !== 0) assert.deepEqual([...actual.subarray(at, at + 3)], [...expected.subarray(at, at + 3)], `colour of pixel ${at / 4}`);
  }
}

/** @param {Buffer} bytes @returns {Promise<Buffer>} RGBA pixels of all frames of a WebP. */
const webpPixels = (bytes) => sharp(bytes, { animated: true }).ensureAlpha().raw().toBuffer();

/**
 * @param {Buffer} apng
 * @returns {Promise<Buffer[]>} The upright frames as RGBA pixels.
 */
async function apngPixels(apng) {
  return (await readApng(apng)).frames;
}

for (const file of ['spin.png', 'spin.apng']) {
  test(`an APNG named ${file} gets one lossless animated variant at its own width, a viewer and a still`, async () => {
    await inTemp({ [file]: apngBytes(ANIMATION) }, async (root) => {
      const pipeline = createImagePipeline({ cacheDir: join(root, 'cache'), widths: [16], viewerMaxEdge: 64 });
      const image = await pipeline.process(join(root, file));
      assert.deepEqual([image.width, image.height], [WIDTH, HEIGHT]);
      assert.deepEqual(image.animation, { frames: FRAMES.length, durationMs: DELAYS.reduce((sum, delay) => sum + delay, 0), loop: PLAYS });
      assert.deepEqual(
        [...image.variants, image.viewer, image.still].map((entry) => entry?.file),
        ['spin-24.webp', 'spin-full.webp', 'spin-still.webp'].map((published) => published.replace('24', String(WIDTH))),
      );
      for (const entry of [...image.variants, image.viewer]) {
        const bytes = readFileSync(join(image.dir, entry.file));
        assert.deepEqual(readWebpContainer(bytes), { width: WIDTH, height: HEIGHT, frames: FRAMES.length, delays: DELAYS, plays: PLAYS });
        assert.equal(readWebpInfo(bytes).lossless, true);
        assertSamePixels(await webpPixels(bytes), FRAMES);
      }
      const still = readFileSync(join(image.dir, /** @type {{ file: string }} */ (image.still).file));
      assert.equal(readWebpInfo(still).frames, 1);
      assertSamePixels(await webpPixels(still), FRAMES.slice(0, 1));
    });
  });
}

test('an APNG over maxAnimationPixels is refused from its header chunks, with both numbers, on every path', async () => {
  // The frame data is garbage with a valid CRC, so only the header can say what is wrong.
  const broken = brokenFrames(apngBytes(ANIMATION));
  await inTemp({ 'spin.png': apngBytes(ANIMATION), 'broken.png': broken }, async (root) => {
    const cacheDir = join(root, 'cache');
    const tight = createImagePipeline({ cacheDir, maxAnimationPixels: PIXELS - 1 });
    const message = new RegExp(`the animation has ${PIXELS} pixels \\(${WIDTH}x${HEIGHT}, ${FRAMES.length} frames\\), over the limit of ${PIXELS - 1} \\(images\\.maxAnimationPixels\\)`);
    for (const name of ['spin.png', 'broken.png']) {
      await assert.rejects(tight.process(join(root, name)), message, name);
      await assert.rejects(tight.download(join(root, name)), message, name);
    }
    const exact = createImagePipeline({ cacheDir, maxAnimationPixels: PIXELS });
    assert.equal((await exact.process(join(root, 'spin.png'))).animation?.frames, FRAMES.length);
    await assert.rejects(exact.process(join(root, 'broken.png')), (error) => error instanceof Error && /cannot read the APNG: frame \d cannot be decoded/.test(error.message));
  });
});

/**
 * @param {Buffer} apng
 * @returns {Buffer} A copy whose chunks are whole, with valid CRCs, and whose pictures cannot be decoded.
 */
function brokenFrames(apng) {
  const copy = Buffer.from(apng);
  for (let at = 8; at < copy.length; ) {
    const length = copy.readUInt32BE(at);
    const type = copy.toString('latin1', at + 4, at + 8);
    if (type === 'IDAT' || type === 'fdAT') {
      copy.fill(0xff, at + 8 + (type === 'fdAT' ? 4 : 0), at + 8 + length);
      copy.writeUInt32BE(crc(copy.subarray(at + 4, at + 8 + length)), at + 8 + length);
    }
    at += 12 + length;
  }
  return copy;
}

/** @param {Buffer} bytes @returns {number} */
function crc(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  }
  return (value ^ 0xffffffff) >>> 0;
}

test('a damaged APNG is refused with the reason by every path', async () => {
  const damaged = Buffer.from(apngBytes(ANIMATION));
  damaged[damaged.length - 20] ^= 0xff;
  await inTemp({ 'bad.png': damaged, 'bad.apng': damaged }, async (root) => {
    const pipeline = createImagePipeline({ cacheDir: join(root, 'cache') });
    for (const name of ['bad.png', 'bad.apng']) {
      await assert.rejects(pipeline.process(join(root, name)), /cannot read the APNG: .*(CRC|cut off)/, name);
      await assert.rejects(pipeline.download(join(root, name)), /cannot read the APNG: .*(CRC|cut off)/, name);
    }
  });
});

test('an APNG of one frame whose default image is not that frame shows the frame, as a still', async () => {
  const apng = apngWithSkippedDefault(ANIMATION);
  assert.equal(readApngInfo(apng).frames, 1);
  assert.equal(await readAnimation(apng), null);
  await inTemp({ 'once.png': apng }, async (root) => {
    const pipeline = createImagePipeline({ cacheDir: join(root, 'cache'), widths: [WIDTH] });
    const image = await pipeline.process(join(root, 'once.png'));
    assert.deepEqual([image.animation, image.still, image.viewer.file], [undefined, undefined, 'once-full.jpg']);
    const variant = await sharp(join(image.dir, image.variants[0]?.file ?? '')).ensureAlpha().raw().toBuffer();
    // The frame, not the default image, is what the page shows.
    const frame = /** @type {Buffer} */ (FRAMES[0]);
    const at = ((HEIGHT - 4) * WIDTH + WIDTH / 2) * 4;
    for (const channel of [0, 1, 2]) assert.ok(Math.abs((variant[at + channel] ?? 0) - (frame[at + channel] ?? 0)) <= 40, `channel ${channel}`);

    const download = await pipeline.download(join(root, 'once.png'));
    assert.deepEqual([download.format, download.frames, download.durationMs, download.width, download.height], ['png', 1, 0, WIDTH, HEIGHT]);
    assert.equal(pngChunks(readFileSync(download.path)).some((chunk) => chunk.type === 'acTL'), false);
    assertSamePixels(await sharp(download.path).ensureAlpha().raw().toBuffer(), FRAMES.slice(0, 1));
  });
});

test('an APNG download is a PNG that holds every frame, delay and the loop count, with only the metadata its policy allows', async () => {
  const original = apngWithChunks(apngBytes(ANIMATION), {
    exif: await geotaggedTiff(),
    text: true,
    xmp: Buffer.from('<x:xmpmeta>secret place</x:xmpmeta>'),
    unknown: Buffer.from('secret data'),
  });
  await inTemp({ 'spin.apng': original }, async (root) => {
    const pipeline = createImagePipeline({ cacheDir: join(root, 'cache') });
    for (const [location, camera, latitude] of /** @type {const} */ ([
      ['strip', 'strip', undefined],
      ['coarse', 'strip', Math.round(PHOTO_POSITION.latitude * 100) / 100],
      ['keep', 'keep', PHOTO_POSITION.latitude],
    ])) {
      const download = await pipeline.download(join(root, 'spin.apng'), { location, camera });
      assert.deepEqual([download.format, download.mime, download.extension], ['png', 'image/png', '.png']);
      assert.deepEqual([download.width, download.height, download.frames], [WIDTH, HEIGHT, FRAMES.length]);
      assert.equal(download.durationMs, DELAYS.reduce((sum, delay) => sum + delay, 0));
      const published = readFileSync(download.path);
      assert.equal(published.length, download.bytes);
      const types = pngChunks(published).map((chunk) => chunk.type);
      assert.deepEqual(types.filter((type) => !ALLOWED.has(type)), [], `${location}: chunk types`);
      assert.equal(types.includes('eXIf'), latitude !== undefined, location);
      assert.equal(published.includes('secret'), false);
      const info = readApngInfo(published);
      assert.deepEqual([info.frames, info.delays, info.loop], [FRAMES.length, DELAYS, PLAYS]);
      assertSamePixels(Buffer.concat(await apngPixels(published)), FRAMES);
      const found = await readPublishedMetadata(published);
      if (latitude === undefined) assert.equal(found.gps, null);
      else assert.ok(Math.abs((found.gps?.latitude ?? 0) - latitude) < 1e-6, location);
      assert.equal(found.camera?.make, camera === 'keep' ? PHOTO_CAMERA.make : undefined);
      const cached = await createImagePipeline({ cacheDir: join(root, 'cache') }).download(join(root, 'spin.apng'), { location, camera });
      assert.deepEqual([cached.cached, cached.format, cached.path], [true, 'png', download.path]);
    }
  });
});

test('a sideways APNG is downloaded upright, with every pixel, delay and the loop count', async () => {
  const original = apngWithChunks(apngBytes(ANIMATION), { exif: await geotaggedTiff(6) });
  await inTemp({ 'sideways.png': original }, async (root) => {
    const pipeline = createImagePipeline({ cacheDir: join(root, 'cache') });
    const download = await pipeline.download(join(root, 'sideways.png'), { location: 'keep' });
    assert.deepEqual([download.format, download.width, download.height], ['png', HEIGHT, WIDTH]);
    const published = readFileSync(download.path);
    const info = readApngInfo(published);
    assert.deepEqual([info.width, info.height, info.frames, info.delays, info.loop, info.orientation], [HEIGHT, WIDTH, FRAMES.length, DELAYS, PLAYS, 1]);
    assert.ok((await readPublishedMetadata(published)).gps);
    assertSamePixels(Buffer.concat(await apngPixels(published)), (await readApng(original)).frames);
    // The viewer of the page is upright too.
    const image = await pipeline.process(join(root, 'sideways.png'));
    assert.deepEqual([image.width, image.height], [HEIGHT, WIDTH]);
  });
});

test('the frame facts of an APNG are read from its chunks, and a one-frame APNG is a still', async () => {
  const facts = readFrameFacts(apngBytes(ANIMATION));
  assert.deepEqual([facts?.frames, facts?.delays, facts?.durationMs], [FRAMES.length, DELAYS, DELAYS.reduce((sum, delay) => sum + delay, 0)]);
  const once = readFrameFacts(apngWithSkippedDefault(ANIMATION));
  assert.deepEqual([once?.frames, once?.delays, once?.durationMs], [1, [], 0]);
  assert.equal(readFrameFacts(await sharp(FRAMES[0], { raw: { width: WIDTH, height: HEIGHT, channels: 4 } }).png().toBuffer()), null);
});

test('encodeApng writes whole-canvas frames that read back unchanged, and refuses a delay it cannot write', async () => {
  const model = await readApng(apngBytes(ANIMATION));
  const written = await encodeApng(model);
  const again = await readApng(written);
  assert.deepEqual([again.width, again.height, again.delays, again.loop], [WIDTH, HEIGHT, DELAYS, PLAYS]);
  assertSamePixels(Buffer.concat(again.frames), model.frames);
  await assert.rejects(encodeApng({ ...model, delays: model.delays.map(() => 65_537) }), /delay of frame 1 \(65537 ms\) cannot be written/);
  const long = await readApng(await encodeApng({ ...model, delays: model.delays.map(() => 120_000) }));
  assert.deepEqual(long.delays, model.delays.map(() => 120_000));
});

test('a PNG with an acTL chunk never reaches the still path: readAnimation reads it, and a still PNG is not an animation', async () => {
  assert.equal((await readAnimation(apngBytes(ANIMATION)))?.frames.length, FRAMES.length);
  await assert.rejects(readAnimation(await sharp(FRAMES[0], { raw: { width: WIDTH, height: HEIGHT, channels: 4 } }).png().toBuffer()), /only GIF, WebP and APNG/);
});

test('rewritePng keeps the picture and frame chunks byte for byte and drops text, time, Exif and unknown chunks', async () => {
  const original = apngWithChunks(apngBytes(ANIMATION), { exif: await geotaggedTiff(), text: true, unknown: Buffer.from('x') });
  const clean = rewritePng(original);
  assert.deepEqual(
    pngChunks(clean).map((chunk) => chunk.type),
    pngChunks(apngBytes(ANIMATION)).map((chunk) => chunk.type),
  );
  assert.ok(clean.equals(apngBytes(ANIMATION)));
  const tagged = rewritePng(original, await geotaggedTiff());
  assert.deepEqual(pngChunks(tagged).slice(0, 3).map((chunk) => chunk.type), ['IHDR', 'eXIf', 'acTL']);
  const bad = Buffer.from(original);
  bad[30] ^= 1;
  assert.throws(() => rewritePng(bad), /cannot read the APNG/);
  assert.throws(() => rewritePng(original.subarray(0, original.length - 5)), /cannot read the APNG/);
  assert.throws(() => rewritePng(Buffer.from('GIF89a')), /not a PNG/);
});

/**
 * @param {string} extension
 * @param {Buffer} bytes
 * @returns {Record<string, string | Uint8Array>}
 */
function siteWith(extension, bytes) {
  return {
    'coffer.yaml': [
      'sites:',
      '  - id: demo',
      '    baseUrl: https://demo.example',
      '    typography: { enabled: false }',
      '    lang: en',
      '    title: Demo',
      '    description: A demo site.',
      '    blogs:',
      '      - { id: journal, dir: content/journal, prefix: journal, title: Journal }',
      '',
    ].join('\n'),
    'content/home.md': '---\ntitle: Demo\n---\n\nHome.\n',
    'content/journal/first/index.md': `---\ntitle: First\ndate: 2026-02-10\n---\n\n![A spinning thing](spin${extension})\n`,
    [`content/journal/first/spin${extension}`]: bytes,
  };
}

for (const extension of ['.png', '.apng']) {
  test(`a damaged APNG ${extension} fails the build, and the message names the file`, async () => {
    const damaged = Buffer.from(apngBytes(ANIMATION));
    damaged[damaged.length - 20] ^= 0xff;
    await inTemp(siteWith(extension, damaged), async (root) => {
      await assert.rejects(
        buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), { out: join(root, 'out'), now: new Date('2026-06-01T12:00:00Z') }),
        (error) => {
          const text = error instanceof Error && 'errors' in error ? String(/** @type {string[]} */ (error.errors).join('\n')) : String(error);
          return text.includes(`spin${extension}`) && /cannot read the APNG/.test(text);
        },
      );
    });
  });
}
