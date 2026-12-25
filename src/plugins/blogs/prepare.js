/**
 * The phase `prepare` of one blog (specs/plugins.md, sections 6 and 14.1): its
 * tags and their metadata policy, the tracks, the text of every post and the
 * service `posts`.
 */

import { relative, resolve, sep } from 'node:path';

import { escapeHtml, isTagWithin, loadTracks, normalizeTag, resolvePostTypography, typesetTitle } from '../api.js';
import { discoveredBy } from './discover.js';
import { addedTo, pageAdditions } from './extensions.js';
import { isPublished } from './posts.js';
import { buildSeries, loadSeriesMeta } from './series.js';
import { loadTagMeta, tagName, tagUrl, withSpelledNames } from './tags.js';
import { blogUrl, postUrl } from './urls.js';
import { postView, seriesViews } from './views.js';

/** @typedef {import('./posts.js').Post} Post */
/** @typedef {import('../../markdown/render.js').RenderResult} RenderedPost */

/**
 * One post as other plugins see it, through the service `posts`.
 *
 * @typedef {object} PostView
 * @property {string} blog Id of the blog.
 * @property {string} slug
 * @property {string} url
 * @property {string} file Absolute path of the Markdown file.
 * @property {string} title
 * @property {string} titleHtml The title as the page shows it, typeset and escaped for HTML.
 * @property {string} date ISO 8601 moment of publication.
 * @property {string} summary Empty when the post has none.
 * @property {readonly string[]} tags
 * @property {Readonly<Record<string, unknown>>} extra The values of the keys added with `posts.frontMatter.add`, without
 *   those that a validator refused.
 * @property {boolean} published False for a post that is only built because of preview mode.
 * @property {string | null} card The picture of the post in link previews; null until the page of the post is written.
 * @property {number} readingMinutes
 * @property {readonly TagLink[]} tagLinks
 * @property {boolean} draft
 * @property {boolean} unpublished The opposite of `published`.
 * @property {import('./views.js').SeriesView | null} series
 * @property {'summary' | 'full'} index How list pages show the post.
 */

/** A tag and its page. @typedef {Readonly<{ path: string, name: string, url: string }>} TagLink */

/** `file` is the absolute path. A post that is not a draft is scheduled. @typedef {Readonly<{ title: string, file: string, draft: boolean }>} UnpublishedPost */

/**
 * The service `posts` of one blog.
 *
 * @typedef {object} PostsService
 * @property {Readonly<{ id: string, title: string, url: string, lang: string }>} blog
 * @property {() => readonly PostView[]} all Every post that the build writes, newest first.
 * @property {(file: string) => PostView | undefined} byFile A relative path is read from the folder of the configuration file.
 * @property {(post: Pick<PostView, 'url'>) => Readonly<import('../../feeds.js').FeedEntry> | undefined} feedEntry The feed
 *   entry of a published post; undefined until its page is written, and for another post.
 * @property {(tag: string) => TagLink | undefined} tagLink The page of a tag, also of the parent of one; undefined when the
 *   blog has no such page. The tag may be as an author writes it.
 * @property {(tag: string) => readonly UnpublishedPost[]} unpublishedPosts The drafts and scheduled posts with the tag or
 *   one below it, newest first, also those that the build does not write.
 */

/**
 * What `prepare` of a blog makes for its `pages`. It is not part of the service.
 *
 * @typedef {object} BlogBuild
 * @property {Post[]} found Every post of the blog.
 * @property {Post[]} selected Those that the build writes, newest first.
 * @property {Map<Post, RenderedPost>} rendered The text of each post, its links as written.
 * @property {Map<Post, RenderedPost>} listRendered The text for list pages of each post whose effective `index` is `full`.
 * @property {Map<Post, import('../../core/text-media.js').TextMedia>} media
 * @property {Map<Post, import('../../core/text-media.js').PageImages>} pages
 * @property {Map<Post, import('../../geo/gpx.js').LoadedTrack[]>} tracks
 * @property {ReturnType<typeof loadTagMeta>} tagMeta
 * @property {() => { meta: ReturnType<typeof loadSeriesMeta>, list: ReturnType<typeof buildSeries>, views: ReturnType<typeof seriesViews> }} series
 *   Reads `series.yaml` when first asked.
 * @property {(post: Post) => ReturnType<typeof pageAdditions>} additionsOf What `page.add` gives for the page of a post.
 * @property {(post: Post, card: string) => void} setCard
 * @property {(post: Post, entry: import('../../feeds.js').FeedEntry) => void} setFeedEntry
 * @property {() => ReturnType<typeof postView>[]} listViews The posts as list pages show them, newest first.
 */

