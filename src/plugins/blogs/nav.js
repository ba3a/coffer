/**
 * What one blog adds to the navigation and to the head of every page
 * (specs/plugins.md, section 9.2).
 */

import { feedUrlFor, searchPageUrl } from '../api.js';
import { blogUrl } from './urls.js';

/**
 * The entries of one blog: its index and its search page.
 *
 * @param {unknown} _data
 * @param {any} ctx
 */
export function navEntries(_data, ctx) {
  const blog = /** @type {import('./config.js').BlogConfig} */ (ctx.instance.options);
  return [
    { rank: 30, label: blog.title, url: blogUrl(blog) },
    {
      rank: 60,
      label: ctx.instances.length > 1 ? ctx.t('nav.search_blog', { title: blog.title }) : ctx.t('nav.search'),
      url: searchPageUrl(blogUrl(blog)),
    },
  ];
}

/**
 * The feed of one blog, which every page advertises.
 *
 * @param {unknown} _data
 * @param {any} ctx
 */
export function feedLinks(_data, ctx) {
  const blog = /** @type {import('./config.js').BlogConfig} */ (ctx.instance.options);
  return [{ url: feedUrlFor(blogUrl(blog)), title: ctx.t('feeds.blog', { title: blog.title }) }];
}
