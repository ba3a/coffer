/** The checks of the kind `post` before Publish: what the commit message and the dialog take from the post. */

import { readFileSync } from 'node:fs';

import { PostError, parsePostSource } from '../posts.js';

/**
 * A post with broken front matter gives no check: the build of the editor reports it.
 *
 * @param {{ file: string, slug: string, kind: 'folder' | 'file', dir: string }} source
 * @param {string} [timezone]
 * @returns {import('../../api.js').PublishCheck[]}
 */
export function postPublishChecks(source, timezone) {
  try {
    const post = parsePostSource({ ...source, text: readFileSync(source.file, 'utf8') }, { timezone });
    return [{ title: post.title, draft: post.draft === true, date: post.date.toISOString() }];
  } catch (error) {
    if (!(error instanceof PostError)) throw error;
    return [];
  }
}
