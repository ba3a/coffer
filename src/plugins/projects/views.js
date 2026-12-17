/**
 * What the pages of the projects share (specs/plugins.md, section 14.2): the text of each page with its links
 * resolved, which posts are about which project, and the view of each project that templates get.
 *
 * It is made once, when the first page of a post asks for the blocks of its projects or when the pages of the
 * projects are written, whichever comes first. Both are after the link check and before any page of a post is
 * written: a post ends with the blocks of its projects.
 */

import { feedUrlFor, projectsNamedBy, typesetTitle } from '../api.js';
import { fillReadmeSections } from './docs/readme.js';
import { PROJECT_BLOCK_POSTS, newestFirst, projectsOfPost } from './project-posts.js';
import { projectStyle } from './project-style.js';
import { stateOf } from './state.js';

/**
 * @typedef {object} Views
 * @property {ReturnType<typeof projectViewsOf>} views One for each project, in the order of the projects.
 * @property {Map<string, string[]>} aboutUrl The slugs of the projects that each post is about, by the address of the post.
 * @property {(url: string) => { data: { projectBlocks: any[] }, feedLinks: any[] }} additionsOf What the page of a post gets.
 * @property {boolean} hasProjectFeeds Whether the projects have feeds: the site has a blog, which holds the posts they list.
 * @property {Map<string, import('./project-posts.js').ProjectPostRef[]>} publishedAbout The published posts about each project, newest first.
 */

/** @typedef {import('./pictures.js').ProjectMedium} ProjectMedium */
/** @typedef {import('./press-kit.js').PreparedPressKit} PreparedPressKit */

/**
 * The views of the projects; the same objects are given to the templates.
 *
 * @param {any} ctx
 * @param {import('./state.js').State} state
 * @param {Map<string, import('./project-posts.js').ProjectPostRef[]>} publishedAbout
 * @param {boolean} hasProjectFeeds
 */
function projectViewsOf(ctx, state, publishedAbout, hasProjectFeeds) {
  const t = /** @type {(key: string, values?: Record<string, unknown>) => string} */ (ctx.t);
  const site = ctx.site;
  const latestProjectPosts = /** @type {import('./config.js').ProjectsConfig} */ (ctx.instance.options).latestPosts;

  /** @param {string} kind */
  const kindLabelOf = (kind) => (ctx.engine.hasString(`projects.kind.${kind}`) ? t(`projects.kind.${kind}`) : kind);
  /**
   * The accent colour and display font of a project's page, as safe CSS.
   *
   * @param {import('./projects.js').Project} project
   * @param {Record<string, ProjectMedium | null>} media
   */
  const projectStyleOf = (project, media) => {
    const accent = project.fields.accent;
    const displayFont = project.fields.displayFont;
    const font = media.displayFontFile;
    return projectStyle({
      accent: typeof accent === 'string' ? accent : null,
      displayFont: typeof displayFont === 'string' ? displayFont : null,
      font: font?.type === 'font' ? { url: font.url, format: font.format } : null,
    });
  };
  /**
   * What the template of a game shows as its press kit: the factsheet (the
   * fields that are known, the game's own platforms and price standing in for
   * ones the press kit does not give), the rendered descriptions and the
   * assets to download.
   *
   * @param {import('./projects.js').Project} project
   * @param {PreparedPressKit | null} prepared
   */
  const pressKitViewOf = (project, prepared) => {
    if (prepared === null) return null;
    const { kit } = prepared;
    const platforms = kit.platforms ?? /** @type {string[]} */ (project.fields.platforms ?? []);
    const price = kit.price ?? /** @type {string | null | undefined} */ (project.fields.price) ?? null;
    return {
      developer: kit.developer,
      releaseStatus: kit.releaseStatus ?? t(`projects.status.${project.status}`),
      platforms: platforms.length > 0 ? platforms : null,
      price,
      shortDescription: prepared.shortDescription?.html ?? null,
      longDescription: prepared.longDescription?.html ?? null,
      logos: prepared.logos,
      screenshots: prepared.screenshots,
    };
  };
  /**
   * The store buttons of a project: the links of `stores` that are set, itch
   * first. Other store names are not shown.
   *
   * @param {import('./projects.js').Project} project
   * @returns {{ name: string, label: string, url: string }[]}
   */
  const storeLinksOf = (project) => {
    const stores = /** @type {Record<string, unknown> | null | undefined} */ (project.fields.stores);
    if (typeof stores !== 'object' || stores === null) return [];
    return ['itch', 'steam'].flatMap((name) => {
      const url = stores[name];
      return typeof url === 'string' && url !== '' ? [{ name, label: t(`projects.game.${name}`), url }] : [];
    });
  };
  return state.prepared.map(({ project, url, picture, media, pressKit, landing }) => {
    const feed = hasProjectFeeds ? { url: feedUrlFor(url), title: t('feeds.project', { title: project.name }) } : null;
    return {
      pressKit: pressKitViewOf(project, pressKit),
      slug: project.slug,
      url,
      name: project.name,
      heading: typesetTitle(project.name, site.resolvedTypography),
      pitch: project.pitch,
      kind: project.kind,
      kindLabel: kindLabelOf(project.kind),
      status: project.status,
      statusLabel: t(`projects.status.${project.status}`),
      featured: project.featured,
      order: project.order,
      license: project.license,
      tag: project.tag,
      fields: project.fields,
      landing,
      // The link is written only when the documentation pages are built, so that it never leads to a page that does not exist.
      docsUrl: state.docsPrepared.get(project.slug)?.indexUrl ?? null,
      storeLinks: storeLinksOf(project),
      picture,
      media,
      style: projectStyleOf(project, media),
      feed,
      devlogUrl: feed?.url ?? null,
      posts: (publishedAbout.get(project.slug) ?? []).slice(0, latestProjectPosts),
    };
  });
}

