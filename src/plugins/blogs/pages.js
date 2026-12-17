/**
 * The phase `pages` of one blog (specs/plugins.md, sections 6 and 14.1): the
 * page of every post, with its maps, videos, share summary, tracks, old
 * addresses, feed entry and manifest entry; then the lists and feeds of the blog.
 *
 * `post.njk` has the slot `post.after-body` at the end of a post, inside its
 * block `project_blocks`. Its data is `{ blog, slug, url }`: the id of the
 * blog, and the slug and address of the post. The `PostView` of the post is in
 * the service `posts` of that blog.
 */

import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import {
  BuildError,
  IMAGE_EXTENSIONS,
  ImageError,
  RESERVED_OUTPUT_NAMES,
  SHARE_FILE_NAME,
  SHARE_SCRIPT,
  addressPath,
  createFeedEntry,
  excerptOf,
  feedUrlFor,
  hashtagsFor,
  manifestVideoOf,
  renderShareText,
  resolvePostTypography,
  shareUrlFor,
  stillStandIn,
  typesetMeta,
  typesetTitle,
  withoutVideoPlaceholders,
} from '../api.js';
import { writeFeeds } from './feeds.js';
import { checkLists, writeLists } from './lists.js';
import { preparedBy } from './prepare.js';
import { seriesUrl } from './series.js';
import { tagName, tagUrl } from './tags.js';
import { isPublished } from './posts.js';
import { blogUrl, postUrl } from './urls.js';
import { postView } from './views.js';

/** @typedef {import('./posts.js').Post} Post */

const SOURCE_LINE_RE = / data-source-line="\d+"/g;

/**
 * What the lists and feeds of a blog take from the page of one post.
 *
 * @typedef {object} WrittenPost
 * @property {Post} post
 * @property {boolean} hasMap
 * @property {any[]} videos The videos of the text, with their titles and previews.
 * @property {import('../../feeds.js').FeedEntry | null} feedEntry Null for a post that is not published.
 */

