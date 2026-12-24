/**
 * Giving a document another name: `{slug}.md`, or the folder of
 * `{slug}/index.md` with all its files. The old name can stay as an alias.
 *
 * `src/plugins/api.js` exports this, so only modules that are safe in an import
 * cycle may be imported here, and `EditorInputError` is used in functions only.
 */

import { lstatSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { EditorInputError } from '../plugins/api.js';
import { decode, versionOf } from './bytes.js';
import { mergeFrontMatter, readFrontMatter } from './front-matter.js';
import { assertSafeName } from './safe-path.js';
import { saveText } from './save.js';

/** @type {readonly import('../plugins/api.js').EditorField[]} */
const ALIASES = [{ key: 'aliases', type: 'list', of: 'string' }];

/**
 * The text with the old name in `aliases`, and without the new one, which
 * would be an alias of the document to itself.
 *
 * @param {string} text
 * @param {string} from
 * @param {string} to
 * @param {boolean} keep Whether the old name becomes an alias.
 * @returns {string}
 * @throws {EditorInputError} For front matter that cannot be edited.
 */
function withAliases(text, from, to, keep) {
  const { parsed, form, more, locked } = readFrontMatter(text, ALIASES);
  if (!parsed || locked.length > 0) {
    throw new EditorInputError(['The editor cannot write the old address into "aliases". Correct the front matter first.']);
  }
  const old = String(form.aliases).split(', ').filter((alias) => alias !== '');
  const aliases = old.filter((alias) => alias !== to && alias !== from);
  if (keep) aliases.push(from);
  if (aliases.join() === old.join()) return text;
  return mergeFrontMatter(text, { aliases: aliases.join(', ') }, more, ALIASES);
}

/**
 * Renames a Markdown document. Nothing is overwritten, and a failure leaves the
 * document as it was.
 *
 * @param {object} options
 * @param {string} options.file `{slug}.md` or `{slug}/index.md`.
 * @param {string} options.to The new slug, checked by the caller.
 * @param {string} [options.noun] What the messages call the document.
 * @param {boolean} [options.alias] Add the old slug to the front-matter key `aliases`. When it is given, also as
 *   `false`, the new slug is taken out of that key.
 * @returns {string} The new file.
 * @throws {EditorInputError} With `conflict` for a name that is taken.
 */
export function moveDocument({ file, to, noun = 'document', alias }) {
  assertSafeName(to);
  const folder = basename(file).toLowerCase() === 'index.md';
  const source = folder ? dirname(file) : file;
  const from = folder ? basename(source) : basename(source).slice(0, -'.md'.length);
  if (to === from) return file;
  if (to.toLowerCase() === from.toLowerCase()) {
    throw new EditorInputError([`"${to}" differs from "${from}" only in case, which git and some systems do not tell apart. Pick another name.`]);
  }
  if (lstatSync(source).isSymbolicLink()) throw new EditorInputError([`"${from}" is a link, so the editor does not rename it.`]);
  if (!folder && to.toLowerCase() === 'index') throw new EditorInputError([`"${to}" is the name of the file of a folder ${noun}. Pick another name.`]);
  const parent = dirname(source);
  const names = [to.toLowerCase(), `${to}.md`.toLowerCase()];
  if (readdirSync(parent).some((name) => names.includes(name.toLowerCase()))) {
    throw new EditorInputError([`"${to}" already exists. Pick another name for the ${noun}.`], { conflict: true });
  }

  const bytes = readFileSync(file);
  const { text } = decode(bytes);
  const next = alias === undefined ? text : withAliases(text, from, to, alias);
  const target = join(parent, folder ? to : `${to}.md`);
  const moved = folder ? join(target, basename(file)) : target;
  renameSync(source, target);
  try {
    if (!saveText(moved, next, versionOf(bytes), () => []).ok) throw new EditorInputError([`The ${noun} changed on disk. Try again.`], { conflict: true });
  } catch (error) {
    renameSync(target, source);
    throw error;
  }
  return moved;
}
