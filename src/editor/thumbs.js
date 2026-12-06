import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

import { decodeHeic, isHeic } from '../images/decode.js';
import { SHARP_IMAGE_FORMATS } from '../images/defaults.js';
import { assertInside, assertSafeName } from './safe-path.js';

/**
 * Thumbnails for the deck. They are made on the server from the original, kept
 * in `.cache/editor-thumbs/` by the hash of the file, and never go through the
 * image pipeline, so nothing is written to `.cache/images`.
 */

/** Folder of the thumbnails, below the cache folder beside the configuration. */
export const THUMBS_DIR = join('.cache', 'editor-thumbs');

/** Pixels on the long edge. */
export const THUMB_SIZE = 240;

/** Formats of sharp that the build accepts. */
const FORMATS = new Set(SHARP_IMAGE_FORMATS);

/**
 * Resolves a deck name (a path below the post folder, `/` as separator) to a file.
 *
 * @param {string} folder The post folder.
 * @param {string} name
 * @returns {string} The real path.
 * @throws {import('./safe-path.js').UnsafePathError} For an unsafe name or a link out of the folder.
 */
export function resolveDeckFile(folder, name) {
  const parts = name.split('/');
  for (const part of parts) assertSafeName(part);
  return assertInside(folder, join(folder, ...parts));
}

/**
 * Returns the thumbnail of an image file as WebP, from the cache when it is there.
 *
 * @param {object} options
 * @param {string} options.file Absolute path of the image.
 * @param {string} options.cacheDir Cache folder beside the configuration (`.cache`); thumbnails go in its `editor-thumbs` folder.
 * @returns {Promise<{ bytes: Buffer, hash: string, cached: boolean } | null>} Null when the file is not an image coffer accepts.
 */
export async function thumbnailOf({ file, cacheDir }) {
  const original = readFileSync(file);
  const hash = createHash('sha256').update(original).digest('hex');
  const folder = join(cacheDir, 'editor-thumbs');
  const target = join(folder, `${hash}.webp`);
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
    } else {
      const metadata = await sharp(original).metadata();
      if (metadata.format === undefined || !FORMATS.has(metadata.format)) return null;
      image = sharp(original).rotate();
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
