/** The syntax of a name that becomes part of a URL and of a file name. */
export const SLUG_RE = /^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u;

/** The syntax of a project's slug, which is the name of its folder and the last segment of its URL. */
export const PROJECT_SLUG_RE = /^[a-z0-9][a-z0-9_-]*$/;

/**
 * Normalizes a tag to a lowercase slash path. Every segment becomes part of a
 * URL and of a file name, so it must be made of letters, digits, ".", "_" and
 * "-" and start with a letter or a digit (which also rules out "." and "..").
 *
 * @param {string} tag
 * @returns {string | undefined} The normalized tag, or undefined when a segment is empty or unusable.
 */
export function normalizeTag(tag) {
  const segments = tag.split('/').map((segment) => segment.trim().toLowerCase());
  return segments.every((segment) => SLUG_RE.test(segment))
    ? segments.join('/')
    : undefined;
}
