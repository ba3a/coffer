import { existsSync, lstatSync, readdirSync, renameSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';

import { IMAGE_EXTENSIONS } from '../images/defaults.js';
import { VIDEO_EXTENSIONS, sanitizeName, withImageExtension } from './names.js';
import { rewriteReferences } from './rewrite-references.js';
import { loadPost, savePost } from './save.js';
import { assertSafeName } from './safe-path.js';
import { resolveDeckFile } from './thumbs.js';

/**
 * Renaming an image of a post: the file and every reference to it change in
 * one save.
 */

/** Error for a rename the editor refuses. */
export class RenameError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   */
  constructor(status, message) {
    super(message);
    this.name = 'RenameError';
    this.status = status;
  }
}

/**
 * The new file name, made safe like an upload name.
 *
 * @param {unknown} to As sent.
 * @param {string} from Current path of the image; its extension is kept when `to` has none.
 * @returns {string} A plain file name with an image extension.
 * @throws {RenameError}
 */
export function renameTarget(to, from) {
  if (typeof to !== 'string' || to.trim() === '') throw new RenameError(400, 'The new name is empty.');
  try {
    assertSafeName(to.trim());
  } catch (error) {
    throw new RenameError(400, error instanceof Error ? error.message : String(error));
  }
  const name = sanitizeName(to.trim());
  if (name === '' || name.replace(/[.-]/g, '') === '') throw new RenameError(400, `"${to}" cannot be used as a file name.`);
  const extension = posix.extname(name).toLowerCase();
  if (VIDEO_EXTENSIONS.includes(extension)) {
    throw new RenameError(400, `"${name}" would look like a video file. Video files are never renamed to or from.`);
  }
  return withImageExtension(name, posix.extname(from));
}

/**
 * Whether a file of the folder has the name, ignoring case (a name that differs only in case would clash on many systems).
 *
 * @param {string} folder
 * @param {string} name
 * @param {string} except Name that is allowed to match, the file being renamed.
 * @returns {boolean}
 */
function nameTaken(folder, name, except) {
  const wanted = name.toLowerCase();
  return readdirSync(folder).some((entry) => entry !== except && entry.toLowerCase() === wanted);
}

/**
 * Renames an image file of a post and rewrites every reference to it.
 *
 * @param {object} options
 * @param {import('./save.js').PostSource} options.source The post; its folder holds the image.
 * @param {string} options.name Path of the image below the post folder, with `/`.
 * @param {unknown} options.to The new file name.
 * @param {unknown} options.baseVersion Version of the post file the editor text is based on.
 * @param {string} [options.timezone]
 * @returns {{ ok: true, name: string, text: string, version: string, problems: string[] } | { ok: false, version: string }} `ok: false` when the post changed on disk.
 * @throws {RenameError}
 */
export function renameImage({ source, name, to, baseVersion, timezone }) {
  if (typeof baseVersion !== 'string') throw new RenameError(400, 'The body needs "baseVersion" as a string.');
  const extension = posix.extname(name).toLowerCase();
  if (VIDEO_EXTENSIONS.includes(extension)) throw new RenameError(400, `"${name}" is a video file; video files are never renamed.`);
  if (!IMAGE_EXTENSIONS.includes(extension)) throw new RenameError(400, `"${name}" is not an image file.`);
  const file = resolveDeckFile(source.dir, name);
  if (!existsSync(file) || !lstatSync(file).isFile()) throw new RenameError(404, `"${name}" is not a file of this post.`);

  const fresh = renameTarget(to, name);
  const folder = dirname(file);
  const target = posix.join(posix.dirname(name), fresh);
  const loaded = loadPost(source, timezone);
  if (loaded.version !== baseVersion) return { ok: false, version: loaded.version };
  if (fresh === posix.basename(name)) return { ok: true, name, text: loaded.text, version: loaded.version, problems: loaded.problems };
  if (nameTaken(folder, fresh, posix.basename(name)) || existsSync(join(folder, fresh))) {
    throw new RenameError(409, `A file called "${fresh}" already exists. Pick another name.`);
  }

  const text = rewriteReferences(loaded.text, name, target);
  const destination = join(folder, fresh);
  renameSync(file, destination);
  let saved;
  try {
    saved = savePost(source, text, baseVersion, { timezone });
  } catch (error) {
    renameSync(destination, file);
    throw error;
  }
  if (!saved.ok) {
    renameSync(destination, file);
    return { ok: false, version: saved.version };
  }
  return { ok: true, name: target, text, version: saved.version, problems: saved.problems };
}
