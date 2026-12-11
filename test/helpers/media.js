import { deflateSync, crc32 } from 'node:zlib';
import sharp from 'sharp';

/**
 * Media fixtures that are written byte by byte, so that tests control every
 * property of them and need no ffmpeg: GIF, APNG, animated WebP, MP4 and WebM.
 */

/**
 * An animation: frames of one size as RGBA pixels, the delay of each frame in
 * milliseconds and the number of times it plays (0 for ever).
 *
 * @typedef {object} Animation
 * @property {number} width
 * @property {number} height
 * @property {Buffer[]} frames
 * @property {number[]} delays
 * @property {number} plays
 */

const WIDTH = 24;
const HEIGHT = 16;

/** Width of the fully transparent band on the left of every frame. */
const CLEAR_COLUMNS = 6;

/**
 * One frame: transparent on the left, `color` elsewhere, with a white square at
 * `blockX`.
 *
 * @param {readonly number[]} color Red, green and blue.
 * @param {number} blockX
 * @returns {Buffer}
 */
function frameOf(color, blockX) {
  const pixels = Buffer.alloc(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = CLEAR_COLUMNS; x < WIDTH; x += 1) {
      const white = x >= blockX && x < blockX + 4 && y >= 2 && y < 6;
      pixels.set([...(white ? [255, 255, 255] : color), 255], (y * WIDTH + x) * 4);
    }
  }
  return pixels;
}

const RED = [220, 20, 20];
const GREEN = [20, 160, 40];
const BLUE = [30, 50, 200];

/**
 * The animation of the fixtures. The second and third frames are identical, and
 * two delays are 0 and 10 ms: encoders like to merge or lengthen those.
 *
 * @type {Readonly<Animation>}
 */
export const ANIMATION = Object.freeze({
  width: WIDTH,
  height: HEIGHT,
  frames: [frameOf(RED, 8), frameOf(GREEN, 12), frameOf(GREEN, 12), frameOf(BLUE, 16), frameOf(RED, 18)],
  delays: [100, 0, 10, 40, 250],
  plays: 3,
});

/**
 * @param {number} value
 * @returns {Buffer}
 */
function le16(value) {
  const bytes = Buffer.alloc(2);
  bytes.writeUInt16LE(value);
  return bytes;
}

/**
 * @param {number} value
 * @returns {Buffer}
 */
function le24(value) {
  const bytes = Buffer.alloc(3);
  bytes.writeUIntLE(value, 0, 3);
  return bytes;
}

/**
 * @param {number} value
 * @returns {Buffer}
 */
function le32(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
}

/**
 * @param {number} value
 * @returns {Buffer}
 */
function be16(value) {
  const bytes = Buffer.alloc(2);
  bytes.writeUInt16BE(value);
  return bytes;
}

/**
 * @param {number} value
 * @returns {Buffer}
 */
function be32(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
}

// ---------------------------------------------------------------------------
// GIF

/** The code that empties the LZW table of an 8-bit GIF, and the one that ends the data. */
const LZW_CLEAR = 256;
const LZW_END = 257;

/**
 * The image data of a GIF frame. Every pixel is written as a literal 9-bit code,
 * and the table is emptied before it would grow to 10-bit codes.
 *
 * @param {readonly number[]} indices
 * @returns {Buffer}
 */
function lzwLiterals(indices) {
  /** @type {number[]} */
  const codes = [];
  indices.forEach((index, at) => {
    if (at % 254 === 0) codes.push(LZW_CLEAR);
    codes.push(index);
  });
  codes.push(LZW_END);
  /** @type {number[]} */
  const bytes = [];
  let bits = 0;
  let count = 0;
  for (const code of codes) {
    bits |= code << count;
    count += 9;
    while (count >= 8) {
      bytes.push(bits & 0xff);
      bits >>= 8;
      count -= 8;
    }
  }
  if (count > 0) bytes.push(bits & 0xff);
  /** @type {Buffer[]} */
  const blocks = [Buffer.from([8])];
  for (let at = 0; at < bytes.length; at += 255) {
    const block = bytes.slice(at, at + 255);
    blocks.push(Buffer.from([block.length, ...block]));
  }
  blocks.push(Buffer.from([0]));
  return Buffer.concat(blocks);
}

