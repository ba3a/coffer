import { ConvertError, convertPost } from './convert.js';
import { resolvePostFile } from '../plugins/blogs/editor/posts.js';

/**
 * Handles `POST api/posts/{blog}/{slug}/convert`: a flat post becomes a folder
 * post with the same slug and address. `{ baseVersion }` is optional.
 *
 * @param {object} options
 * @param {import('../plugins/blogs/editor/list.js').ListSite} options.site
 * @param {string} options.blogId
 * @param {string} options.slug
 * @param {{ baseVersion?: unknown }} options.data The parsed body.
 * @returns {{ status: number, body: unknown }} 200 with the new text and version; 409 with the version when the post changed on disk.
 * @throws {ConvertError}
 */
export function convertApi({ site, blogId, slug, data }) {
  const found = resolvePostFile({ timezone: site.timezone, blogs: site.blogs ?? [] }, blogId, slug);
  if (data.baseVersion !== undefined && typeof data.baseVersion !== 'string') {
    throw new ConvertError(400, 'The body may hold "baseVersion" as a string.');
  }
  const result = convertPost({
    source: { file: found.file, slug: found.slug, kind: found.kind, dir: found.dir },
    baseVersion: data.baseVersion,
    timezone: site.timezone,
  });
  if (!result.ok) return { status: 409, body: { version: result.version } };
  return {
    status: 200,
    body: { slug: result.source.slug, kind: 'folder', text: result.text, version: result.version, problems: result.problems },
  };
}
