/**
 * The documentation of the projects, in the phase `prepare` (specs/plugins.md, section 14.2): fetches the
 * documentation sources, generates the references, and renders the guides, the sections of the README and the
 * landing files of the projects through the surfaces `guide`, `readme-section` and `landing-file`.
 *
 * A source that cannot be fetched fails the build: there is no fallback to empty documentation.
 */

import { join, relative } from 'node:path';

import { MarkdownError, fetchDocsSources, fileForUrl, posix } from '../api.js';
import { finishGuidePage, githubRefOf, planGuides, resolveGuideLinks } from './docs/guides.js';
import { readSection } from './docs/readme.js';
import { ReferenceFailure, generateReference, viewOfReference } from './docs/reference.js';
import { SymbolIndexError, indexOfHtmlReference, indexOfView } from './docs/symbols.js';
import { projectUrl } from './projects.js';

/** Folder of the cache that holds the checkouts of documentation sources, `{cache}/repos/{slug}`. */
export const DOCS_REPOS_CACHE_DIR = 'repos';

/** Name of the folder, inside the cache, that holds the generated references of projects. */
export const DOCS_REFERENCE_CACHE_DIR = 'reference';

/** @typedef {import('./prepare.js').PreparedProject} PreparedProject */
/** @typedef {import('./prepare.js').PreparedReadmeSection} PreparedReadmeSection */
/** @typedef {import('./prepare.js').LandingPage} LandingPage */
/** @typedef {import('./projects.js').Project} Project */
/** @typedef {import('../../core/text-media.js').ResolvedVideo} ResolvedVideo */
/** @typedef {import('../../markdown/render.js').RenderResult} RenderedPost */
/** @typedef {import('../../core/sources.js').FetchedDocs} FetchedDocs */

/**
 * A page of a project's documentation, rendered and ready to be written.
 *
 * @typedef {object} PreparedDocsPage
 * @property {string} url Site-relative address, ending in a slash.
 * @property {string} file Path of the HTML file, relative to the output directory.
 * @property {string} title
 * @property {string | null} titleId The `id` of the heading the title came from.
 * @property {string} html The body, without the title.
 * @property {string} description
 * @property {RenderedPost | null} rendered What the Markdown renderer found (headings, images); null for a generated index.
 * @property {import('./docs/guides.js').GuidePage | null} page The guide file; null for an index the build generates.
 */
/**
 * The documentation of one project.
 *
 * @typedef {object} PreparedDocs
 * @property {string} indexUrl Site-relative address of the docs index.
 * @property {PreparedDocsPage[]} pages In sidebar order, the index first.
 * @property {string | null} github
 * @property {string} ref
 * @property {{ title: string, url: string } | null} reference The generated reference, which the sidebar and the generated index list after the guides.
 */
/**
 * The generated reference of a project, ready to be written.
 *
 * @typedef {object} PreparedReference
 * @property {import('./docs/reference.js').ReferenceResult} result
 * @property {string} url Site-relative address, ending in a slash.
 * @property {string} title The configured title.
 * @property {ReturnType<typeof viewOfReference> | null} view What the template shows of a json reference; null for html.
 * @property {string[]} undocumented The names of the elements without documentation.
 * @property {import('./docs/symbols.js').SymbolIndex | null} symbols The symbols that guides can link to; null for an html reference that configures no index.
 * @property {boolean} autoLink Whether guides link inline code that names a symbol.
 */
/** @typedef {ReturnType<import('./pictures.js').ProjectsCore['pageImages']['createResolver']>} Resolver */

/**
 * @typedef {object} DocsEnv
 * @property {import('./pictures.js').ProjectsCore} core
 * @property {{ id: string, urls: { projects: string, docs: string }, resolvedTypography: NonNullable<Parameters<import('./pictures.js').ProjectsCore['textMedia']['renderText']>[3]>['typography'] }} site
 * @property {string} configDir
 * @property {string} cacheDir The cache of the site.
 * @property {(key: string) => string} t
 * @property {{ docsFetch?: import('../../core/sources.js').FetchOptions & { timeoutMs?: number }, reference?: { timeoutMs?: number, env?: Record<string, string | undefined> } }} docsOptions
 */

/**
 * @param {DocsEnv} env
 */
