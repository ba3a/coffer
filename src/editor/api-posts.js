import { ConvertError, convertPost } from './convert.js';
import { NotFoundError, resolvePostFile } from './posts.js';
import { createPost, NewPostError, splitTags } from '../plugins/blogs/new-post.js';

/**
 * Handles `POST api/posts`: `{ blog, title, date?, tags?, slug? }` creates a
 * folder post with `createPost`, the code of `coffer new`, so the file, the
 * errors and the never-overwrite rule are the same.
 *
 * @param {object} options
 * @param {import('./list.js').ListSite} options.site
 * @param {Record<string, unknown>} options.data The parsed body.
 * @param {Date} [options.now]
 * @returns {{ status: number, body: unknown }} 201 with `{ blog, slug }`; 400 with `error` and `errors` for bad input; 409 when the post exists.
 * @throws {NotFoundError} For an unknown blog.
 */
export function createPostApi({ site, data, now }) {
  /**
   * @param {unknown} value
   * @param {string} name
   * @returns {string | undefined}
   */
  const optionalString = (value, name) => {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string') throw new NewPostError([`"${name}" must be a string.`]);
    // An empty field means "not given", as an omitted option does for `coffer new`.
    return value.trim() === '' ? undefined : value;
  };
  try {
    if (typeof data.blog !== 'string') throw new NewPostError(['The body needs "blog" as a string.']);
    if (typeof data.title !== 'string') throw new NewPostError(['The body needs "title" as a string.']);
    const blog = (site.blogs ?? []).find((candidate) => candidate.id === data.blog);
    if (blog === undefined) throw new NotFoundError(`Blog "${data.blog}" not found.`);
    /** @type {string[] | undefined} */
    let tags;
    if (Array.isArray(data.tags) && data.tags.every((tag) => typeof tag === 'string')) tags = data.tags;
    else if (typeof data.tags === 'string') tags = splitTags(data.tags);
    else if (data.tags !== undefined && data.tags !== null) throw new NewPostError(['"tags" must be a list of strings or a string.']);
    const post = createPost({
      blog: /** @type {import('../config.js').BlogConfig} */ (/** @type {unknown} */ (blog)),
      timezone: site.timezone ?? 'UTC',
      title: data.title,
      date: optionalString(data.date, 'date'),
      tags,
      slug: optionalString(data.slug, 'slug'),
      now,
    });
    return { status: 201, body: { blog: blog.id, slug: post.slug } };
  } catch (error) {
    if (!(error instanceof NewPostError)) throw error;
    const exists = error.errors.some((message) => message.includes('already exists'));
    return { status: exists ? 409 : 400, body: { error: error.errors.join('\n'), errors: error.errors } };
  }
}

/**
 * Handles `POST api/posts/{blog}/{slug}/convert`: a flat post becomes a folder
 * post with the same slug and address. `{ baseVersion }` is optional.
 *
 * @param {object} options
 * @param {import('./list.js').ListSite} options.site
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
