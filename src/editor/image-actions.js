import { existsSync, lstatSync, unlinkSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';

import { IMAGE_EXTENSIONS } from '../images/defaults.js';
import { listDeck } from './deck.js';
import { setFrontMatterKey } from './front-matter.js';
import { changeProblem, useProblem } from './media-references.js';
import { VIDEO_EXTENSIONS } from './names.js';
import { loadText, saveText } from './save.js';
import { UnsafePathError } from './safe-path.js';
import { resolveDocumentFile } from './thumbs.js';

/**
 * Deck actions that change one thing: the cover of a document and the deletion
 * of an image file.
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
 * Finds the image file of a document, or refuses.
 *
 * @param {import('./media-document.js').MediaDocument} document
 * @param {string} name
 * @param {string} verb For the message of a video: "deleted", "used as a cover".
 * @returns {string} Absolute path.
 */
export function imageFile(document, name, verb) {
  const extension = posix.extname(name).toLowerCase();
  if (VIDEO_EXTENSIONS.includes(extension)) throw new ImageActionError(400, `"${name}" is a video file; video files are never ${verb}.`);
  if (!IMAGE_EXTENSIONS.includes(extension)) throw new ImageActionError(400, `"${name}" is not an image file.`);
  const missing = new ImageActionError(404, `"${name}" is not a file of this ${document.noun}.`);
  let file;
  try {
    file = resolveDocumentFile(document, name);
  } catch (error) {
    if (error instanceof UnsafePathError) throw error;
    throw missing;
  }
  if (!existsSync(file) || !lstatSync(file).isFile()) throw missing;
  return file;
}

/**
 * Sets the image as the cover of the document, or removes the cover key.
 *
 * @param {object} options
 * @param {import('./media-document.js').MediaDocument} options.document
 * @param {string | null} options.name Name of the image; null removes the cover.
 * @param {unknown} options.baseVersion Version of the file the editor text is based on.
 * @returns {{ ok: true, text: string, version: string, problems: string[] } | { ok: false, version: string }}
 * @throws {ImageActionError}
 */
export function setCover({ document, name, baseVersion }) {
  const { file, check, coverField, noun } = document;
  if (coverField === null) throw new ImageActionError(409, `This ${noun} has no cover.`);
  if (typeof baseVersion !== 'string') throw new ImageActionError(400, 'The body needs "baseVersion" as a string.');
  if (name !== null) imageFile(document, name, 'used as a cover');
  const loaded = loadText(file, check);
  if (loaded.version !== baseVersion) return { ok: false, version: loaded.version };
  const unreadable = 'The front matter cannot be read. Fix its YAML first.';
  let text;
  try {
    text = setFrontMatterKey(loaded.text, coverField, name);
  } catch {
    throw new ImageActionError(409, 'The editor cannot rewrite the cover: another value refers to it. Change it by hand.');
  }
  if (text === null) throw new ImageActionError(409, unreadable);
  const problem = changeProblem({ file, text: loaded.text, next: text, policy: document.policy, except: coverField });
  if (problem !== null) throw new ImageActionError(409, problem);
  const saved = saveText(file, text, baseVersion, check);
  if (!saved.ok) return saved;
  return { ok: true, text, version: saved.version, problems: saved.problems };
}

/**
 * Deletes an image file of the document. It is refused while the text uses the
 * image (a poster and the cover count), and a video is never deleted.
 *
 * @param {object} options
 * @param {import('./media-document.js').MediaDocument} options.document
 * @param {string} options.name
 * @param {import('./deck.js').DeckSite} [options.site]
 * @param {string} [options.root]
 * @returns {Promise<{ name: string }>}
 * @throws {ImageActionError} 409 with `used` (1-based lines) while the image is used.
 */
export async function deleteImage({ document, name, site, root }) {
  const file = imageFile(document, name, 'deleted');
  const deck = await listDeck({ document, site, root });
  const loaded = loadText(document.file, document.check);
  const card = deck.images.find((image) => image.name === name);
  // The deck follows the policy of the kind, which a text with errors has none of.
  const problem = useProblem(document.file, loaded.text, join(dirname(document.file), name), document.mediaDir);
  // Lines that are only those of an `images:` entry are no references to remove.
  if (problem?.entry === true) throw new ImageActionError(409, problem.message, { used: card?.used ?? [] });
  if (card !== undefined && (card.used.length > 0 || card.cover)) {
    const lines = card.used.length > 0 ? card.used : [];
    const where = lines.length > 0 ? ` at line ${lines.join(', ')}` : '';
    throw new ImageActionError(409, `"${name}" is used${where}. Remove the references first.`, { used: lines });
  }
  if (problem !== null) throw new ImageActionError(409, problem.message, { used: [] });
  unlinkSync(file);
  return { name };
}
