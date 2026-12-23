import { existsSync, mkdirSync, rmdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { MediaSizeError, assertMediaFileSize } from '../media-limit.js';
import { listDeck } from './deck.js';
import { ImageActionError, deleteImage, setCover } from './image-actions.js';
import { describeLocation, setImagePolicy } from './location.js';
import { renameImage } from './rename.js';
import { saveUpload } from './upload.js';

/**
 * The media actions of one document. Each route is below
 * `api/{plugin}/{instance}/{kind}/{id}/`.
 *
 * @typedef {import('./media-document.js').MediaDocument} MediaDocument
 */

/**
 * The answer for an action that needs the folder of a flat document.
 *
 * @param {MediaDocument} document
 */
const noFolder = ({ noun, convert }) => ({
  status: 409,
  body: {
    error:
      convert === undefined
        ? `This ${noun} has no folder for images.`
        : `A flat ${noun} has no folder for images. Convert it to a folder ${noun} first.`,
  },
});

/**
 * Handles `POST .../images`: one raw image or video in the body, its name in
 * `X-File-Name` (percent-encoded when it is not ASCII).
 *
 * An image answers with its card. A video answers with its deck entry and
 * `kind: "video"`; when it is larger than `maxMediaFileBytes` of the site, it
 * is saved and the entry has a `warning`, because the build will refuse it.
 *
 * @param {object} options
 * @param {import('./deck.js').DeckSite & { images?: { maxAnimationPixels?: number }, maxMediaFileBytes?: number | null }} options.site
 * @param {MediaDocument} options.document
 * @param {import('node:http').IncomingMessage} options.request
 * @param {string} options.root Folder of the configuration file.
 * @param {number} [options.maxBytes]
 * @returns {Promise<{ status: number, body: unknown }>} 201 with the new card or video, 200 with the existing one for the same bytes.
 */
export async function uploadImage({ site, document, request, root, maxBytes }) {
  if (document.flat) {
    request.resume();
    return noFolder(document);
  }
  const header = request.headers['x-file-name'];
  let fileName = Array.isArray(header) ? header[0] : header;
  if (fileName !== undefined) {
    try {
      fileName = decodeURIComponent(fileName);
    } catch {
      // Not encoded: use as is.
    }
  }
  const announced = Number(request.headers['content-length']);
  const folder = document.mediaDir;
  /** @type {string[]} The folders that this upload makes, the deepest first. */
  const made = [];
  for (let missing = folder; !existsSync(missing); missing = dirname(missing)) made.push(missing);
  mkdirSync(folder, { recursive: true });
  let result;
  try {
    result = await saveUpload({
      folder,
      fileName,
      body: request,
      contentLength: Number.isFinite(announced) ? announced : undefined,
      maxBytes,
      ...(site.images?.maxAnimationPixels === undefined ? {} : { maxAnimationPixels: site.images.maxAnimationPixels }),
    });
  } catch (error) {
    // A refused upload leaves no new folder.
    for (const empty of made) {
      try {
        rmdirSync(empty);
      } catch {
        // Another upload has put a file there: the refusal is what matters.
      }
    }
    throw error;
  }
  const name = `${document.prefix}${result.name}`;
  const deck = await listDeck({ document, site, root });
  const status = result.existing ? 200 : 201;
  if (result.kind === 'video') {
    const video = deck.videos.find((entry) => entry.name === name);
    if (video === undefined) throw new Error(`"${name}" is not a video coffer accepts.`);
    /** @type {string | undefined} */
    let warning;
    try {
      assertMediaFileSize({ file: join(folder, result.name), limit: site.maxMediaFileBytes, name, size: result.bytes });
    } catch (error) {
      if (!(error instanceof MediaSizeError)) throw error;
      warning = `${error.message}. The file is saved, but the build fails while a text uses it.`;
    }
    return { status, body: { kind: 'video', ...video, existing: result.existing, ...(warning === undefined ? {} : { warning }) } };
  }
  const card = deck.images.find((image) => image.name === name);
  if (card === undefined) throw new Error(`"${name}" is not an image coffer accepts.`);
  return { status, body: { ...card, existing: result.existing } };
}

/**
 * Handles `POST .../images/{name}/rename`: renames the file and rewrites every
 * reference to it in the text, in one save.
 *
 * @param {object} options
 * @param {MediaDocument} options.document
 * @param {string} options.name Name of the image.
 * @param {{ to?: unknown, baseVersion?: unknown }} options.data The parsed body.
 * @returns {{ status: number, body: unknown }} 200 with the new name, text and version; 409 with the version when the file changed on disk.
 */
export function renameImageApi({ document, name, data }) {
  if (document.flat) return noFolder(document);
  const result = renameImage({ document, name, to: data.to, baseVersion: data.baseVersion });
  if (!result.ok) return { status: 409, body: { version: result.version } };
  return { status: 200, body: { name: result.name, text: result.text, version: result.version, problems: result.problems } };
}

/**
 * Handles `POST .../cover`: `{ name, baseVersion }` sets the cover;
 * `name: null` removes it.
 *
 * @param {object} options
 * @param {MediaDocument} options.document
 * @param {{ name?: unknown, baseVersion?: unknown }} options.data The parsed body.
 * @returns {{ status: number, body: unknown }} 200 with the new text and version; 409 with the version when the file changed on disk.
 */
export function coverApi({ document, data }) {
  const name = data.name ?? null;
  if (name !== null && typeof name !== 'string') throw new ImageActionError(400, 'The body needs "name" as a string or null.');
  const result = setCover({ document, name, baseVersion: data.baseVersion });
  if (!result.ok) return { status: 409, body: { version: result.version } };
  return { status: 200, body: { text: result.text, version: result.version, problems: result.problems } };
}

/**
 * Handles `DELETE .../images/{name}`.
 *
 * @param {object} options
 * @param {import('./deck.js').DeckSite} options.site
 * @param {MediaDocument} options.document
 * @param {string} options.name Name of the image.
 * @param {string} options.root
 * @returns {Promise<{ status: number, body: unknown }>} 200 when deleted; 409 with `used` when the image is used.
 */
export async function deleteImageApi({ site, document, name, root }) {
  if (document.flat) return noFolder(document);
  return { status: 200, body: await deleteImage({ document, name, site, root }) };
}

/**
 * Handles `GET .../images/{name}/location`: what the original holds, the policy
 * in force with its source, and what the published image carries.
 *
 * @param {object} options
 * @param {import('./deck.js').DeckSite} options.site
 * @param {MediaDocument} options.document
 * @param {string} options.name Name of the image.
 * @param {string} options.root
 * @returns {Promise<{ status: number, body: unknown }>}
 */
export async function locationApi({ site, document, name, root }) {
  if (document.flat) return noFolder(document);
  return { status: 200, body: await describeLocation({ document, name, site, root }) };
}

/**
 * Handles `POST .../images/{name}/location`: `{ setting, value, baseVersion }`;
 * `value: null` uses the policy of the document.
 *
 * @param {object} options
 * @param {MediaDocument} options.document
 * @param {string} options.name
 * @param {{ setting?: unknown, value?: unknown, baseVersion?: unknown }} options.data The parsed body.
 * @returns {{ status: number, body: unknown }} 200 with the new text and version; 409 with the version when the file changed on disk.
 */
export function setLocationApi({ document, name, data }) {
  if (document.flat) return noFolder(document);
  const result = setImagePolicy({ document, name, setting: data.setting, value: data.value ?? null, baseVersion: data.baseVersion });
  if (!result.ok) return { status: 409, body: { version: result.version } };
  return { status: 200, body: { text: result.text, version: result.version, problems: result.problems } };
}