/** @type {WeakMap<object, BlogBuild>} By the context of the instance. */
const prepared = new WeakMap();

/** What `prepare` of an instance made, for its `pages`. @param {object} ctx */
export const preparedBy = (ctx) => /** @type {BlogBuild} */ (prepared.get(ctx));

/** @param {any} ctx */
export async function prepare(ctx) {
  const blog = /** @type {import('./config.js').BlogConfig} */ (ctx.instance.options);
  const { configDir } = ctx.paths;
  const shown = (/** @type {string} */ file) => relative(configDir, file).split(sep).join('/');
  const { found, selected, refused } = discoveredBy(ctx);

  // The tags decide the metadata policy of the images, so they are read before the first image is processed.
  const read = loadTagMeta(blog.dir);
  const tagMeta = { ...read, meta: withSpelledNames(read.meta, selected.flatMap((post) => post.tagSpellings ?? post.tags)) };
  const resolver = ctx.images.createResolver(tagMeta.meta, tagMeta.file);
  /** @type {BlogBuild['rendered']} */
  const rendered = new Map();
  /**
   * The body of each post whose effective `index` is `full`, rendered for a
   * list page: headings one level lower, ids prefixed with the slug.
   */
  const listRendered = new Map();
  /** @type {BlogBuild['media']} */
  const media = new Map();
  /** @type {BlogBuild['pages']} */
  const pages = new Map();
  /** @type {BlogBuild['tracks']} */
  const tracks = new Map();
  for (const post of selected) {
    const page = ctx.images.pageImagesOf(post.file, post, resolver);
    pages.set(post, page);
    // A single-file post has no folder of its own, so only the files it lists are its tracks.
    const loaded = loadTracks({
      dir: post.dir,
      listed: post.kind === 'file' ? (post.tracks ?? []) : post.tracks,
      show: shown,
      tolerance: ctx.site.tracks.tolerance,
      elevationThreshold: ctx.site.tracks.elevationThreshold,
    });
    for (const error of loaded.errors) ctx.report.error(error.file, error.reason);
    tracks.set(post, loaded.tracks);
    page.tracks = loaded.tracks.length;
    // Both renders of a full post share it, so each image is processed, published and reported once and each local video is copied once.
    const own = ctx.media.forText('post-body', { lookup: ctx.media.contentLookup(post.file), pageUrl: postUrl(blog, post.slug), page });
    media.set(post, own);
    // The page of the post is finished later: its links, maps and videos need what only the pages have.
    const options = { file: post.file, startLine: post.bodyLine, typography: resolvePostTypography(ctx.site, blog, post), finish: false, initial: true };
    rendered.set(post, await ctx.media.renderText('post-body', post.body, own, { ...options, sourceLines: ctx.mode.edit }));
    // A full post is rendered twice, as a page and for list pages.
    if ((post.index ?? blog.index.type) !== 'full') continue;
    listRendered.set(post, await ctx.media.renderText('post-body', post.body, own, { ...options, headingShift: 1, idPrefix: `${post.slug}-`, linkCheck: false }));
  }

  /** @type {Map<Post, string>} */
  const cards = new Map();
  /** @type {Map<string, Readonly<import('../../feeds.js').FeedEntry>>} */
  const feedEntries = new Map();
  /** @type {ReturnType<BlogBuild['series']> | undefined} */
  let seriesRead;
  const series = () => {
    if (seriesRead === undefined) {
      const meta = loadSeriesMeta(blog.dir);
      const list = buildSeries(selected, meta.meta);
      seriesRead = { meta, list, views: seriesViews(list, blog, ctx.site.urls.series) };
    }
    return seriesRead;
  };

  /** @param {string} path @returns {TagLink} */
  const linkOf = (path) => Object.freeze({ path, name: tagName(path, tagMeta.meta), url: tagUrl(blogUrl(blog), ctx.site.urls.tags, path) });
  const hasTag = (/** @type {Post} */ post, /** @type {string} */ path) => post.tags.some((tag) => isTagWithin(tag, path));

  const { fields, adders } = addedTo(ctx);
  const views = new Map(
    selected.map((post) => {
      const published = isPublished(post, { now: ctx.mode.now });
      const extra = Object.fromEntries(
        fields
          .filter(({ key, default: fallback }) => (Object.hasOwn(post.frontMatter, key) || fallback !== undefined) && !refused.get(post)?.has(key))
          .map(({ key, default: fallback }) => [key, frozenCopy(Object.hasOwn(post.frontMatter, key) ? (post.frontMatter[key] ?? fallback ?? null) : fallback)]),
      );
      /** @type {PostView} */
      const view = Object.freeze({
        blog: blog.id,
        slug: post.slug,
        url: postUrl(blog, post.slug),
        file: post.file,
        title: post.title,
        titleHtml: escapeHtml(typesetTitle(post.title, resolvePostTypography(ctx.site, blog, post))),
        date: post.date.toISOString(),
        summary: post.summary ?? '',
        tags: Object.freeze([...post.tags]),
        extra: Object.freeze(extra),
        published,
        get card() {
          return cards.get(post) ?? null;
        },
        readingMinutes: /** @type {RenderedPost} */ (rendered.get(post)).readingMinutes,
        tagLinks: Object.freeze(post.tags.map(linkOf)),
        draft: post.draft,
        unpublished: !published,
        get series() {
          const found = series().views.get(post);
          return found === undefined ? null : frozenCopy(found);
        },
        index: post.index ?? blog.index.type,
      });
      return [post, view];
    }),
  );
  const all = Object.freeze([...views.values()]);

  /** @type {PostsService} */
  const service = {
    blog: Object.freeze({ id: blog.id, title: blog.title, url: blogUrl(blog), lang: blog.lang }),
    all: () => all,
    byFile: (file) => {
      const wanted = resolve(configDir, file);
      return all.find((view) => resolve(view.file) === wanted);
    },
    feedEntry: (post) => feedEntries.get(post.url),
    tagLink: (tag) => {
      const path = normalizeTag(tag);
      return path !== undefined && selected.some((post) => hasTag(post, path)) ? linkOf(path) : undefined;
    },
    unpublishedPosts: (tag) => {
      const path = normalizeTag(tag);
      const waiting = path === undefined ? [] : found.filter((post) => hasTag(post, path) && !isPublished(post, { now: ctx.mode.now }));
      return Object.freeze(waiting.map(({ title, file, draft }) => Object.freeze({ title, file, draft })));
    },
  };
  /** @type {BlogBuild} */
  const data = {
    found,
    selected,
    rendered,
    listRendered,
    media,
    pages,
    tracks,
    tagMeta,
    series,
    additionsOf: (post) => pageAdditions(adders, /** @type {PostView} */ (views.get(post))),
    setCard: (post, card) => cards.set(post, card),
    setFeedEntry: (post, entry) => feedEntries.set(postUrl(blog, post.slug), frozenCopy(entry)),
    listViews: () =>
      selected.map((post) =>
        postView(
          post,
          postUrl(blog, post.slug),
          /** @type {RenderedPost} */ (rendered.get(post)).readingMinutes,
          !isPublished(post, { now: ctx.mode.now }),
          post.tags.map(linkOf),
          null,
          blog.index.type,
        ),
      ),
  };
  prepared.set(ctx, data);
  ctx.services.provide('posts', service);
}

/**
 * A frozen copy of a value of the front matter, or of a view.
 *
 * @param {any} value
 * @returns {any}
 */
function frozenCopy(value) {
  const copy = structuredClone(value);
  const freeze = (/** @type {any} */ item) => {
    if (typeof item === 'object' && item !== null) {
      Object.values(item).forEach(freeze);
      Object.freeze(item);
    }
  };
  freeze(copy);
  return copy;
}
