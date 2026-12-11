import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream, linkSync, lstatSync, readFileSync, readdirSync, renameSync, unlinkSync } from 'node:fs';
import { join, posix } from 'node:path';

import { isApng, readApng } from '../images/apng.js';
import { DEFAULT_MAX_ANIMATION_PIXELS, IMAGE_EXTENSIONS } from '../images/defaults.js';
import { isHeic } from '../images/decode.js';
import { ImageError } from '../images/errors.js';
import { ACCEPTED_FORMATS, VIDEO_EXTENSIONS, freeName, pastedName, sanitizeName, withImageExtension } from './names.js';

/** Largest upload, in bytes: 100 MB. */
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

/** An upload that is refused; `status` is the HTTP status to answer. */
export class UploadError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   */
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * The image format of the first bytes, or what the bytes are otherwise.
 *
 * @param {Buffer} head
 * @returns {{ kind: 'image', extension: string } | { kind: 'video' | 'other' }}
 */
export function sniff(head) {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { kind: 'image', extension: '.jpg' };
  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { kind: 'image', extension: '.png' };
  }
  if (head.length >= 12 && head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP') {
    return { kind: 'image', extension: '.webp' };
  }
  if (isHeic(head)) return { kind: 'image', extension: '.heic' };
  if (/^GIF8[79]a/.test(head.toString('latin1', 0, 6))) return { kind: 'image', extension: '.gif' };
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return { kind: 'video' };
  return { kind: 'other' };
}

/**
 * @param {string} shown Name as sent.
 * @returns {string}
 */
function videoReason(shown) {
  return `${shown}: the editor does not add videos yet; copy the file beside the post and write ::video[What it shows]{src="${shown}"}`;
}

/**
 * The refusal of a file by its name alone, before any byte is read.
 *
 * @param {string} shown Name as sent.
 * @returns {UploadError | null}
 */
export function refuseByName(shown) {
  if (VIDEO_EXTENSIONS.includes(posix.extname(shown).toLowerCase())) return new UploadError(415, videoReason(shown));
  return null;
}

/**
 * Refuses an APNG that the build cannot read, with the reason of the decoder.
 * An APNG is a PNG file, so only its content tells it apart.
 *
 * @param {string} file The saved bytes.
 * @param {string} label Name as sent, or "The file".
 * @param {number} maxPixels
 * @returns {Promise<void>}
 * @throws {UploadError}
 */
async function checkApng(file, label, maxPixels) {
  const bytes = readFileSync(file);
  if (!isApng(bytes)) return;
  try {
    await readApng(bytes, { maxPixels });
  } catch (error) {
    if (error instanceof ImageError) throw new UploadError(422, `${label}: ${error.message}`);
    throw error;
  }
}

/**
 * Lists the plain files below a folder, without dot names and links.
 *
 * @param {string} folder
 * @param {string} [prefix]
 * @returns {{ name: string, path: string, bytes: number }[]}
 */
function files(folder, prefix = '') {
  /** @type {{ name: string, path: string, bytes: number }[]} */
  const found = [];
  for (const entry of readdirSync(folder)) {
    if (entry.startsWith('.')) continue;
    const path = join(folder, entry);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) found.push(...files(path, `${prefix}${entry}/`));
    else if (stat.isFile()) found.push({ name: `${prefix}${entry}`, path, bytes: stat.size });
  }
  return found;
}

/**
 * Saves one uploaded image into a post folder.
 *
 * The body is streamed to a temporary file in the folder and renamed when it
 * is complete, so an interrupted or refused upload leaves nothing. The same
 * bytes as an existing image write nothing. An existing name is never
 * overwritten: a suffix `-2`, `-3`, ... is added.
 *
 * @param {object} options
 * @param {string} options.folder The post folder.
 * @param {string | undefined} options.fileName The name as sent; empty or missing for a paste.
 * @param {AsyncIterable<Buffer>} options.body
 * @param {number} [options.contentLength] The announced size, when known.
 * @param {number} [options.maxBytes]
 * @param {number} [options.maxAnimationPixels] Most pixels (width x height x frames) of an APNG, as `images.maxAnimationPixels` of the site.
 * @param {Date} [options.now]
 * @returns {Promise<{ name: string, existing: boolean }>} Path below the folder of the new or the already existing file.
 * @throws {UploadError} For a refused file.
 */
