/**
 * Reads the RIFF container of a WebP file.
 */

/** Flags of the `VP8X` chunk. */
export const VP8X = Object.freeze({ animation: 0x02, xmp: 0x04, exif: 0x08, alpha: 0x10, profile: 0x20 });

/** Bytes of an `ANMF` chunk before the chunks of its picture. */
export const ANMF_HEADER = 16;

/** Chunks of a WebP file, or of one of its frames, that hold a picture. */
export const PICTURE_CHUNKS = new Set(['ALPH', 'VP8 ', 'VP8L']);

/** What libvips and others put in front of the TIFF header in the `EXIF` chunk, though the WebP specification does not. */
const EXIF_PREFIX = 'Exif\0\0';

/**
 * @param {Uint8Array} bytes
 * @returns {boolean} Whether the bytes are a WebP file, whatever it is called.
 */
export function isWebp(bytes) {
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 12)).toString('latin1');
  return head.length === 12 && head.startsWith('RIFF') && head.endsWith('WEBP');
}

/**
 * The Exif data of a WebP file.
 *
 * @param {Uint8Array} bytes A WebP file.
 * @returns {Buffer | null} The content of the `EXIF` chunk from its TIFF header on, or null when there is no complete chunk.
 */
export function webpExif(bytes) {
  const data = webpChunks(bytes).chunks.find((chunk) => chunk.type === 'EXIF')?.data;
  if (!data) return null;
  return data.toString('latin1', 0, EXIF_PREFIX.length) === EXIF_PREFIX ? data.subarray(EXIF_PREFIX.length) : data;
}

/**
 * One chunk of a RIFF container.
 *
 * @typedef {object} RiffChunk
 * @property {string} type Four characters, such as `VP8 `.
 * @property {Buffer} data The content, without the padding.
 */

/**
 * The chunks of a run of RIFF chunks, each padded to an even length.
 *
 * @param {Buffer} bytes
 * @returns {{ chunks: RiffChunk[], complete: boolean }} The chunks up to the first that is cut off; `complete` is false when there is one.
 */
export function riffChunks(bytes) {
  /** @type {RiffChunk[]} */
  const chunks = [];
  let at = 0;
  while (at + 8 <= bytes.length) {
    const size = bytes.readUInt32LE(at + 4);
    if (at + 8 + size > bytes.length) return { chunks, complete: false };
    chunks.push({ type: bytes.toString('latin1', at, at + 4), data: bytes.subarray(at + 8, at + 8 + size) });
    at += 8 + size + (size % 2);
  }
  return { chunks, complete: at >= bytes.length };
}

/**
 * @param {string} type
 * @param {Buffer} data
 * @returns {Buffer} A RIFF chunk, padded to an even length.
 */
export function riffChunk(type, data) {
  const head = Buffer.alloc(8);
  head.write(type, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
}

/**
 * The chunks of a WebP file.
 *
 * @param {Uint8Array} bytes A WebP file.
 * @returns {{ chunks: RiffChunk[], complete: boolean }} As {@link riffChunks}; also not complete when the file is shorter than its header says.
 */
export function webpChunks(bytes) {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const stated = 8 + file.readUInt32LE(4);
  // Chunks follow "RIFF", the size and "WEBP".
  const { chunks, complete } = riffChunks(file.subarray(12, Math.min(file.length, stated)));
  return { chunks, complete: complete && stated <= file.length };
}
