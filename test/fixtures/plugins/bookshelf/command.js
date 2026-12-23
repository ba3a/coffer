/** Adds the books of a list: the command of the sample. */

import { readFileSync } from 'node:fs';

import { ListedError, parseAuthorYaml } from 'coffer/plugin';

import { prepareBooks, writeBooks } from './write.js';

/** @param {string[]} args */
function parse(args) {
  /** @type {string[]} */
  const files = [];
  /** @type {{ site?: string, configPath?: string }} */
  const options = {};
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg !== '--site' && arg !== '--config') {
      if (arg.startsWith('-')) return { error: `unexpected argument "${arg}"` };
      files.push(arg);
      continue;
    }
    const value = args[(i += 1)];
    if (value === undefined || value === '') return { error: `${arg} needs a value` };
    options[arg === '--site' ? 'site' : 'configPath'] = value;
  }
  if (files.length !== 1) return { error: 'bookshelf import needs one file: coffer bookshelf import <file>' };
  return { file: files[0], ...options };
}

/** @param {string} file @returns {unknown[]} */
function readList(file) {
  let source;
  try {
    source = readFileSync(file, 'utf8');
  } catch (error) {
    throw new ListedError([`${file}: cannot be read: ${/** @type {Error} */ (error).message}`]);
  }
  const document = parseAuthorYaml(source, { uniqueKeys: true });
  if (document.errors.length > 0) throw new ListedError(document.errors.map((error) => `${file}: ${error.message}`));
  const list = document.toJS();
  if (!Array.isArray(list) || list.length === 0) throw new ListedError([`${file}: must be a list of books`]);
  return list;
}

/**
 * Writes all books of the file, or none.
 *
 * @param {Exclude<ReturnType<typeof parse>, { error: string }>} options
 * @param {{ out: (text: string) => void }} io
 * @param {any} ctx
 */
function run({ file, site: id }, io, ctx) {
  const searched = ctx.sites.filter((/** @type {any} */ site) => id === undefined || site.id === id);
  const found = searched.filter((/** @type {any} */ site) => site.instances.length > 0);
  if (found.length !== 1) {
    const known = ctx.instances.map((/** @type {any} */ instance) => instance.site).join(', ') || 'none';
    const problem = found.length === 0 ? `no site with a bookshelf${id === undefined ? '' : ` "${id}"`}` : 'several sites have a bookshelf; add --site <id>';
    throw new ListedError([`coffer: ${problem} (known: ${known})${found.length === 0 ? ctx.disabledNote(searched) : ''}`]);
  }
  const [{ settings, instances }] = found;
  const { dir } = instances[0].options;
  const { books, problems } = prepareBooks(readList(file), { dir, contentDir: settings.contentDir, timezone: settings.timezone });
  if (problems.length > 0) throw new ListedError([...problems.map((problem) => `${file}: ${problem}`), 'No book was written.']);
  writeBooks(dir, books);
  for (const book of books) io.out(`Created ${book.file}\n`);
}

export const importCommand = {
  usage: `<file>
Add the books of a YAML list to the bookshelf: title,
author, added, draft and text (--site <id>,
--config <path>). No book is overwritten`,
  parse,
  run,
};
