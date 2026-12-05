/**
 * Reads the RIFF container of a WebP file.
 */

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
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = Math.min(file.length, 8 + file.readUInt32LE(4));
  // Chunks follow "RIFF", the size and "WEBP"; each is padded to an even length.
  for (let at = 12; at + 8 <= end; ) {
    const size = file.readUInt32LE(at + 4);
    if (at + 8 + size > end) break;
    if (file.toString('latin1', at, at + 4) === 'EXIF') {
      const data = file.subarray(at + 8, at + 8 + size);
      return data.toString('latin1', 0, EXIF_PREFIX.length) === EXIF_PREFIX ? data.subarray(EXIF_PREFIX.length) : data;
    }
    at += 8 + size + (size % 2);
  }
  return null;
}
