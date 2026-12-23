import { realpathSync } from 'node:fs';
import { isAbsolute, resolve, sep } from 'node:path';

/**
 * Path safety for the editor. A name from the browser is never a path: it
 * must be one plain segment, and what it resolves to must stay in its folder.
 */

/** Error for a name or path the editor refuses. */
export class UnsafePathError extends Error {
  /**
   * @param {string} message
   */
  constructor(message) {
    super(message);
    this.name = 'UnsafePathError';
  }
}

/**
 * Checks that a name is one plain segment.
 *
 * @param {unknown} name
 * @returns {string} The name.
 * @throws {UnsafePathError} For an empty name, a name with `/`, `\`, `..` or a control character, a name that starts with `.`, or an absolute path.
 */
export function assertSafeName(name) {
  if (typeof name !== 'string' || name === '') {
    throw new UnsafePathError('The name is empty.');
  }
  if (/[/\\]/.test(name) || isAbsolute(name) || /^[a-zA-Z]:/.test(name)) {
    throw new UnsafePathError(`"${name}" is not a plain name: it has a path separator.`);
  }
  if (name.includes('..')) {
    throw new UnsafePathError(`"${name}" is not a plain name: it has "..".`);
  }
  if (name.startsWith('.')) {
    throw new UnsafePathError(`"${name}" is not a plain name: it starts with ".".`);
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f]/.test(name)) {
    throw new UnsafePathError('The name has a control character.');
  }
  return name;
}

/**
 * Whether `child` is `parent` or lies below it.
 *
 * @param {string} parent
 * @param {string} child
 * @returns {boolean}
 */
function isInside(parent, child) {
  const base = parent.endsWith(sep) ? parent : parent + sep;
  return child === parent || child.startsWith(base);
}

/**
 * Resolves a safe name inside a folder. The real path (symbolic links
 * followed) must stay inside the real path of the folder.
 *
 * @param {string} folder Existing directory.
 * @param {string} name A plain name, checked by {@link assertSafeName}.
 * @param {string} [noun] What the messages call the document.
 * @returns {string} The resolved path (real path when the file exists).
 * @throws {UnsafePathError} When the name is unsafe or the path leaves the folder.
 */
export function resolveInside(folder, name, noun = 'document') {
  assertSafeName(name);
  const root = realpathSync(folder);
  const target = resolve(root, name);
  if (!isInside(root, target)) {
    throw new UnsafePathError(`"${name}" is outside the ${noun} folder.`);
  }
  let real;
  try {
    real = realpathSync(target);
  } catch (error) {
    if (error && /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') {
      return target; // Not there yet: a new file directly in the folder.
    }
    throw error;
  }
  if (!isInside(root, real)) {
    throw new UnsafePathError(`"${name}" is outside the ${noun} folder.`);
  }
  return real;
}

/**
 * Checks that an existing path, symbolic links followed, lies inside a folder.
 *
 * @param {string} folder
 * @param {string} path
 * @param {string} [noun] What the message calls the document.
 * @returns {string} The real path.
 * @throws {UnsafePathError} When the real path is outside the folder.
 */
export function assertInside(folder, path, noun = 'document') {
  const real = realpathSync(path);
  if (!isInside(realpathSync(folder), real)) {
    throw new UnsafePathError(`The ${noun} is outside its folder.`);
  }
  return real;
}
