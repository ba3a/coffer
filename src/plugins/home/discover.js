/**
 * The phase `discover` of the home page (specs/plugins.md, sections 6.3 and
 * 14.4): it claims `/` as a fallback, so that a page of another
 * plugin, such as the index of a blog with an empty prefix, is the front page.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { HOME_FILE_NAME } from './home.js';

/** The warning of an unused `home.md`; `{source}` is its path; the plugin and the instance have `/`. */
const UNUSED = '{source}: not used, because the plugin "{otherPlugin}" (instance "{otherId}") writes the home page of the site, "/"';

/** @param {any} ctx */
export function discover(ctx) {
  const file = join(ctx.paths.contentDir, HOME_FILE_NAME);
  const written = existsSync(file);
  ctx.urls.claim('/', {
    // The warning names the file as the build always has: by its full path.
    source: file,
    type: 'home',
    strength: 'fallback',
    ...(written && { warning: UNUSED }),
  });
  // A link to home.md leads to the front page, unless another plugin has taken the address.
  if (written) ctx.links.target(file, '/', { complete: true });
}
