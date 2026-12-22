import { existsSync } from 'node:fs';

import { NotFoundError, assertInside, assertSafeName } from '../../api.js';
import { PostError, discoverPosts, listPostFiles, parsePostSource } from '../posts.js';

export { NotFoundError };

/**
 * Finds posts for the editor by blog id and slug. The browser never gives a
 * path.
 */

/**
 * @typedef {object} EditorSite
 * @property {string} [timezone]
 * @property {{ id: string, dir: string, prefix?: string }[]} blogs
 */

/**
 * Resolves `{blog, slug}` to a post, in preview mode (drafts and scheduled
 * posts included).
 *
 * @param {EditorSite} site
 * @param {string} blogId
 * @param {string} slug
 * @returns {{ blog: { id: string, dir: string }, post: import('../posts.js').Post, file: string }}
 * @throws {import('../../api.js').UnsafePathError} For an unsafe slug.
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
  assertInside(blog.dir, post.file, 'post');
  return { blog, post, file: post.file };
}

/**
 * Resolves `{blog, slug}` to the post file, also when its front matter is
 * broken, so the editor can open the file and fix it.
 *
 * @param {EditorSite} site
 * @param {string} blogId
 * @param {string} slug
 * @returns {{ blog: { id: string, dir: string, prefix?: string }, slug: string, kind: 'folder' | 'file', file: string, dir: string }}
 * @throws {import('../../api.js').UnsafePathError} For an unsafe slug.
 * @throws {NotFoundError} For an unknown blog or slug.
 */
export function resolvePostFile(site, blogId, slug) {
  assertSafeName(slug);
  const blog = site.blogs.find((candidate) => candidate.id === blogId);
  if (blog === undefined || !existsSync(blog.dir)) {
    throw new NotFoundError(`Blog "${blogId}" not found.`);
  }
  const entry = listPostFiles(blog.dir, []).find((candidate) => candidate.slug === slug);
  if (entry === undefined) {
    throw new NotFoundError(`Post "${slug}" not found in blog "${blogId}".`);
  }
  assertInside(blog.dir, entry.file, 'post');
  return { blog, ...entry };
}

/**
 * The problems of a post text: what `parsePostSource` reports, without the
 * file path in front.
 *
 * @param {{ file: string, slug: string, kind: 'folder' | 'file', dir: string }} source
 * @param {string} text
 * @param {string} [timezone]
 * @returns {string[]}
 */
export function postProblems(source, text, timezone) {
  try {
    parsePostSource({ ...source, text }, { timezone });
    return [];
  } catch (error) {
    if (!(error instanceof PostError)) throw error;
    const prefix = `${source.file}: `;
    return error.errors.map((message) => (message.startsWith(prefix) ? message.slice(prefix.length) : message));
  }
}

/**
 * The title of a post text with its own typography settings, which come before those of the blog.
 *
 * @param {Parameters<typeof postProblems>[0]} source
 * @param {string} text
 * @param {string} [timezone]
 * @returns {{ title: string, lang?: string, typography?: object } | null} Null for a text with errors.
 */
export function postTitleSettings(source, text, timezone) {
  try {
    const { title, lang, typography } = parsePostSource({ ...source, text }, { timezone });
    return { title, lang: lang ?? undefined, typography: typography ?? undefined };
  } catch (error) {
    if (!(error instanceof PostError)) throw error;
    return null;
  }
}
