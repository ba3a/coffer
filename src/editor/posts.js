import { discoverPosts } from '../content/posts.js';
import { assertInside, assertSafeName } from './safe-path.js';

/**
 * Finds posts for the editor by blog id and slug. The browser never gives a
 * path.
 */

/** Error for an unknown blog or post. */
export class NotFoundError extends Error {
  /**
   * @param {string} message
   */
  constructor(message) {
    super(message);
    this.name = 'NotFoundError';
  }
}

/**
 * @typedef {object} EditorSite
 * @property {string} [timezone]
 * @property {{ id: string, dir: string }[]} blogs
 */

/**
 * Resolves `{blog, slug}` to a post, in preview mode (drafts and scheduled
 * posts included).
 *
 * @param {EditorSite} site
 * @param {string} blogId
 * @param {string} slug
 * @returns {{ blog: { id: string, dir: string }, post: import('../content/posts.js').Post, file: string }}
 * @throws {import('./safe-path.js').UnsafePathError} For an unsafe slug.
 * @throws {NotFoundError} For an unknown blog or slug.
 */
export function resolvePost(site, blogId, slug) {
  assertSafeName(slug);
  const blog = site.blogs.find((candidate) => candidate.id === blogId);
  if (blog === undefined) {
    throw new NotFoundError(`Blog "${blogId}" not found.`);
  }
  const posts = discoverPosts(blog.dir, { timezone: site.timezone });
  const post = posts.find((candidate) => candidate.slug === slug);
  if (post === undefined) {
    throw new NotFoundError(`Post "${slug}" not found in blog "${blogId}".`);
  }
  assertInside(blog.dir, post.file);
  return { blog, post, file: post.file };
}