export async function saveUpload({
  folder,
  fileName,
  body,
  contentLength,
  maxBytes = MAX_UPLOAD_BYTES,
  maxAnimationPixels = DEFAULT_MAX_ANIMATION_PIXELS,
  now = new Date(),
}) {
  const shown = (fileName ?? '').split(/[/\\]/).pop() ?? '';
  const early = refuseByName(shown);
  if (early !== null) throw early;
  if (contentLength !== undefined && contentLength > maxBytes) {
    throw new UploadError(413, `${shown || 'The file'}: the file is over the limit of ${Math.round(maxBytes / (1024 * 1024))} MB`);
  }

  const temp = join(folder, `.upload-${randomBytes(8).toString('hex')}.tmp`);
  const out = createWriteStream(temp, { flags: 'wx' });
  const hash = createHash('sha256');
  let size = 0;
  /** @type {Buffer[]} */
  let pending = [];
  let pendingSize = 0;
  /** @type {{ kind: 'image', extension: string } | null} */
  let format = null;
  /** @type {Error | null} */
  let writeError = null;
  out.on('error', (error) => {
    writeError = error;
  });

  /** @param {Buffer} chunk */
  const write = async (chunk) => {
    hash.update(chunk);
    if (writeError !== null) throw writeError;
    if (!out.write(chunk)) {
      await new Promise((resolve) => {
        out.once('drain', () => resolve(undefined));
        out.once('error', () => resolve(undefined));
      });
      if (writeError !== null) throw writeError;
    }
  };

  /** @param {Buffer} head */
  const decide = (head) => {
    const found = sniff(head);
    if (found.kind === 'image') return found;
    const label = shown === '' ? 'The file' : shown;
    if (found.kind === 'video') throw new UploadError(415, videoReason(label));
    throw new UploadError(415, `${label}: this is not an image coffer accepts; coffer accepts ${ACCEPTED_FORMATS}`);
  };

  try {
    for await (const chunk of body) {
      size += chunk.length;
      if (size > maxBytes) {
        throw new UploadError(413, `${shown || 'The file'}: the file is over the limit of ${Math.round(maxBytes / (1024 * 1024))} MB`);
      }
      if (format === null) {
        pending.push(chunk);
        pendingSize += chunk.length;
        if (pendingSize < 32) continue;
        const head = Buffer.concat(pending);
        format = decide(head);
        pending = [];
        await write(head);
      } else {
        await write(chunk);
      }
    }
    if (format === null) {
      const head = Buffer.concat(pending);
      format = decide(head);
      await write(head);
    }
    await new Promise((resolve, reject) => {
      out.once('error', reject);
      out.end(resolve);
    });
    if (writeError !== null) throw writeError;
    if (format.extension === '.png') await checkApng(temp, shown === '' ? 'The file' : shown, maxAnimationPixels);

    // The same bytes as an existing image: write nothing.
    const digest = hash.digest();
    const present = files(folder);
    for (const file of present) {
      if (file.bytes !== size || !IMAGE_EXTENSIONS.includes(posix.extname(file.name).toLowerCase())) continue;
      if (createHash('sha256').update(readFileSync(file.path)).digest().equals(digest)) {
        unlinkSync(temp);
        return { name: file.name, existing: true };
      }
    }

    let wanted = sanitizeName(fileName ?? '');
    if (wanted === '' || wanted === '-' || /^\.*$/.test(wanted)) wanted = pastedName(now, format.extension);
    wanted = withImageExtension(wanted, format.extension);
    // A name counts as taken for any file or folder beside the post, videos included, whatever its case.
    const taken = new Set(readdirSync(folder).map((entry) => entry.toLowerCase()));
    for (const file of present) taken.add(file.name.toLowerCase());
    let name = freeName(wanted, (candidate) => taken.has(candidate.toLowerCase()));
    for (;;) {
      try {
        // A hard link fails when the name exists, so a file is never overwritten, even by a race.
        linkSync(temp, join(folder, name));
        break;
      } catch (error) {
        const code = /** @type {NodeJS.ErrnoException} */ (error).code;
        if (code === 'EEXIST') {
          taken.add(name.toLowerCase());
          name = freeName(wanted, (candidate) => taken.has(candidate.toLowerCase()));
          continue;
        }
        // No hard links here: the name was checked above.
        renameSync(temp, join(folder, name));
        return { name, existing: false };
      }
    }
    unlinkSync(temp);
    return { name, existing: false };
  } catch (error) {
    if (!out.closed) {
      await new Promise((resolve) => {
        out.once('close', () => resolve(undefined));
        out.destroy();
      });
    }
    try {
      unlinkSync(temp);
    } catch {
      // Not created, or already gone.
    }
    throw error;
  }
}