/**
 * Gives every text of a project its links resolved by the link check, the sections of its README and its videos.
 * The press kit descriptions are part of the page, which then loads their scripts.
 *
 * @param {any} ctx
 * @param {import('./state.js').State} state
 */
function finishTexts(ctx, state) {
  const { links, withVideos, onPage } = ctx.engine;
  for (const entry of state.prepared) {
    entry.rendered = {
      ...entry.rendered,
      html: withVideos(onPage(links.rewrite(entry.source, entry.rendered.html)), entry.videos),
    };
    if (entry.rendered.readmes.length > 0) {
      // The sections come after the link rewrites of the page: their links were resolved from the file they come from.
      entry.rendered = {
        ...entry.rendered,
        html: fillReadmeSections(entry.rendered.html, new Map([...entry.readmes].map(([index, section]) => [index, section.html]))),
        carousels: entry.rendered.carousels + [...entry.readmes.values()].reduce((sum, section) => sum + section.carousels, 0),
        animationVideos: entry.rendered.animationVideos + [...entry.readmes.values()].reduce((sum, section) => sum + section.animationVideos, 0),
        videos: [...entry.rendered.videos, ...[...entry.readmes.values()].flatMap((section) => section.videos)],
      };
    }
    for (const description of [entry.pressKit?.shortDescription, entry.pressKit?.longDescription]) {
      if (description) {
        description.html = withVideos(onPage(links.rewrite(description.source, description.html)), description.videos);
        // The descriptions are part of the project's page, which then loads the video and carousel scripts.
        entry.rendered = {
          ...entry.rendered,
          videos: [...entry.rendered.videos, ...description.rendered.videos],
          carousels: entry.rendered.carousels + description.rendered.carousels,
          animationVideos: entry.rendered.animationVideos + description.rendered.animationVideos,
        };
      }
    }
  }
}

/**
 * The views of the instance, made on the first call.
 *
 * Which posts are about which project: a post is about a project when one of
 * its tags is the project's tag or lies below it, or when its front matter
 * lists the project (see `project-posts.js`). A project's page and feed list
 * its posts, from every blog of the site.
 *
 * @param {any} ctx
 * @returns {Views}
 */
export function viewsOf(ctx) {
  const state = stateOf(ctx);
  if (state.views !== null) return state.views;
  finishTexts(ctx, state);

  /** @type {readonly any[]} */
  const postServices = ctx.services.all('posts');
  const projectRefs = state.prepared.map(({ project }) => ({ slug: project.slug, tag: project.tag }));
  const projectSlugs = projectRefs.map((entry) => entry.slug);
  /** The same by the address of the post. @type {Map<string, string[]>} */
  const aboutUrl = new Map();
  /**
   * The published posts about each project, newest first. A draft, or a post
   * dated after `now` that a preview build renders, is never listed.
   *
   * @type {Map<string, import('./project-posts.js').ProjectPostRef[]>}
   */
  const publishedAbout = new Map(projectSlugs.map((slug) => [slug, []]));
  for (const posts of postServices) {
    for (const view of posts.all()) {
      const about = projectsOfPost({ tags: view.tags, projects: projectsNamedBy(view.extra) }, projectRefs);
      aboutUrl.set(view.url, about.slugs);
      if (!view.published) continue;
      for (const slug of about.slugs) {
        publishedAbout.get(slug)?.push({
          url: view.url,
          title: view.title,
          date: new Date(view.date),
          summary: view.summary === '' ? null : view.summary,
          readingMinutes: view.readingMinutes,
        });
      }
    }
  }
  for (const [slug, list] of publishedAbout) publishedAbout.set(slug, newestFirst(list));

  const hasProjectFeeds = postServices.length > 0;
  const views = projectViewsOf(ctx, state, publishedAbout, hasProjectFeeds);
  const viewBySlug = new Map(views.map((view) => [view.slug, view]));
  /**
   * The block at the end of a post about a project, and the badge near its
   * title: the project, its links and up to three other recent posts about it.
   *
   * @param {string} slug
   * @param {string} pageUrl Site-relative URL of the post, which the block's list leaves out.
   */
  const projectBlockOf = (slug, pageUrl) => {
    const view = /** @type {(typeof views)[number]} */ (viewBySlug.get(slug));
    return {
      slug,
      name: view.name,
      pitch: view.pitch,
      url: view.url,
      kind: view.kind,
      docsUrl: view.docsUrl,
      storeLinks: view.storeLinks,
      feed: view.feed,
      posts: (publishedAbout.get(slug) ?? [])
        .filter((other) => other.url !== pageUrl)
        .slice(0, PROJECT_BLOCK_POSTS)
        .map(({ url, title, date }) => ({ url, title, date })),
    };
  };
  state.views = {
    views,
    aboutUrl,
    hasProjectFeeds,
    publishedAbout,
    additionsOf: (url) => {
      const projectBlocks = (aboutUrl.get(url) ?? []).map((slug) => projectBlockOf(slug, url));
      return { data: { projectBlocks }, feedLinks: projectBlocks.flatMap((block) => (block.feed ? [block.feed] : [])) };
    },
  };
  return state.views;
}
