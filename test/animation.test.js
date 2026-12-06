import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';

import { encodeAnimatedWebp, readAnimation, readWebpInfo } from '../src/images/animation.js';
import { ImageError } from '../src/images/pipeline.js';
import { ANIMATION, animatedWebpBytes, gifBytes, pngBytes, readWebpContainer } from './helpers/media.js';

/** @typedef {import('../src/images/animation.js').AnimationModel} AnimationModel */

const { width, height, frames, delays } = ANIMATION;

/**
 * Pixels with the colour of fully transparent ones removed, which nobody sees.
 *
 * @param {Buffer} pixels
 * @returns {Buffer}
 */
function visible(pixels) {
  const copy = Buffer.from(pixels);
  for (let at = 0; at < copy.length; at += 4) {
    if (copy[at + 3] === 0) copy.fill(0, at, at + 3);
  }
  return copy;
}

/**
 * The frames of a WebP file as a decoder shows them.
 *
 * @param {Buffer} bytes
 * @returns {Promise<Buffer[]>}
 */
async function decodedFrames(bytes) {
  const { data, info } = await sharp(bytes, { animated: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const size = info.width * (info.pageHeight ?? info.height) * 4;
  return Array.from({ length: data.length / size }, (_, number) => data.subarray(number * size, (number + 1) * size));
}

/**
 * @param {Partial<AnimationModel>} [changes]
 * @returns {AnimationModel}
 */
function model(changes) {
  return { width, height, frames: [...frames], delays: [...delays], loop: 3, alpha: true, ...changes };
}

/**
 * Frames that all differ, with every degree of transparency.
 *
 * @param {number} count
 * @returns {Buffer[]}
 */
function translucentFrames(count) {
  return Array.from({ length: count }, (_, number) => {
    const pixels = Buffer.alloc(width * height * 4);
    for (let at = 0; at < pixels.length; at += 4) {
      const place = at / 4;
      pixels.set([(place * 7 + number * 40) % 256, (place * 3) % 256, (number * 90) % 256, (place * 5 + number * 17) % 256], at);
    }
    return pixels;
  });
}

/**
 * @param {Buffer[]} actual
 * @param {Buffer[]} expected
 */
function assertSameFrames(actual, expected) {
  assert.equal(actual.length, expected.length, 'frame count');
  expected.forEach((pixels, number) => {
    assert.ok(visible(/** @type {Buffer} */ (actual[number])).equals(visible(pixels)), `pixels of frame ${number}`);
  });
}

for (const plays of [1, 0, 5]) {
  test(`a GIF keeps every frame and delay and a loop count of ${plays}`, async () => {
    const read = await readAnimation(gifBytes({ ...ANIMATION, plays }));
    assert.ok(read);
    assert.deepEqual([read.width, read.height, read.loop, read.alpha], [width, height, plays, true]);
    assert.deepEqual(read.delays, [100, 0, 10, 40, 250]);
    assertSameFrames(read.frames, frames);

    for (const lossless of [true, false]) {
      const written = await encodeAnimatedWebp(read, { lossless, quality: 80 });
      const container = readWebpContainer(written);
      assert.deepEqual(container, { width, height, frames: 5, delays: [100, 0, 10, 40, 250], plays });
      const info = readWebpInfo(written);
      assert.deepEqual([info.lossless, info.alpha], [lossless, true]);
      if (lossless) assertSameFrames(await decodedFrames(written), frames);
    }
  });
}

test('lossless encoding keeps partial transparency, also when libwebp can write the file itself', async () => {
  const translucent = translucentFrames(4);
  const written = await encodeAnimatedWebp(model({ frames: translucent, delays: [50, 60, 70, 80], loop: 0 }), { lossless: true });
  assert.deepEqual(readWebpContainer(written), { width, height, frames: 4, delays: [50, 60, 70, 80], plays: 0 });
  assertSameFrames(await decodedFrames(written), translucent);
});

test('lossless encoding keeps partial transparency in an assembled file', async () => {
  const translucent = translucentFrames(3);
  const repeated = [...translucent, /** @type {Buffer} */ (translucent[2])];
  const written = await encodeAnimatedWebp(model({ frames: repeated, delays: [0, 10, 70_000, 5] }), { lossless: true });
  assert.deepEqual(readWebpContainer(written), { width, height, frames: 4, delays: [0, 10, 70_000, 5], plays: 3 });
  assertSameFrames(await decodedFrames(written), repeated);
});

for (const count of [1, 3]) {
  test(`an animation of ${count} identical frames stays an animation`, async () => {
    const same = Array.from({ length: count }, () => /** @type {Buffer} */ (frames[0]));
    const written = await encodeAnimatedWebp(model({ frames: same, delays: same.map(() => 200), loop: 1 }), { lossless: true });
    assert.deepEqual(readWebpContainer(written), { width, height, frames: count, delays: same.map(() => 200), plays: 1 });
    assertSameFrames(await decodedFrames(written), same);
  });
}

test('an opaque animation is written without alpha', async () => {
  const opaque = [Buffer.alloc(width * height * 4, 255), Buffer.from(Array.from({ length: width * height }, () => [9, 9, 9, 255]).flat())];
  for (const delay of [100, 0]) {
    const written = await encodeAnimatedWebp(model({ frames: opaque, delays: [delay, delay], alpha: false }), { lossless: false });
    assert.equal(readWebpInfo(written).frames, 2);
    const read = await readAnimation(written);
    assert.equal(read?.alpha, false);
  }
});

test('an animated WebP is read with its delays and loop count', async () => {
  const read = await readAnimation(await animatedWebpBytes(ANIMATION));
  assert.ok(read);
  assert.deepEqual([read.width, read.height, read.loop, read.alpha], [width, height, 3, true]);
  assert.deepEqual(read.delays, delays);
  assertSameFrames(read.frames, frames);
});

test('an animated WebP with orientation 6 gives upright frames', async () => {
  const read = await readAnimation(await animatedWebpBytes(ANIMATION, { orientation: 6 }));
  assert.ok(read);
  assert.deepEqual([read.width, read.height], [height, width]);
  assert.deepEqual(read.delays, delays);
  // A quarter turn clockwise: the pixel stored at (x, y) is shown at (height - 1 - y, x).
  const upright = frames.map((pixels) => {
    const turned = Buffer.alloc(pixels.length);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) pixels.copy(turned, (x * height + height - 1 - y) * 4, (y * width + x) * 4, (y * width + x + 1) * 4);
    }
    return turned;
  });
  assertSameFrames(read.frames, upright);
});

