/**
 * A document as the media actions see it (specs/plugins.md, section 11.2): its
 * file, the folder of its media, and what its kind says about its text. The
 * folder is plugin input, so it is checked here.
 */

import { dirname, isAbsolute, join, relative, sep } from 'node:path';

import { readFrontMatter } from '../core/front-matter.js';
import { PluginError } from '../plugins/api.js';
import { UnsafePathError, assertSafeName } from './safe-path.js';
import { realFolder } from './real-folder.js';

/**
 * A field of the front matter that may name a file of the document.
 *
 * @typedef {{ key: string, type: 'image' | 'file' | 'list' | 'markdown' }} MediaField
 */

/**
 * @typedef {object} MediaDocument
 * @property {string} id
 * @property {string} file The Markdown file.
 * @property {string} mediaDir Real path of the folder of the media; it need not exist yet.
 * @property {string} prefix `mediaDir` below the folder of the file, ending in `/`; empty when they are one folder.
 *   The name of a media file is its path below the folder of the file, as the text refers to it.
 * @property {boolean} flat Whether the document has no folder of its own for media.
 * @property {string} noun What the messages call the document.
 * @property {(text: string) => string[]} check The problems of a text of the document.
 * @property {string | null} coverField The field the cover action writes.
 * @property {readonly MediaField[]} fields
 * @property {boolean} imageSettings Whether the build reads the `images:` map of the document.
 * @property {(text: string) => import('../plugins/api.js').EditorPolicy | null} policy Null for a front matter with errors.
 * @property {(() => MediaDocument) | undefined} convert Converts it to a folder document, and gives that one.
 */

/**
 * The policy of a document whose kind gives none: the site's alone.
 *
 * @param {string} file
 * @param {string} text
 * @returns {import('../plugins/api.js').EditorPolicy | null}
 */
function sitePolicyOnly(file, text) {
  if (readFrontMatter(file, text, []) === undefined) return null;
  return { tags: [], tagPolicies: new Map(), location: null, camera: null, images: new Map() };
}

/**
 * Where the media folder is below the folder of the file, both by their names
 * and with links followed.
 *
 * @param {string} file
 * @param {string} mediaDir
 * @returns {{ mediaDir: string, prefix: string }}
 * @throws {UnsafePathError}
 */
export function mediaFolder(file, mediaDir) {
  const refused = new UnsafePathError('The media folder is outside the folder of the document.');
  if (!isAbsolute(mediaDir)) throw refused;
  const folder = dirname(file);
  const parts = relative(folder, mediaDir).split(sep).filter((part) => part !== '');
  if (parts[0] === '..' || isAbsolute(relative(folder, mediaDir))) throw refused;
  for (const part of parts) assertSafeName(part);
  const real = realFolder(mediaDir);
  const base = realFolder(folder);
  if (real !== base && !real.startsWith(base.endsWith(sep) ? base : base + sep)) throw refused;
  return { mediaDir: join(real), prefix: parts.map((part) => `${part}/`).join('') };
}

/**
 * The fields that may name a file, from `fields` of the kind.
 *
 * @param {unknown} fields
 * @param {(problem: string) => never} fail
 * @returns {MediaField[]}
 */
function mediaFields(fields, fail) {
  if (!Array.isArray(fields)) fail('fields must return a list');
  return /** @type {unknown[]} */ (fields).flatMap((field) => {
    const { key, type, of } = /** @type {Record<string, unknown>} */ (field ?? {});
    if (typeof key !== 'string' || typeof type !== 'string') fail('fields: every field needs a "key" and a "type"');
    if (type === 'list') return of === 'file' || of === 'image' ? [{ key: /** @type {string} */ (key), type: /** @type {const} */ ('list') }] : [];
    if (type !== 'image' && type !== 'file' && type !== 'markdown') return [];
    return [{ key: /** @type {string} */ (key), type: /** @type {MediaField['type']} */ (type) }];
  });
}

/**
 * @param {object} options
 * @param {import('./kinds.js').KindTarget} options.target
 * @param {import('../plugins/api.js').EditorDocument} options.document
 * @param {(text: string) => string[]} options.check
 * @param {string} options.id
 * @param {string} options.noun
 * @param {(id: string) => MediaDocument} options.reopen Opens a document of the same kind.
 * @returns {MediaDocument}
 * @throws {UnsafePathError | PluginError}
 */
export function mediaDocument({ target, document, check, id, noun, reopen }) {
  const { file } = document;
  const { policy, convert } = target;
  /** @type {(problem: string) => never} */
  const fail = (problem) => {
    throw new PluginError(`plugin "${target.plugin}": the editor kind "${target.kind}": ${problem}`);
  };
  return {
    id,
    file,
    ...mediaFolder(file, document.mediaDir),
    flat: document.flat === true,
    noun,
    check,
    coverField: target.coverField,
    fields: mediaFields(target.fields(id), fail),
    imageSettings: policy !== undefined,
    policy: (text) => (policy === undefined ? sitePolicyOnly(file, text) : policy(id, text)),
    convert:
      convert === undefined
        ? undefined
        : () => {
            const next = reopen(convert(id).id);
            if (next.flat) fail('convert: the document it names is flat still');
            return next;
          },
  };
}
