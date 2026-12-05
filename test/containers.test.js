import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';

import { rewriteGif, rewriteWebp } from '../src/images/containers.js';
import { readOriginalMetadata, readPublishedMetadata } from '../src/images/metadata.js';
import { PHOTO_POSITION, geotaggedTiff } from './helpers/images.js';
import { ANIMATION, animatedWebpBytes, gifBytes, webpWithChunks } from './helpers/media.js';

/** Length of the header, the screen descriptor and the colour table of {@link gifBytes}. */
const GIF_HEAD = 13 + 256 * 3;

/**
 * A GIF extension block: its label and data sub-blocks.
 *
 * @param {number} label
 * @param {...(string | Buffer)} blocks
 * @returns {Buffer}
 */
function extension(label, ...blocks) {
  return Buffer.concat([
    Buffer.from([0x21, label]),
    ...blocks.map((block) => Buffer.concat([Buffer.from([Buffer.from(block).length]), Buffer.from(block)])),
    Buffer.from([0]),
  ]);
}

/** An XMP block as Adobe writes it: the packet is not split into sub-blocks, and a "magic trailer" ends it. */
const GIF_XMP = Buffer.concat([
  Buffer.from([0x21, 0xff, 11]),
  Buffer.from('XMP DataXMP'),
  Buffer.from('<x:xmpmeta>secret place</x:xmpmeta>'),
  Buffer.from([1, ...Array.from({ length: 256 }, (_, at) => 255 - at), 0]),
]);

test('the GIF rewriter removes comments, XMP and unknown blocks, and keeps the loop and every frame byte for byte', async () => {
  const clean = gifBytes(ANIMATION);
  const profile = extension(0xff, 'ICCRGBG1012', 'a colour profile');
  const dirty = Buffer.concat([
    clean.subarray(0, GIF_HEAD),
    profile,
    extension(0xfe, 'secret comment'),
    GIF_XMP,
    clean.subarray(GIF_HEAD, -1),
    extension(0xff, 'SECRETAPP01', 'secret data'),
    extension(0xce, 'secret unknown'),
    extension(0xfe, 'secret ', 'again'),
    Buffer.from([0x3b]),
    Buffer.from('secret after the end'),
  ]);
  const expected = Buffer.concat([clean.subarray(0, GIF_HEAD), profile, clean.subarray(GIF_HEAD)]);
  const rewritten = rewriteGif(dirty);
  assert.ok(rewritten.equals(expected));
  assert.equal(rewritten.includes('secret'), false);
  const metadata = await sharp(rewritten, { animated: true }).metadata();
  assert.deepEqual([metadata.pages, metadata.delay, metadata.loop], [ANIMATION.frames.length, ANIMATION.delays, ANIMATION.plays]);
});

test('the GIF rewriter leaves a clean file as it is and ends a file that lacks the end mark', () => {
  const clean = gifBytes(ANIMATION);
  assert.ok(rewriteGif(clean).equals(clean));
  assert.ok(rewriteGif(clean.subarray(0, -1)).equals(clean));
});

test('the GIF rewriter refuses a file that is cut off, not a GIF, or holds a plain text block', () => {
  const clean = gifBytes(ANIMATION);
  assert.throws(() => rewriteGif(clean.subarray(0, clean.length - 5)), /cut off or damaged/);
  assert.throws(() => rewriteGif(Buffer.from('not a picture')), /not a GIF file/);
  const text = Buffer.concat([clean.subarray(0, -1), extension(0x01, 'twelve bytes', 'words'), Buffer.from([0x3b])]);
  assert.throws(() => rewriteGif(text), /plain text block/);
});

test('the WebP rewriter removes EXIF, XMP and unknown chunks and copies the picture chunks', async () => {
  const clean = await animatedWebpBytes(ANIMATION);
  const dirty = webpWithChunks(clean, {
    exif: await geotaggedTiff(),
    xmp: Buffer.from('<x:xmpmeta>secret place</x:xmpmeta>'),
    unknown: Buffer.from('secret data'),
    inFrames: Buffer.from('secret frame data'),
  });
  assert.ok(dirty.includes('secret frame data'), 'the fixture holds what has to go');
  assert.ok(rewriteWebp(dirty).equals(clean));
});

test('the WebP rewriter keeps a colour profile', async () => {
  const profile = Buffer.from('a colour profile');
  const rewritten = rewriteWebp(webpWithChunks(await animatedWebpBytes(ANIMATION), { profile, xmp: Buffer.from('secret') }));
  assert.ok(rewritten.includes(profile));
  assert.equal(rewritten.includes('secret'), false);
  assert.equal(rewritten.readUInt8(20) & 0x20, 0x20, 'the header still declares the profile');
});

test('the WebP rewriter adds the Exif data it is given, and nothing else of the old one', async () => {
  const tiff = await geotaggedTiff();
  const rewritten = rewriteWebp(webpWithChunks(await animatedWebpBytes(ANIMATION), { exif: Buffer.from('secret') }), tiff);
  assert.equal(rewritten.includes('secret'), false);
  assert.equal(rewritten.readUInt8(20) & 0x08, 0x08, 'the header declares the Exif data');
  const { gps } = await readPublishedMetadata(rewritten);
  assert.ok(Math.abs((gps?.latitude ?? 0) - PHOTO_POSITION.latitude) < 1e-6);
  assert.deepEqual(await readOriginalMetadata(rewritten), await readOriginalMetadata(webpWithChunks(await animatedWebpBytes(ANIMATION), { exif: tiff })));
});

test('the WebP rewriter refuses to add Exif data to a file without a header chunk', async () => {
  const still = await sharp(Buffer.from([10, 20, 30, 255]), { raw: { width: 1, height: 1, channels: 4 } }).webp().toBuffer();
  const tiff = await geotaggedTiff();
  assert.throws(() => rewriteWebp(still, tiff), /without a header chunk/);
});

test('the WebP rewriter refuses a file that is cut off', async () => {
  const clean = await animatedWebpBytes(ANIMATION);
  assert.throws(() => rewriteWebp(clean.subarray(0, clean.length - 5)), /cut off/);
});
