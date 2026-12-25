/** The posts about an item, found by its tags (specs/catalogs.md, section 8). */

import { relative } from 'node:path';

import { isTagWithin, normalizeTag, posix } from '../api.js';

/** @typedef {import('./items.js').Item} Item */

/** @param {any} ctx @returns {readonly any[]} The service `posts` of each blog. */
const blogsOf = (ctx) => ctx.services.all('posts');

/** @param {any} ctx @param {string} path */
const shown = (ctx, path) => posix(relative(ctx.paths.configDir, path));

/** The tags of an item as written, each once. @param {Item} item @returns {Map<string, string>} By normalized tag. */
function tagsOf(item) {
  /** @type {Map<string, string>} */
  const tags = new Map();
  for (const tag of /** @type {string[]} */ (item.values.tags ?? [])) {
    const path = /** @type {string} */ (normalizeTag(tag));
    if (!tags.has(path)) tags.set(path, tag);
  }
  return tags;
}

/**
 * Warns once about a catalog whose items have tags on a site without a blog.
 *
 * @param {any} ctx
 * @param {readonly Item[]} items
 */
export function warnWithoutBlog(ctx, items) {
  const { id, dir } = ctx.instance.options;
  if (blogsOf(ctx).length > 0 || !items.some((item) => tagsOf(item).size > 0)) return;
  ctx.report.warning(shown(ctx, dir), `tags: the site has no blog, so the items of the catalog "${id}" list no posts`);
}

/**
 * What the page of an item shows of the blogs. A tag that no published post has gives a warning.
 *
 * @param {any} ctx
 * @param {Item} item
 */
export function postsAbout(ctx, item) {
  const blogs = blogsOf(ctx);
  const tags = tagsOf(item);
  // A preview has the drafts too, and an item never lists one.
  const published = blogs.flatMap((blog) => blog.all().filter((/** @type {any} */ post) => post.published));
  const having = (/** @type {string} */ path) => published.filter((post) => post.tags.some((/** @type {string} */ tag) => isTagWithin(tag, path)));

  /** A post that several tags find is there once. @type {Set<any>} */
  const found = new Set();
  const tagLinks = [];
  for (const [path, tag] of tags) {
    const posts = having(path);
    posts.forEach((post) => found.add(post));
    if (posts.length === 0 && blogs.length > 0) {
      const waiting = blogs.flatMap((blog) => blog.unpublishedPosts(tag));
      const names = waiting.map(({ title, file, draft }) => `"${title}" (${shown(ctx, file)}, ${draft ? 'draft' : 'scheduled'})`);
      const reason = names.length === 0 ? '' : `; only unpublished posts have it: ${names.join(', ')}`;
      ctx.report.warning(shown(ctx, item.file), `tags: no published post has the tag "${tag}"${reason}`);
    }
    const links = blogs.flatMap((blog) => {
      const link = blog.tagLink(tag);
      return link === undefined ? [] : [{ name: link.name, url: link.url, blog: blog.blog.title }];
    });
    tagLinks.push(...links.map((link) => ({ ...link, blog: links.length > 1 ? link.blog : null })));
  }

  // The dates are all in the same ISO form, so their order is that of the text.
  const newest = [...found].sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.url < b.url ? -1 : 1));
  return {
    posts: newest.slice(0, ctx.instance.options.latestPosts).map(({ url, titleHtml, date, summary }) => ({ url, titleHtml, date, summary })),
    tagLinks,
  };
}