test('a still is not an animation', async () => {
  const first = /** @type {Buffer} */ (frames[0]);
  const raw = { raw: { width, height, channels: /** @type {const} */ (4) } };
  const stills = [
    gifBytes({ ...ANIMATION, frames: [first], delays: [100] }),
    await sharp(first, raw).webp().toBuffer(),
    await sharp(first, raw).webp({ lossless: true }).toBuffer(),
    await animatedWebpBytes({ ...ANIMATION, frames: [first], delays: [100] }),
  ];
  for (const bytes of stills) assert.equal(await readAnimation(bytes), null);
});

test('the container of a WebP file is read from the file itself', async () => {
  const first = /** @type {Buffer} */ (frames[0]);
  const raw = { raw: { width, height, channels: /** @type {const} */ (4) } };
  const still = { width, height, frames: 1, delays: [], loop: null };
  assert.deepEqual(readWebpInfo(await sharp(first, raw).webp().toBuffer()), { ...still, alpha: true, lossless: false });
  assert.deepEqual(readWebpInfo(await sharp(first, raw).webp({ lossless: true }).toBuffer()), { ...still, alpha: true, lossless: true });
  const opaque = sharp({ create: { width, height, channels: 3, background: 'red' } });
  assert.deepEqual(readWebpInfo(await opaque.webp().toBuffer()), { ...still, alpha: false, lossless: false });
  assert.deepEqual(readWebpInfo(await animatedWebpBytes(ANIMATION)), { width, height, frames: 5, delays, loop: 3, alpha: true, lossless: true });
});

test('a file that is cut off fails instead of losing frames', async () => {
  const gif = gifBytes(ANIMATION);
  // sharp reads both without a message, the second with a frame less.
  for (const cut of [20, 500]) {
    await assert.rejects(readAnimation(gif.subarray(0, gif.length - cut)), (error) => error instanceof ImageError && /cut off/.test(error.message));
  }
  const webp = await animatedWebpBytes(ANIMATION);
  await assert.rejects(readAnimation(webp.subarray(0, webp.length - 40)), (error) => error instanceof ImageError && /cut off/.test(error.message));
});

test('a GIF without its end mark is complete', async () => {
  const gif = gifBytes(ANIMATION);
  const read = await readAnimation(gif.subarray(0, gif.length - 1));
  assert.equal(read?.frames.length, 5);
});

test('a format that is not read here fails instead of passing as a still', async () => {
  const png = pngBytes(/** @type {Buffer} */ (frames[0]), width, height);
  await assert.rejects(readAnimation(png), (error) => error instanceof ImageError && /GIF, WebP and APNG/.test(error.message));
});

test('what WebP cannot hold fails with the property', async () => {
  const wide = 16_384;
  const cases = [
    { changes: { width: wide, height: 1, frames: [Buffer.alloc(wide * 4), Buffer.alloc(wide * 4)], delays: [1, 1] }, message: /frame size.*16384x1.*16383/ },
    { changes: { loop: 65_536 }, message: /loop count.*65536.*65535/ },
    { changes: { delays: [100, 0, 10, 40, 16_777_216] }, message: /delay.*16777216/ },
    { changes: { delays: [100, 0, 10, 40, 0.5] }, message: /delay/ },
    { changes: { delays: [100] }, message: /delay/ },
    { changes: { frames: [Buffer.alloc(4)], delays: [1] }, message: /frame size/ },
    { changes: { frames: [], delays: [] }, message: /frame count/ },
  ];
  for (const { changes, message } of cases) {
    await assert.rejects(encodeAnimatedWebp(model(changes), { lossless: true }), (error) => error instanceof ImageError && message.test(error.message), String(message));
  }
});
