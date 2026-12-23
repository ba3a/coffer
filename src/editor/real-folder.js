import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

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
