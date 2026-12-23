/**
 * The lists of one blog (specs/plugins.md, section 14.1): the clash checks and
 * warnings before the pages of its posts, and after them the blog index, the
 * tag pages, the series pages and the search page.
 */

import { relative, sep } from 'node:path';

import {
  BLOG_FILTER,
  BuildError,
  FEED_FILE_NAME,
  PAGE_URL_NAME,
  RESERVED_OUTPUT_NAMES,
  SEARCH_DIR_NAME,
  SEARCH_URL_NAME,
  feedUrlFor,
  firstPageAliases,
  pageUrl,
  paginate,
  searchPageUrl,
  typesetTitle,
} from '../api.js';
import { isPublished } from './posts.js';
import { duplicatePositionWarnings, seriesUrl, unusedSeriesWarnings } from './series.js';
import { buildTagTree, tagName, tagPaths, tagUrl, unusedTagWarnings } from './tags.js';
import { blogUrl, postUrl } from './urls.js';

/** @typedef {import('./config.js').BlogConfig} BlogConfig */
/** @typedef {import('./posts.js').Post} Post */
/** @typedef {import('./prepare.js').BlogBuild} BlogBuild */
/** @typedef {import('../../markdown/render.js').RenderResult} RenderedPost */

/**
 * Claims an address of a list or of a feed of a blog. A blog may lie below the
 * prefix of another one (the second page of a blog at the root, beside a blog
 * "page"), so only a page at the very address is a collision. An address below
 * a name that the build writes itself is one that the configuration accepted.
 *
 * @param {any} ctx
 * @param {string} url
 * @param {string} type
 */
export function claimList(ctx, url, type) {
  // The index of a blog at the root is claimed in "discover".
  if (ctx.urls.holds(url)) return;
  const source = relative(ctx.paths.configDir, ctx.instance.options.dir).split(sep).join('/') || '.';
  ctx.urls.claim(url, {
    source,
    type,
    inPrefix: true,
    ...(RESERVED_OUTPUT_NAMES.includes(url.split('/')[1]) && { inReserved: true }),
  });
}

/**
 * Fails for a post or a tag whose address a list or a feed of the blog takes,
 * and warns about the entries of `tags.yaml` and `series.yaml`.
 *
 * @param {any} ctx
 * @param {BlogBuild} built
 * @returns {ReturnType<typeof buildTagTree>}
 * @throws {BuildError}
 */
export function checkLists(ctx, built) {
  const blog = /** @type {BlogConfig} */ (ctx.instance.options);
  const { configDir } = ctx.paths;
  const { urls } = ctx.site;
  const { selected, tagMeta } = built;
  const blogBase = blogUrl(blog);
  const shown = (/** @type {string} */ file) => relative(configDir, file).split(sep).join('/');

  const clash = selected.find((post) => post.slug === urls.tags);
  if (clash) {
    throw new BuildError(
      `${clash.file}: slug: "${clash.slug}" is the address of the tag pages of the blog "${blog.id}" (${tagUrl(blogBase, urls.tags)}); rename the post or change "urls.tags"`,
    );
  }
  if (selected.some((post) => post.slug === SEARCH_URL_NAME)) {
    throw new BuildError(
      `a post with the slug "${SEARCH_URL_NAME}" in the blog "${blog.id}" would collide with the blog's search page (${searchPageUrl(blogBase)}); rename the post`,
    );
  }
  if (urls.tags === SEARCH_URL_NAME || urls.series === SEARCH_URL_NAME) {
    throw new BuildError(
      `"urls.${urls.tags === SEARCH_URL_NAME ? 'tags' : 'series'}" is "${SEARCH_URL_NAME}", the address of the search page of the blog "${blog.id}" (${searchPageUrl(blogBase)}); choose another name`,
    );
  }
  if (selected.some((post) => post.slug === FEED_FILE_NAME)) {
    throw new BuildError(
      `a post with the slug "${FEED_FILE_NAME}" in the blog "${blog.id}" would collide with the blog's feed (${feedUrlFor(blogBase)}); rename the post`,
    );
  }
  if (blog.index.pageSize !== null) {
    const pageClash = selected.find((post) => post.slug === PAGE_URL_NAME);
    if (pageClash) {
      throw new BuildError(
        `${pageClash.file}: slug: "${pageClash.slug}" is the address of the pages of the paginated index of the blog "${blog.id}" (${blogBase}${PAGE_URL_NAME}/2/); rename the post`,
      );
    }
    if (urls.tags === PAGE_URL_NAME || urls.series === PAGE_URL_NAME) {
      throw new BuildError(
        `"urls.${urls.tags === PAGE_URL_NAME ? 'tags' : 'series'}" is "${PAGE_URL_NAME}", the address of the pages of the paginated index of the blog "${blog.id}" (${blogBase}${PAGE_URL_NAME}/2/); choose another name`,
      );
    }
  }
  const tagTree = buildTagTree(selected);
  const clashingTag = tagTree.all.find((node) => node.path.includes('/') && node.path.split('/').pop() === FEED_FILE_NAME);
  if (clashingTag) {
    throw new BuildError(
      `the tag "${clashingTag.path}" of the blog "${blog.id}" would collide with the feed of its parent; rename the tag`,
    );
  }
  if (blog.index.pageSize !== null) {
    // The pages after the first of a tag page are at `{tag}/page/n/`, which a tag of that path would share.
    const taken = new Set(tagTree.all.map((node) => node.path));
    for (const node of tagTree.all) {
      const pageCount = Math.ceil(node.posts.length / blog.index.pageSize);
      if (pageCount < 2) continue;
      for (let n = 1; n <= pageCount; n += 1) {
        const path = `${node.path}/${PAGE_URL_NAME}/${n}`;
        if (taken.has(path)) {
          throw new BuildError(
            `the tag "${path}" of the blog "${blog.id}" would collide with page ${n} of the tag "${node.path}" (${pageUrl(tagUrl(blogBase, urls.tags, node.path), n)}); rename the tag`,
          );
        }
      }
    }
  }
  if (tagMeta.file !== null) {
    const file = shown(tagMeta.file);
    for (const warning of [...tagMeta.warnings, ...unusedTagWarnings(tagMeta.file, tagMeta.meta, tagTree)]) {
      ctx.output.warn(warning.replace(tagMeta.file, file));
    }
  }

  const { meta: seriesMeta, list: seriesList } = built.series();
  if (seriesMeta.file !== null) {
    const file = shown(seriesMeta.file);
    for (const warning of [...seriesMeta.warnings, ...unusedSeriesWarnings(seriesMeta.file, seriesMeta.meta, seriesList)]) {
      ctx.output.warn(warning.replace(seriesMeta.file, file));
    }
  }
  for (const warning of duplicatePositionWarnings(seriesList, shown)) ctx.output.warn(warning);
  return tagTree;
}

