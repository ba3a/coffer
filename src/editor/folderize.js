/**
 * Converting a flat document (`name.md`) to a folder document
 * (`name/index.md`). The name stays the same. The images stay where they are,
 * so every relative reference gets `../` in front.
 *
 * `src/plugins/api.js` exports this, so only modules that are safe in an import
 * cycle may be imported here.
 */

import { mkdirSync, readFileSync, readdirSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { BOM, decode } from './bytes.js';
import { changeProblem } from './media-references.js';
import { liftReferences } from './rewrite-references.js';
import { assertSafeName } from './safe-path.js';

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
 * Moves a flat Markdown file into a folder of its own, as `index.md`. Nothing
 * is overwritten, and a failure leaves the flat file as it was.
 *
 * @param {object} options
 * @param {string} options.file The flat file.
 * @param {string} [options.name] Name of the folder; default the file name without `.md`.
 * @param {string} [options.noun] What the messages call the document.
 * @param {string[]} [options.fields] The front-matter keys whose values, or list items, are paths of files. A
 *   path of a file in any other value, or in a form that cannot be rewritten, refuses the conversion.
 * @returns {string} The new file.
 * @throws {ConvertError} For a file that is in a folder of its own, a name that is taken, and a reference or
 *   an `images:` setting that would not apply to the same file after the conversion.
 */
export function convertToFolder({ file, name = basename(file, '.md'), noun = 'document', fields = ['cover'] }) {
  assertSafeName(name);
  if (basename(file).toLowerCase() === 'index.md') throw new ConvertError(409, `"${name}" is a folder ${noun} already.`);
  const parent = dirname(file);
  const target = realpathSync(file);
  const current = readFileSync(target);

  const folder = join(parent, name);
  const taken = readdirSync(parent).some((entry) => entry.toLowerCase() === name.toLowerCase() && join(parent, entry) !== file);
  if (taken) throw new ConvertError(409, `Cannot convert: "${name}" exists beside the ${noun} already.`);

  const old = decode(current);
  const text = liftReferences(old.text, fields);
  const body = Buffer.from(old.crlf ? text.replace(/\n/g, '\r\n') : text, 'utf8');
  const bytes = old.bom ? Buffer.concat([BOM, body]) : body;

  const next = join(folder, 'index.md');
  const problem = changeProblem({ file, text: old.text, next: text, nextFile: next, redo: (base) => liftReferences(base, fields) });
  if (problem !== null) throw new ConvertError(409, `Cannot convert: ${problem}`);
  mkdirSync(folder);
  try {
    writeFileSync(next, bytes, { flag: 'wx' });
    unlinkSync(target);
  } catch (error) {
    try {
      unlinkSync(next);
      rmdirSync(folder);
    } catch {
      // Nothing was made, or it is gone.
    }
    throw error;
  }
  return next;
}
