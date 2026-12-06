/**
 * Animations as frames: reads animated GIF and WebP files and writes animated
 * WebP files that keep every frame, every delay and the loop count.
 */

import sharp from 'sharp';

import { isApng, readApng, readApngInfo } from './apng.js';
import { gifBlocks } from './containers.js';
import { orientPixels } from './decode.js';
import { DEFAULT_WEBP_QUALITY } from './defaults.js';
import { ImageError } from './errors.js';
import { ANMF_HEADER, PICTURE_CHUNKS, VP8X, isWebp, riffChunk, riffChunks, webpChunks } from './webp.js';

/** Longest side of a WebP picture, in pixels. */
const WEBP_MAX_SIDE = 16_383;

/** Largest loop count of a WebP file: a 16-bit field. */
const WEBP_MAX_LOOP = 0xffff;

/** Longest frame delay of a WebP file, in milliseconds: a 24-bit field. */
const WEBP_MAX_DELAY = 0xffffff;

/** Longest frame delay that sharp accepts. A longer one is written by {@link assembleWebp}. */
const SHARP_MAX_DELAY = 0xffff;

/** Flag of an `ANMF` chunk: the frame replaces the pixels under it instead of blending with them. */
const ANMF_NO_BLEND = 0x02;

/**
 * An animation: upright frames of one size, as a viewer sees them.
 *
 * @typedef {object} AnimationModel
 * @property {number} width Width of every frame.
 * @property {number} height Height of every frame.
 * @property {Buffer[]} frames RGBA pixels, not premultiplied, row by row.
 * @property {number[]} delays How long each frame is shown, in whole milliseconds.
 * @property {number} loop How many times the animation plays; 0 for ever.
 * @property {boolean} alpha Whether any pixel of any frame is not fully opaque.
 * @property {Buffer} [profile] The ICC profile that says what the pixel values mean; without it they are sRGB.
 */

/**
 * What a WebP file says about itself.
 *
 * @typedef {object} WebpInfo
 * @property {number} width Width of the canvas.
 * @property {number} height Height of the canvas.
 * @property {number} frames Number of frames; 1 for a still.
 * @property {number[]} delays Delay of each frame of an animation in milliseconds; empty for a still.
 * @property {number | null} loop How many times an animation plays (0 for ever); null for a still.
 * @property {boolean} alpha Whether the file declares transparency.
 * @property {boolean} lossless Whether every picture in the file is stored without loss.
 */

/**
 * Reads the container of a WebP file. A decoder is not asked, because it could
 * hide a merged frame or change a delay.
 *
 * @param {Uint8Array} bytes
 * @returns {WebpInfo}
 * @throws {ImageError} When the file is not a WebP file or is damaged.
 */
export function readWebpInfo(bytes) {
  if (!isWebp(bytes)) throw new ImageError('cannot read the image: not a WebP file');
  const { chunks, complete } = webpChunks(bytes);
  if (!complete) throw new ImageError('cannot read the image: the WebP file is cut off');
  const find = (/** @type {string} */ type) => chunks.find((chunk) => chunk.type === type)?.data;
  try {
    const header = find('VP8X');
    const animation = find('ANIM');
    /** @type {number[]} */
    const delays = [];
    /** @type {import('./webp.js').RiffChunk[]} */
    const pictures = chunks.filter((chunk) => PICTURE_CHUNKS.has(chunk.type));
    for (const { type, data } of chunks) {
      if (type !== 'ANMF') continue;
      delays.push(data.readUIntLE(12, 3));
      const inner = riffChunks(data.subarray(ANMF_HEADER));
      if (!inner.complete) throw new ImageError('cannot read the image: a frame of the WebP file is cut off');
      pictures.push(...inner.chunks.filter((chunk) => PICTURE_CHUNKS.has(chunk.type)));
    }
    const bitstreams = pictures.filter((chunk) => chunk.type !== 'ALPH');
    const first = bitstreams[0];
    if (!first) throw new ImageError('cannot read the image: the WebP file holds no picture');
    if (delays.length > 0 && !(header && animation)) throw new ImageError('cannot read the image: the animated WebP file lacks a header chunk');
    const size = header ? { width: header.readUIntLE(4, 3) + 1, height: header.readUIntLE(7, 3) + 1 } : bitstreamSize(first);
    // Bit 28 of the header of a lossless picture says that it has transparency.
    const alpha =
      ((header?.[0] ?? 0) & VP8X.alpha) !== 0 ||
      pictures.some((chunk) => chunk.type === 'ALPH' || (chunk.type === 'VP8L' && (chunk.data.readUInt32LE(1) & 0x10000000) !== 0));
    return {
      ...size,
      frames: Math.max(delays.length, 1),
      delays,
      loop: delays.length > 0 && animation ? animation.readUInt16LE(4) : null,
      alpha,
      lossless: bitstreams.every((chunk) => chunk.type === 'VP8L'),
    };
  } catch (error) {
    if (error instanceof ImageError) throw error;
    // A chunk too short for its fields.
    throw new ImageError('cannot read the image: the WebP file is damaged');
  }
}

