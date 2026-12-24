/**
 * A document as Publish sees it (specs/plugins.md, sections 11.2 and 11.3). What
 * `files()` of a kind names is committed and pushed, so it is checked here.
 */

import { lstatSync, readdirSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';

import { PluginError } from '../plugins/api.js';
import { ignoreRejection } from '../plugins/context.js';
import { mediaFolder } from './media-document.js';
import { realFolder } from './real-folder.js';

/**
 * @typedef {object} PublishDocument
 * @property {string} id
 * @property {string} noun What the messages call the document.
 * @property {string} file The Markdown file.
 * @property {string[]} paths Absolute paths of the files and folders that Publish commits.
 * @property {() => import('../plugins/api.js').PublishCheck[]} checks The checks of the kind.
 * @property {string} [flatFile] For a folder document of a kind that converts: the `{name}.md` that it may have
 *   been. Publish commits its removal when git still has it.
 * @property {string[]} [former] The files and folders that the document had before it was renamed. Publish commits their
 *   removal too.
 */

/**
 * @param {string} folder
 * @param {string} path
 * @returns {boolean} Whether `path` is `folder` or lies below it, by their names.
 */
export function holds(folder, path) {
  const way = relative(folder, path);
  return way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way);
}

/** @param {string} path @returns {boolean} Whether something has this name, a broken link too. */
export function isThere(path) {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * The paths of `files()`, checked. A path is the file of the document, or lies in
 * its media folder, links followed. A flat document has no folder of its own.
 *
 * @param {import('../plugins/api.js').EditorDocument} document
 * @param {readonly string[]} roots The content folder and the folder of the configuration file.
 * @param {(problem: string) => never} fail
 * @returns {string[]}
 */
function publishPaths(document, roots, fail) {
  const given = /** @type {unknown} */ (document.files());
  if (typeof (/** @type {any} */ (given)?.then) === 'function') {
    ignoreRejection(given);
    fail('must not be async');
  }
  if (!Array.isArray(given) || given.length === 0) fail('must return a list of paths that is not empty');
  const file = resolve(document.file);
  const media = document.flat === true ? undefined : resolve(document.mediaDir);
  const realMedia = media === undefined ? '' : mediaFolder(document.file, media).mediaDir;
  /** @type {Set<string>} */
  const seen = new Set();
  const paths = Array.from(/** @type {unknown[]} */ (given), (item) => {
    // eslint-disable-next-line no-control-regex
    if (typeof item !== 'string' || !isAbsolute(item) || /[\u0000-\u001f]/.test(item)) fail('every path must be an absolute path');
    const text = /** @type {string} */ (item);
    // ".." after a link does not lead where the text says.
    if (text.split(/[/\\]/).includes('..')) fail(`"${text}" has ".."`);
    const path = resolve(text);
    const key = process.platform === 'win32' ? path.toLowerCase() : path;
    if (seen.has(key)) fail(`"${text}" is named twice`);
    seen.add(key);
    if (path === file) return path;
    const outside = `"${text}" is not the file of the document or in its own media folder`;
    if (media === undefined || !holds(media, path)) fail(outside);
    if (roots.some((root) => holds(realMedia, realFolder(root)))) fail(`"${text}": the media folder holds the whole project`);
    const real = realFolder(path);
    if (!holds(realMedia, real)) fail(outside);
    const names = [relative(/** @type {string} */ (media), path), relative(realMedia, real)].flatMap((way) => way.split(sep));
    if (names.some((name) => name.toLowerCase() === '.git')) fail(`"${text}" is a part of a git repository`);
    // git takes the case of a name literally: in another case, the file would be left out.
    if (isThere(path) && !readdirSync(dirname(path)).includes(basename(path))) fail(`"${text}" differs in case from the name on disk`);
    return path;
  });
  if (!paths.some((path) => holds(path, file))) fail('the list must hold the file of the document');
  return paths;
}

/**
 * @param {object} options
 * @param {import('./kinds.js').KindTarget} options.target
 * @param {import('../plugins/api.js').EditorDocument} options.document
 * @param {string} options.id
 * @param {string} options.noun
 * @param {string[]} [options.former] Its old paths.
 * @returns {PublishDocument}
 * @throws {PluginError | import('./safe-path.js').UnsafePathError}
 */
export function publishDocument({ target, document, id, noun, former }) {
  /** @type {(problem: string) => never} */
  const fail = (problem) => {
    throw new PluginError(`plugin "${target.plugin}": the editor kind "${target.kind}": files: ${problem}`);
  };
  const converted = target.convert !== undefined && document.flat !== true && basename(document.file) === 'index.md';
  return {
    id,
    noun,
    file: document.file,
    ...(converted && { flatFile: `${dirname(document.file)}.md` }),
    ...(former !== undefined && former.length > 0 && { former }),
    paths: publishPaths(document, target.roots, fail),
    checks: () => target.publishChecks(id),
  };
}
