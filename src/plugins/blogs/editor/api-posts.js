import { EditorInputError } from '../../api.js';
import { NewPostError, createPost, splitTags } from '../new-post.js';

/**
 * Creates a folder post with `createPost`, the code of `coffer new`, so the
 * file, the errors and the never-overwrite rule are the same.
 *
 * @param {import('../../api.js').EditorContext} ectx
 * @param {{ title: string, values: Record<string, unknown> }} input `values`: `date`, `tags` (a list or a text) and `slug`.
 * @returns {{ id: string }} The slug.
 * @throws {EditorInputError} For bad input, and with `conflict` when the post exists.
 */
export function createPostDocument(ectx, { title, values }) {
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
    const given = values.tags;
    /** @type {string[] | undefined} */
    let tags;
    if (Array.isArray(given) && given.every((tag) => typeof tag === 'string')) tags = given;
    else if (typeof given === 'string') tags = splitTags(given);
    else if (given !== undefined && given !== null) throw new NewPostError(['"tags" must be a list of strings or a string.']);
    const slug = optionalString(values.slug, 'slug');
    // The editor refuses ".." in a name, so it could not open such a post.
    if (slug?.includes('..')) throw new NewPostError([`the slug "${slug}" must not have ".."`]);
    const post = createPost({
      blog: ectx.instance.options,
      timezone: ectx.site.timezone ?? 'UTC',
      title,
      date: optionalString(values.date, 'date'),
      tags,
      slug,
      now: ectx.mode.now,
    });
    return { id: post.slug };
  } catch (error) {
    if (!(error instanceof NewPostError)) throw error;
    const conflict = error.errors.some((message) => message.includes('already exists'));
    throw new EditorInputError(error.errors, { conflict });
  }
}
