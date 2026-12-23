import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

import { isApng, readApng } from '../images/apng.js';
import { decodeHeic, isHeic } from '../images/decode.js';
import { SHARP_IMAGE_FORMATS } from '../images/defaults.js';
import { assertInside, assertSafeName } from './safe-path.js';

/**
 * Thumbnails for the deck. They are made on the server from the original, kept
 * in `.cache/editor-thumbs/` by the hash of the file, and never go through the
 * image pipeline, so nothing is written to `.cache/images`. The thumbnail of an
 * animation is a still of its first frame.
 */

/** Folder of the thumbnails, below the cache folder beside the configuration. */
export const THUMBS_DIR = join('.cache', 'editor-thumbs');

/** Pixels on the long edge. */
export const THUMB_SIZE = 240;

/**
 * Version of the thumbnails, in their cache names and their `ETag`. Raise it
 * when thumbnails of the same file must be made again. 2: the thumbnail of an
 * APNG is its first frame, not the default image of the file.
 */
export const THUMB_VERSION = 2;

/** Formats of sharp that the build accepts. */
const FORMATS = new Set(SHARP_IMAGE_FORMATS);

/**
 * Resolves a deck name (a path below the media folder, `/` as separator) to a file.
 *
 * @param {string} folder The media folder.
 * @param {string} name
 * @param {string} [noun] What the message calls the document.
 * @returns {string} The real path.
 * @throws {import('./safe-path.js').UnsafePathError} For an unsafe name or a link out of the folder.
 */
export function resolveDeckFile(folder, name, noun) {
  const parts = name.split('/');
  for (const part of parts) assertSafeName(part);
  return assertInside(folder, join(folder, ...parts), noun);
}

/**
 * Resolves the name of a media file of a document, as its text refers to it.
 *
 * @param {{ mediaDir: string, prefix: string, noun?: string }} document
 * @param {string} name
 * @returns {string} The real path.
 * @throws {Error} For a name outside the media folder, or a file that is not there.
 */
export function resolveDocumentFile({ mediaDir, prefix, noun }, name) {
  for (const part of name.split('/')) assertSafeName(part);
  if (!name.startsWith(prefix)) throw new Error(`"${name}" is not in the media folder.`);
  return resolveDeckFile(mediaDir, name.slice(prefix.length), noun);
}

/**
 * Returns the thumbnail of an image file as WebP, from the cache when it is there.
 *
 * @param {object} options
 * @param {string} options.file Absolute path of the image.
 * @param {string} options.cacheDir Cache folder beside the configuration (`.cache`); thumbnails go in its `editor-thumbs` folder.
 * @returns {Promise<{ bytes: Buffer, hash: string, cached: boolean } | null>} Null when the file is not an image coffer
 *   accepts or cannot be read. `hash` is that of the file.
 */
export async function thumbnailOf({ file, cacheDir }) {
  const original = readFileSync(file);
  const hash = createHash('sha256').update(original).digest('hex');
  const folder = join(cacheDir, 'editor-thumbs');
  const target = join(folder, `${hash}.v${THUMB_VERSION}.webp`);
  try {
    if (statSync(target).isFile()) return { bytes: readFileSync(target), hash, cached: true };
  } catch {
    // Not cached yet.
  }

  /** @type {ReturnType<typeof sharp>} */
  let image;
  try {
    if (isHeic(original)) {
      const decoded = await decodeHeic(original);
      image = sharp(decoded.data, { raw: { width: decoded.width, height: decoded.height, channels: decoded.channels } });
    } else if (isApng(original)) {
      // libvips reads only the default image of an APNG, which need not be a frame.
      const model = await readApng(original);
      image = sharp(/** @type {Buffer} */ (model.frames[0]), { raw: { width: model.width, height: model.height, channels: 4 } });
    } else {
      const metadata = await sharp(original).metadata();
      if (metadata.format === undefined || !FORMATS.has(metadata.format)) return null;
      // The first frame of an animated GIF or WebP.
      image = sharp(original, { pages: 1, page: 0 }).rotate();
    }
    const bytes = await image
      .resize({ width: THUMB_SIZE, height: THUMB_SIZE, fit: 'inside' })
      .webp({ quality: 80 })
      .toBuffer();
    mkdirSync(folder, { recursive: true });
    const work = `${target}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    writeFileSync(work, bytes);
    renameSync(work, target);
    return { bytes, hash, cached: false };
  } catch {
    return null;
  }
}
