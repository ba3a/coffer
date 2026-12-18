import { realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { referencedFile } from '../core/address.js';

/**
 * A path as the file system has it: its case and its links. The part that is
 * not there yet stays as written.
 *
 * @param {string} path
 * @returns {string}
 */
export function onDisk(path) {
  try {
    return realpathSync.native(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(onDisk(parent), basename(path));
  }
}

/** Stands for a document whose folder does not matter. */
const ANYWHERE = resolve('/document/index.md');

/**
 * The file below the folder of a document that an address in its text points at,
 * as the build resolves it.
 *
 * @param {string} address As written in the text.
 * @param {string} [file] The document. Without it, the file system is not read.
 * @returns {string | null} Path below the folder with `/`, or null for a remote or outside address.
 */
export function localPath(address, file) {
  const target = referencedFile(file ?? ANYWHERE, address);
  if (target === null) return null;
  const path = file === undefined ? relative(dirname(ANYWHERE), target) : relative(onDisk(dirname(file)), onDisk(target));
  const normal = path.split(sep).join('/');
  if (normal === '' || normal === '..' || normal.startsWith('../') || isAbsolute(path)) return null;
  return normal;
}