/**
 * Writes a GIF. Delays are whole hundredths of a second, pixels are opaque or
 * fully transparent, and all frames together use at most 255 colours.
 *
 * @param {Readonly<Animation>} animation
 * @returns {Buffer}
 */
export function gifBytes({ width, height, frames, delays, plays }) {
  // Entry 0 of the palette is the transparent colour.
  const palette = [0];
  const indexed = frames.map((pixels) => {
    /** @type {number[]} */
    const indices = [];
    for (let at = 0; at < pixels.length; at += 4) {
      if (pixels[at + 3] === 0) {
        indices.push(0);
        continue;
      }
      if (pixels[at + 3] !== 255) throw new RangeError('a GIF pixel is opaque or fully transparent');
      const color = pixels.readUIntBE(at, 3);
      let index = palette.indexOf(color, 1);
      if (index < 0) index = palette.push(color) - 1;
      indices.push(index);
    }
    return indices;
  });
  if (palette.length > 256) throw new RangeError('too many colours for a GIF');
  const table = Buffer.alloc(256 * 3);
  palette.forEach((color, index) => table.writeUIntBE(color, index * 3, 3));

  /** @type {Buffer[]} */
  const parts = [Buffer.from('GIF89a'), le16(width), le16(height), Buffer.from([0xf7, 0, 0]), table];
  // The extension counts repetitions after the first play; without it a GIF plays once.
  if (plays !== 1) {
    parts.push(Buffer.from([0x21, 0xff, 11]), Buffer.from('NETSCAPE2.0'), Buffer.from([3, 1]), le16(plays === 0 ? 0 : plays - 1), Buffer.from([0]));
  }
  indexed.forEach((indices, number) => {
    const delay = /** @type {number} */ (delays[number]);
    if (delay % 10 !== 0) throw new RangeError('a GIF delay is a multiple of 10 ms');
    // Disposal 2 (restore the background) with the transparent colour in entry 0.
    parts.push(Buffer.from([0x21, 0xf9, 4, 0x09]), le16(delay / 10), Buffer.from([0, 0]));
    parts.push(Buffer.from([0x2c]), le16(0), le16(0), le16(width), le16(height), Buffer.from([0]), lzwLiterals(indices));
  });
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

// ---------------------------------------------------------------------------
// PNG and APNG

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * @param {string} type
 * @param {Buffer} data
 * @returns {Buffer}
 */
function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  return Buffer.concat([be32(data.length), body, be32(crc32(body))]);
}

/**
 * The compressed image data of RGBA pixels, every row without a filter.
 *
 * @param {Buffer} pixels
 * @param {number} width
 * @returns {Buffer}
 */
function pngData(pixels, width) {
  /** @type {Buffer[]} */
  const rows = [];
  for (let at = 0; at < pixels.length; at += width * 4) rows.push(Buffer.from([0]), pixels.subarray(at, at + width * 4));
  return deflateSync(Buffer.concat(rows));
}

/**
 * Writes an 8-bit RGBA APNG whose frames cover the whole picture, each
 * replacing the one before it. The first frame is also the default image.
 *
 * @param {Readonly<Animation>} animation
 * @returns {Buffer}
 */
