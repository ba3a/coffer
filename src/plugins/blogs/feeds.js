/**
 * The feeds of one blog (specs/plugins.md, section 14.1): that of the blog, of
 * each tag and of each series. They list published posts only, so a draft or a
 * future-dated post that a preview build renders never reaches them.
 */

import { feedUrlFor } from '../api.js';
import { claimList } from './lists.js';
import { seriesUrl } from './series.js';
import { tagName, tagUrl } from './tags.js';
import { blogUrl } from './urls.js';

/**
 * @param {any} ctx
 * @param {import('./prepare.js').BlogBuild} built
 * @param {ReturnType<typeof import('./tags.js').buildTagTree>} tagTree
 * @param {import('./pages.js').WrittenPost[]} written
 */
export function writeFeeds(ctx, built, tagTree, written) {
  const blog = /** @type {import('./config.js').BlogConfig} */ (ctx.instance.options);
  const { site } = ctx;
  const { tagMeta } = built;
  const blogBase = blogUrl(blog);
  const feedEntries = new Map(written.flatMap(({ post, feedEntry }) => (feedEntry ? [[post, feedEntry]] : [])));
  const blogTitle = blog.title === site.title ? site.title : `${blog.title} | ${site.title}`;

  /** @param {Record<string, unknown> & { page: string }} feed */
  const write = (feed) => {
    const url = feedUrlFor(feed.page);
    claimList(ctx, url, 'feed');
    ctx.output.listFeed(url, feed);
  };

  write({ kind: 'blog', page: blogBase, title: blogTitle, subtitle: site.description, entries: [...feedEntries.values()], limit: site.feeds.limit });
  for (const node of tagTree.all) {
    write({
      kind: 'tag',
      page: tagUrl(blogBase, site.urls.tags, node.path),
      title: `${tagName(node.path, tagMeta.meta)} | ${blogTitle}`,
      subtitle: tagMeta.meta.get(node.path)?.description ?? '',
      entries: node.posts.flatMap((post) => feedEntries.get(post) ?? []),
      limit: site.feeds.limit,
      tag: node.path,
    });
  }
  for (const entry of built.series().list) {
    write({
      kind: 'series',
      page: seriesUrl(blogBase, site.urls.series, entry.slug),
      title: `${entry.name} | ${blogTitle}`,
      subtitle: entry.description ?? '',
      entries: entry.parts.flatMap((part) => feedEntries.get(part.post) ?? []),
      limit: null,
      series: entry.slug,
    });
  }
}
