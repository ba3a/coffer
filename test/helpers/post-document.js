import { basename, dirname } from 'node:path';

import { openDocument } from '../../src/editor/documents.js';
import { editorKinds } from '../../src/editor/kinds.js';
import { mediaDocument } from '../../src/editor/media-document.js';

/**
 * A folder or flat post as the media actions of the editor get it, through the
 * `post` kind.
 *
 * @param {string} file The post file: `{blog}/{slug}/index.md` or `{blog}/{slug}.md`.
 * @returns {import('../../src/editor/media-document.js').MediaDocument}
 */
export function postDocument(file) {
  const folder = basename(file) === 'index.md';
  const slug = folder ? basename(dirname(file)) : basename(file, '.md');
  const blog = folder ? dirname(dirname(file)) : dirname(file);
  const id = basename(blog);
  const site = { id: 'pro', timezone: 'UTC', contentDir: dirname(blog), blogs: [{ id, dir: blog, prefix: id }] };
  const open = (/** @type {string} */ name) => {
    const found = openDocument(site, editorKinds({ site, root: dirname(blog) }), ['blogs', id, 'post', name]);
    return mediaDocument({ ...found, id: name, noun: 'post', reopen: open });
  };
  return open(slug);
}