/**
 * What the container of a published file says about how it plays.
 *
 * @typedef {object} FrameFacts
 * @property {number} frames Number of frames; 1 for a still.
 * @property {number[]} delays Delay of each frame in milliseconds; empty for a still.
 * @property {number} durationMs Sum of the delays.
 */

/**
 * Reads the frames and delays of a GIF or WebP file from its container, as a
 * check on a published file needs them. A GIF of one frame has no delays (its
 * single delay does not count), as a WebP of one frame has none.
 *
 * @param {Uint8Array} bytes
 * @returns {FrameFacts | null} Null for a format whose frames are not read here (a still PNG, JPEG).
 * @throws {ImageError} When the file is a GIF, WebP or APNG and is damaged.
 */
export function readFrameFacts(bytes) {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  /** @param {number[]} delays @returns {FrameFacts} */
  const facts = (delays) => ({ frames: Math.max(delays.length, 1), delays, durationMs: delays.reduce((sum, delay) => sum + delay, 0) });
  if (isWebp(file)) return facts(readWebpInfo(file).delays);
  if (isApng(file)) {
    // An APNG of one frame is a still: its delay does not count, as in a WebP of one frame.
    const { frames, delays } = readApngInfo(file);
    return facts(frames > 1 ? delays : []);
  }
  if (!/^GIF8[79]a/.test(file.toString('latin1', 0, 6))) return null;
  /** @type {number[]} */
  const delays = [];
  let pending = 0;
  for (const block of gifBlocks(file).blocks) {
    if (block.kind === 'extension') {
      // A graphic control extension: introducer, label, size 4, flags, then the delay in hundredths of a second.
      if (block.label === 0xf9 && block.data.length >= 6) pending = block.data.readUInt16LE(4) * 10;
    } else {
      delays.push(pending);
      pending = 0;
    }
  }
  // A GIF of one frame is a still: its delay does not count, as in a WebP of one frame.
  return facts(delays.length > 1 ? delays : []);
}

/**
 * The size of a picture, from the header of its bitstream.
 *
 * @param {import('./webp.js').RiffChunk} chunk A `VP8 ` or `VP8L` chunk.
 * @returns {{ width: number, height: number }}
 */
