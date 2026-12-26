/**
 * The documents behind the editor addresses (specs/plugins.md, section 11.4):
 * `{plugin}/{instance}/{kind}/{id}`, found through the kind's `locate`. A kind
 * is plugin code, so the file it names is checked before it is read or written.
 */

import { existsSync } from 'node:fs';
import { dirname, isAbsolute, relative, sep } from 'node:path';

import { NotFoundError, PluginError } from '../plugins/api.js';
import { validateFields } from '../core/fields.js';
import { readFrontMatter } from '../core/front-matter.js';
import { UnsafePathError, assertInside, assertSafeName } from './safe-path.js';
import { realFolder } from './real-folder.js';
import { missingInstance } from './kinds.js';
import { typesetTitleOf } from './title-preview.js';

export { realFolder };

/** @typedef {import('./kinds.js').KindTarget} KindTarget */

/**
 * The parts of a document address, decoded.
 *
 * @typedef {[plugin: string, instance: string, kind: string, id: string]} DocumentAddress
 */

/**
 * @typedef {object} OpenDocument
 * @property {KindTarget} target
 * @property {import('../plugins/api.js').EditorDocument} document
 * @property {(text: string) => string[]} check The problems of a text of this document.
 * @property {(text: string) => string[]} warnings What the author should know about a text, without an error; none for a kind that gives none.
 * @property {(text: string) => string} typesetTitle The title of a text as the page shows it; empty without one.
 */

/**
 * @param {Record<string, any>} site
 * @param {KindTarget[]} targets
 * @param {DocumentAddress} address
 * @param {import('./kinds.js').KindConfig} [config]
 * @returns {KindTarget}
 * @throws {NotFoundError}
 */
export function findDocumentTarget(site, targets, [plugin, instance, kind], config) {
  const target = targets.find((other) => other.plugin === plugin && other.instance === instance && other.kind === kind);
  if (target !== undefined) return target;
  throw new NotFoundError(missingInstance(site, config, plugin, instance, kind) ?? `There is no kind "${kind}" in "${instance}" of "${plugin}".`);
}

/**
 * Finds a document and checks its file: an absolute path of a Markdown file
 * that is there, and no link that leads out of its folder. The file must be in
 * the content folder or the folder of the configuration, links followed, so
 * that a linked folder cannot lead a write out of the project. A document with a
 * `root` must be in that folder instead.
 *
 * @param {Record<string, any>} site
 * @param {KindTarget[]} targets
 * @param {DocumentAddress} address
 * @param {import('./kinds.js').KindConfig} [config]
 * @returns {OpenDocument}
 * @throws {NotFoundError | UnsafePathError | PluginError}
 */
export function openDocument(site, targets, address, config) {
  const [plugin, , kind, id] = address;
  assertSafeName(id);
  const target = findDocumentTarget(site, targets, address, config);
  const document = target.locate(id);
  const { file } = document;
  if (!isAbsolute(file) || !file.toLowerCase().endsWith('.md')) {
    throw new PluginError(`plugin "${plugin}": the editor kind "${kind}": locate: "file" must be the absolute path of a .md file`);
  }
  if (!existsSync(file)) throw new NotFoundError(`The file of "${id}" is gone.`);
  if (document.root !== undefined) assertInside(document.root, file);
  else {
    if (!assertInside(dirname(file), file).toLowerCase().endsWith('.md')) {
      throw new UnsafePathError(`"${id}" is a link to a file that is not Markdown.`);
    }
    assertInProject(target.roots, file, id);
  }
  /** @type {(problem: string) => never} */
  const fail = (problem) => {
    throw new PluginError(`plugin "${plugin}": the editor kind "${kind}": ${problem}`);
  };
  /** @param {unknown} texts @param {string} of @returns {string[]} */
  const textsOf = (texts, of) => {
    if (!Array.isArray(texts) || !texts.every((text) => typeof text === 'string')) fail(`${of} must return a list of texts`);
    return /** @type {string[]} */ (texts);
  };
  return {
    target,
    document,
    check: (text) => (document.check === undefined ? frontMatterProblems(file, text, target.fields(id), site.timezone) : textsOf(document.check(text), 'check')),
    warnings: (text) => (document.warnings === undefined ? [] : textsOf(document.warnings(text), 'warnings')),
    typesetTitle: (text) => {
      const own = /** @type {any} */ (document.titleSettings?.(text));
      if (own !== undefined && own !== null && (typeof own !== 'object' || typeof own.then === 'function')) {
        fail('titleSettings must return an object or null, and not be async');
      }
      return typesetTitleOf(site, target.options, text, own);
    },
  };
}

/**
 * The problems of a text of a kind that brings no check of its own: YAML that
 * cannot be read, a required field without a value, and a value that is not of
 * the type of its field.
 *
 * @param {string} file
 * @param {string} text
 * @param {import('../plugins/api.js').EditorField[]} fields
 * @param {string} [timezone]
 * @returns {string[]}
 */
function frontMatterProblems(file, text, fields, timezone) {
  /** @type {string[]} */
  const errors = [];
  const read = readFrontMatter(file, text, errors);
  if (read === undefined) return errors.map((message) => message.slice(`${file}: `.length));
  // The value of a group is for the check of the kind.
  const specs = /** @type {import('../plugins/api.js').FieldSpec[]} */ (fields.filter(({ type }) => type !== 'group'));
  return validateFields(specs, read.data, { timezone }).problems.map(({ message }) => message);
}

/**
 * @param {readonly string[]} roots
 * @param {string} file
 * @param {string} id
 * @throws {UnsafePathError}
 */
function assertInProject(roots, file, id) {
  const real = realFolder(dirname(file));
  const inside = roots.some((root) => {
    const lexical = relative(root, file);
    if (lexical === '..' || lexical.startsWith(`..${sep}`) || isAbsolute(lexical)) return false;
    const base = realFolder(root);
    return real === base || real.startsWith(base.endsWith(sep) ? base : base + sep);
  });
  if (!inside) throw new UnsafePathError(`The folder of "${id}" is outside the project.`);
}