/** @param {any} ctx */
export async function pages(ctx) {
  const blog = /** @type {import('./config.js').BlogConfig} */ (ctx.instance.options);
  const built = preparedBy(ctx);
  const tagTree = checkLists(ctx, built);

  const { configDir, contentDir, outDir } = ctx.paths;
  const shown = (/** @type {string} */ file) => relative(configDir, file).split(sep).join('/');
  const blogBase = blogUrl(blog);
  const tagsIndexUrl = tagUrl(blogBase, ctx.site.urls.tags);
  /** @param {string} path */
  const nameOf = (path) => tagName(path, built.tagMeta.meta);
  /** @param {string} path */
  const urlOf = (path) => tagUrl(blogBase, ctx.site.urls.tags, path);
  const { views: seriesOf } = built.series();

  /**
   * The preview image of a post: its cover, else a card with its title. A cover
   * that is a URL is used as it is; a cover that is a file beside the post is
   * resized like any other image and the 1200 pixel variant is used.
   *
   * @param {Post} post
   * @param {string} url Site-relative URL of the post.
   * @param {any} page Decides the metadata policy of the cover.
   * @returns {Promise<string>}
   */
  const previewImageOf = async (post, url, page) => {
    const file = shown(post.file);
    const cover = post.cover;
    const card = () => ctx.output.card(url, { title: post.title });
    if (cover === null) return card();
    if (/^https?:\/\//i.test(cover)) return cover;
    const source = resolve(dirname(post.file), cover);
    const inside = relative(contentDir, source);
    if (inside.startsWith('..') || isAbsolute(inside)) {
      ctx.images.warn(`${file}: cover: "${cover}" is outside the content directory; using a generated card`);
    } else if (!IMAGE_EXTENSIONS.includes(extname(source).toLowerCase())) {
      ctx.images.warn(`${file}: cover: "${cover}" must be one of ${IMAGE_EXTENSIONS.join(', ')}; using a generated card`);
    } else if (!existsSync(source) || !statSync(source).isFile()) {
      ctx.images.warn(`${file}: cover: "${cover}" does not exist; using a generated card`);
    } else {
      try {
        const policy = page.policyFor(addressPath(cover));
        const processed = await ctx.images.process(source, { location: policy.location.value, camera: policy.camera.value }, { notConvertible: 'it is the cover of a post' });
        ctx.images.publishImage(processed, url, 'cover', page, policy);
        return stillStandIn(processed).src;
      } catch (error) {
        if (!(error instanceof ImageError)) throw error;
        ctx.images.warn(`${file}: cover: "${cover}": ${error.message}; using a generated card`);
      }
    }
    return card();
  };

  /** @type {WrittenPost[]} */
  const written = [];
  /** The `posts` of the manifest. @type {import('../../build.js').ManifestPost[]} */
  const listed = [];
  for (const post of built.selected) {
    const url = postUrl(blog, post.slug);
    const shownFile = shown(post.file);
    ctx.urls.claim(url, {
      source: shownFile,
      type: 'post',
      // The configuration accepts a blog below a name that the build writes itself, such as "img".
      ...(RESERVED_OUTPUT_NAMES.includes(url.split('/')[1]) && { inReserved: true }),
    });
    const source = /** @type {import('../../markdown/render.js').RenderResult} */ (built.rendered.get(post));
    const rendered = { ...source, html: ctx.media.rewriteLinks(post.file, url, source.html) };
    const unpublished = !isPublished(post, { now: ctx.mode.now });
    const typography = resolvePostTypography(ctx.site, blog, post);
    const mapped = ctx.media.renderMaps(rendered, { file: post.file, tracks: built.tracks.get(post) ?? [], url, enabled: post.map !== false });
    const videos = await /** @type {import('../../core/text-media.js').TextMedia} */ (built.media.get(post)).resolveVideos(rendered.videos);
    // The text of the post for feeds: without maps, with the videos as feed readers can show them.
    // The marks of the source lines belong to the post page only.
    const feedSource = mapped.feedHtml.replace(SOURCE_LINE_RE, '');
    const feedHtml = ctx.media.fillVideos(feedSource, videos, { feed: true });
    // The text of the post for excerpts: without maps and videos, so no label of a video becomes part of a summary.
    const excerptHtml = withoutVideoPlaceholders(feedSource);

    /** A draft, or a post dated after `now` that is only built for a preview, never gets one. */
    let feedEntry = null;
    if (!unpublished) {
      feedEntry = createFeedEntry({
        baseUrl: ctx.site.baseUrl,
        url,
        title: post.title,
        date: post.date,
        summary: post.summary,
        html: feedHtml,
        excerptHtml,
        tags: post.tags.map((path) => ({ path, name: nameOf(path) })),
        tagsIndexUrl,
        typography,
      });
      built.setFeedEntry(post, feedEntry);
    }
    if (!unpublished && post.aliases.length > 0) {
      ctx.output.redirectFrom(url, post.aliases.map((alias) => postUrl(blog, alias)), shownFile);
    }

    const view = postView(
      post,
      url,
      rendered.readingMinutes,
      unpublished,
      post.tags.map((path) => ({ path, name: nameOf(path), url: urlOf(path) })),
      seriesOf.get(post) ?? null,
      blog.index.type,
    );
    const additions = built.additionsOf(post);
    const page = built.pages.get(post);
    const previewImage = await previewImageOf(post, url, page);
    built.setCard(post, previewImage);
    ctx.images.warnUnusedImageEntries(page);
    const file = `${url.slice(1)}index.html`;
    const folder = url.slice(1, -1);
    const assets = ctx.media.pageAssets(rendered, mapped.maps.length > 0);
    /**
     * The share summary of the post: its text, shown in the post and written to `share.txt`.
     * @type {{ text: string, url: string, file: string } | null}
     */
    let share = null;
    if (blog.shareSummary) {
      if (post.kind === 'folder' && readdirSync(post.dir).some((name) => name.toLowerCase() === SHARE_FILE_NAME)) {
        throw new BuildError(
          `${shownFile}: the file "${SHARE_FILE_NAME}" in the folder of the post would collide with the share summary the blog "${blog.id}" writes at ${shareUrlFor(url)} ("shareSummary: true"); rename the file or switch the share summary off`,
        );
      }
      share = {
        text: renderShareText({
          baseUrl: ctx.site.baseUrl,
          url,
          title: typesetMeta(post.title, typography),
          summary: typesetMeta(post.summary || excerptOf(excerptHtml), typography),
          hashtags: blog.shareHashtags ? hashtagsFor(post.tags.map(nameOf)) : [],
        }),
        url: shareUrlFor(url),
        file: `${folder}/${SHARE_FILE_NAME}`,
      };
      if (existsSync(join(outDir, ...share.file.split('/')))) {
        throw new BuildError(
          `${shownFile}: the share summary of the post (${share.url}) would overwrite a file the build has already written there`,
        );
      }
    }
    const lang = post.lang ?? blog.lang;
    ctx.output.page({
      url,
      type: 'post',
      template: 'post.njk',
      sitemap: !unpublished,
      search: !unpublished,
      modified: post.date,
      typography,
      // What the page loads is that of its own text and maps, given in "data".
      assets: false,
      meta: {
        title: post.title,
        description: post.summary || excerptOf(excerptHtml),
        image: previewImage,
        type: 'article',
        published: post.date,
        tags: view.tagLinks.map((tag) => tag.name),
      },
      data: {
        blog,
        feedLinks: [
          ...post.tags.map((path) => ({ url: feedUrlFor(urlOf(path)), title: ctx.t('feeds.tag', { tag: nameOf(path) }) })),
          ...(view.series
            ? [{ url: feedUrlFor(seriesUrl(blogBase, ctx.site.urls.series, view.series.slug)), title: ctx.t('feeds.series', { title: view.series.name }) }]
            : []),
          ...additions.feedLinks,
        ],
        post: { ...view, lang: lang === ctx.site.lang ? null : lang },
        ...additions.data,
        series: view.series,
        toc: rendered.toc,
        ...assets,
        scripts: share ? [...assets.scripts, SHARE_SCRIPT] : assets.scripts,
        share,
        page: {
          title: post.title,
          heading: typesetTitle(post.title, typography),
          description: post.summary ?? '',
          content: ctx.media.fillVideos(mapped.html, videos, { feed: false }),
        },
      },
    });
    if (share) ctx.output.beside(url, SHARE_FILE_NAME, share.text);
    /** @type {import('../../build.js').ManifestTrack[]} */
    const tracks = [];
    for (const track of built.tracks.get(post) ?? []) {
      // The GPX file goes out exactly as it came; the map draws the simplified GeoJSON.
      ctx.output.beside(url, `${track.name}.gpx`, track.bytes);
      ctx.output.beside(url, `${track.name}.geojson`, `${JSON.stringify(track.summary.geojson)}\n`);
      const { summary } = track;
      tracks.push({
        title: summary.title,
        source: shown(track.path),
        gpx: `${url}${encodeURIComponent(track.name)}.gpx`,
        geojson: `${url}${encodeURIComponent(track.name)}.geojson`,
        distanceMeters: Math.round(summary.distance),
        elevationGainMeters: summary.elevationGain === null ? null : Math.round(summary.elevationGain),
        highest:
          summary.highest === null
            ? null
            : {
                elevationMeters: Math.round(summary.highest.elevation),
                latitude: summary.highest.latitude,
                longitude: summary.highest.longitude,
              },
        points: summary.points,
        simplifiedPoints: summary.simplifiedPoints,
        bounds: summary.bounds,
      });
    }
    listed.push({
      blog: blog.id,
      slug: post.slug,
      url,
      file,
      source: shownFile,
      title: post.title,
      date: post.date.toISOString(),
      tags: post.tags,
      draft: post.draft,
      published: !unpublished,
      readingMinutes: rendered.readingMinutes,
      index: view.index,
      share: share ? { url: share.url, file: share.file } : null,
      series: view.series
        ? { slug: view.series.slug, number: view.series.number, count: view.series.count }
        : null,
      tracks,
      maps: mapped.maps.map((/** @type {{ summary: any }} */ map) => map.summary),
      videos: videos.map(manifestVideoOf),
    });
    written.push({ post, hasMap: mapped.maps.length > 0, videos, feedEntry });
  }
  ctx.manifest.set('posts', listed);
  writeLists(ctx, built, tagTree, written);
  writeFeeds(ctx, built, tagTree, written);
  // A post that waits for its date: the site must be built again then.
  for (const post of built.found) if (!post.draft) ctx.buildInfo.rebuildAt(post.date);
}