function bitstreamSize({ type, data }) {
  if (type === 'VP8L') {
    const bits = data.readUInt32LE(1);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  // A frame tag of three bytes and a start code of three come before the size.
  return { width: data.readUInt16LE(6) & 0x3fff, height: data.readUInt16LE(8) & 0x3fff };
}

/**
 * Decodes an animated GIF or WebP file.
 *
 * @param {Uint8Array} bytes The whole file.
 * @param {object} [options]
 * @param {boolean} [options.keepProfile] Whether the pixel values of a WebP stay as they are stored, with its
 *   colour profile in the model. Else they are converted to sRGB.
 * @param {number} [options.maxPixels] Most pixels (width x height x frames) of an APNG to decode.
 * @returns {Promise<AnimationModel | null>} Null for a still: a file with one frame.
 * @throws {ImageError} When the file is of another format, is damaged or cannot be decoded.
 */
export async function readAnimation(bytes, { keepProfile = false, maxPixels } = {}) {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (isApng(file)) {
    const model = await readApng(file, maxPixels === undefined ? {} : { maxPixels });
    return model.frames.length < 2 ? null : model;
  }
  const webp = isWebp(file) ? readWebpInfo(file) : null;
  if (!webp && !/^GIF8[79]a/.test(file.toString('latin1', 0, 6))) {
    throw new ImageError('cannot read the animation: only GIF, WebP and APNG files are read here');
  }
  // The decoder reads a GIF that is cut off without a message and returns fewer or
  // unfinished frames, so the blocks of the file are counted.
  const count = webp ? webp.frames : gifBlocks(file).blocks.filter((block) => block.kind === 'image').length;
  if (count < 2) return null;

  const profile = keepProfile && webp ? webpChunks(file).chunks.find((chunk) => chunk.type === 'ICCP')?.data : undefined;
  // The size of an animation is limited by the caller, from the container, before this.
  const image = sharp(file, { animated: true, limitInputPixels: false });
  const { metadata, decoded } = await decoding(async () => {
    const pixels = image.clone().toColourspace('srgb').ensureAlpha().raw();
    // Without this, sharp converts the values by the profile of the file.
    if (profile) pixels.keepIccProfile();
    return { metadata: await image.metadata(), decoded: await pixels.toBuffer({ resolveWithObject: true }) };
  });
  const { data, info } = decoded;
  const stored = { width: info.width, height: info.pageHeight ?? info.height };
  const size = stored.width * stored.height * 4;
  if (data.length !== size * count) {
    throw new ImageError(`cannot read the animation: the frame count of the file is ${count}, but ${data.length / size} frames were decoded`);
  }
  // libvips changes no delay of a GIF; those of a WebP are taken from the file itself.
  const delays = webp ? webp.delays : metadata.delay;
  const loop = webp ? webp.loop : metadata.loop;
  if (delays?.length !== count) throw new ImageError('cannot read the animation: the delays of the frames are unknown');
  if (loop === null || loop === undefined) throw new ImageError('cannot read the animation: the loop count is unknown');

  // sharp cannot turn a picture of several pages by 90 degrees, so each frame is turned here.
  const turned = Array.from({ length: count }, (_, number) =>
    orientPixels(data.subarray(number * size, (number + 1) * size), stored.width, stored.height, 4, metadata.orientation ?? 1),
  );
  const { width, height } = /** @type {{ width: number, height: number }} */ (turned[0]);
  const frames = turned.map((frame) => frame.data);
  return { width, height, frames, delays: [...delays], loop, alpha: frames.some(isTranslucent), ...(profile && { profile }) };
}

/**
 * Writes an animated WebP file, with the colour profile of the model. sharp writes it first; libwebp merges identical
 * frames and lengthens very short delays, so the file is read back, and when it
 * differs from the model it is assembled here from still frames.
 *
 * @param {AnimationModel} model
 * @param {object} options
 * @param {boolean} options.lossless Whether every visible pixel must stay as it is.
 * @param {number} [options.quality] WebP quality of a lossy file, 1 to 100.
 * @returns {Promise<Buffer>}
 * @throws {ImageError} When WebP cannot hold a property of the animation; the message names it.
 */
export async function encodeAnimatedWebp(model, { lossless, quality = DEFAULT_WEBP_QUALITY }) {
  checkModel(model);
  const settings = lossless ? { lossless: true } : { quality };
  if (model.delays.every((delay) => delay <= SHARP_MAX_DELAY)) {
    const written = await decoding(() =>
      sharp(Buffer.concat(model.frames), {
        raw: { width: model.width, height: model.height * model.frames.length, channels: 4, pageHeight: model.height },
        limitInputPixels: false,
      })
        .webp({ ...settings, delay: model.delays, loop: model.loop })
        .toBuffer(),
    );
    if ((await differenceOf(written, model, lossless)) === null) return withProfile(written, model.profile);
  }
  const assembled = await decoding(() => assembleWebp(model, settings));
  const difference = await differenceOf(assembled, model, lossless);
  if (difference !== null) throw new ImageError(`cannot write the animated WebP: the ${difference} would differ from the original`);
  return withProfile(assembled, model.profile);
}

/**
 * Declares what the pixel values of a written file mean. The values are not converted.
 *
 * @param {Buffer} written An animated WebP without a colour profile.
 * @param {Buffer | undefined} profile
 * @returns {Buffer}
 */
function withProfile(written, profile) {
  if (!profile) return written;
  // The header chunk comes first, and the profile right after it.
  const [header, ...rest] = webpChunks(written).chunks;
  if (header?.type !== 'VP8X') throw new ImageError('cannot write the animated WebP: the colour profile would be lost');
  const flags = Buffer.from(header.data);
  flags[0] = (flags[0] ?? 0) | VP8X.profile;
  const parts = [riffChunk('VP8X', flags), riffChunk('ICCP', profile), ...rest.map((chunk) => riffChunk(chunk.type, chunk.data))];
  return riffChunk('RIFF', Buffer.concat([Buffer.from('WEBP'), ...parts]));
}

/**
 * @param {AnimationModel} model
 * @throws {ImageError} When the model is not whole or WebP cannot hold it.
 */
function checkModel({ width, height, frames, delays, loop }) {
  /** @param {string} reason */
  const fail = (reason) => {
    throw new ImageError(`cannot write the animated WebP: ${reason}`);
  };
  if (frames.length === 0) fail('the frame count is 0');
  if (width > WEBP_MAX_SIDE || height > WEBP_MAX_SIDE) {
    fail(`the frame size ${width}x${height} is over the WebP limit of ${WEBP_MAX_SIDE} pixels per side`);
  }
  if (frames.some((pixels) => pixels.length !== width * height * 4)) fail(`a frame does not have the frame size ${width}x${height}`);
  if (delays.length !== frames.length) fail(`there are ${delays.length} delays for ${frames.length} frames`);
  for (const delay of delays) {
    if (!Number.isInteger(delay) || delay < 0 || delay > WEBP_MAX_DELAY) {
      fail(`a frame delay of ${delay} ms is not a whole number from 0 to ${WEBP_MAX_DELAY}`);
    }
  }
  if (!Number.isInteger(loop) || loop < 0 || loop > WEBP_MAX_LOOP) fail(`the loop count ${loop} is not a whole number from 0 to ${WEBP_MAX_LOOP}`);
}

/**
 * Puts a WebP file together: `VP8X`, `ANIM` and one `ANMF` chunk per frame,
 * each with the picture of a still WebP of that frame, over the whole canvas.
 *
 * @param {AnimationModel} model
 * @param {import('sharp').WebpOptions} settings
 * @returns {Promise<Buffer>}
 */
async function assembleWebp({ width, height, frames, delays, loop, alpha }, settings) {
  const header = Buffer.alloc(10);
  header[0] = VP8X.animation | (alpha ? VP8X.alpha : 0);
  header.writeUIntLE(width - 1, 4, 3);
  header.writeUIntLE(height - 1, 7, 3);
  // A transparent background colour, then the loop count.
  const animation = Buffer.alloc(6);
  animation.writeUInt16LE(loop, 4);
  const parts = [riffChunk('VP8X', header), riffChunk('ANIM', animation)];
  // One frame at a time, to hold no more than one encoder in memory.
  for (const [number, pixels] of frames.entries()) {
    const still = await sharp(pixels, { raw: { width, height, channels: 4 }, limitInputPixels: false })
      .webp(settings)
      .toBuffer();
    // The position stays 0, 0.
    const place = Buffer.alloc(ANMF_HEADER);
    place.writeUIntLE(width - 1, 6, 3);
    place.writeUIntLE(height - 1, 9, 3);
    place.writeUIntLE(/** @type {number} */ (delays[number]), 12, 3);
    place[15] = ANMF_NO_BLEND;
    const picture = webpChunks(still).chunks.filter((chunk) => PICTURE_CHUNKS.has(chunk.type));
    parts.push(riffChunk('ANMF', Buffer.concat([place, ...picture.map((chunk) => riffChunk(chunk.type, chunk.data))])));
  }
  return riffChunk('RIFF', Buffer.concat([Buffer.from('WEBP'), ...parts]));
}

/**
 * Reads a written file back.
 *
 * @param {Buffer} written
 * @param {AnimationModel} model
 * @param {boolean} lossless
 * @returns {Promise<string | null>} The first property of the model that the file does not keep, or null.
 */
async function differenceOf(written, model, lossless) {
  const info = readWebpInfo(written);
  if (info.frames !== model.frames.length || info.delays.length !== model.delays.length) return 'frame count';
  if (info.delays.some((delay, number) => delay !== model.delays[number])) return 'frame delays';
  if (info.loop !== model.loop) return 'loop count';
  if (info.width !== model.width || info.height !== model.height) return 'frame size';
  if (model.alpha && !info.alpha) return 'transparency';
  if (!lossless) return null;
  const data = await decoding(() => sharp(written, { animated: true, limitInputPixels: false }).ensureAlpha().raw().toBuffer());
  const size = model.width * model.height * 4;
  if (data.length !== size * model.frames.length) return 'frame count';
  const same = model.frames.every((pixels, number) => samePixels(pixels, data.subarray(number * size, (number + 1) * size)));
  return same ? null : 'pixels';
}

/**
 * @param {Buffer} expected RGBA pixels.
 * @param {Buffer} actual RGBA pixels of the same size.
 * @returns {boolean} Whether both look the same: the colour of a fully transparent pixel is not seen.
 */
function samePixels(expected, actual) {
  if (expected.equals(actual)) return true;
  for (let at = 0; at < expected.length; at += 4) {
    if (expected[at + 3] !== actual[at + 3]) return false;
    if (expected[at + 3] !== 0 && (expected[at] !== actual[at] || expected[at + 1] !== actual[at + 1] || expected[at + 2] !== actual[at + 2])) {
      return false;
    }
  }
  return true;
}

/**
 * @param {Buffer} pixels RGBA pixels.
 * @returns {boolean} Whether any pixel is not fully opaque.
 */
function isTranslucent(pixels) {
  for (let at = 3; at < pixels.length; at += 4) {
    if (pixels[at] !== 255) return true;
  }
  return false;
}

/**
 * Runs work of sharp and reports its failure as an {@link ImageError}.
 *
 * @template T
 * @param {() => Promise<T>} work
 * @returns {Promise<T>}
 */
async function decoding(work) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ImageError) throw error;
    throw new ImageError(`cannot process the animation: ${error instanceof Error ? error.message : String(error)}`);
  }
}
