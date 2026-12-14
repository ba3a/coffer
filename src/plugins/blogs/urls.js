/** The addresses of a blog and of its posts. */

/**
 * Site-relative URL of a blog: `/journal/`, or `/` for a blog at the root.
 *
 * @param {Pick<import('./config.js').BlogConfig, 'prefix'>} blog
 * @returns {string}
 */
export function blogUrl(blog) {
  return blog.prefix === '' ? '/' : `/${blog.prefix}/`;
}

/**
 * Site-relative URL of a post. It depends on the blog prefix and the slug
 * only, never on the date or the tags.
 *
 * @param {Pick<import('./config.js').BlogConfig, 'prefix'>} blog
 * @param {string} slug
 * @returns {string}
 */
export function postUrl(blog, slug) {
  return `${blogUrl(blog)}${slug}/`;
}
