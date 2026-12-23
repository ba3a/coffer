/**
 * The media surfaces of the blogs (specs/plugins.md, section 8). The module
 * imports nothing, so that the registry of the core can read it too.
 */
export const BLOG_SURFACES = Object.freeze({
  'post-body': Object.freeze({}),
  /** A single file that the front matter names, not a Markdown text. */
  'post-cover': Object.freeze({ text: /** @type {const} */ (false) }),
});
