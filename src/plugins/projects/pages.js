/**
 * The phase `pages` of the projects (specs/plugins.md, section 14.2): the feed of each project, the page of each
 * project, the pages of its documentation and its reference, the projects index and the entries of the manifest.
 *
 * It runs after the pages of the posts, whose feed entries the project feeds list.
 */

import { dirname, join, relative } from 'node:path';

import { feedUrlFor, fileForUrl, manifestDocs, posix, siteUrl, typesetTitle, withoutMapPlaceholders, writeOutput } from '../api.js';
import { githubUrl } from './docs/guides.js';
import { backBarHtml, publishReferenceFolder } from './docs/reference.js';
import { indexUrlOf } from './discover.js';
import { getProjectKind } from './project-kinds.js';
import { titleOf } from './sections.js';
import { stateOf } from './state.js';
import { viewsOf } from './views.js';

/** @typedef {import('../../build.js').ManifestProject} ManifestProject */
/** @typedef {import('../../build.js').ManifestDocsPage} ManifestDocsPage */
/** @typedef {import('../../build.js').ManifestReference} ManifestReference */

/** @param {any} ctx */
export function pages(ctx) {
  const state = stateOf(ctx);
  const { views, aboutUrl, hasProjectFeeds, publishedAbout } = viewsOf(ctx);
  const core = ctx.engine;
  const site = core.site;
  const t = /** @type {(key: string, values?: Record<string, unknown>) => string} */ (ctx.t);
  const configDir = /** @type {string} */ (ctx.paths.configDir);
  const outDir = /** @type {string} */ (ctx.paths.outDir);
  const projectsIndexUrl = indexUrlOf(ctx);
  const section = /** @type {import('./config.js').ProjectsConfig} */ (ctx.instance.options);
  const { prepared } = state;

  // The feed entries of the published posts about each project, from every blog; the project feeds are written after the blogs.
  /** @type {Map<string, import('../../feeds.js').FeedEntry[]>} */
  const projectFeedEntries = new Map(prepared.map(({ project }) => [project.slug, []]));
  for (const posts of /** @type {readonly any[]} */ (ctx.services.all('posts'))) {
    for (const view of posts.all()) {
      const entry = posts.feedEntry(view);
      if (!entry) continue;
      for (const slug of aboutUrl.get(view.url) ?? []) projectFeedEntries.get(slug)?.push(entry);
    }
  }

  // The feed of each project: the published posts about it from every blog,
  // newest first, the latest `feeds.limit` of them. A project that no post is
  // about still has a feed, with no entries, so the address a page links to
  // always exists. The feed has the address `{projects}/{slug}/feed.xml`, which
  // no file the build publishes for a project can have (those have names the
  // build chooses); a kind that publishes such a file is reported.
  if (hasProjectFeeds) {
    for (const { project, url, files, pressKit } of prepared) {
      const feedUrl = feedUrlFor(url);
      const taken = new Set([...files.map((file) => file.url), ...(pressKit?.downloads ?? []).map((file) => file.url)]);
      // A blog whose prefix is the project's address has the same feed, but it has the project page's file too, and that clash is reported with the pages.
      if (taken.has(feedUrl) || core.feeds.some((/** @type {{ type: string, url: string }} */ feed) => feed.type !== 'blog' && feed.url === feedUrl)) {
        ctx.report.error(
          posix(relative(configDir, project.file)),
          `the feed of the project (${feedUrl}) would be written over another file or feed of the site; rename the project folder`,
        );
        continue;
      }
      core.writeFeed({
        type: 'project',
        blog: null,
        page: url,
        title: `${project.name} | ${site.title}`,
        subtitle: project.pitch,
        entries: projectFeedEntries.get(project.slug) ?? [],
        limit: site.feeds.limit,
        project: project.slug,
      });
    }
  }

  // The projects page and one page per project; the views of the projects were made before the posts.
  /** @type {ManifestProject[]} */
  const manifestProjects = [];
  for (const entry of prepared) {
    const { project, url, rendered, page, picture, files } = entry;
    const shown = entry.pageLabel;
    for (const directive of rendered.maps) {
      core.warnings.push(`${shown}:${directive.line ?? 1}: the ::map directive is only for posts and is left out`);
    }
    core.pageImages.warnUnusedImageEntries(page);
    const view = /** @type {(typeof views)[number]} */ (views.find((candidate) => candidate.slug === project.slug));
    const kind = /** @type {import('./project-kinds.js').ProjectKind} */ (getProjectKind(project.kind));
    const html = ctx.templates.render(kind.template, {
      site,
      nav: core.nav(),
      feedLinks: core.feedLinks(view.feed ? [view.feed] : []),
      meta: core.metaFor({
        title: project.name,
        description: project.pitch,
        url,
        image: picture ? picture.stillSrc : core.card(project.name),
      }),
      project: view,
      projectsUrl: projectsIndexUrl,
      ...ctx.media.pageAssets(rendered),
      page: { title: project.name, description: project.pitch, content: withoutMapPlaceholders(rendered.html) },
    });
    const file = core.writePage({ url, type: 'project', title: project.name, html });

    // The pages of the project's documentation.
    const docs = state.docsPrepared.get(project.slug);
    /** @type {ManifestDocsPage[]} */
    const docsManifestPages = [];
    /** @type {ManifestReference | null} */
    let referenceManifest = null;
    if (docs) {
      const sidebar = docs.pages.map((entry) => ({ title: entry.title, url: entry.url }));
      if (docs.reference) sidebar.push({ title: docs.reference.title, url: docs.reference.url });
      for (const [position, entry] of docs.pages.entries()) {
        const previous = docs.pages[position - 1];
        const next = docs.pages[position + 1];
        const isIndex = entry.url === docs.indexUrl;
        const sourceUrl =
          entry.page && docs.github
            ? githubUrl({ github: docs.github, ref: docs.ref, kind: 'blob', path: entry.page.rel })
            : null;
        const docsHtml = ctx.templates.render('docs.njk', {
          site,
          nav: core.nav(),
          feedLinks: core.feedLinks(view.feed ? [view.feed] : []),
          meta: core.metaFor({
            title: isIndex ? `${t('docs.title')}: ${project.name}` : `${entry.title}: ${project.name}`,
            description: entry.description || project.pitch,
            url: entry.url,
            image: picture ? picture.stillSrc : core.card(project.name),
          }),
          project: view,
          projectsUrl: projectsIndexUrl,
          // Absent without a title of the section: the breadcrumb then has the UI string of the nav entry.
          projectsTitle: section.title ?? null,
          toc: entry.rendered?.toc ?? [],
          docs: {
            isIndex,
            generated: entry.page === null,
            indexUrl: docs.indexUrl,
            url: entry.url,
            titleId: entry.titleId,
            sidebar: sidebar.map((item) => ({ ...item, current: item.url === entry.url })),
            previous: previous ? { title: previous.title, url: previous.url } : null,
            next: next ? { title: next.title, url: next.url } : null,
            sourceUrl,
          },
          ...ctx.media.pageAssets(entry.rendered),
          page: { title: entry.title, heading: typesetTitle(entry.title, site.resolvedTypography), description: entry.description, content: entry.html },
        });
        core.writePage({ url: entry.url, file: entry.file, type: 'docs', title: entry.title, html: docsHtml, search: true });
        docsManifestPages.push({
          url: entry.url,
          file: entry.file,
          source: entry.page ? entry.page.rel : null,
          title: entry.title,
        });
      }

      // The generated reference: a folder of HTML copied as it is, or the page made of a json file. Both lead back to the site.
      const generated = state.referencePrepared.get(project.slug);
      if (generated) {
        const bar = backBarHtml(
          siteUrl(url, ctx.templates.basePath),
          t('reference.back', { project: project.name, site: site.title }),
        );
        const referenceFile = fileForUrl(generated.url);
        if (generated.result.format === 'html') {
          const published = publishReferenceFolder(generated.result.dataDir, join(outDir, ...dirname(referenceFile).split('/')), bar);
          referenceManifest = { url: generated.url, file: referenceFile, format: 'html', title: generated.title, files: published.files, items: null, undocumented: generated.undocumented, cached: generated.result.cached };
        } else {
          const referenceView = /** @type {NonNullable<typeof generated.view>} */ (generated.view);
          writeOutput(
            outDir,
            referenceFile,
            ctx.templates.render('reference.njk', {
              lang: site.lang,
              heading: referenceView.title ?? generated.title,
              project: { name: project.name, url },
              bar,
              sections: referenceView.sections,
              itemCount: referenceView.itemCount,
              undocumentedCount: referenceView.undocumented.length,
            }),
          );
          referenceManifest = { url: generated.url, file: referenceFile, format: 'json', title: generated.title, files: 1, items: referenceView.itemCount, undocumented: generated.undocumented, cached: generated.result.cached };
        }
      }
    }
    manifestProjects.push(/** @type {ManifestProject} */ ({
      slug: project.slug,
      // Only a section of the list form has an id.
      ...(section.id !== undefined && { section: section.id }),
      url,
      file,
      source: posix(relative(configDir, project.file)),
      name: project.name,
      pitch: project.pitch,
      kind: project.kind,
      status: project.status,
      featured: project.featured,
      order: project.order,
      tag: project.tag,
      posts: (publishedAbout.get(project.slug) ?? []).map((post) => post.url),
      feed: view.feed ? view.feed.url : null,
      card: project.cardRepo === null ? posix(relative(configDir, project.card)) : `repo:${project.cardRepo}`,
      files,
      docs: state.docsFetched.has(project.slug)
        ? { ...manifestDocs(/** @type {import('../../core/sources.js').FetchedDocs} */ (state.docsFetched.get(project.slug)), configDir, project.landing?.file ?? null), pages: docsManifestPages, reference: referenceManifest }
        : null,
      downloads: entry.pressKit?.downloads ?? [],
    }));
  }
  const projectsTitle = titleOf(section, t);
  const indexHtml = ctx.templates.render('project-index.njk', {
    site,
    nav: core.nav(),
    feedLinks: core.feedLinks(),
    meta: core.metaFor({ title: projectsTitle, description: site.description, url: projectsIndexUrl, image: core.card(projectsTitle) }),
    projects: views,
    page: { title: projectsTitle, description: site.description, content: '' },
  });
  core.writePage({ url: projectsIndexUrl, type: 'project-index', title: projectsTitle, html: indexHtml });
  ctx.manifest.set('projects', manifestProjects);
}
