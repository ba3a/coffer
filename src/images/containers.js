/**
 * Rewrites the metadata of a GIF or WebP file block by block, so that an
 * animation can be published without being encoded again: the picture data is
 * copied untouched, everything else is left behind.
 */

import { crc32 } from 'node:zlib';

import { ImageError } from './errors.js';
import { ANMF_HEADER, PICTURE_CHUNKS, VP8X, isWebp, riffChunk, riffChunks, webpChunks } from './webp.js';

/** Introducers and extension labels of GIF blocks. */
const GIF_EXTENSION = 0x21;
const GIF_IMAGE = 0x2c;
const GIF_END = 0x3b;
const GIF_PLAIN_TEXT = 0x01;
const GIF_CONTROL = 0xf9;
const GIF_APPLICATION = 0xff;

/** Application blocks of a GIF that are kept: the two that carry the loop count, and the colour profile. */
const GIF_KEPT_APPLICATIONS = new Set(['NETSCAPE2.0', 'ANIMEXTS1.0', 'ICCRGBG1012']);

/** What libvips and others put in front of the TIFF header in an `eXIf` chunk, though the PNG specification does not. */
const EXIF_PREFIX = 'Exif' + String.fromCharCode(0, 0);

/** The first bytes of every PNG file. */
export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Chunks of a PNG or APNG file that are kept: the header, the palette, what says what the pixel values mean, how the
 * picture is shown and the picture itself. Text, time, Exif and every unknown chunk are left behind.
 */
const PNG_KEPT_CHUNKS = new Set([
  'IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'cICP', 'bKGD', 'pHYs', 'acTL', 'fcTL', 'fdAT',
]);

/** Chunks of a WebP file, outside its frames, that are kept. */
const WEBP_KEPT_CHUNKS = new Set(['VP8X', 'ICCP', 'ANIM', 'ANMF', ...PICTURE_CHUNKS]);

/**
 * One block of a GIF, with all its bytes.
 *
 * @typedef {{ kind: 'image', data: Buffer } | { kind: 'extension', label: number, data: Buffer }} GifBlock
 */

/**
 * Splits a GIF into its blocks.
 *
 * @param {Buffer} bytes A GIF file.
 * @returns {{ head: Buffer, blocks: GifBlock[] }} The signature, screen descriptor and global colour table, then the blocks up to the end mark.
 * @throws {ImageError} When the file is not a GIF, or a block is cut off or unknown.
 */
export function gifBlocks(bytes) {
  if (!/^GIF8[79]a/.test(bytes.toString('latin1', 0, 6))) throw new ImageError('cannot read the image: not a GIF file');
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
  const start = 13 + table(byte(10));
  if (start > bytes.length) throw cutOff();
  /** @type {GifBlock[]} */
  const blocks = [];
  let at = start;
  // Many files lack the end mark, so the end of the file after a whole block ends the GIF too.
  while (at < bytes.length && bytes[at] !== GIF_END) {
    let end;
    if (bytes[at] === GIF_EXTENSION) {
      const label = byte(at + 1);
      end = skipData(at + 2);
      blocks.push({ kind: 'extension', label, data: bytes.subarray(at, end) });
    } else if (bytes[at] === GIF_IMAGE) {
      // Position, size and flags, the local colour table, the LZW code size and the data.
      end = skipData(at + 10 + table(byte(at + 9)) + 1);
      blocks.push({ kind: 'image', data: bytes.subarray(at, end) });
    } else {
      throw cutOff();
    }
    at = end;
  }
  return { head: bytes.subarray(0, start), blocks };
}

/**
 * @param {GifBlock} block
 * @returns {boolean} Whether the block belongs to the picture or to how it is played.
 * @throws {ImageError} For a plain text block: it is drawn by some decoders and holds free text, so it can neither be kept nor be dropped without a word.
 */
function keepsGifBlock(block) {
  if (block.kind === 'image') return true;
  if (block.label === GIF_PLAIN_TEXT) throw new ImageError('cannot publish the GIF: it holds a plain text block, which is not supported; save the file again without it');
  if (block.label === GIF_CONTROL) return true;
  // The name of an application is the first data block, of 11 bytes.
  return block.label === GIF_APPLICATION && block.data[2] === 11 && GIF_KEPT_APPLICATIONS.has(block.data.toString('latin1', 3, 14));
}

/**
 * A copy of a GIF without comments, XMP, EXIF and any other block that is not
 * part of the picture, its loop count or its colour profile. A GIF gets no
 * metadata in return: it has no place for a position or camera fields.
 *
 * @param {Uint8Array} bytes A GIF file.
 * @returns {Buffer}
 * @throws {ImageError} When the file is not a GIF, is damaged or holds a plain text block.
 */
