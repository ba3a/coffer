/** Where the media of the items of a folder are looked up. */

import { relative } from 'node:path';

import { isRealPathInside } from './config-helpers.js';
import { posix } from './output.js';

/**
 * The lookup of every file of the content, but only in the folder of the items, links followed, so that no link
 * publishes a file from outside.
 *
 * @param {any} ctx The context of a hook.
 * @param {Pick<import('./items.js').ItemFolder, 'noun' | 'dir'>} folder
 * @param {string} file Markdown file of the item.
 */
export function itemMediaLookup(ctx, { noun, dir }, file) {
  const base = ctx.media.contentLookup(file);
  return {
    shown: base.shown,
    locate: (/** @type {string} */ address, /** @type {'image' | 'video' | undefined} */ what) => {
      const found = base.locate(address, what);
      if (!found || !('file' in found) || isRealPathInside(dir, found.file)) return found;
      const target = posix(relative(ctx.paths.configDir, found.file));
      return { error: `"${address}" (${target}) is outside the folder of the ${noun}, or a link in its path leads elsewhere` };
    },
  };
}
