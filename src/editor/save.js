import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { PostError, parsePostSource } from '../plugins/blogs/posts.js';

/**
 * Loading and saving one post file for the editor, with a version check.
 * The version is the SHA-256 of the file's bytes.
 */

export const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

/**
 * @param {Buffer} bytes
 * @returns {string} Hex SHA-256.
 */
export function versionOf(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * @typedef {object} PostSource
 * @property {string} file
 * @property {string} slug
 * @property {'folder' | 'file'} kind
 * @property {string} dir
 */

/**
 * The problems of a post text: what `parsePostSource` reports, without the
 * file path in front.
 *
 * @param {PostSource} source
 * @param {string} text
 * @param {string} [timezone]
 * @returns {string[]}
 */
export function problemsOf(source, text, timezone) {
  try {
    parsePostSource({ ...source, text }, { timezone });
    return [];
  } catch (error) {
    if (!(error instanceof PostError)) throw error;
    const prefix = `${source.file}: `;
    return error.errors.map((message) => (message.startsWith(prefix) ? message.slice(prefix.length) : message));
  }
}

/**
 * Splits file bytes into text without BOM, with LF line ends.
 *
 * @param {Buffer} bytes
 * @returns {{ bom: boolean, crlf: boolean, text: string }}
 */
export function decode(bytes) {
  const bom = bytes.subarray(0, 3).equals(BOM);
  const raw = bytes.subarray(bom ? 3 : 0).toString('utf8');
  const crlfCount = (raw.match(/\r\n/g) ?? []).length;
  const lfCount = (raw.match(/\n/g) ?? []).length - crlfCount;
  return { bom, crlf: crlfCount > lfCount, text: raw.replace(/\r\n/g, '\n') };
}

/**
 * The problems of a text, as the document's own check finds them.
 *
 * @typedef {(text: string) => string[]} TextCheck
 */

/**
 * Reads a document for the editor. The text has LF line ends and no BOM; the
 * save puts both back as the file had them.
 *
 * @param {string} file
 * @param {TextCheck} check
 * @returns {{ text: string, version: string, problems: string[] }}
 */
export function loadText(file, check) {
  const bytes = readFileSync(file);
  const { text } = decode(bytes);
  return { text, version: versionOf(bytes), problems: check(text) };
}

/**
 * @param {PostSource} source
 * @param {string} [timezone]
 * @returns {{ text: string, version: string, problems: string[] }}
 */
export function loadPost(source, timezone) {
  return loadText(source.file, (text) => problemsOf(source, text, timezone));
}

/**
 * @typedef {object} SaveOptions
 * @property {string} [timezone]
 * @property {(from: string, to: string) => void} [rename] For tests: replaces `fs.renameSync`.
 */

/**
 * Saves the text of a document if the file still has the version the text is
 * based on. The write is atomic: a temporary file in the same folder, then a
 * rename. A text with errors is saved too.
 *
 * @param {string} file
 * @param {string} text Text from the editor.
 * @param {string} baseVersion
 * @param {TextCheck} check
 * @param {Pick<SaveOptions, 'rename'>} [options]
 * @returns {{ ok: true, version: string, problems: string[] } | { ok: false, version: string }}
 */
export function saveText(file, text, baseVersion, check, options = {}) {
  const target = realpathSync(file);
  const current = readFileSync(target);
  const currentVersion = versionOf(current);
  if (currentVersion !== baseVersion) return { ok: false, version: currentVersion };

  const old = decode(current);
  const normalized = text.replace(/\r\n/g, '\n');
  const problems = check(normalized);
  // Same text: keep the exact bytes, also for a file with mixed line ends.
  if (normalized === old.text) return { ok: true, version: currentVersion, problems };

  const body = Buffer.from(old.crlf ? normalized.replace(/\n/g, '\r\n') : normalized, 'utf8');
  const bytes = old.bom ? Buffer.concat([BOM, body]) : body;
  const temp = join(dirname(target), `.${basename(target)}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    writeFileSync(temp, bytes, { flag: 'wx' });
    (options.rename ?? renameSync)(temp, target);
  } catch (error) {
    try {
      unlinkSync(temp);
    } catch {
      // The temporary file was never made, or is gone.
    }
    throw error;
  }
  return { ok: true, version: versionOf(bytes), problems };
}

/**
 * @param {PostSource} source
 * @param {string} text Text from the editor.
 * @param {string} baseVersion
 * @param {SaveOptions} [options]
 */
export function savePost(source, text, baseVersion, options = {}) {
  return saveText(source.file, text, baseVersion, (next) => problemsOf(source, next, options.timezone), options);
}

/**
 * Writes the text of a document whose file is gone back to its place. It never
 * replaces a file that exists: then the caller gets the version on disk.
 *
 * @param {string} file
 * @param {string} text Text from the editor.
 * @param {TextCheck} check
 * @returns {{ ok: true, version: string, problems: string[] } | { ok: false, version: string }}
 */
export function restoreText(file, text, check) {
  if (existsSync(file)) return { ok: false, version: versionOf(readFileSync(file)) };
  const normalized = text.replace(/\r\n/g, '\n');
  const bytes = Buffer.from(normalized, 'utf8');
  mkdirSync(dirname(file), { recursive: true });
  const temp = join(dirname(file), `.${basename(file)}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    writeFileSync(temp, bytes, { flag: 'wx' });
    renameSync(temp, file);
  } catch (error) {
    try {
      unlinkSync(temp);
    } catch {
      // The temporary file was never made, or is gone.
    }
    throw error;
  }
  return { ok: true, version: versionOf(bytes), problems: check(normalized) };
}
