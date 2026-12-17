/**
 * The phase `prepare` of the projects (specs/plugins.md, section 14.2): reads the projects, renders the text of
 * every page, makes the pictures, publishes the files of the projects and their press kits, and gives the page
 * sources to the link check.
 *
 * The build still holds the core services of the site and the pages of the projects. They are reached through
 * the service `projects-build`, which the build provides until the pages move (spec step 24); the prepared
 * projects and their documentation go back to the build through the same service.
 */

import { extname, join, relative } from 'node:path';

import { posix } from '../api.js';
import { readLanding } from './docs/landing.js';
import { fillReadmeSections } from './docs/readme.js';
import { claimThemeAssets, publishBrandFiles, resolveRepoPicture } from './docs/repo-assets.js';
import { createDocs } from './prepare-docs.js';
import { createPictures } from './pictures.js';
import { createPressKits } from './press-kit.js';
import { FONT_FILE_FORMATS, getProjectKind } from './project-kinds.js';
import { loadProjects, projectUrl } from './projects.js';

/** The name of the temporary service of the build. */
export const PROJECTS_BUILD_SERVICE = 'projects-build';

/** @typedef {import('./pictures.js').PageImages} PageImages */
/** @typedef {import('./pictures.js').ProjectPicture} ProjectPicture */
/** @typedef {import('./pictures.js').ProjectMedium} ProjectMedium */
/** @typedef {import('./pictures.js').ProjectFile} ProjectFile */
/** @typedef {import('./press-kit.js').PreparedPressKit} PreparedPressKit */
/** @typedef {import('./projects.js').Project} Project */
/** @typedef {import('../../core/text-media.js').ResolvedVideo} ResolvedVideo */
/** @typedef {import('../../markdown/render.js').RenderResult} RenderedPost */

/**
 * A section of the README of a project, rendered for the project's page.
 *
 * @typedef {object} PreparedReadmeSection
 * @property {string} html The section, links rewritten, no map placeholders, videos filled in.
 * @property {number} carousels Number of carousels in it.
 * @property {number} animationVideos Number of videos of animations in it.
 * @property {readonly import('../../video/types.js').VideoDirective[]} videos The videos in it.
 */

/**
 * The landing file of a project, rendered, on its way through the guide
 * pipeline.
 *
 * @typedef {object} LandingPage
 * @property {import('./docs/guides.js').GuidePage} page
 * @property {RenderedPost} rendered
 * @property {string | null} html The page text once its links are resolved and made safe; null before that.
 */

/**
 * A project with its page text, its pictures and its press kit.
 *
 * @typedef {object} PreparedProject
 * @property {Project} project
 * @property {string} url Site-relative URL of the project's page.
 * @property {RenderedPost} rendered
 * @property {ResolvedVideo[]} videos The videos of the page's own text, by index; they are filled in once the links are checked.
 * @property {PageImages} page
 * @property {ProjectPicture | null} picture The card picture, or null when it could not be made (reported).
 * @property {Record<string, ProjectMedium | null>} media What the kind's `image`, `trailer` and `font-file` fields publish, by field name; null for a picture that could not be made (reported). A field that is not set has no entry.
 * @property {ProjectFile[]} files The video and font files copied to the output for the project.
 * @property {PreparedPressKit | null} pressKit The press kit of a game that has one.
 * @property {import('../../check/source-links.js').SourceFile} source The page as the link check sees it.
 * @property {Map<number, PreparedReadmeSection>} readmes The sections of the project's repository that the page's `::readme` directives show, by the number of the directive; a directive whose section could not be read has no entry (the problem is reported).
 * @property {string} pageLabel How findings name the page's text: its path relative to the configuration file for an `index.md`, `{repo}:{path}` for a landing file.
 * @property {Record<string, unknown> | null} landing What templates see as `project.landing`: the front matter of the landing file with `file` (its path in the docs source) added; null when the page is an `index.md`.
 */

/**
 * What the projects give back to the build.
 *
 * @typedef {object} TakenProjects
 * @property {PreparedProject[]} projects
 * @property {ReadonlyMap<string, import('../../core/sources.js').FetchedDocs>} docsFetched
 * @property {ReadonlyMap<string, import('./prepare-docs.js').PreparedDocs>} docsPrepared
 * @property {ReadonlyMap<string, import('./prepare-docs.js').PreparedReference>} referencePrepared
 */

/**
 * The service of the build, until the pages of the projects move into the plugin.
 *
 * @typedef {object} ProjectsBuild
 * @property {import('./pictures.js').ProjectsCore} core The core services of the site.
 * @property {string} cacheRoot The cache of the whole build, which holds the checkouts of the documentation sources and the generated references.
 * @property {{ docsFetch?: import('../../core/sources.js').FetchOptions, reference?: { timeoutMs?: number, env?: Record<string, string | undefined> } }} docsOptions How tests replace the fetching of documentation sources and the running of reference commands.
 * @property {(taken: TakenProjects) => void} take Hands the prepared projects to the build.
 */