export function apngBytes({ width, height, frames, delays, plays }) {
  const header = Buffer.concat([be32(width), be32(height), Buffer.from([8, 6, 0, 0, 0])]);
  /** @type {Buffer[]} */
  const parts = [PNG_SIGNATURE, pngChunk('IHDR', header), pngChunk('acTL', Buffer.concat([be32(frames.length), be32(plays)]))];
  let sequence = 0;
  frames.forEach((pixels, number) => {
    const control = Buffer.concat([
      be32(sequence++),
      be32(width),
      be32(height),
      be32(0),
      be32(0),
      be16(/** @type {number} */ (delays[number])),
      be16(1000),
      // dispose_op none, blend_op source.
      Buffer.from([0, 0]),
    ]);
    parts.push(pngChunk('fcTL', control));
    const data = pngData(pixels, width);
    parts.push(number === 0 ? pngChunk('IDAT', data) : pngChunk('fdAT', Buffer.concat([be32(sequence++), data])));
  });
  parts.push(pngChunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

/**
 * An APNG of one frame whose default image is not that frame: the default image
 * shows the second frame of the animation, the only frame the first.
 *
 * @param {Readonly<Animation>} animation
 * @returns {Buffer}
 */
export function apngWithSkippedDefault({ width, height, frames, delays, plays }) {
  const header = Buffer.concat([be32(width), be32(height), Buffer.from([8, 6, 0, 0, 0])]);
  const control = Buffer.concat([be32(0), be32(width), be32(height), be32(0), be32(0), be16(/** @type {number} */ (delays[0])), be16(1000), Buffer.from([0, 0])]);
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', header),
    pngChunk('acTL', Buffer.concat([be32(1), be32(plays)])),
    pngChunk('IDAT', pngData(/** @type {Buffer} */ (frames[1]), width)),
    pngChunk('fcTL', control),
    pngChunk('fdAT', Buffer.concat([be32(1), pngData(/** @type {Buffer} */ (frames[0]), width)])),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * A copy of a PNG or APNG with chunks of metadata added after the header.
 *
 * @param {Buffer} bytes
 * @param {object} chunks
 * @param {Buffer} [chunks.exif] Exif data from its TIFF header on, in an `eXIf` chunk.
 * @param {boolean} [chunks.text] Whether to add `tEXt`, `zTXt`, `iTXt` and `tIME` chunks.
 * @param {Buffer} [chunks.xmp] XMP in an `iTXt` chunk.
 * @param {Buffer} [chunks.unknown] The content of a private chunk.
 * @returns {Buffer}
 */
export function apngWithChunks(bytes, { exif, text = false, xmp, unknown }) {
  const [header, ...rest] = pngChunks(bytes);
  const extra = [
    ...(exif ? [pngChunk('eXIf', exif)] : []),
    ...(text
      ? [
          pngChunk('tEXt', Buffer.from('Comment\0secret place', 'latin1')),
          pngChunk('zTXt', Buffer.concat([Buffer.from('Note\0\0', 'latin1'), deflateSync(Buffer.from('secret place'))])),
          pngChunk('iTXt', Buffer.from('Title\0\0\0\0\0secret place', 'latin1')),
          pngChunk('tIME', Buffer.from([0x07, 0xea, 1, 2, 3, 4, 5])),
        ]
      : []),
    ...(xmp ? [pngChunk('iTXt', Buffer.concat([Buffer.from('XML:com.adobe.xmp\0\0\0\0\0', 'latin1'), xmp]))] : []),
    ...(unknown ? [pngChunk('prVt', unknown)] : []),
  ];
  const chunk = (/** @type {{ type: string, data: Buffer }} */ { type, data }) => pngChunk(type, data);
  return Buffer.concat([PNG_SIGNATURE, chunk(/** @type {{ type: string, data: Buffer }} */ (header)), ...extra, ...rest.map(chunk)]);
}

/**
 * Writes a still 8-bit RGBA PNG.
 *
 * @param {Buffer} pixels
 * @param {number} width
 * @param {number} height
 * @returns {Buffer}
 */
export function pngBytes(pixels, width, height) {
  const header = Buffer.concat([be32(width), be32(height), Buffer.from([8, 6, 0, 0, 0])]);
  return Buffer.concat([PNG_SIGNATURE, pngChunk('IHDR', header), pngChunk('IDAT', pngData(pixels, width)), pngChunk('IEND', Buffer.alloc(0))]);
}

/**
 * The chunks of a PNG, with each CRC verified.
 *
 * @param {Buffer} bytes
 * @returns {{ type: string, data: Buffer }[]}
 */
export function pngChunks(bytes) {
  if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('not a PNG');
  /** @type {{ type: string, data: Buffer }[]} */
  const chunks = [];
  for (let at = 8; at < bytes.length; ) {
    const length = bytes.readUInt32BE(at);
    const body = bytes.subarray(at + 4, at + 8 + length);
    if (crc32(body) !== bytes.readUInt32BE(at + 8 + length)) throw new Error('wrong CRC in a PNG chunk');
    chunks.push({ type: body.toString('latin1', 0, 4), data: body.subarray(4) });
    at += 12 + length;
  }
  return chunks;
}

// ---------------------------------------------------------------------------
// WebP

/**
 * @param {string} type
 * @param {Buffer} data
 * @returns {Buffer}
 */
function riffChunk(type, data) {
  return Buffer.concat([Buffer.from(type, 'latin1'), le32(data.length), data, Buffer.alloc(data.length % 2)]);
}

/**
 * @param {Buffer} bytes
 * @returns {{ type: string, data: Buffer }[]}
 */
function riffChunks(bytes) {
  /** @type {{ type: string, data: Buffer }[]} */
  const chunks = [];
  for (let at = 0; at + 8 <= bytes.length; ) {
    const length = bytes.readUInt32LE(at + 4);
    if (at + 8 + length > bytes.length) throw new Error('a WebP chunk is cut off');
    chunks.push({ type: bytes.toString('latin1', at, at + 4), data: bytes.subarray(at + 8, at + 8 + length) });
    at += 8 + length + (length % 2);
  }
  return chunks;
}

/**
 * The Exif data of a picture that only states an orientation: a TIFF header and
 * one directory with one entry.
 *
 * @param {number} orientation
 * @returns {Buffer}
 */
function orientationExif(orientation) {
  return Buffer.concat([Buffer.from('II'), le16(42), le32(8), le16(1), le16(0x0112), le16(3), le32(1), le32(orientation), le32(0)]);
}

/**
 * Writes a lossless animated WebP. The container is assembled here from still
 * frames, because libwebp's own animation encoder merges identical frames and
 * lengthens very short delays.
 *
 * @param {Readonly<Animation>} animation
 * @param {{ orientation?: number }} [options] An Exif orientation for the file to state.
 * @returns {Promise<Buffer>}
 */
export async function animatedWebpBytes({ width, height, frames, delays, plays }, { orientation } = {}) {
  const flags = orientation === undefined ? 0x12 : 0x1a;
  const header = Buffer.concat([Buffer.from([flags, 0, 0, 0]), le24(width - 1), le24(height - 1)]);
  /** @type {Buffer[]} */
  const parts = [riffChunk('VP8X', header), riffChunk('ANIM', Buffer.concat([le32(0), le16(plays)]))];
  for (const [number, pixels] of frames.entries()) {
    const still = await sharp(pixels, { raw: { width, height, channels: 4 } }).webp({ lossless: true }).toBuffer();
    const image = riffChunks(still.subarray(12))
      .filter((chunk) => chunk.type === 'ALPH' || chunk.type === 'VP8 ' || chunk.type === 'VP8L')
      .map((chunk) => riffChunk(chunk.type, chunk.data));
    // At the top left, the size of the canvas, replacing what was there (no blending).
    const frame = [le24(0), le24(0), le24(width - 1), le24(height - 1), le24(/** @type {number} */ (delays[number])), Buffer.from([0x02])];
    parts.push(riffChunk('ANMF', Buffer.concat([...frame, ...image])));
  }
  if (orientation !== undefined) parts.push(riffChunk('EXIF', orientationExif(orientation)));
  const body = Buffer.concat([Buffer.from('WEBP'), ...parts]);
  return Buffer.concat([Buffer.from('RIFF'), le32(body.length), body]);
}

/**
 * A copy of a WebP file with more in its container, for tests of what a rewrite
 * removes. The header chunk must be there already.
 *
 * @param {Buffer} bytes
 * @param {object} chunks
 * @param {Buffer} [chunks.profile] Content of an `ICCP` chunk.
 * @param {Buffer} [chunks.exif] Content of an `EXIF` chunk.
 * @param {Buffer} [chunks.xmp] Content of an `XMP ` chunk.
 * @param {Buffer} [chunks.unknown] Content of a chunk of an unknown type.
 * @param {Buffer} [chunks.inFrames] Content of an unknown chunk at the end of every frame.
 * @returns {Buffer}
 */
export function webpWithChunks(bytes, { profile, exif, xmp, unknown, inFrames }) {
  const [header, ...rest] = riffChunks(bytes.subarray(12));
  if (header?.type !== 'VP8X') throw new Error('the file has no header chunk');
  const flags = Buffer.from(header.data);
  flags[0] = (flags[0] ?? 0) | (profile ? 0x20 : 0) | (exif ? 0x08 : 0) | (xmp ? 0x04 : 0);
  /** @type {Buffer[]} */
  const parts = [riffChunk('VP8X', flags)];
  if (profile) parts.push(riffChunk('ICCP', profile));
  for (const { type, data } of rest) {
    parts.push(riffChunk(type, type === 'ANMF' && inFrames ? Buffer.concat([data, riffChunk('JUNK', inFrames)]) : data));
  }
  if (exif) parts.push(riffChunk('EXIF', exif));
  if (xmp) parts.push(riffChunk('XMP ', xmp));
  if (unknown) parts.push(riffChunk('ABCD', unknown));
  const body = Buffer.concat([Buffer.from('WEBP'), ...parts]);
  return Buffer.concat([Buffer.from('RIFF'), le32(body.length), body]);
}

/**
 * What a WebP file says about itself, read from the container and not through a
 * decoder, which could hide a merged frame.
 *
 * @param {Buffer} bytes
 * @returns {{ width: number | null, height: number | null, frames: number, delays: number[], plays: number | null }} A still has one frame, no delays and no loop count; its size is null unless the file states a canvas.
 */
export function readWebpContainer(bytes) {
  if (bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WEBP') throw new Error('not a WebP file');
  const chunks = riffChunks(bytes.subarray(12));
  const canvas = chunks.find((chunk) => chunk.type === 'VP8X')?.data;
  const loop = chunks.find((chunk) => chunk.type === 'ANIM')?.data;
  const delays = chunks.filter((chunk) => chunk.type === 'ANMF').map((chunk) => chunk.data.readUIntLE(12, 3));
  return {
    width: canvas ? canvas.readUIntLE(4, 3) + 1 : null,
    height: canvas ? canvas.readUIntLE(7, 3) + 1 : null,
    frames: delays.length === 0 ? 1 : delays.length,
    delays,
    plays: loop ? loop.readUInt16LE(4) : null,
  };
}

// ---------------------------------------------------------------------------
// MP4

/**
 * @param {string} type
 * @param {...Buffer} content
 * @returns {Buffer}
 */
function box(type, ...content) {
  const data = Buffer.concat(content);
  return Buffer.concat([be32(data.length + 8), Buffer.from(type, 'latin1'), data]);
}

/**
 * A box that starts with a version and flags.
 *
 * @param {string} type
 * @param {number} flags
 * @param {...Buffer} content
 * @returns {Buffer}
 */
function fullBox(type, flags, ...content) {
  return box(type, be32(flags), ...content);
}

/** The matrix of a picture that is not turned. */
const MATRIX = Buffer.concat([0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].map(be32));

/**
 * Writes a small MP4 file with one video track of one sample: a real box tree
 * whose offsets and sizes agree. The sample is `label` and bytes that are not
 * valid UTF-8, not decodable video.
 *
 * @param {string} label Makes the file differ from other fixtures.
 * @param {{ location?: string }} [options] `location`: an ISO 6709 position, written as a `moov/udta/©xyz` box, as phones do.
 * @returns {Buffer}
 */
export function mp4Bytes(label, { location } = {}) {
  const sample = Buffer.concat([Buffer.from([0xff, 0xfe, 0x80, 0x00]), Buffer.from(label)]);
  const ftyp = box('ftyp', Buffer.from('isom'), be32(0x200), Buffer.from('isomiso2mp41'));
  /** @param {number} offset Place of the sample in the file. */
  const movie = (offset) => {
    const visual = Buffer.alloc(78);
    visual.writeUInt16BE(1, 6); // data reference index
    visual.writeUInt16BE(WIDTH, 24);
    visual.writeUInt16BE(HEIGHT, 26);
    visual.writeUInt32BE(0x480000, 28);
    visual.writeUInt32BE(0x480000, 32);
    visual.writeUInt16BE(1, 40); // frames per sample
    visual.writeUInt16BE(24, 74); // depth
    visual.writeInt16BE(-1, 76);
    const table = box(
      'stbl',
      fullBox('stsd', 0, be32(1), box('mp4v', visual)),
      fullBox('stts', 0, be32(1), be32(1), be32(1000)),
      fullBox('stsc', 0, be32(1), be32(1), be32(1), be32(1)),
      fullBox('stsz', 0, be32(0), be32(1), be32(sample.length)),
      fullBox('stco', 0, be32(1), be32(offset)),
    );
    const media = box(
      'mdia',
      fullBox('mdhd', 0, be32(0), be32(0), be32(1000), be32(1000), be16(0x55c4), be16(0)),
      fullBox('hdlr', 0, be32(0), Buffer.from('vide'), Buffer.alloc(12), Buffer.from('video\0')),
      box('minf', fullBox('vmhd', 1, Buffer.alloc(8)), box('dinf', fullBox('dref', 0, be32(1), fullBox('url ', 1))), table),
    );
    const track = box(
      'trak',
      fullBox('tkhd', 3, be32(0), be32(0), be32(1), be32(0), be32(1000), Buffer.alloc(16), MATRIX, be32(WIDTH * 0x10000), be32(HEIGHT * 0x10000)),
      media,
    );
    const head = fullBox('mvhd', 0, be32(0), be32(0), be32(1000), be32(1000), be32(0x10000), be16(0x100), Buffer.alloc(10), MATRIX, Buffer.alloc(24), be32(2));
    if (location === undefined) return box('moov', head, track);
    const text = Buffer.from(location, 'latin1');
    return box('moov', head, track, box('udta', box('©xyz', be16(text.length), be16(0x15c7), text)));
  };
  // The size of the movie box does not depend on the offset it holds.
  const offset = ftyp.length + movie(0).length + 8;
  return Buffer.concat([ftyp, movie(offset), box('mdat', sample)]);
}

/** MP4 boxes whose content is boxes. */
const BOX_PARENTS = new Set(['moov', 'trak', 'mdia', 'minf', 'dinf', 'stbl']);

/**
 * The box tree of an MP4 file, as paths such as `moov/trak/mdia`. Throws when
 * sizes do not add up.
 *
 * @param {Buffer} bytes
 * @param {string} [prefix]
 * @returns {{ path: string, data: Buffer }[]}
 */
export function mp4Boxes(bytes, prefix = '') {
  /** @type {{ path: string, data: Buffer }[]} */
  const found = [];
  for (let at = 0; at < bytes.length; ) {
    const size = at + 8 <= bytes.length ? bytes.readUInt32BE(at) : 0;
    if (size < 8 || at + size > bytes.length) throw new Error(`a box in "${prefix}" has a wrong size`);
    const type = bytes.toString('latin1', at + 4, at + 8);
    const data = bytes.subarray(at + 8, at + size);
    found.push({ path: `${prefix}${type}`, data });
    if (BOX_PARENTS.has(type)) found.push(...mp4Boxes(data, `${prefix}${type}/`));
    at += size;
  }
  return found;
}

// ---------------------------------------------------------------------------
// WebM

/**
 * An EBML element. The id includes its marker bits; the size is written in
 * eight bytes, which every reader accepts.
 *
 * @param {number} id
 * @param {...Buffer} content
 * @returns {Buffer}
 */
function element(id, ...content) {
  const data = Buffer.concat(content);
  const hex = id.toString(16);
  const size = Buffer.alloc(8);
  size.writeBigUInt64BE(BigInt(data.length) | (1n << 56n));
  return Buffer.concat([Buffer.from(hex.length % 2 ? `0${hex}` : hex, 'hex'), size, data]);
}

/**
 * @param {number} id
 * @param {number} value
 * @returns {Buffer} An element that holds an unsigned integer.
 */
function uintElement(id, value) {
  const hex = value.toString(16);
  return element(id, Buffer.from(hex.length % 2 ? `0${hex}` : hex, 'hex'));
}

/**
 * Writes a small WebM file with one video track and one cluster of one block: a
 * real element tree. The block holds `label` and bytes that are not valid
 * UTF-8, not decodable video.
 *
 * @param {string} label Makes the file differ from other fixtures.
 * @param {{ location?: string }} [options] `location`: an ISO 6709 position, written as a `LOCATION` tag of the segment.
 * @returns {Buffer}
 */
export function webmBytes(label, { location } = {}) {
  const duration = Buffer.alloc(8);
  duration.writeDoubleBE(1000);
  const header = element(
    0x1a45dfa3,
    uintElement(0x4286, 1),
    uintElement(0x42f7, 1),
    uintElement(0x42f2, 4),
    uintElement(0x42f3, 8),
    element(0x4282, Buffer.from('webm')),
    uintElement(0x4287, 4),
    uintElement(0x4285, 2),
  );
  const info = element(
    0x1549a966,
    uintElement(0x2ad7b1, 1_000_000),
    element(0x4489, duration),
    element(0x4d80, Buffer.from('fixture')),
    element(0x5741, Buffer.from('fixture')),
  );
  const track = element(
    0xae,
    uintElement(0xd7, 1),
    uintElement(0x73c5, 1),
    uintElement(0x83, 1),
    element(0x86, Buffer.from('V_VP9')),
    element(0xe0, uintElement(0xb0, WIDTH), uintElement(0xba, HEIGHT)),
  );
  // Track 1, timestamp 0, a key frame.
  const block = element(0xa3, Buffer.from([0x81, 0, 0, 0x80, 0xff, 0xfe]), Buffer.from(label));
  const cluster = element(0x1f43b675, uintElement(0xe7, 0), block);
  const tags =
    location === undefined
      ? []
      : [element(0x1254c367, element(0x7373, element(0x63c0), element(0x67c8, element(0x45a3, Buffer.from('LOCATION')), element(0x4487, Buffer.from(location)))))];
  return Buffer.concat([header, element(0x18538067, info, element(0x1654ae6b, track), ...tags, cluster)]);
}

/** EBML elements whose content is elements. */
const EBML_PARENTS = new Set(['1a45dfa3', '18538067', '1549a966', '1654ae6b', 'ae', 'e0', '1f43b675']);

/**
 * The length of a variable-size integer, from its first byte.
 *
 * @param {number | undefined} first
 * @returns {number}
 */
function vintLength(first) {
  if (!first) throw new Error('not an EBML integer');
  return Math.clz32(first) - 23;
}

/**
 * The element tree of a WebM file, as paths of hexadecimal ids such as
 * `18538067/1549a966`. Throws when sizes do not add up.
 *
 * @param {Buffer} bytes
 * @param {string} [prefix]
 * @returns {{ path: string, data: Buffer }[]}
 */
export function ebmlElements(bytes, prefix = '') {
  /** @type {{ path: string, data: Buffer }[]} */
  const found = [];
  for (let at = 0; at < bytes.length; ) {
    const idLength = vintLength(bytes[at]);
    const id = bytes.toString('hex', at, at + idLength);
    at += idLength;
    const sizeLength = vintLength(bytes[at]);
    if (at + sizeLength > bytes.length) throw new Error(`an element in "${prefix}" is cut off`);
    let size = (bytes[at] ?? 0) & (0xff >> sizeLength);
    for (let index = 1; index < sizeLength; index += 1) size = size * 256 + (bytes[at + index] ?? 0);
    at += sizeLength;
    if (at + size > bytes.length) throw new Error(`an element in "${prefix}" has a wrong size`);
    const data = bytes.subarray(at, at + size);
    found.push({ path: `${prefix}${id}`, data });
    if (EBML_PARENTS.has(id)) found.push(...ebmlElements(data, `${prefix}${id}/`));
    at += size;
  }
  return found;
}

/**
 * @param {number} id
 * @param {Buffer} data
 * @returns {Buffer} The element with an 8-byte size.
 */
function sizedElement(id, data) {
  const hex = id.toString(16);
  const size = Buffer.alloc(8);
  size.writeBigUInt64BE(BigInt(data.length));
  size[0] = 0x01;
  return Buffer.concat([Buffer.from(hex.length % 2 ? `0${hex}` : hex, 'hex'), size, data]);
}

/**
 * @param {number} id
 * @param {number} value
 * @param {number} [bytes]
 * @returns {Buffer}
 */
function uintOfSize(id, value, bytes = 4) {
  const data = Buffer.alloc(bytes);
  data.writeUIntBE(value, 0, Math.min(bytes, 6));
  return sizedElement(id, data);
}

/**
 * A WebM file as ffmpeg writes it: an 8-byte track UID and one block per frame.
 *
 * @param {{ width: number, height: number, delays: number[], codec?: string }} video
 * @returns {Buffer}
 */
export function vp9WebmBytes({ width, height, delays, codec = 'V_VP9' }) {
  const duration = Buffer.alloc(8);
  duration.writeDoubleBE(delays.reduce((sum, delay) => sum + delay, 0));
  /** @type {Buffer[]} */
  const blocks = [];
  let time = 0;
  for (const delay of delays) {
    const header = Buffer.from([0x81, 0, 0, 0x80]);
    header.writeInt16BE(time, 1);
    blocks.push(sizedElement(0xa3, Buffer.concat([header, Buffer.from('frame')])));
    time += delay;
  }
  return Buffer.concat([
    sizedElement(0x1a45dfa3, sizedElement(0x4282, Buffer.from('webm'))),
    sizedElement(
      0x18538067,
      Buffer.concat([
        sizedElement(0x1549a966, Buffer.concat([uintOfSize(0x2ad7b1, 1_000_000), sizedElement(0x4489, duration)])),
        sizedElement(
          0x1654ae6b,
          sizedElement(
            0xae,
            Buffer.concat([
              uintOfSize(0xd7, 1, 1),
              sizedElement(0x73c5, Buffer.from('f0e1d2c3b4a59687', 'hex')),
              uintOfSize(0x83, 1, 1),
              sizedElement(0x86, Buffer.from(codec)),
              sizedElement(0xe0, Buffer.concat([uintOfSize(0xb0, width, 2), uintOfSize(0xba, height, 2)])),
            ]),
          ),
        ),
        sizedElement(0x1f43b675, Buffer.concat([uintOfSize(0xe7, 0, 1), ...blocks])),
      ]),
    ),
  ]);
}
