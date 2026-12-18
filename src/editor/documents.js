/**
 * The documents behind the editor addresses (specs/plugins.md, section 11.4):
 * `{plugin}/{instance}/{kind}/{id}`, found through the kind's `locate`. A kind
 * is plugin code, so the file it names is checked before it is read or written.
 */

import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';

import { NotFoundError, PluginError } from '../plugins/api.js';
import { resolvePostFile } from '../plugins/blogs/editor/posts.js';
import { UnsafePathError, assertInside, assertSafeName } from './safe-path.js';
import { problemsOf } from './save.js';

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
 * its kind against the folder of its blog.
 *
 * @param {{ timezone?: string, blogs?: { id: string, dir: string }[] }} site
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
    return { target, document, check: (text) => problemsOf(source, text, site.timezone) };
  }
  if (!assertInside(dirname(file), file).toLowerCase().endsWith('.md')) {
    throw new UnsafePathError(`"${id}" is a link to a file that is not Markdown.`);
  }
  return { target, document, check: () => [] };
}

/**
 * Where a folder really is, links followed. A folder that is gone is named
 * below the nearest folder that is there.
 *
 * @param {string} folder
 * @returns {string}
 */
export function realFolder(folder) {
  if (existsSync(folder)) return realpathSync(folder);
  const parent = dirname(folder);
  return parent === folder ? folder : join(realFolder(parent), basename(folder));
}
