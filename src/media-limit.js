// The one guard behind every place that copies a media file into a build output.
import { statSync } from 'node:fs';

/** Mebibyte, in bytes. */
const MIB = 1024 * 1024;

/**
 * The default of the site setting `maxMediaFileBytes` when the site has no
 * `deploy` block. A strategy gives its own default with `maxFileBytes`.
 */
export const DEFAULT_MAX_MEDIA_FILE_BYTES = 25 * MIB;

/** Raised when a media file is larger than the limit of the site. */
export class MediaSizeError extends Error {
  /**
   * @param {string} message
   */
  constructor(message) {
    super(message);
    this.name = 'MediaSizeError';
  }
}

/**
 * @param {number} bytes
 * @returns {string} The size for a message, such as `26.0 MiB (27262976 bytes)`.
 */
export function describeSize(bytes) {
  const units = bytes >= MIB ? `${(bytes / MIB).toFixed(1)} MiB` : bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KiB` : null;
  return units === null ? `${bytes} bytes` : `${units} (${bytes} bytes)`;
}

/**
 * Fails when a file is larger than the limit.
 *
 * @param {object} options
 * @param {string} options.file Path of the file that will be copied.
 * @param {number | null | undefined} options.limit Most bytes; null or undefined turns the guard off.
 * @param {string} options.name How the message names the file: its address in the output, or its source.
 * @param {number} [options.size] Size of the file when the caller knows it.
 * @throws {MediaSizeError} Naming the file, its size and the limit.
 */
export function assertMediaFileSize({ file, limit, name, size }) {
  if (limit === null || limit === undefined) return;
  const bytes = size ?? statSync(file).size;
  if (bytes > limit) {
    throw new MediaSizeError(
      `${name} is ${describeSize(bytes)}, over the limit of ${describeSize(limit)} (site setting maxMediaFileBytes; raise it, set it to null, or make the file smaller)`,
    );
  }
}
