/**
 * The documents behind the editor addresses (specs/plugins.md, section 11.4):
 * `{plugin}/{instance}/{kind}/{id}`, found through the kind's `locate`. A kind
 * is plugin code, so the file it names is checked before it is read or written.
 */

import { existsSync } from 'node:fs';
import { dirname, isAbsolute, relative, sep } from 'node:path';

import { NotFoundError, PluginError } from '../plugins/api.js';
import { resolvePostFile } from '../plugins/blogs/editor/posts.js';
import { readFrontMatter } from '../core/front-matter.js';
import { UnsafePathError, assertInside, assertSafeName } from './safe-path.js';
import { problemsOf } from './save.js';
import { realFolder } from './real-folder.js';
import { typesetOwnTitle, typesetTitleOf } from './title-preview.js';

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
 * @property {(text: string) => string} typesetTitle The title of a text as the page shows it; empty without one.
 */

/**
 * Whether an address is of a post. The host still has post code for the routes
 * and the texts that no kind gives yet.
 *
 * @param {string} plugin
 * @param {string} kind
 */
export const isPost = (plugin, kind) => plugin === 'blogs' && kind === 'post';

/**
 * @param {KindTarget[]} targets
 * @param {DocumentAddress} address
 * @returns {KindTarget}
 * @throws {NotFoundError}
 */
export function findDocumentTarget(targets, [plugin, instance, kind]) {
  const target = targets.find((other) => other.plugin === plugin && other.instance === instance && other.kind === kind);
  if (target !== undefined) return target;
  throw new NotFoundError(isPost(plugin, kind) ? `Blog "${instance}" not found.` : `There is no kind "${kind}" in "${instance}" of "${plugin}".`);
}

/**
 * Finds a document and checks its file: an absolute path of a Markdown file
 * that is there, and no link that leads out of its folder. A post is checked by
 * its kind against the folder of its blog. The file of another kind must be in
 * the content folder or the folder of the configuration, links followed, so
 * that a linked folder cannot lead a write out of the project.
 *
 * @param {Record<string, any>} site
 * @param {KindTarget[]} targets
 * @param {DocumentAddress} address
 * @returns {OpenDocument}
 * @throws {NotFoundError | UnsafePathError | PluginError}
 */
export function openDocument(site, targets, address) {
  const [plugin, instance, kind, id] = address;
  assertSafeName(id);
  const target = findDocumentTarget(targets, address);
  const document = target.locate(id);
  const { file } = document;
  if (!isAbsolute(file) || !file.toLowerCase().endsWith('.md')) {
    throw new PluginError(`plugin "${plugin}": the editor kind "${kind}": locate: "file" must be the absolute path of a .md file`);
  }
  if (!existsSync(file)) throw new NotFoundError(`The file of "${id}" is gone.`);
  if (isPost(plugin, kind)) {
    const found = resolvePostFile({ timezone: site.timezone, blogs: site.blogs ?? [] }, instance, id);
    const source = { file: found.file, slug: found.slug, kind: found.kind, dir: found.dir };
    return {
      target,
      document,
      check: (text) => problemsOf(source, text, site.timezone),
      typesetTitle: (text) => typesetTitleOf(site, instance, source, text, site.timezone),
    };
  }
  if (!assertInside(dirname(file), file).toLowerCase().endsWith('.md')) {
    throw new UnsafePathError(`"${id}" is a link to a file that is not Markdown.`);
  }
  assertInProject(target.roots, file, id);
  return {
    target,
    document,
    check: (text) => frontMatterProblems(file, text, target.fields(id)),
    typesetTitle: (text) => typesetOwnTitle(site, instance, text),
  };
}

/**
 * The problems of a text of a kind that brings no check of its own: YAML that
 * cannot be read, and a required field without a value.
 *
 * @param {string} file
 * @param {string} text
 * @param {import('../plugins/api.js').EditorField[]} fields
 * @returns {string[]}
 */
function frontMatterProblems(file, text, fields) {
  /** @type {string[]} */
  const errors = [];
  const read = readFrontMatter(file, text, errors);
  if (read === undefined) return errors.map((message) => message.slice(`${file}: `.length));
  return fields
    .filter(({ key, required }) => required === true && [undefined, null, ''].includes(/** @type {any} */ (read.data[key])))
    .map(({ key }) => `${key}: is required`);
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