/**
 * Writes the blog index, the tag pages, the series pages and, once every page
 * of the full-text index is known, the search page.
 *
 * @param {any} ctx
 * @param {BlogBuild} built
 * @param {ReturnType<typeof buildTagTree>} tagTree
 * @param {import('./pages.js').WrittenPost[]} written
 */
export function writeLists(ctx, built, tagTree, written) {
  const blog = /** @type {BlogConfig} */ (ctx.instance.options);
  const { site } = ctx;
  const { listRendered, tagMeta } = built;
  const blogBase = blogUrl(blog);
  /** @param {string} path */
  const nameOf = (path) => tagName(path, tagMeta.meta);
  /** @param {string} path */
  const urlOf = (path) => tagUrl(blogBase, site.urls.tags, path);
  const { list: seriesList } = built.series();
  const tagsIndexUrl = tagUrl(blogBase, site.urls.tags);
  /** @param {string} url @param {string} title */
  const feedLink = (url, title) => ({ url: feedUrlFor(url), title });

  /**
   * The post bodies that list pages show in full (`post.html`), by the address
   * of the post. Neither the table of contents, the series box, the project
   * blocks nor the share summary are part of them. Their videos show the
   * titles and previews of the post page under the ids of the list render.
   * @type {Map<string, { post: Post, url: string, rendered: RenderedPost, hasMap: boolean, videos: any[] }>}
   */
  const listBodies = new Map();
  for (const { post, hasMap, videos } of written) {
    const forLists = listRendered.get(post);
    if (!forLists) continue;
    const url = postUrl(blog, post.slug);
    listBodies.set(url, {
      post,
      url,
      rendered: forLists,
      // The maps are the same as on the post page; their problems were reported there.
      hasMap,
      // The same body, so the same videos in the same order; nothing is fetched again.
      videos: forLists.videos.map((video, index) => ({ ...videos[index], video })),
    });
  }

  const views = built.listViews();

  /** The maps of a post body on a list page, by post address and number of images before it (a map is drawn once per place). */
  const listMaps = new Map();
  /**
   * Puts the body into each post of a list page that shows its post in full
   * and returns what the page needs for those bodies. The page has one viewer:
   * the images of the bodies are listed in the order of the page, and the
   * links and map markers of each body count on from the images before it.
   * The result goes into the page's template variables.
   *
   * @template {{ url: string }} V
   * @param {V[]} listed The posts of the page, in order.
   * @returns {{ posts: (V & { html: string })[], scripts: string[], styles: string[], viewerData: string }}
   */
  const withBodies = (listed) => {
    /** @type {RenderedPost[]} */
    const texts = [];
    let offset = 0;
    let withMap = false;
    const posts = listed.map((view) => {
      const body = listBodies.get(view.url);
      if (!body) return { ...view, html: '' };
      const key = `${view.url}@${offset}`;
      let html = listMaps.get(key);
      if (html === undefined) {
        const mapped = ctx.media.renderMaps(body.rendered, {
          file: body.post.file,
          tracks: built.tracks.get(body.post) ?? [],
          url: body.url,
          enabled: body.post.map !== false,
          viewerOffset: offset,
          report: false,
        });
        html = ctx.media.fillVideos(mapped.html, body.videos, { feed: false });
        listMaps.set(key, html);
      }
      texts.push(body.rendered);
      offset += body.rendered.viewerImages.length;
      withMap ||= body.hasMap;
      return { ...view, html };
    });
    return { posts, ...ctx.media.pageAssets(texts, withMap) };
  };

  /**
   * Writes a list. A blog with a page size splits its lists (the index, every
   * tag page and every series page) into pages when they have more posts than
   * fit on one. The first page stays at the address of the list and the
   * non-canonical spelling of it redirects there. Feeds are never paginated.
   *
   * @template T
   * @param {object} list
   * @param {string} list.url Address of the list, ending in a slash.
   * @param {T[]} list.items
   * @param {string} list.title Title of the list; pages after the first add "(Page n of m)" to the one in the meta tags.
   * @param {'blog-index' | 'tag' | 'series'} list.type
   * @param {string} list.source What the redirect of the first page is for, in messages.
   * @param {string} list.template
   * @param {string} list.description For the meta tags.
   * @param {string} list.card Title of the title card.
   * @param {(listPage: import('../../pagination.js').ListPage<T>) => Record<string, unknown>} list.data
   * @param {boolean} [list.sitemap] Whether the sitemap lists the first page.
   */
  const writeListPages = ({ url, items, title, type, source, template, description, card, data, sitemap = true }) => {
    const listPages = paginate(items, blog.index.pageSize, url);
    for (const listPage of listPages) claimList(ctx, listPage.url, type);
    const firstAliases = firstPageAliases(url, listPages);
    if (firstAliases.length > 0) ctx.output.redirectFrom(url, firstAliases, source);
    for (const listPage of listPages) {
      const { pagination } = listPage;
      const metaTitle =
        pagination && pagination.page > 1
          ? `${title} (${ctx.t('pagination.page', { page: pagination.page, pages: pagination.pages })})`
          : title;
      ctx.output.page({
        url: listPage.url,
        type,
        template,
        title,
        sitemap: sitemap || listPage.url !== url,
        // What the page loads is that of its own texts, given in "data".
        assets: false,
        meta: { title: metaTitle, description, url: listPage.url, image: ctx.output.card(listPage.url, { title: card }) },
        data: data(listPage),
      });
    }
  };

  writeListPages({
    url: blogBase,
    items: views,
    title: blog.title,
    type: 'blog-index',
    source: `blog "${blog.id}"`,
    template: 'blog-index.njk',
    description: site.description,
    card: blog.title,
    data: (listPage) => ({
      blog,
      pageFeed: feedLink(blogBase, ctx.t('feeds.blog', { title: blog.title })),
      ...withBodies(listPage.items),
      pagination: listPage.pagination,
      tagsUrl: tagsIndexUrl,
      page: { title: blog.title, heading: typesetTitle(blog.title, site.resolvedTypography), description: site.description, content: '' },
    }),
  });

  // The posts of a tag page are the same objects as on the blog index, found
  // by their address.
  const viewByUrl = new Map(views.map((view) => [view.url, view]));
  const tagsTitle = ctx.t('tags.title');

  /**
   * @typedef {object} TagView
   * @property {string} path
   * @property {string} name
   * @property {string} description
   * @property {string} url
   * @property {number} count
   * @property {TagView[]} children
   */

  /**
   * @param {import('./tags.js').TagNode} node
   * @returns {TagView}
   */
  const treeView = (node) => ({
    path: node.path,
    name: nameOf(node.path),
    description: tagMeta.meta.get(node.path)?.description ?? '',
    url: urlOf(node.path),
    count: node.count,
    children: node.children.map(treeView),
  });

  claimList(ctx, tagsIndexUrl, 'tag-index');
  ctx.output.page({
    url: tagsIndexUrl,
    type: 'tag-index',
    template: 'tag-index.njk',
    assets: false,
    meta: { title: tagsTitle, description: site.description, url: tagsIndexUrl, image: ctx.output.card(tagsIndexUrl, { title: tagsTitle }) },
    data: {
      blog,
      tagsUrl: tagsIndexUrl,
      tree: tagTree.roots.map(treeView),
      page: { title: tagsTitle, description: '', content: '' },
    },
  });

  // The search page is written once every page that goes into the index is known: an index
  // with nothing in it cannot be searched, so then the page says there is nothing yet.
  const searchUrl = searchPageUrl(blogBase);
  claimList(ctx, searchUrl, 'search');
  ctx.output.defer((/** @type {boolean} */ searchable) => {
    const searchTitle = ctx.t('search.title');
    const title = `${searchTitle}: ${blog.title}`;
    ctx.output.page({
      url: searchUrl,
      type: 'search',
      template: 'search.njk',
      title: searchTitle,
      sitemap: false,
      assets: false,
      meta: { title, description: site.description, url: searchUrl, image: ctx.output.card(searchUrl, { title }) },
      data: {
        blog,
        tagsUrl: tagsIndexUrl,
        searchUrl,
        searchable,
        searchData: {
          bundle: `${ctx.templates.basePath}/${SEARCH_DIR_NAME}/`,
          filters: { [BLOG_FILTER]: blog.id },
          text: {
            searching: ctx.t('search.searching'),
            found: ctx.t('search.found'),
            none: ctx.t('search.none'),
            error: ctx.t('search.error'),
          },
        },
        scripts: searchable ? [`/${SEARCH_DIR_NAME}/pagefind-modular-ui.js`, '/assets/search.js'] : [],
        page: { title: searchTitle, description: '', content: '' },
      },
    });
  });

  /** @type {Record<string, unknown>[]} */
  const tags = [];
  for (const node of tagTree.all) {
    const view = treeView(node);
    const tagPostUrls = node.posts.map((post) => postUrl(blog, post.slug));
    const tagFeed = feedLink(view.url, ctx.t('feeds.tag', { tag: view.name }));
    writeListPages({
      sitemap: node.posts.some((post) => isPublished(post, { now: ctx.mode.now })),
      url: view.url,
      items: tagPostUrls.flatMap((address) => viewByUrl.get(address) ?? []),
      title: view.name,
      type: 'tag',
      source: `tag "${node.path}" of blog "${blog.id}"`,
      template: 'tag.njk',
      description: view.description,
      card: view.name,
      data: (listPage) => ({
        blog,
        feedLinks: [tagFeed],
        pageFeed: tagFeed,
        tagsUrl: tagsIndexUrl,
        tag: view,
        ancestors: tagPaths(node.path)
          .slice(0, -1)
          .map((path) => ({ path, name: nameOf(path), url: urlOf(path) })),
        children: view.children,
        ...withBodies(listPage.items),
        pagination: listPage.pagination,
        page: { title: view.name, description: view.description, content: '' },
      }),
    });
    tags.push({
      blog: blog.id,
      path: node.path,
      url: view.url,
      file: `${view.url.slice(1)}index.html`,
      name: view.name,
      count: node.count,
      posts: tagPostUrls,
    });
  }
  ctx.manifest.set('tags', tags);

  /** @type {Record<string, unknown>[]} */
  const series = [];
  for (const entry of seriesList) {
    const url = seriesUrl(blogBase, site.urls.series, entry.slug);
    const seriesFeed = feedLink(url, ctx.t('feeds.series', { title: entry.name }));
    writeListPages({
      sitemap: entry.parts.some((part) => isPublished(part.post, { now: ctx.mode.now })),
      url,
      items: entry.parts.flatMap((part) => {
        const view = viewByUrl.get(postUrl(blog, part.post.slug));
        return view ? [{ ...view, part: part.number }] : [];
      }),
      title: entry.name,
      type: 'series',
      source: `series "${entry.slug}" of blog "${blog.id}"`,
      template: 'series.njk',
      description: entry.description ?? '',
      card: entry.name,
      data: (listPage) => ({
        blog,
        feedLinks: [seriesFeed],
        pageFeed: seriesFeed,
        ...withBodies(listPage.items),
        pagination: listPage.pagination,
        series: {
          slug: entry.slug,
          name: entry.name,
          description: entry.description ?? '',
          url,
          count: entry.count,
        },
        page: { title: entry.name, description: entry.description ?? '', content: '' },
      }),
    });
    series.push({
      blog: blog.id,
      slug: entry.slug,
      url,
      file: `${url.slice(1)}index.html`,
      name: entry.name,
      count: entry.count,
      posts: entry.parts.map((part) => postUrl(blog, part.post.slug)),
    });
  }
  ctx.manifest.set('series', series);
}
