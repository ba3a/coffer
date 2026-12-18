import { existsSync, lstatSync, unlinkSync } from 'node:fs';
import { posix } from 'node:path';

import { IMAGE_EXTENSIONS } from '../images/defaults.js';
import { listDeck } from './deck.js';
import { setFrontMatterKey } from './front-matter.js';
import { VIDEO_EXTENSIONS } from './names.js';
import { loadPost, savePost } from './save.js';
import { UnsafePathError } from './safe-path.js';
import { resolveDeckFile } from './thumbs.js';

/**
 * Deck actions that change one thing: the cover of a post and the deletion of
 * an image file.
 */

/** Error for an action the editor refuses. */
export class ImageActionError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   * @param {object} [extra] More fields for the body of the answer.
   */
  constructor(status, message, extra = {}) {
    super(message);
    this.name = 'ImageActionError';
    this.status = status;
    this.extra = extra;
  }
}

/**
 * Finds the image file of a post, or refuses.
 *
 * @param {import('./save.js').PostSource} source
 * @param {string} name
 * @param {string} verb For the message of a video: "deleted", "used as a cover".
 * @returns {string} Absolute path.
 */
export function imageFile(source, name, verb) {
  const extension = posix.extname(name).toLowerCase();
  if (VIDEO_EXTENSIONS.includes(extension)) throw new ImageActionError(400, `"${name}" is a video file; video files are never ${verb}.`);
  if (!IMAGE_EXTENSIONS.includes(extension)) throw new ImageActionError(400, `"${name}" is not an image file.`);
  let file;
  try {
    file = resolveDeckFile(source.dir, name);
  } catch (error) {
    if (error instanceof UnsafePathError) throw error;
    throw new ImageActionError(404, `"${name}" is not a file of this post.`);
  }
  if (!existsSync(file) || !lstatSync(file).isFile()) throw new ImageActionError(404, `"${name}" is not a file of this post.`);
  return file;
}

/**
 * Sets the image as the cover of the post, or removes the `cover` key.
 *
 * @param {object} options
 * @param {import('./save.js').PostSource} options.source
 * @param {string | null} options.name Path of the image below the post folder; null removes the cover.
 * @param {unknown} options.baseVersion Version of the post file the editor text is based on.
 * @param {string} [options.timezone]
 * @returns {{ ok: true, text: string, version: string, problems: string[] } | { ok: false, version: string }}
 * @throws {ImageActionError}
 */
export function setCover({ source, name, baseVersion, timezone }) {
  if (typeof baseVersion !== 'string') throw new ImageActionError(400, 'The body needs "baseVersion" as a string.');
  if (name !== null) imageFile(source, name, 'used as a cover');
  const loaded = loadPost(source, timezone);
  if (loaded.version !== baseVersion) return { ok: false, version: loaded.version };
  const text = setFrontMatterKey(loaded.text, 'cover', name);
  if (text === null) throw new ImageActionError(409, 'The front matter cannot be read. Fix its YAML first.');
  const saved = savePost(source, text, baseVersion, { timezone });
  if (!saved.ok) return saved;
  return { ok: true, text, version: saved.version, problems: saved.problems };
}

/**
 * Deletes an image file of the post. It is refused while the post uses the
 * image (a poster and the cover count), and a video is never deleted.
 *
 * @param {object} options
 * @param {import('./save.js').PostSource} options.source
 * @param {string} options.name Path of the image below the post folder.
 * @param {import('../plugins/blogs/editor/list.js').ListSite & { location?: { default: string, camera: string } }} [options.site]
 * @param {string} [options.blogDir]
 * @param {string} [options.root]
 * @returns {Promise<{ name: string }>}
 * @throws {ImageActionError} 409 with `used` (1-based lines) while the image is used.
 */
export async function deleteImage({ source, name, site, blogDir, root }) {
  const file = imageFile(source, name, 'deleted');
  const deck = await listDeck({ source, site, blogDir, root });
  const card = deck.images.find((image) => image.name === name);
  if (card !== undefined && (card.used.length > 0 || card.cover)) {
    const lines = card.used.length > 0 ? card.used : [];
    const where = lines.length > 0 ? ` at line ${lines.join(', ')}` : '';
    throw new ImageActionError(409, `"${name}" is used${where}. Remove the references first.`, { used: lines });
  }
  unlinkSync(file);
  return { name };
}