export function rewriteGif(bytes) {
  const { head, blocks } = gifBlocks(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  return Buffer.concat([head, ...blocks.filter(keepsGifBlock).map((block) => block.data), Buffer.from([GIF_END])]);
}

/**
 * @param {Buffer} data Content of an `ANMF` chunk.
 * @returns {Buffer} The same content without chunks that are not part of the picture of the frame.
 */
function cleanFrame(data) {
  const { chunks, complete } = riffChunks(data.subarray(ANMF_HEADER));
  if (!complete) throw new ImageError('cannot read the image: a frame of the WebP file is cut off');
  return Buffer.concat([
    data.subarray(0, ANMF_HEADER),
    ...chunks.filter((chunk) => PICTURE_CHUNKS.has(chunk.type)).map((chunk) => riffChunk(chunk.type, chunk.data)),
  ]);
}

/**
 * A copy of a WebP file without EXIF, XMP and unknown chunks, with the Exif
 * data given instead. The pictures and the colour profile are not changed.
 *
 * @param {Uint8Array} bytes A WebP file.
 * @param {Buffer | null} [exif] Exif data to add, from its TIFF header on.
 * @returns {Buffer}
 * @throws {ImageError} When the file is not a WebP file or is damaged.
 */
export function rewriteWebp(bytes, exif = null) {
  if (!isWebp(bytes)) throw new ImageError('cannot read the image: not a WebP file');
  const { chunks, complete } = webpChunks(bytes);
  if (!complete) throw new ImageError('cannot read the image: the WebP file is cut off');
  const kept = chunks.filter((chunk) => WEBP_KEPT_CHUNKS.has(chunk.type));
  const header = kept.find((chunk) => chunk.type === 'VP8X')?.data;
  // The header chunk declares the Exif data; every animated file has one.
  if (!header && exif !== null) throw new ImageError('cannot add Exif data to a WebP file without a header chunk');
  const parts = kept
    .filter((chunk) => chunk.type !== 'VP8X')
    .map((chunk) => riffChunk(chunk.type, chunk.type === 'ANMF' ? cleanFrame(chunk.data) : chunk.data));
  if (header) {
    const flags = Buffer.from(header);
    flags[0] = ((flags[0] ?? 0) & ~(VP8X.exif | VP8X.xmp)) | (exif === null ? 0 : VP8X.exif);
    parts.unshift(riffChunk('VP8X', flags));
  }
  if (exif !== null) parts.push(riffChunk('EXIF', exif));
  return riffChunk('RIFF', Buffer.concat([Buffer.from('WEBP'), ...parts]));
}

/**
 * One chunk of a PNG file.
 *
 * @typedef {object} PngChunk
 * @property {string} type Four characters, such as `IDAT`.
 * @property {Buffer} data The content.
 */

/**
 * @param {string} type
 * @param {Buffer} data
 * @returns {Buffer} A PNG chunk with its length and CRC.
 */
export function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/**
 * Splits a PNG file into chunks and checks the CRC of each.
 *
 * @param {Uint8Array} bytes A PNG or APNG file.
 * @returns {PngChunk[]} The chunks up to and with `IEND`.
 * @throws {ImageError} When the file is not a PNG, or a chunk is cut off or its CRC is wrong.
 */
export function pngChunks(bytes) {
  const fail = (/** @type {string} */ reason) => new ImageError(`cannot read the APNG: ${reason}`);
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (file.length < PNG_SIGNATURE.length || !file.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) throw fail('not a PNG file');
  /** @type {PngChunk[]} */
  const chunks = [];
  let at = PNG_SIGNATURE.length;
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
 * The Exif data of a PNG file.
 *
 * @param {Uint8Array} bytes A PNG file.
 * @returns {Buffer | null} The content of the `eXIf` chunk from its TIFF header on, or null when there is none.
 */
export function pngExif(bytes) {
  const data = pngChunks(bytes).find((chunk) => chunk.type === 'eXIf')?.data;
  if (!data) return null;
  return data.toString('latin1', 0, 6) === EXIF_PREFIX ? data.subarray(6) : data;
}

/**
 * A copy of a PNG or APNG file without Exif data, text, time and unknown
 * chunks, with the Exif data given instead. The pictures, the frame controls
 * and the colour chunks are copied untouched.
 *
 * @param {Uint8Array} bytes A PNG or APNG file.
 * @param {Buffer | null} [exif] Exif data to add, from its TIFF header on.
 * @returns {Buffer}
 * @throws {ImageError} When the file is not a PNG file, is damaged or is cut off.
 */
export function rewritePng(bytes, exif = null) {
  const chunks = pngChunks(bytes);
  if (chunks.at(-1)?.type !== 'IEND') throw new ImageError('cannot read the APNG: the file is cut off: there is no IEND chunk');
  const kept = chunks.filter((chunk) => PNG_KEPT_CHUNKS.has(chunk.type)).map(({ type, data }) => pngChunk(type, data));
  // The header is first; the Exif data follows it.
  if (exif !== null) kept.splice(1, 0, pngChunk('eXIf', exif));
  return Buffer.concat([PNG_SIGNATURE, ...kept]);
}
