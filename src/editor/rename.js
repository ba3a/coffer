import { existsSync, lstatSync, readdirSync, renameSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';

import { readFrontMatter } from '../core/front-matter.js';
import { IMAGE_EXTENSIONS } from '../images/defaults.js';
import { changeProblem } from './media-references.js';
import { VIDEO_EXTENSIONS, sanitizeName, withImageExtension } from './names.js';
import { rewriteReferences } from './rewrite-references.js';
import { loadText, saveText } from './save.js';
import { UnsafePathError, assertSafeName } from './safe-path.js';
import { resolveDocumentFile } from './thumbs.js';

/**
 * Renaming an image of a document: the file and every reference to it change in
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
 * A field that names a file takes its value as a path, so `#` or `?` is a part
 * of the name, which the rewrite of addresses does not take.
 *
 * @param {string} file The document.
 * @param {string} text Its text after the rewrite.
 * @param {string[]} keys The fields that name files.
 * @param {string} source The file before the rename.
 * @returns {string | undefined} The first field that names it still.
 */
function staleField(file, text, keys, source) {
  const data = readFrontMatter(file, text, [])?.data ?? {};
  return keys.find((key) => [data[key]].flat().some((value) => typeof value === 'string' && resolve(dirname(file), value) === source));
}

/**
 * Renames an image file of a document and rewrites every reference to it.
 *
 * @param {object} options
 * @param {import('./media-document.js').MediaDocument} options.document
 * @param {string} options.name Name of the image, with `/`.
 * @param {unknown} options.to The new file name.
 * @param {unknown} options.baseVersion Version of the file the editor text is based on.
 * @returns {{ ok: true, name: string, text: string, version: string, problems: string[] } | { ok: false, version: string }} `ok: false` when the file changed on disk.
 * @throws {RenameError}
 */
export function renameImage({ document, name, to, baseVersion }) {
  if (typeof baseVersion !== 'string') throw new RenameError(400, 'The body needs "baseVersion" as a string.');
  const extension = posix.extname(name).toLowerCase();
  if (VIDEO_EXTENSIONS.includes(extension)) throw new RenameError(400, `"${name}" is a video file; video files are never renamed.`);
  if (!IMAGE_EXTENSIONS.includes(extension)) throw new RenameError(400, `"${name}" is not an image file.`);
  const missing = new RenameError(404, `"${name}" is not a file of this ${document.noun}.`);
  let file;
  try {
    file = resolveDocumentFile(document, name);
  } catch (error) {
    if (error instanceof UnsafePathError) throw error;
    throw missing;
  }
  if (!existsSync(file) || !lstatSync(file).isFile()) throw missing;

  const fresh = renameTarget(to, name);
  const folder = dirname(file);
  const target = posix.join(posix.dirname(name), fresh);
  const loaded = loadText(document.file, document.check);
  if (loaded.version !== baseVersion) return { ok: false, version: loaded.version };
  if (fresh === posix.basename(name)) return { ok: true, name, text: loaded.text, version: loaded.version, problems: loaded.problems };
  if (nameTaken(folder, fresh, posix.basename(name)) || existsSync(join(folder, fresh))) {
    throw new RenameError(409, `A file called "${fresh}" already exists. Pick another name.`);
  }

  const keys = [
    ...(document.coverField === null ? [] : [document.coverField]),
    ...document.fields.filter((field) => field.type !== 'markdown').map((field) => field.key),
  ];
  const media = join(dirname(document.file), document.prefix);
  const redo = (/** @type {string} */ base) => rewriteReferences(base, name, target, keys, document.file, media);
  const text = redo(loaded.text);
  const destination = join(folder, fresh);
  const problem = changeProblem({
    file: document.file,
    text: loaded.text,
    next: text,
    // By the names below the document, as its text has them: a folder may be reached through a link.
    moves: [[join(dirname(document.file), name), join(dirname(document.file), target)]],
    media,
    policy: document.policy,
    redo,
  });
  if (problem !== null) throw new RenameError(409, problem);
  const stale = staleField(document.file, text, keys, join(dirname(document.file), name));
  if (stale !== undefined) {
    throw new RenameError(409, `"${stale}" would not point at the file after the rename. The editor cannot rewrite it. Change it by hand first.`);
  }
  renameSync(file, destination);
  let saved;
  try {
    saved = saveText(document.file, text, baseVersion, document.check);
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
