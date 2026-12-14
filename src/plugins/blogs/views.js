/** What templates see of a post and of its series. */

import { seriesUrl } from './series.js';
import { blogUrl, postUrl } from './urls.js';

/** @typedef {import('./posts.js').Post} Post */

/**
 * The place of a post in its series, as templates see it.
 *
 * @typedef {object} SeriesView
 * @property {string} slug
 * @property {string} name
 * @property {string} url Address of the series page.
 * @property {number} number The "n" of "part n of m".
 * @property {number} count The "m" of "part n of m".
 * @property {{ title: string, url: string } | null} previous
 * @property {{ title: string, url: string } | null} next
 */

/**
 * The part of a post that templates see.
 *
 * @param {Post} post
 * @param {string} url
 * @param {number} readingMinutes
 * @param {boolean} unpublished True when the post is only built because of preview mode.
 * @param {{ path: string, name: string, url: string }[]} [tagLinks] The post's tags with their names and page addresses.
 * @param {SeriesView | null} [series] The post's place in its series.
 * @param {'summary' | 'full'} [blogIndex] The `index.type` of the post's blog, used when the post has no `index` of its own.
 *     The view has an empty `html`; a list page fills it for a post whose effective `index` is `full`.
 */
export function postView(post, url, readingMinutes, unpublished, tagLinks = [], series = null, blogIndex = 'summary') {
  return {
    slug: post.slug,
    url,
    title: post.title,
    date: post.date,
    tags: post.tags,
    tagLinks,
    summary: post.summary,
    index: post.index ?? blogIndex,
    html: '',
    draft: post.draft,
    unpublished,
    readingMinutes,
    series,
  };
}

/**
 * The place of every post of a series.
 *
 * @param {readonly import('./series.js').Series[]} seriesList
 * @param {import('./config.js').BlogConfig} blog
 * @param {string} segment The `urls.series` setting.
 * @returns {Map<Post, SeriesView>}
 */
export function seriesViews(seriesList, blog, segment) {
  /** @type {Map<Post, SeriesView>} */
  const views = new Map();
  for (const entry of seriesList) {
    for (const part of entry.parts) {
      views.set(part.post, {
        slug: entry.slug,
        name: entry.name,
        url: seriesUrl(blogUrl(blog), segment, entry.slug),
        number: part.number,
        count: entry.count,
        previous: part.previous ? { title: part.previous.title, url: postUrl(blog, part.previous.slug) } : null,
        next: part.next ? { title: part.next.title, url: postUrl(blog, part.next.slug) } : null,
      });
    }
  }
  return views;
}
