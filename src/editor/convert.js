import { mkdirSync, readFileSync, readdirSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { liftReferences } from './rewrite-references.js';
import { BOM, decode, problemsOf, versionOf } from './save.js';

/**
 * Converting a flat post (`slug.md`) to a folder post (`slug/index.md`). The
 * slug and the address stay the same. The images stay where they are, so
 * every relative reference gets `../` in front.
 */

/** Error for a conversion the editor refuses. */
export class ConvertError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   */
  constructor(status, message) {
    super(message);
    this.name = 'ConvertError';
    this.status = status;
  }
}

/**
 * @param {object} options
 * @param {import('./save.js').PostSource} options.source The flat post.
 * @param {unknown} [options.baseVersion] Version the editor has; when given, the file must still have it.
 * @param {string} [options.timezone]
 * @returns {{ ok: true, source: import('./save.js').PostSource, text: string, version: string, problems: string[] } | { ok: false, version: string }}
 * @throws {ConvertError} For a post that is not flat, or a name that is taken.
 */
export function convertPost({ source, baseVersion, timezone }) {
  if (source.kind !== 'file') throw new ConvertError(409, `"${source.slug}" is a folder post already.`);
  const target = realpathSync(source.file);
  const current = readFileSync(target);
  const currentVersion = versionOf(current);
  if (baseVersion !== undefined && baseVersion !== currentVersion) return { ok: false, version: currentVersion };

  const folder = join(source.dir, source.slug);
  const taken = readdirSync(source.dir).some((entry) => entry.toLowerCase() === source.slug.toLowerCase() && join(source.dir, entry) !== source.file);
  if (taken) throw new ConvertError(409, `Cannot convert: "${source.slug}" exists beside the post already.`);

  const old = decode(current);
  const text = liftReferences(old.text);
  const body = Buffer.from(old.crlf ? text.replace(/\n/g, '\r\n') : text, 'utf8');
  const bytes = old.bom ? Buffer.concat([BOM, body]) : body;

  const file = join(folder, 'index.md');
  mkdirSync(folder);
  try {
    writeFileSync(file, bytes, { flag: 'wx' });
    unlinkSync(target);
  } catch (error) {
    try {
      unlinkSync(file);
      rmdirSync(folder);
    } catch {
      // Nothing was made, or it is gone.
    }
    throw error;
  }
  const next = { file, slug: source.slug, kind: /** @type {const} */ ('folder'), dir: folder };
  return { ok: true, source: next, text, version: versionOf(bytes), problems: problemsOf(next, text, timezone) };
}
