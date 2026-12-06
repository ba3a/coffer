/**
 * APNG decoding. libvips reads an APNG as one still frame, so the chunks are
 * read here, each frame is rebuilt as a standalone PNG and decoded by sharp, and
 * the frames are composited by their dispose and blend operations.
 */

import { crc32 } from 'node:zlib';

import sharp from 'sharp';

import { orientPixels } from './decode.js';
import { DEFAULT_MAX_ANIMATION_PIXELS } from './defaults.js';
import { ImageError } from './errors.js';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Chunks, in front of the picture data, that say what the pixel values mean. They are copied to each frame. */
const COLOUR_CHUNKS = new Set(['PLTE', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT']);

const DISPOSE_BACKGROUND = 1;
const DISPOSE_PREVIOUS = 2;
const BLEND_OVER = 1;

/**
 * @typedef {object} PngChunk
 * @property {string} type
 * @property {Buffer} data
 */

/**
 * @param {string} reason
 * @returns {ImageError}
 */
function fail(reason) {
  return new ImageError(`cannot read the APNG: ${reason}`);
}

/**
 * @param {Uint8Array} bytes
 * @returns {Buffer}
 */
function asBuffer(bytes) {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/**
 * Splits a PNG file into chunks and checks the CRC of each.
 *
 * @param {Buffer} file
 * @returns {PngChunk[]}
 * @throws {ImageError} When a chunk is cut off or its CRC is wrong.
 */
function pngChunks(file) {
  /** @type {PngChunk[]} */
  const chunks = [];
  let at = SIGNATURE.length;
  while (at < file.length) {
    if (at + 8 > file.length) throw fail('the file is cut off in a chunk header');
    const length = file.readUInt32BE(at);
    const type = file.toString('latin1', at + 4, at + 8);
    if (at + 12 + length > file.length) throw fail(`the ${type} chunk is cut off`);
    const data = file.subarray(at + 8, at + 8 + length);
    if (crc32(file.subarray(at + 4, at + 8 + length)) !== file.readUInt32BE(at + 8 + length)) {
      throw fail(`the ${type} chunk has a wrong CRC`);
    }
    chunks.push({ type, data });
    at += 12 + length;
    if (type === 'IEND') break;
  }
  return chunks;
}

/**
 * Whether a file is a PNG that holds an animation. Decided by content: an `acTL`
 * chunk anywhere before `IEND`, so that a misplaced one is still reported and
 * `readApng` gives the reason. A file that cannot be read as a chunk sequence
 * is not reported as an APNG here; the PNG path rejects it.
 *
 * @param {Uint8Array} bytes
 * @returns {boolean}
 */
export function isApng(bytes) {
  const file = asBuffer(bytes);
  if (file.length < 8 || !file.subarray(0, 8).equals(SIGNATURE)) return false;
  let at = 8;
  while (at + 8 <= file.length) {
    const length = file.readUInt32BE(at);
    const type = file.toString('latin1', at + 4, at + 8);
    if (type === 'acTL') return true;
    if (type === 'IEND') return false;
    at += 12 + length;
  }
  return false;
}

/**
 * @param {Buffer} chunk Data of a chunk.
 * @param {string} type
 * @param {number} size
 */
function needSize(chunk, type, size) {
  if (chunk.length !== size) throw fail(`the ${type} chunk has ${chunk.length} bytes instead of ${size}`);
}

/**
 * @param {string} type
 * @param {Buffer} data
 * @returns {Buffer}
 */
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/**
 * The Exif orientation of a TIFF block.
 *
 * @param {Buffer} exif
 * @returns {number} 1 to 8; 1 when absent or unreadable.
 */
function exifOrientation(exif) {
  try {
    const order = exif.toString('latin1', 0, 2);
    if (order !== 'II' && order !== 'MM') return 1;
    const little = order === 'II';
    const u16 = (/** @type {number} */ at) => (little ? exif.readUInt16LE(at) : exif.readUInt16BE(at));
    const u32 = (/** @type {number} */ at) => (little ? exif.readUInt32LE(at) : exif.readUInt32BE(at));
    if (u16(2) !== 42) return 1;
    const start = u32(4);
    const count = u16(start);
    for (let entry = 0; entry < count; entry += 1) {
      const at = start + 2 + entry * 12;
      if (u16(at) === 0x0112) {
        const value = u16(at + 8);
        return value >= 1 && value <= 8 ? value : 1;
      }
    }
  } catch {
    // A block too short for its fields has no orientation.
  }
  return 1;
}

/**
 * @typedef {object} ApngFrame
 * @property {number} width
 * @property {number} height
 * @property {number} x
 * @property {number} y
 * @property {number} delayNum
 * @property {number} delayDen
 * @property {number} dispose
 * @property {number} blend
 * @property {Buffer[]} data Compressed picture data of the frame.
 */

/**
 * Composites a decoded frame onto the canvas.
 *
 * @param {Buffer} canvas RGBA, not premultiplied.
 * @param {number} canvasWidth
 * @param {ApngFrame} frame
 * @param {Buffer} pixels RGBA pixels of the frame.
 */
function draw(canvas, canvasWidth, frame, pixels) {
  for (let row = 0; row < frame.height; row += 1) {
    for (let column = 0; column < frame.width; column += 1) {
      const from = (row * frame.width + column) * 4;
      const to = ((frame.y + row) * canvasWidth + frame.x + column) * 4;
      const sourceAlpha = /** @type {number} */ (pixels[from + 3]);
      if (frame.blend !== BLEND_OVER || sourceAlpha === 255) {
        pixels.copy(canvas, to, from, from + 4);
        continue;
      }
      if (sourceAlpha === 0) continue;
      const backAlpha = /** @type {number} */ (canvas[to + 3]);
      // Over operator on straight alpha, scaled to 0..255.
      const back = (backAlpha * (255 - sourceAlpha)) / 255;
      const alpha = sourceAlpha + back;
      for (let channel = 0; channel < 3; channel += 1) {
        const value = (/** @type {number} */ (pixels[from + channel]) * sourceAlpha + /** @type {number} */ (canvas[to + channel]) * back) / alpha;
        canvas[to + channel] = Math.round(value);
      }
      canvas[to + 3] = Math.round(alpha);
    }
  }
}

/**
 * Decodes an APNG file into frames, as a viewer shows them.
 *
 * @param {Uint8Array} bytes The whole file.
 * @returns {Promise<import('./animation.js').AnimationModel>} The frames are upright and as large as the canvas. A file
 *   whose `acTL` chunk says 1 frame gives a model of 1 frame.
 * @throws {ImageError} With the reason, when the file is damaged or uses a feature that is not supported.
 */
export async function readApng(bytes) {
  const file = asBuffer(bytes);
  if (!isApng(file)) throw fail('the file has no acTL chunk');
  const chunks = pngChunks(file);
  if (chunks.at(-1)?.type !== 'IEND') throw fail('the file is cut off: there is no IEND chunk');

  const header = chunks[0];
  if (header?.type !== 'IHDR') throw fail('the first chunk is not IHDR');
  needSize(header.data, 'IHDR', 13);
  const width = header.data.readUInt32BE(0);
  const height = header.data.readUInt32BE(4);
  const depth = /** @type {number} */ (header.data[8]);
  const colourType = /** @type {number} */ (header.data[9]);
  if (width === 0 || height === 0) throw fail('the image size is 0');
  if (depth === 16) throw fail('a bit depth of 16 is not supported');
  // Each frame keeps a full canvas copy, so the size is bounded before any allocation.
  if (width * height > DEFAULT_MAX_ANIMATION_PIXELS) {
    throw fail(`the canvas of ${width}x${height} pixels is over the limit of ${DEFAULT_MAX_ANIMATION_PIXELS} pixels`);
  }

  /** @type {PngChunk[]} */
  const colour = [];
  /** @type {ApngFrame[]} */
  const frames = [];
  /** @type {ApngFrame | null} */
  let current = null;
  /** @type {{ frames: number, plays: number } | null} */
  let control = null;
  let sequence = 0;
  let seenData = false;
  let dataEnded = false;
  let orientation = 1;
  /** @param {Buffer} data @param {string} type */
  const nextSequence = (data, type) => {
    if (data.length < 4) throw fail(`the ${type} chunk is too short`);
    const number = data.readUInt32BE(0);
    if (number !== sequence) throw fail(`the sequence number of a ${type} chunk is ${number}; ${sequence} was expected`);
    sequence += 1;
  };

  for (const { type, data } of chunks.slice(1)) {
    if (seenData && type !== 'IDAT') dataEnded = true;
    switch (type) {
      case 'acTL':
        if (control) throw fail('there is more than one acTL chunk');
        if (seenData) throw fail('the acTL chunk comes after the picture data');
        needSize(data, 'acTL', 8);
        control = { frames: data.readUInt32BE(0), plays: data.readUInt32BE(4) };
        if (control.frames === 0) throw fail('the acTL chunk says there are 0 frames');
        break;
      case 'fcTL': {
        needSize(data, 'fcTL', 26);
        nextSequence(data, type);
        const frame = {
          width: data.readUInt32BE(4),
          height: data.readUInt32BE(8),
          x: data.readUInt32BE(12),
          y: data.readUInt32BE(16),
          delayNum: data.readUInt16BE(20),
          delayDen: data.readUInt16BE(22),
          dispose: /** @type {number} */ (data[24]),
          blend: /** @type {number} */ (data[25]),
          data: /** @type {Buffer[]} */ ([]),
        };
        const number = frames.length + 1;
        if (frame.width === 0 || frame.height === 0) throw fail(`frame ${number} has size 0`);
        if (frame.x + frame.width > width || frame.y + frame.height > height) {
          throw fail(`frame ${number} (${frame.width}x${frame.height} at ${frame.x},${frame.y}) is outside the ${width}x${height} canvas`);
        }
        if (frame.dispose > 2) throw fail(`frame ${number} has the unknown dispose_op ${frame.dispose}`);
        if (frame.blend > 1) throw fail(`frame ${number} has the unknown blend_op ${frame.blend}`);
        if (current && current.data.length === 0) throw fail(`frame ${frames.length} has no picture data`);
        frames.push(frame);
        current = frame;
        break;
      }
      case 'IDAT':
        if (!control) throw fail('the acTL chunk is missing before the picture data');
        if (dataEnded) throw fail('the IDAT chunks are not in one run');
        seenData = true;
        // The default image is a frame only when an fcTL chunk comes before it.
        if (current) current.data.push(data);
        break;
      case 'fdAT':
        if (!current) throw fail('an fdAT chunk comes before any fcTL chunk');
        nextSequence(data, type);
        current.data.push(data.subarray(4));
        break;
      case 'eXIf':
        orientation = exifOrientation(data);
        break;
      default:
        if (COLOUR_CHUNKS.has(type) && !seenData) colour.push({ type, data });
    }
  }

  if (!control) throw fail('the acTL chunk is missing');
  if (frames.length !== control.frames) throw fail(`the acTL chunk says ${control.frames} frames, but ${frames.length} were found`);
  if (frames.some((frame) => frame.data.length === 0)) throw fail('a frame has no picture data');
  if (!seenData) throw fail('the default image has no picture data');
  if (frames.length * width * height > DEFAULT_MAX_ANIMATION_PIXELS) {
    throw fail(`${frames.length} frames of ${width}x${height} pixels are over the limit of ${DEFAULT_MAX_ANIMATION_PIXELS} pixels`);
  }

  const interlace = /** @type {number} */ (header.data[12]);
  const compression = /** @type {number} */ (header.data[10]);
  const filter = /** @type {number} */ (header.data[11]);

  let canvas = Buffer.alloc(width * height * 4);
  const rendered = [];
  const delays = [];
  let exact = 0;
  let given = 0;
  for (const [index, frame] of frames.entries()) {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(frame.width, 0);
    ihdr.writeUInt32BE(frame.height, 4);
    ihdr.set([depth, colourType, compression, filter, interlace], 8);
    const png = Buffer.concat([
      SIGNATURE,
      chunk('IHDR', ihdr),
      ...colour.map(({ type, data }) => chunk(type, data)),
      chunk('IDAT', Buffer.concat(frame.data)),
      chunk('IEND', Buffer.alloc(0)),
    ]);
    /** @type {Buffer} */
    let pixels;
    try {
      const { data, info } = await sharp(png, { limitInputPixels: false })
        .toColourspace('srgb')
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      if (info.width !== frame.width || info.height !== frame.height || info.channels !== 4) {
        throw new Error(`the decoded size is ${info.width}x${info.height}`);
      }
      pixels = data;
    } catch (error) {
      throw fail(`frame ${index + 1} cannot be decoded: ${error instanceof Error ? error.message : String(error)}`);
    }

    // The first frame is disposed to the background even when it asks for the previous state.
    const dispose = index === 0 && frame.dispose === DISPOSE_PREVIOUS ? DISPOSE_BACKGROUND : frame.dispose;
    const before = dispose === DISPOSE_PREVIOUS ? Buffer.from(canvas) : null;
    draw(canvas, width, frame, pixels);
    rendered.push(Buffer.from(canvas));
    if (dispose === DISPOSE_BACKGROUND) {
      for (let row = 0; row < frame.height; row += 1) {
        const start = ((frame.y + row) * width + frame.x) * 4;
        canvas.fill(0, start, start + frame.width * 4);
      }
    } else if (before) {
      canvas = before;
    }

    // A zero denominator means hundredths of a second. The rounding error does not add up over the frames.
    exact += (frame.delayNum * 1000) / (frame.delayDen === 0 ? 100 : frame.delayDen);
    const total = Math.round(exact);
    delays.push(total - given);
    given = total;
  }

  const upright = rendered.map((pixels) => orientPixels(pixels, width, height, 4, orientation));
  const first = /** @type {{ width: number, height: number }} */ (upright[0]);
  const out = upright.map((frame) => frame.data);
  return {
    width: first.width,
    height: first.height,
    frames: out,
    delays,
    loop: control.plays,
    alpha: out.some((pixels) => {
      for (let at = 3; at < pixels.length; at += 4) if (pixels[at] !== 255) return true;
      return false;
    }),
  };
}
