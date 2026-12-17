/** The configuration of the CV plugin (specs/plugins.md, section 4): the address of the page. */

import { checkUrlPath } from '../api.js';

/**
 * `urls.cv` is the only setting of the plugin. The core keeps what the site
 * wrote, so a value that is no string reaches this check as it is. It is
 * checked on every site, with or without a `cv.yaml`.
 *
 * @param {unknown} _entries
 * @param {any} ctx
 */
export function configAll(_entries, ctx) {
  const value = ctx.site.urls.cv;
  if (typeof value !== 'string') {
    ctx.problems.add('urls.cv', 'must be a string');
    return;
  }
  const problem = checkUrlPath(value, false);
  if (problem !== undefined) ctx.problems.add('urls.cv', problem);
}