/** The projects prepared by each instance, for its `pages` hook. @type {WeakMap<object, PreparedProject[]>} */
const preparedOf = new WeakMap();

/** @param {any} ctx */
export async function prepare(ctx) {
  const [build] = /** @type {ProjectsBuild[]} */ (ctx.services.all(PROJECTS_BUILD_SERVICE));
  if (build === undefined) return;
  const { core } = build;
  const site = ctx.site;
  const configDir = /** @type {string} */ (ctx.paths.configDir);
  const outDir = /** @type {string} */ (ctx.paths.outDir);
  const env = { core, site, configDir, outDir };
  const docs = createDocs({ core, site, configDir, cacheDir: build.cacheRoot, t: ctx.t, docsOptions: build.docsOptions });
  const { makeProjectPicture, publishProjectFile } = createPictures(env);
  const { preparePressKit } = createPressKits(env);
  const { dir } = /** @type {import('./config.js').ProjectsConfig} */ (ctx.instance.options);

  const projectResolver = core.pageImages.createResolver(new Map(), null);
  const loaded = loadProjects(dir);
  // The documentation sources are fetched before anything is rendered, and a source that cannot be fetched fails the build: there is no fallback to empty documentation.
  const docsFetched = await docs.begin(loaded);
  // The addresses the theme's assets already hold; the brand files of the projects must not take one of them.
  const outputClaims = claimThemeAssets(outDir);
  /** @type {PreparedProject[]} */
  const prepared = [];
  for (const project of loaded) {
    const url = projectUrl(site.urls.projects, project.slug);
    const fetchedDocs = docsFetched.get(project.slug);
    // The landing file of the docs source is the text of the page instead of an index.md; a file that cannot be used is reported (the build fails) and the page is built without text so that other problems are still found.
    const landingText =
      project.landing && fetchedDocs
        ? readLanding(fetchedDocs, project.landing.file, (issue) => core.report.addError({ site: site.id, ...issue }))
        : null;
    const landingRoot = fetchedDocs?.root ?? '';
    const textFile = landingText ? join(landingRoot, ...landingText.page.rel.split('/')) : project.pageFile;
    const pageLabel = landingText ? landingText.page.label : posix(relative(configDir, project.pageFile));
    const page = core.pageImages.pageImagesOf(textFile, null, projectResolver);
    core.pageImages.register(project.pageFile, page);
    page.shown = pageLabel;
    const surface = landingText ? 'landing-file' : 'project-page';
    const pageMedia = core.textMedia.mediaFor(surface, {
      lookup: landingText ? core.textMedia.repositoryLookup(landingRoot, landingText.page.rel, pageLabel) : core.textMedia.contentLookup(textFile),
      pageUrl: url,
      page,
    });
    const rendered = await core.textMedia.renderText(surface, landingText ? landingText.body : project.body, pageMedia, {
      file: landingText ? pageLabel : project.pageFile,
      startLine: landingText ? landingText.bodyLine : project.bodyLine,
      // A game page starts with its logo or key art, which is the eager image; the pictures of the text then are all lazy.
      leadingImage: Boolean(project.fields.logo || project.fields.keyArt),
      carousel: core.carouselLabels,
      // Only the page of a project with a docs source can show a section of its README.
      readme: docsFetched.has(project.slug),
      typography: site.resolvedTypography,
    });
    core.reportVideoWarnings(pageLabel, rendered);
    core.reportTypographyWarnings(pageLabel, rendered);
    const videos = await pageMedia.resolveVideos(rendered.videos);
    const yamlFile = posix(relative(configDir, project.file));
    // The brand folder of the docs source is published unchanged below /assets/{slug}/.
    if (project.brand && fetchedDocs) {
      const brand = publishBrandFiles({ fetched: fetchedDocs, dir: project.brand.dir, slug: project.slug, outDir, claims: outputClaims, maxFileBytes: site.maxMediaFileBytes });
      for (const problem of brand.problems) core.report.addError({ site: site.id, file: yamlFile, message: `brand.dir: ${problem}` });
    }
    /**
     * A picture of the project: a file of the project folder, or a `repo:` reference that is resolved to a file of the fetched docs source. A reference that cannot be resolved is reported, naming the key and the path.
     *
     * @param {string} field
     * @param {string | { repo: string }} file Absolute path of the file, or the reference.
     * @param {string} alt
     */
    const makePicture = async (field, file, alt) => {
      if (typeof file === 'string') return makeProjectPicture(project, field, file, alt, url, page);
      const shown = `repo:${file.repo}`;
      const found = fetchedDocs
        ? resolveRepoPicture(fetchedDocs, file.repo)
        : /** @type {const} */ ({ ok: false, message: 'the project has no docs source to read the picture from' });
      if (!found.ok) {
        core.report.addError({ site: site.id, file: yamlFile, message: `${field}: image '${shown}': ${found.message}` });
        return null;
      }
      return makeProjectPicture(project, field, found.file, alt, url, page, 'card', shown);
    };
    const picture = await makePicture('card', project.cardRepo === null ? project.card : { repo: project.cardRepo }, project.cardAlt);
    /** @type {Record<string, ProjectMedium | null>} */
    const media = {};
    /** @type {ProjectFile[]} */
    const files = [];
    /** @type {Map<number, PreparedReadmeSection>} */
    const readmes = new Map();
    const kind = /** @type {import('./project-kinds.js').ProjectKind} */ (getProjectKind(project.kind));
    for (const [field, spec] of Object.entries(kind.fields)) {
      const value = project.fields[field];
      if (value === null || value === undefined) continue;
      if (spec.type === 'image') {
        const alt = project.fields[`${field}Alt`];
        const reference = typeof value === 'object' && value !== null && 'repo' in value ? { repo: String(value.repo) } : null;
        const made = await makePicture(field, reference ?? join(project.dir, ...String(value).split('/')), typeof alt === 'string' ? alt : '');
        media[field] = made === null ? null : { type: 'image', ...made };
      } else if (spec.type === 'trailer') {
        const trailer = /** @type {{ type: 'file', file: string, mime: string } | { type: 'embed', provider: string, url: string }} */ (value);
        media[field] =
          trailer.type === 'embed'
            ? trailer
            : { type: 'video', url: publishProjectFile(project, url, field, trailer.file, files, page), mime: trailer.mime };
      } else if (spec.type === 'font-file') {
        const file = String(value);
        const format = FONT_FILE_FORMATS[/** @type {keyof typeof FONT_FILE_FORMATS} */ (extname(file).toLowerCase())];
        media[field] = { type: 'font', url: publishProjectFile(project, url, field, file, files), format };
      }
    }
    const kit = /** @type {import('./project-kinds.js').PressKit | null | undefined} */ (project.fields.pressKit);
    const pressKit = kit ? await preparePressKit(project, url, kit, page) : null;
    /** @type {PreparedProject} */
    const entry = {
      project,
      url,
      rendered,
      videos,
      page,
      picture,
      media,
      files,
      pressKit,
      source: { slug: project.slug, kind: 'folder', file: project.pageFile, dir: project.dir, draft: false },
      readmes,
      pageLabel,
      landing: landingText && project.landing ? { ...landingText.data, file: project.landing.file } : null,
    };
    prepared.push(entry);
    /** @type {LandingPage | null} */
    const landingPage = landingText ? { page: landingText.page, rendered, html: null } : null;
    if (fetchedDocs) await docs.prepareProjectDocs(entry, landingPage, fetchedDocs, projectResolver);
    // The text of the landing file comes out of the guide pipeline with its links resolved there.
    if (landingPage?.html != null) entry.rendered = { ...rendered, html: landingPage.html };
  }
  for (const entry of prepared) {
    // The press kit section has the anchor "press-kit", which links may point at.
    // The links of a landing file were resolved from its own folder in the repository (the guide pipeline); the link check only needs its anchors.
    const checked = entry.landing ? { ...entry.rendered, links: [] } : entry.rendered;
    core.links.project(entry.project.slug, entry.url);
    core.links.add(entry.source, entry.url, entry.pressKit ? { ...checked, ids: [...checked.ids, 'press-kit'] } : checked);
    for (const description of [entry.pressKit?.shortDescription, entry.pressKit?.longDescription]) {
      // The descriptions are shown inside the press kit section, so `#press-kit` is a valid anchor for them too.
      if (description) {
        core.links.add(description.source, description.url, { ...description.rendered, ids: [...description.rendered.ids, 'press-kit'] });
      }
    }
  }
  preparedOf.set(ctx.instance, prepared);
  build.take({ projects: prepared, docsFetched: docs.fetched(), docsPrepared: docs.docsPrepared, referencePrepared: docs.referencePrepared });
}

/**
 * The phase `pages` of the projects, after the link check: the text of every page gets its links resolved, its
 * README sections and its videos.
 *
 * @param {any} ctx
 */
export function pages(ctx) {
  const [build] = /** @type {ProjectsBuild[]} */ (ctx.services.all(PROJECTS_BUILD_SERVICE));
  const prepared = preparedOf.get(ctx.instance);
  if (build === undefined || prepared === undefined) return;
  const { links, withVideos, onPage } = build.core;
  for (const entry of prepared) {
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
