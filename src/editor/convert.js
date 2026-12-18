import { readFileSync } from 'node:fs';

import { ConvertError } from './folderize.js';
import { loadText, versionOf } from './save.js';

export { ConvertError };

/**
 * Converts a flat document to a folder document with the `convert` of its kind.
 *
 * @param {object} options
 * @param {import('./media-document.js').MediaDocument} options.document The flat document.
 * @param {unknown} [options.baseVersion] Version the editor has; when given, the file must still have it.
 * @returns {{ ok: true, id: string, text: string, version: string, problems: string[] } | { ok: false, version: string }}
 * @throws {ConvertError} For a kind that cannot convert, a document that is not flat, or a name that is taken.
 */
export function convertDocument({ document, baseVersion }) {
  if (document.convert === undefined) throw new ConvertError(404, `This ${document.noun} cannot be converted.`);
  if (!document.flat) throw new ConvertError(409, `"${document.id}" is a folder ${document.noun} already.`);
  const bytes = readFileSync(document.file);
  const currentVersion = versionOf(bytes);
  if (baseVersion !== undefined && baseVersion !== currentVersion) return { ok: false, version: currentVersion };
  const next = document.convert();
  return { ok: true, id: next.id, ...loadText(next.file, next.check) };
}
