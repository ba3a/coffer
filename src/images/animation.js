/**
 * Animations as frames: reads animated GIF and WebP files and writes animated
 * WebP files that keep every frame, every delay and the loop count.
 */

import sharp from 'sharp';

import { orientPixels } from './decode.js';
import { DEFAULT_WEBP_QUALITY } from './defaults.js';
import { ImageError } from './errors.js';
import { isWebp, riffChunks, webpChunks } from './webp.js';

/** Longest side of a WebP picture, in pixels. */
const WEBP_MAX_SIDE = 16_383;

/** Largest loop count of a WebP file: a 16-bit field. */
const WEBP_MAX_LOOP = 0xffff;

/** Longest frame delay of a WebP file, in milliseconds: a 24-bit field. */
const WEBP_MAX_DELAY = 0xffffff;

/** Longest frame delay that sharp accepts. A longer one is written by {@link assembleWebp}. */
const SHARP_MAX_DELAY = 0xffff;

/** Flags of the `VP8X` chunk. */
const VP8X_ANIMATION = 0x02;
const VP8X_ALPHA = 0x10;

/** Flag of an `ANMF` chunk: the frame replaces the pixels under it instead of blending with them. */
const ANMF_NO_BLEND = 0x02;

/** Bytes of an `ANMF` chunk before the chunks of its picture. */
const ANMF_HEADER = 16;

/** Chunks of a still WebP file that hold its picture. */
const PICTURE_CHUNKS = new Set(['ALPH', 'VP8 ', 'VP8L']);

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
      ((header?.[0] ?? 0) & VP8X_ALPHA) !== 0 ||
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
 * Counts the frames of a GIF by walking its blocks. The decoder reads a file
 * that is cut off without a message and returns fewer or unfinished frames.
 *
 * @param {Buffer} bytes A GIF file.
 * @returns {number}
 * @throws {ImageError} When a block is cut off or unknown.
 */
function countGifFrames(bytes) {
  const cutOff = () => new ImageError('cannot read the image: the GIF file is cut off or damaged');
  /** @param {number} at @returns {number} */
  const byte = (at) => {
    const value = bytes[at];
    if (value === undefined) throw cutOff();
    return value;
  };
  /** @param {number} flags @returns {number} Length of the colour table that the flags announce. */
  const table = (flags) => (flags & 0x80 ? 3 * (2 << (flags & 0x07)) : 0);
  /** @param {number} at @returns {number} The place after a run of data sub-blocks and its end mark. */
  const skipData = (at) => {
    let place = at;
    for (let size = byte(place); size !== 0; size = byte(place)) place += 1 + size;
    return place + 1;
  };

  // Signature, screen size, flags, background and aspect ratio, then the global colour table.
  let at = 13 + table(byte(10));
  let frames = 0;
  // Many files lack the end mark, so the end of the file after a whole block ends the GIF too.
  while (at < bytes.length && bytes[at] !== 0x3b) {
    if (bytes[at] === 0x21) {
      at = skipData(at + 2);
    } else if (bytes[at] === 0x2c) {
      // Position, size and flags, the local colour table, the LZW code size and the data.
      at = skipData(at + 10 + table(byte(at + 9)) + 1);
      frames += 1;
    } else {
      throw cutOff();
    }
  }
  if (at > bytes.length) throw cutOff();
  return frames;
}

/**
 * Decodes an animated GIF or WebP file.
 *
 * @param {Uint8Array} bytes The whole file.
 * @returns {Promise<AnimationModel | null>} Null for a still: a file with one frame.
 * @throws {ImageError} When the file is of another format, is damaged or cannot be decoded.
 */
export async function readAnimation(bytes) {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const webp = isWebp(file) ? readWebpInfo(file) : null;
  if (!webp && !/^GIF8[79]a/.test(file.toString('latin1', 0, 6))) {
    throw new ImageError('cannot read the animation: only GIF and WebP files are read here');
  }
  const count = webp ? webp.frames : countGifFrames(file);
  if (count < 2) return null;

  const image = sharp(file, { animated: true });
  const { metadata, decoded } = await decoding(async () => ({
    metadata: await image.metadata(),
    decoded: await image.clone().toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
  }));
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
  return { width, height, frames, delays: [...delays], loop, alpha: frames.some(isTranslucent) };
}

/**
 * Writes an animated WebP file. sharp writes it first; libwebp merges identical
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
    if ((await differenceOf(written, model, lossless)) === null) return written;
  }
  const assembled = await decoding(() => assembleWebp(model, settings));
  const difference = await differenceOf(assembled, model, lossless);
  if (difference !== null) throw new ImageError(`cannot write the animated WebP: the ${difference} would differ from the original`);
  return assembled;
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
  header[0] = VP8X_ANIMATION | (alpha ? VP8X_ALPHA : 0);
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
 * @param {string} type
 * @param {Buffer} data
 * @returns {Buffer} A RIFF chunk, padded to an even length.
 */
function riffChunk(type, data) {
  const head = Buffer.alloc(8);
  head.write(type, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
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