export function createDocs(env) {
  const { core, site, configDir, cacheDir, t, docsOptions } = env;
  const { pageImages, textMedia, report, warnings, buildInfo, carouselLabels, reportVideoWarnings, reportTypographyWarnings, withVideos, onPage } = core;
  /** @type {Map<string, FetchedDocs>} */
  let docsFetched = new Map();
  /** @type {Map<string, PreparedDocs>} */
  const docsPrepared = new Map();
  /** @type {Map<string, PreparedReference>} */
  const referencePrepared = new Map();
  /** The page of each registered project by slug, for `project:slug` links; filled before any text is prepared. @type {Map<string, string>} */
  const projectPages = new Map();

  /**
   * Splits the location off a Markdown error, which carries it in its message.
   *
   * @param {MarkdownError} error
   * @returns {string}
   */
  const markdownMessageOf = (error) => {
    const place = [error.file, error.line, error.line === undefined ? undefined : error.column].filter((part) => part !== undefined).join(':');
    return place !== '' && error.message.startsWith(`${place}: `) ? error.message.slice(place.length + 2) : error.message;
  };

  /**
   * Reads, renders and checks the guides of a project: selects the files,
   * renders them with the site's Markdown pipeline (images go through the image
   * pipeline), decides where every link leads, and takes the title from the first
   * heading. Findings are reported with `{repo}:{path}:{line}`.
   *
   * @param {import('./projects.js').Project} project
   * @param {string} projectPageUrl
   * @param {import('../../core/sources.js').FetchedDocs} fetched
   * @param {ReturnType<typeof pageImages.createResolver>} resolver
   * @param {PreparedReference | undefined} reference The generated reference of the project, if it has one.
   * @param {readonly import('../../markdown/directives/readme.js').ReadmeDirective[]} directives The `::readme` directives of the project's page; their sections are rendered with the guides' link rewriting and put into `sections`.
   * @param {Map<number, PreparedReadmeSection>} sections Filled with the sections that could be read, by the number of the directive.
   * @param {LandingPage | null} landing The landing file of the project, rendered; its links are resolved like those of a section, and `html` is filled with the finished page text.
   * @returns {Promise<PreparedDocs | null>} Null when the project publishes no guide page and has no reference.
   */
  const prepareDocs = async (project, projectPageUrl, fetched, resolver, reference, directives, sections, landing) => {
    const plan = planGuides(fetched);
    for (const issue of plan.issues) report.addError({ site: site.id, ...issue });
    for (const warning of plan.warnings) warnings.push(warning);
    const indexUrl = `${projectPageUrl}${site.urls.docs}/`;
    /** @param {import('./docs/guides.js').GuidePage} page */
    const urlOf = (page) => (page.slug === '' ? indexUrl : `${indexUrl}${page.slug}/`);
    /** @type {Map<import('./docs/guides.js').GuidePage, RenderedPost>} */
    const renderedPages = new Map();
    /**
     * The videos of each guide that could be rendered, with their titles and previews.
     * @type {Map<import('./docs/guides.js').GuidePage, ResolvedVideo[]>}
     */
    const guideVideos = new Map();
    for (const guide of plan.pages) {
      const url = urlOf(guide);
      const sourceFile = join(fetched.root, ...guide.rel.split('/'));
      const images = pageImages.pageImagesOf(sourceFile, null, resolver);
      images.shown = guide.label;
      pageImages.register(`docs:${project.slug}:${guide.rel}`, images);
      const media = textMedia.mediaFor('guide', { lookup: textMedia.repositoryLookup(fetched.root, guide.rel, guide.label), pageUrl: url, page: images });
      /** @type {RenderedPost} */
      let rendered;
      try {
        rendered = await textMedia.renderText('guide', guide.text, media, {
          file: guide.label,
          carousel: carouselLabels,
          typography: site.resolvedTypography,
        });
      } catch (error) {
        if (!(error instanceof MarkdownError)) throw error;
        report.addError({ site: site.id, file: guide.label, line: error.line, column: error.column, message: markdownMessageOf(error) });
        continue;
      }
      renderedPages.set(guide, rendered);
      reportVideoWarnings(guide.label, rendered);
      reportTypographyWarnings(guide.label, rendered);
      guideVideos.set(guide, await media.resolveVideos(rendered.videos));
    }
    // The sections of the README that the project's page shows are texts of the repository too: they are rendered like guides and their links are resolved from their own file.
    const pageFile = landing ? landing.page.label : posix(relative(configDir, project.pageFile));
    /** @type {{ directive: import('../../markdown/directives/readme.js').ReadmeDirective, page: import('./docs/guides.js').GuidePage, videos: ResolvedVideo[] }[]} */
    const sectionPages = [];
    for (const directive of directives) {
      const read = readSection(fetched, directive);
      if (!read.ok) {
        report.addError({ site: site.id, file: pageFile, line: directive.line, column: directive.column, message: `::readme: ${read.message}` });
        continue;
      }
      const { page } = read.found;
      const sourceFile = join(fetched.root, ...page.rel.split('/'));
      const images = pageImages.pageImagesOf(sourceFile, null, resolver);
      images.shown = page.label;
      pageImages.register(`docs:${project.slug}:${page.rel}:readme:${directive.index}`, images);
      const media = textMedia.mediaFor('readme-section', { lookup: textMedia.repositoryLookup(fetched.root, page.rel, page.label), pageUrl: projectPageUrl, page: images });
      /** @type {RenderedPost} */
      let rendered;
      try {
        rendered = await textMedia.renderText('readme-section', page.text, media, {
          file: page.label,
          startLine: read.found.line,
          carousel: carouselLabels,
          typography: site.resolvedTypography,
          // The section is on the project's page with its text and the other sections, so its videos get ids of their own.
          videoIdPrefix: `readme-${directive.index + 1}-`,
        });
      } catch (error) {
        if (!(error instanceof MarkdownError)) throw error;
        report.addError({ site: site.id, file: page.label, line: error.line, column: error.column, message: markdownMessageOf(error) });
        continue;
      }
      renderedPages.set(page, rendered);
      reportVideoWarnings(page.label, rendered);
      reportTypographyWarnings(page.label, rendered);
      const videos = await media.resolveVideos(rendered.videos);
      sectionPages.push({ directive, page, videos });
    }
    const ref = githubRefOf(fetched);
    // The landing file is the text of the project's page; its links are resolved from its own folder in the repository, like those of a guide.
    if (landing) renderedPages.set(landing.page, landing.rendered);
    const links = resolveGuideLinks(plan.pages, {
      sections: [...sectionPages.map((entry) => entry.page), ...(landing ? [landing.page] : [])],
      root: fetched.root,
      repo: plan.repo,
      github: fetched.github,
      ref,
      urlOf,
      indexUrl,
      rendered: renderedPages,
      symbols: reference?.symbols ?? null,
      projects: projectPages,
    });
    for (const issue of links.issues) report.addError({ site: site.id, ...issue });
    for (const { directive, page, videos } of sectionPages) {
      const rendered = /** @type {RenderedPost} */ (renderedPages.get(page));
      for (const map of rendered.maps) {
        warnings.push(`${page.label}:${map.line ?? 1}: the ::map directive is only for posts and is left out`);
      }
      const finished = finishGuidePage({
        page,
        html: rendered.html,
        rewrites: links.rewrites.get(page),
        refused: links.refused.get(page),
        indexTitle: '',
        symbols: reference?.symbols ?? null,
        autoLink: reference?.autoLink ?? true,
      });
      for (const issue of finished.issues) report.addError({ site: site.id, ...issue });
      // The section's videos are filled in here: once in the project's page, their placeholders could not be told from the page's own.
      sections.set(directive.index, {
        html: withVideos(onPage(finished.html), videos),
        carousels: rendered.carousels,
        animationVideos: rendered.animationVideos,
        videos: rendered.videos,
      });
    }
    if (landing) {
      const finished = finishGuidePage({
        page: landing.page,
        html: landing.rendered.html,
        rewrites: links.rewrites.get(landing.page),
        refused: links.refused.get(landing.page),
        indexTitle: '',
        symbols: reference?.symbols ?? null,
        autoLink: reference?.autoLink ?? true,
        keepTitle: true,
      });
      for (const issue of finished.issues) report.addError({ site: site.id, ...issue });
      landing.html = finished.html;
    }
    /** @type {PreparedDocsPage[]} */
    const pagesOut = [];
    for (const guide of plan.pages) {
      const rendered = renderedPages.get(guide);
      if (!rendered) continue;
      for (const directive of rendered.maps) {
        warnings.push(`${guide.label}:${directive.line ?? 1}: the ::map directive is only for posts and is left out`);
      }
      const finished = finishGuidePage({
        page: guide,
        html: rendered.html,
        rewrites: links.rewrites.get(guide),
        refused: links.refused.get(guide),
        indexTitle: t('docs.title'),
        symbols: reference?.symbols ?? null,
        autoLink: reference?.autoLink ?? true,
      });
      for (const issue of finished.issues) report.addError({ site: site.id, ...issue });
      const url = urlOf(guide);
      pagesOut.push({
        url,
        file: fileForUrl(url),
        title: finished.title,
        titleId: finished.titleId,
        // The description was taken from the text without the videos, so no label of a video is part of it.
        html: withVideos(onPage(finished.html), guideVideos.get(guide) ?? []),
        description: finished.description,
        rendered,
        page: guide,
      });
    }
    if (pagesOut.length === 0 && (plan.pages.length > 0 || !reference)) return null;
    // Without a README or an index file the docs index lists the pages.
    if (!pagesOut.some((entry) => entry.page?.isIndex)) {
      pagesOut.unshift({
        url: indexUrl,
        file: fileForUrl(indexUrl),
        title: t('docs.title'),
        titleId: null,
        html: '',
        description: project.pitch,
        rendered: null,
        page: null,
      });
    }
    return { indexUrl, pages: pagesOut, github: fetched.github, ref, reference: reference ? { title: reference.title, url: reference.url } : null };
  };

  /**
   * Generates the references of the projects that configure one (running the
   * commands that are not answered by the cache), and lists the elements without
   * documentation in the report. A reference that cannot be generated is an
   * error of the project's file.
   *
   * @param {readonly import('./projects.js').Project[]} loaded
   */
  const prepareReferences = async (loaded) => {
    for (const project of loaded) {
      const docs = /** @type {import('../../core/sources.js').DocsConfig | null | undefined} */ (project.fields.docs);
      const fetched = docsFetched.get(project.slug);
      if (!docs?.reference || !fetched) continue;
      const shown = posix(relative(configDir, project.file));
      /** @type {import('./docs/reference.js').ReferenceResult} */
      let result;
      try {
        result = await generateReference({
          slug: project.slug,
          reference: docs.reference,
          fetched,
          siteDir: configDir,
          cacheDir: join(cacheDir, DOCS_REFERENCE_CACHE_DIR),
          timeoutMs: docsOptions.reference?.timeoutMs,
          env: docsOptions.reference?.env,
        });
      } catch (error) {
        if (!(error instanceof ReferenceFailure)) throw error;
        report.addError({ site: site.id, file: shown, message: `docs.reference: ${error.message}` });
        continue;
      }
      const view = result.model ? viewOfReference(result.model, result.undocumentedNames) : null;
      const undocumented = [...new Set([...(view?.undocumented.map((entry) => entry.name) ?? []), ...result.undocumentedNames])];
      for (const entry of view?.undocumented ?? []) {
        warnings.push(`${shown}: docs.reference: "${entry.name}" (${entry.section}) has no documentation`);
      }
      for (const name of result.undocumentedNames) {
        if (!view?.undocumented.some((entry) => entry.name === name)) warnings.push(`${shown}: docs.reference: "${name}" has no documentation`);
      }
      for (const name of result.skipped) warnings.push(`${shown}: docs.reference: the link "${name}" in the generated folder is not published`);
      const referenceUrl = `${projectUrl(site.urls.projects, project.slug)}${site.urls.docs}/reference/`;
      /** @type {import('./docs/symbols.js').SymbolIndex | null} */
      let symbols = null;
      try {
        if (view) symbols = indexOfView(view, referenceUrl);
        else if (docs.reference.index) symbols = indexOfHtmlReference(docs.reference.index, result.dataDir, referenceUrl);
      } catch (error) {
        if (!(error instanceof SymbolIndexError)) throw error;
        report.addError({ site: site.id, file: shown, message: `docs.reference.index: ${error.message}` });
        continue;
      }
      referencePrepared.set(project.slug, {
        result,
        url: referenceUrl,
        title: docs.reference.title,
        view,
        undocumented,
        symbols,
        autoLink: docs.reference.autoLink,
      });
    }
  };

  /**
   * Fetches the documentation sources of the projects, generates their references and gives their sources to the build information.
   *
   * @param {readonly Project[]} loaded
   * @returns {Promise<ReadonlyMap<string, FetchedDocs>>}
   */
  const begin = async (loaded) => {
    for (const project of loaded) projectPages.set(project.slug, projectUrl(site.urls.projects, project.slug));
    // The documentation sources are fetched before anything is rendered, and a source that cannot be fetched fails the build: there is no fallback to empty documentation.
    docsFetched = await fetchDocsSources(
      loaded.flatMap((project) =>
        project.fields.docs ? [{ slug: project.slug, docs: /** @type {import('../../core/sources.js').DocsConfig} */ (project.fields.docs) }] : [],
      ),
      { cacheDir: join(cacheDir, DOCS_REPOS_CACHE_DIR), ...docsOptions.docsFetch },
    );
    for (const project of loaded) {
      const fetched = docsFetched.get(project.slug);
      if (fetched) buildInfo.source(project.slug, fetched, project.landing?.file);
    }
    await prepareReferences(loaded);
    return docsFetched;
  };

  return {
    begin,
    /** Prepares the guides of one project and keeps them for the pages. */
    prepareProjectDocs: async (/** @type {PreparedProject} */ entry, /** @type {LandingPage | null} */ landing, /** @type {FetchedDocs} */ fetched, /** @type {Resolver} */ resolver) => {
      const prepared = await prepareDocs(entry.project, entry.url, fetched, resolver, referencePrepared.get(entry.project.slug), entry.rendered.readmes, entry.readmes, landing);
      if (prepared) docsPrepared.set(entry.project.slug, prepared);
    },
    docsPrepared,
    referencePrepared,
    fetched: () => docsFetched,
  };
}
