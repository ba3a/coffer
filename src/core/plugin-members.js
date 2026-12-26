/**
 * The members of `ctx` that the core implements (specs/plugins.md, sections
 * 6.2 to 6.6), over the services of one site. A value that would be ignored is
 * refused, and no object of a plugin is changed. Beside those of the
 * specification, there are the members that the built-in plugins need to write
 * their pages, such as `ctx.media.renderMaps` and `ctx.output.beside`.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';

import { createFeedEntry } from '../feeds.js';
import { renderPostMaps, withoutMapPlaceholders } from '../geo/post-maps.js';
import { applyLinkRewrites, splitSection } from '../check/source-links.js';
import { assertMediaFileSize } from '../media-limit.js';
import { MANIFEST_FILE_NAME } from '../output-files.js';
import { PluginError } from '../plugins/api.js';
import { renderText } from './text-media.js';
import { BUILT_INS } from './ids.js';
import { BUILD_INFO_KEYS, MANIFEST_KEYS } from './manifest.js';
import { fileForUrl, hasPage, isFileName, posix, writeOutput } from './output.js';
import { RESERVED_OUTPUT_NAMES } from './urls.js';
import { fillVideoPlaceholders } from './videos.js';

/** @typedef {import('../plugins/api.js').Plugin} Plugin */
/** @typedef {import('../plugins/host.js').Instance} Instance */

/** The manifest keys of each built-in plugin (section 6.6); an external plugin has the key of its name. */
const BUILT_IN_MANIFEST_KEYS = /** @type {Record<string, string[]>} */ ({
  blogs: ['posts', 'tags', 'series'],
  projects: ['projects'],
  cv: ['cv'],
  collections: ['collections'],
  catalogs: ['catalogs'],
  home: [],
});

/** The options of `ctx.media.renderText` that a plugin may give; `images` and `video` come from the media. */
const RENDER_OPTIONS = [
  'file',
  'startLine',
  'tocMinHeadings',
  'wordsPerMinute',
  'codeThemes',
  'headingShift',
  'idPrefix',
  'videoIdPrefix',
  'leadingImage',
  'typography',
  'carousel',
  'sourceLines',
  'initial',
];

/** What no address may hold: it means something else in a URL or in a file name. */
const BAD_URL_CHARACTERS = /[\s?#%\\<>"|*:\u0000-\u001f]/;

/**
 * @typedef {object} CoreServices The core services of one site.
 * @property {import('../config.js').SiteConfig} site
 * @property {string} configDir
 * @property {string} outDir
 * @property {ReturnType<typeof import('./text-media.js').createTextMedia>} textMedia
 * @property {ReturnType<typeof import('../images/pipeline.js').createImagePipeline>} images
 * @property {ReturnType<typeof import('./page-images.js').createPageImages>} pageImages
 * @property {ReturnType<typeof import('../render/templates.js').createTemplates>} templates
 * @property {Pick<ReturnType<typeof import('./page-helpers.js').createPageHelpers>, 'carouselLabels' | 'videoLabels' | 'pageAssetsFor' | 'withVideos' | 'onPage' | 'metaFor'>} helpers
 * @property {ReturnType<typeof import('./findings.js').createFindings>} findings
 * @property {string[]} warnings
 * @property {import('../report.js').Report} report
 * @property {ReturnType<typeof import('./urls.js').createUrlClaims>} urls
 * @property {ReturnType<typeof import('./links.js').createSourceLinks>} links
 * @property {ReturnType<typeof import('./site-pages.js').createSitePages>} sitePages
 * @property {ReturnType<typeof import('./manifest.js').createManifest>} manifest
 * @property {ReturnType<typeof import('./manifest.js').createBuildInfoCollector>} buildInfo
 * @property {() => import('./nav.js').NavEntry[]} nav
 * @property {(owner: string | null, specific?: import('./feed-links.js').FeedLink[]) => import('./feed-links.js').FeedLink[]} feedLinks
 *   `owner` is `{plugin}/{id}` of the instance whose feed comes first.
 * @property {(title: string) => string} card Makes the title card of a page and gives its address.
 * @property {{ root: string, docsFetch?: { timeoutMs?: number, exec?: import('./sources.js').FetchOptions['exec'], env?: Record<string, string | undefined> }, reference?: { timeoutMs?: number, env?: Record<string, string | undefined> } }} cache
 *   The cache of the whole build, which holds the checkouts of documentation sources and the generated references
 *   (`engine.cache`), and how tests replace the fetching and the commands that fill it.
 */

/**
 * @typedef {object} Text One rendering of a plugin.
 * @property {string} pageUrl
 * @property {string} source The Markdown.
 * @property {import('../markdown/render.js').RenderResult} result As given to the plugin.
 */

/** @typedef {{ links: import('../markdown/render.js').RenderResult['links'], ids: string[], pending?: boolean }} Checked What the link check holds for one text. */

/**
 * @typedef {object} Target One registration of `ctx.links.target`.
 * @property {string} file Absolute path of the source.
 * @property {string} url The address that a link to the source becomes.
 * @property {string} page The address of the page: `url` without its fragment.
 * @property {string} section The fragment of `url`, the id of the text on the page; empty without one.
 * @property {string} plugin
 * @property {string} owner
 * @property {() => boolean} yielded Whether a fallback claim of the address went to another instance, so that the page does not exist.
 * @property {boolean} [added] The link check has it.
 * @property {'folder' | 'file'} [as]
 * @property {'draft' | 'scheduled'} [unbuilt]
 * @property {boolean} [complete]
 */

/**
 * @param {CoreServices} core
 */
export function createPluginMembers(core) {
  const { site, configDir, outDir } = core;
  const shownPath = (/** @type {string} */ file) => posix(relative(configDir, file));

  /** The phase that runs; `claimPrefix` and `target` are of `discover` only. */
  let phase = 'discover';
  /**
   * The link targets in the order of registration, which is the order of the
   * findings of the link check.
   *
   * @type {Target[]}
   */
  const targetList = [];
  /** The same by source file; instances of one plugin may share a file. @type {Map<string, Target[]>} */
  const targets = new Map();
  /** What the link check gets for each text of a plugin. @type {Map<string, { file: string, url: string, links: Map<string, import('../markdown/render.js').RenderResult['links'][number]>, ids: Set<string>, rendered?: Checked }>} */
  const checked = new Map();
  /** @type {Text[]} */
  const texts = [];
  /** What the link check holds for each target, by file and page. @type {Map<string, { page: string, section: string, rendered: Checked }>} */
  const targetTexts = new Map();
  /** What each media of `forText` is for. @type {WeakMap<object, { pageUrl: string, videos: Map<string, any[]> }>} */
  const medias = new WeakMap();
  /** Who wrote each address. @type {Map<string, string>} */
  const written = new Map();
  /** The hash of each file a plugin wrote. @type {Map<string, { plugin: string, hash: string }>} */
  const files = new Map();
  /** The redirects of the plugins. @type {{ from: string, to: string, plugin: string, member: 'redirect' | 'redirectFrom' }[]} */
  const redirects = [];
  /** Whether the link check has to judge more than it has: a late text, or anchors of pending pages. */
  let unjudged = false;
  /** The texts whose findings are reported. @type {Set<string>} */
  const reported = new Set();
  /** The findings about pictures that each instance reported, by owner. @type {Map<string, Set<string>>} */
  const reportedPictures = new Map();
  /** The first page source of each file that `pageImagesOf` gave. @type {Map<string, import('./text-media.js').PageImages>} */
  const pageSources = new Map();

  /** @param {Buffer | Uint8Array | string} content */
  const hashOf = (content) => createHash('sha256').update(content).digest('hex');

  /** @param {Plugin} plugin @param {Instance} instance */
  function membersOf(plugin, instance) {
    const owner = `${plugin.name}/${instance.id}`;
    const external = !BUILT_INS.includes(plugin.name);
    const claimer = core.urls.for({ plugin: plugin.name, id: instance.id });
    /** The source of each claim, for the redirects. @type {Map<string, string>} */
    const sources = new Map();
    /** The page type of each claim. @type {Map<string, string>} */
    const types = new Map();
    /** The addresses that the instance claimed as a fallback. @type {Set<string>} */
    const fallbacks = new Set();

    /** @type {(problem: string) => never} */
    const fail = (problem) => {
      throw new PluginError(`plugin "${plugin.name}": ${problem}`);
    };

    /**
     * An object with known fields only, so that none is dropped silently.
     *
     * @param {unknown} value
     * @param {string[]} fields
     * @param {string} what
     * @returns {Record<string, any>}
     */
    const known = (value, fields, what) => {
      if (!isPlain(value)) fail(`${what} must be an object`);
      for (const key of Object.keys(/** @type {object} */ (value))) {
        if (!fields.includes(key)) fail(`${what}: unknown field "${key}"`);
      }
      return /** @type {Record<string, any>} */ (value);
    };

    /** @param {unknown} value @param {string} what @returns {string} */
    const text = (value, what) => (typeof value === 'string' && value !== '' ? value : fail(`${what} must be a non-empty string`));

    /**
     * A site path: it starts with "/", and every segment is a name.
     *
     * @param {unknown} value
     * @param {string} what
     * @param {'page' | 'directory' | 'file' | 'any'} [form]
     * @returns {string}
     */
    const address = (value, what, form = 'any') => {
      const url = text(value, what);
      const segments = url.split('/');
      const inner = segments.slice(1, url.endsWith('/') ? -1 : undefined);
      if (!url.startsWith('/') || BAD_URL_CHARACTERS.test(url) || inner.some((part) => part === '' || part === '.' || part === '..')) {
        fail(`${what} "${url}" is not a site path such as "/books/"`);
      }
      if (url === `/${MANIFEST_FILE_NAME}`) fail(`${what} "${url}" is a file that coffer writes`);
      if (form === 'page' && !url.endsWith('/') && !url.endsWith('.html')) fail(`${what} "${url}" must end in "/" or ".html"`);
      if (form === 'directory' && !url.endsWith('/')) fail(`${what} "${url}" must end in "/"`);
      if (form === 'file' && url.endsWith('/')) fail(`${what} "${url}" must name a file`);
      return url;
    };

    /**
     * A source file that a plugin names. A relative one is read from the folder
     * of the configuration file, whatever the working directory is.
     *
     * @param {unknown} value
     * @param {string} what
     * @returns {string} The absolute path.
     */
    const sourceFile = (value, what) => resolve(configDir, text(value, what));

    /**
     * The name of a template: a path inside the template folders.
     *
     * @param {unknown} value
     * @param {string} what
     * @returns {string}
     */
    const templateName = (value, what) => {
      const name = text(value, what);
      const file = name.replace(/^coffer:/, '');
      if (isAbsolute(file) || file.split(/[\\/]/).includes('..')) fail(`${what} "${name}" is not a template name such as "shelf/page.njk"`);
      return name;
    };

    /**
     * Refuses an external plugin a name of the build in other letter case: where
     * the file system ignores case, it is the same folder or file. The claims
     * refuse the name as the build writes it.
     *
     * @param {string} url
     * @param {string} member
     */
    const notOfBuild = (url, member) => {
      const top = url.split('/')[1];
      if (external && top !== top.toLowerCase() && RESERVED_OUTPUT_NAMES.includes(top.toLowerCase())) {
        fail(`ctx.${member}: "${url}" differs only in case from "/${top.toLowerCase()}", which coffer writes`);
      }
    };

    /** @param {string} member */
    const discoverOnly = (member) => {
      if (phase !== 'discover') throw new PluginError(`plugin "${plugin.name}": ctx.${member} is not available in the phase "${phase}"`);
    };

    /** @param {string} url */
    const claimed = (url) => {
      if (!claimer.holds(url)) throw new PluginError(`plugin "${plugin.name}" writes ${url} without claiming it`);
    };

    /**
     * The file of an address that the instance claimed and that nothing wrote.
     *
     * @param {string} url
     * @param {string} file
     */
    const free = (url, file) => {
      claimed(url);
      if (written.has(url)) fail(`writes ${url} twice`);
      // A built-in plugin may write after an external one, as the search page does. The check at the end of the build
      // then names the external plugin, whose file was replaced.
      const replaced = !external && files.has(file);
      // A page that says what the build reports for a file of two pages is written over the page of the core that is there.
      const reported = core.urls.claimOf(url)?.inFile !== undefined;
      if (!replaced && !reported && existsSync(join(outDir, ...file.split('/')))) fail(`writes ${url}, but ${file} is already in the output`);
    };

    /** @param {string} url @param {string} file */
    const wrote = (url, file) => {
      written.set(url, owner);
      // The build still writes pages of built-in features itself, and reports their collisions in its own words.
      if (external) files.set(file, { plugin: plugin.name, hash: hashOf(readFileSync(join(outDir, ...file.split('/')))) });
    };

    const media = {
      /** @param {string} surface @param {unknown} options */
      forText(surface, options) {
        const { lookup, pageUrl, page } = known(options, ['lookup', 'pageUrl', 'page'], 'ctx.media.forText');
        if (typeof lookup?.locate !== 'function') fail('ctx.media.forText needs "lookup", such as ctx.media.contentLookup(file)');
        if (typeof page?.policyFor !== 'function') fail('ctx.media.forText needs "page", such as ctx.images.pageImagesOf(file)');
        const url = address(pageUrl, 'ctx.media.forText: "pageUrl"', 'page');
        // A text that is on two pages reports its pictures once. Each instance reports its own.
        const own = reportedPictures.get(owner) ?? new Set();
        reportedPictures.set(owner, own);
        const made = core.textMedia.mediaFor(/** @type {any} */ (surface), { lookup, pageUrl: url, page, reported: own });
        medias.set(made, { pageUrl: url, videos: new Map() });
        return made;
      },

      /**
       * The core `renderText`. The `html` of the result is ready for a page:
       * links resolved, videos filled in, addresses with the path of the site.
       * `feedHtml` is the same text as a feed entry takes it.
       *
       * `field` names the part of the file that holds the text, such as a key of a YAML file: findings then name it
       * and not a line. `anchors` are further ids that the page of the text has, such as the sections its template
       * writes, so that a link to one of them passes the link check.
       *
       * @param {string} surface
       * @param {string} source
       * @param {any} textMediaOf What `forText` gave.
       * @param {unknown} [options]
       */
      async renderText(surface, source, textMediaOf, options = {}) {
        const made = medias.get(textMediaOf) ?? fail('ctx.media.renderText needs the media that ctx.media.forText gave');
        const { finish = true, linkCheck = true, field = null, anchors = [], ...given } = known(
          options,
          [...RENDER_OPTIONS, 'finish', 'linkCheck', 'field', 'anchors'],
          'ctx.media.renderText',
        );
        if (typeof finish !== 'boolean') fail('ctx.media.renderText: "finish" must be true or false');
        if (typeof linkCheck !== 'boolean') fail('ctx.media.renderText: "linkCheck" must be true or false');
        if (field !== null && (typeof field !== 'string' || field === '')) fail('ctx.media.renderText: "field" must be a non-empty string');
        if (!Array.isArray(anchors) || !anchors.every((id) => typeof id === 'string' && id !== '')) {
          fail('ctx.media.renderText: "anchors" must be a list of ids');
        }
        const file = sourceFile(given.file, 'ctx.media.renderText: "file", the source file of the text,');
        // A further rendering of a checked text shows its links and reports its findings no second time.
        // Each instance reports its own, as two blogs that read one folder do.
        // The texts of two fields of one file are two renderings, also when they are the same words.
        const render = JSON.stringify([owner, file, given.startLine ?? 1, source, field]);
        if (!linkCheck && !reported.has(render)) fail('ctx.media.renderText: "linkCheck: false" is for a text that was rendered with the check before');
        const result = await renderText(/** @type {any} */ (surface), source, textMediaOf, {
          carousel: core.helpers.carouselLabels,
          typography: site.resolvedTypography,
          ...given,
          file,
        });

        // A text that is rendered again has the same findings, so they are reported once.
        if (!reported.has(render)) {
          reported.add(render);
          const shown = shownPath(file);
          core.findings.reportVideoWarnings(shown, result);
          core.findings.reportTypographyWarnings(shown, result, field);
          for (const directive of surface === 'post-body' ? [] : result.maps) {
            core.warnings.push(`${shown}:${directive.line ?? given.startLine ?? 1}: the ::map directive is only for posts and is left out`);
          }
        }

        const found = targets.get(file);
        // A plugin that renders the file of a built-in page for a page of its own adds no links or anchors to the first.
        const page = found?.find((entry) => entry.page === made.pageUrl) ?? found?.find((entry) => entry.plugin === plugin.name || !BUILT_INS.includes(entry.plugin));
        const url = page?.page ?? made.pageUrl;
        if (linkCheck) {
          const key = `${file}\n${url}`;
          const entry = checked.get(key) ?? { file, url, links: new Map(), ids: new Set() };
          checked.set(key, entry);
          const { links, ids } = asOnPage(result, given);
          for (const link of links) entry.links.set(JSON.stringify(link), link);
          for (const id of [...ids, ...anchors]) entry.ids.add(id);
          unjudged = true;
        }
        // Without "finish" the caller gets the text as rendered, and finishes it once the links are checked.
        if (!finish) return result;

        // Each render of one text shows the same videos; they are fetched and listed once.
        let videos = made.videos.get(source);
        if (videos === undefined) {
          videos = await textMediaOf.resolveVideos(result.videos);
          made.videos.set(source, /** @type {any[]} */ (videos));
        }
        const resolved = result.videos.map((video, index) => ({ .../** @type {any[]} */ (videos)[index], video }));

        const rewrites = core.links.resolve(sourceFileOf(file), { links: result.links, ids: result.ids });
        const linked = applyLinkRewrites(result.html, rewrites);
        const bare = surface === 'post-body' ? linked : withoutMapPlaceholders(linked);
        const feedHtml = fillVideoPlaceholders(bare, resolved, { sizes: site.images.sizes, labels: core.helpers.videoLabels, feed: true });
        const output = { ...result, html: core.helpers.withVideos(core.helpers.onPage(bare), resolved), feedHtml };
        texts.push({ pageUrl: made.pageUrl, source, result: output });
        return output;
      },

      /** @param {string} file */
      contentLookup: (file) => core.textMedia.contentLookup(sourceFile(file, 'ctx.media.contentLookup: the file')),

      /**
       * The links of a text that was rendered without "finish", as the link
       * check resolved them.
       *
       * @param {string} file The source of the text.
       * @param {string} url The address of its page.
       * @param {string} html
       * @returns {string}
       */
      rewriteLinks: (file, url, html) =>
        core.links.rewriteFile(sourceFile(file, 'ctx.media.rewriteLinks: the file'), address(url, 'ctx.media.rewriteLinks: the address', 'page'), html),

      /**
       * The maps of a text of a post: its `::map` directives, or one map at its
       * end. Their mistakes are reported for the file.
       *
       * @param {import('../markdown/render.js').RenderResult} rendered
       * @param {unknown} options `file`, `tracks` (what `loadTracks` gave), `url` of the page and `enabled`.
       */
      renderMaps(rendered, options) {
        const {
          file,
          tracks,
          url,
          enabled,
          viewerOffset = 0,
          report = true,
        } = known(options, ['file', 'tracks', 'url', 'enabled', 'viewerOffset', 'report'], 'ctx.media.renderMaps');
        const shown = shownPath(sourceFile(file, 'ctx.media.renderMaps: "file"'));
        if (!Array.isArray(tracks)) fail('ctx.media.renderMaps: "tracks" must be a list');
        if (typeof enabled !== 'boolean') fail('ctx.media.renderMaps: "enabled" must be true or false');
        if (!(Number.isInteger(viewerOffset) && viewerOffset >= 0)) fail('ctx.media.renderMaps: "viewerOffset" must be a whole number, 0 or more');
        if (typeof report !== 'boolean') fail('ctx.media.renderMaps: "report" must be true or false');
        const mapped = renderPostMaps({
          lang: site.lang,
          basePath: core.templates.basePath,
          tiles: site.map,
          templates: core.templates,
          rendered,
          tracks,
          url: address(url, 'ctx.media.renderMaps: "url"', 'directory'),
          enabled,
          viewerOffset,
        });
        // Without "report", the problems of this text were listed when it was drawn before.
        if (!report) return { html: mapped.html, feedHtml: mapped.feedHtml, maps: mapped.maps };
        for (const { line, column, message } of mapped.problems) core.report.addError({ site: site.id, file: shown, line, column, message });
        for (const warning of mapped.warnings) core.warnings.push(`${shown}: ${warning}`);
        return { html: mapped.html, feedHtml: mapped.feedHtml, maps: mapped.maps };
      },

      /**
       * A text with its videos: as a page shows them, or with `feed`, as a
       * feed reader can.
       *
       * @param {string} html
       * @param {readonly import('./text-media.js').ResolvedVideo[]} videos
       * @param {unknown} options
       * @returns {string}
       */
      fillVideos(html, videos, options) {
        const { feed } = known(options, ['feed'], 'ctx.media.fillVideos');
        if (typeof feed !== 'boolean') fail('ctx.media.fillVideos: "feed" must be true or false');
        return feed
          ? fillVideoPlaceholders(html, videos, { sizes: site.images.sizes, labels: core.helpers.videoLabels, feed: true })
          : core.helpers.withVideos(html, videos);
      },

      /**
       * The scripts, styles and viewer data that a page with these texts loads.
       *
       * @param {any} rendered One text, or the list of the texts of the page.
       * @param {boolean} [withMap]
       */
      pageAssets: (rendered, withMap = false) => core.helpers.pageAssetsFor(rendered, withMap),
    };

    const images = {
      /** @type {typeof core.images.process} */
      process: (source, policy, options) => core.images.process(sourceFile(source, 'ctx.images.process: the file'), policy, options),
      /** @type {typeof core.images.download} */
      download: (source, policy) => core.images.download(sourceFile(source, 'ctx.images.download: the file'), policy),
      /** @type {typeof core.pageImages.publishImage} */
      publishImage: (processed, pageUrl, use, page, policy) =>
        core.pageImages.publishImage(processed, address(pageUrl, 'ctx.images.publishImage: the address of the page', 'page'), use, page, policy),
      /** A warning about a picture, as the build's own warnings. @param {unknown} message */
      warn(message) {
        core.warnings.push(text(message, 'ctx.images.warn: the message'));
      },
      /**
       * @param {import('../images/pipeline.js').DownloadImage} download
       * @param {string} url An address the instance claimed.
       * @param {import('./text-media.js').PageImages} page
       */
      publishDownload(download, url, page) {
        address(url, 'ctx.images.publishDownload: the address', 'file');
        const file = url.slice(1);
        free(url, file);
        core.pageImages.publishDownload(download, url, page);
        wrote(url, file);
      },
      /** @type {typeof core.pageImages.createResolver} */
      createResolver: (tags, tagsFile) => core.pageImages.createResolver(tags, tagsFile === null ? null : sourceFile(tagsFile, 'ctx.images.createResolver: the tags file')),
      warnUnusedImageEntries: core.pageImages.warnUnusedImageEntries,
      /**
       * The metadata policy of the images of one source. The page is listed, so
       * that the report covers the exact positions it publishes.
       *
       * @param {string} file
       * @param {any} [post] Its front matter for the policy, or null.
       * @param {any} [resolver] What `createResolver` gave (default: the settings of the site).
       */
      pageImagesOf(file, post = null, resolver = undefined) {
        const source = sourceFile(file, 'ctx.images.pageImagesOf: the file');
        const page = core.pageImages.pageImagesOf(source, post, resolver === undefined ? core.pageImages.createResolver(new Map(), null) : resolver);
        // One file is one line of the exact-location summary, however often it is asked for.
        const first = pageSources.get(source);
        if (first === undefined) {
          pageSources.set(source, page);
          core.pageImages.register(`plugin:${source}`, page);
        } else {
          page.exact = first.exact;
          page.exactVideos = first.exactVideos;
        }
        return page;
      },
      maxFileBytes: site.maxMediaFileBytes,
      /** Fails the build for a file over the media size limit. @param {unknown} media `{ file, name }` */
      assertFileSize(media) {
        const { file, name } = known(media, ['file', 'name'], 'ctx.images.assertFileSize');
        assertMediaFileSize({ file: sourceFile(file, 'ctx.images.assertFileSize: "file"'), name, limit: site.maxMediaFileBytes });
      },
    };

    const templates = {
      /** The path of the site, which its addresses start with. */
      basePath: core.templates.basePath,
      /** @param {string} name @param {Record<string, unknown>} [data] */
      render(name, data = {}) {
        if (!isPlain(data)) fail('ctx.templates.render: "data" must be an object');
        return core.templates.forPlugin(plugin.name).render(templateName(name, 'ctx.templates.render: the template'), { ...data });
      },
    };

    const urls = {
      /** @param {string} url @param {unknown} options */
      claim(url, options) {
        // Only a built-in plugin reads a configuration that accepts an address below a name of the build or below
        // the prefix of another instance of its own.
        const given = known(options, ['source', 'type', 'strength', 'message', 'warning', ...(external ? [] : ['inReserved', 'inPrefix', 'inFile', 'inClaim'])], 'ctx.urls.claim');
        if (given.inClaim !== undefined && typeof given.inClaim !== 'function') fail('ctx.urls.claim: "inClaim" must be a function');
        if (given.inReserved !== undefined && typeof given.inReserved !== 'boolean') fail('ctx.urls.claim: "inReserved" must be true or false');
        if (given.inPrefix !== undefined && typeof given.inPrefix !== 'boolean') fail('ctx.urls.claim: "inPrefix" must be true or false');
        if (given.inFile !== undefined && typeof given.inFile !== 'function') fail('ctx.urls.claim: "inFile" must be a function');
        notOfBuild(address(url, 'ctx.urls.claim: the address'), 'urls.claim');
        const source = text(given.source, 'ctx.urls.claim: "source"');
        const type = text(given.type, 'ctx.urls.claim: "type"');
        if (external && type.includes(':')) fail(`ctx.urls.claim: "type" "${type}" must not have a ":"; coffer adds the name of the plugin`);
        if (given.strength !== undefined && given.strength !== 'strong' && given.strength !== 'fallback') {
          fail(`ctx.urls.claim: "strength" must be 'strong' or 'fallback'`);
        }
        // Only a fallback claim reports its warning.
        if (given.warning !== undefined && given.strength !== 'fallback') fail('ctx.urls.claim: "warning" is for a \'fallback\' claim only');
        claimer.claim(url, { ...given, source, type: external ? `${plugin.name}:${type}` : type });
        // A fallback claim after a strong one of the instance yields, so the page keeps what the strong one says.
        if (claimer.holds(url)) {
          const won = /** @type {{ source: string, type: string }} */ (core.urls.claimOf(url));
          sources.set(url, won.source);
          types.set(url, won.type);
        }
        if (given.strength === 'fallback') fallbacks.add(url);
      },
      /** @param {string} prefix @param {unknown} options */
      claimPrefix(prefix, options) {
        discoverOnly('urls.claimPrefix');
        const given = known(options, ['source', 'message'], 'ctx.urls.claimPrefix');
        notOfBuild(address(prefix, 'ctx.urls.claimPrefix: the prefix', 'directory'), 'urls.claimPrefix');
        claimer.claimPrefix(prefix, { ...given, source: text(given.source, 'ctx.urls.claimPrefix: "source"') });
      },
      /** @param {string} url Whether this instance writes it. */
      holds: (url) => claimer.holds(url),
      /** @param {string} url Whether anything claimed it. */
      isClaimed: (url) => core.urls.isClaimed(url),
    };
    const links = {
      /**
       * @param {string} file A source that has a page.
       * @param {string} url The address of the page. For a text that is a section of a page of the instance, with the
       *   id of the section as the fragment.
       * @param {unknown} [options] `as`: `'folder'` for `{slug}/index.md`, `'file'` for `{slug}.md`, so that a link
       *   may also name the source without the file name or the extension. `unbuilt`: the build writes no page, and a
       *   link to the source says why: `'draft'` or `'scheduled'`. `complete`: every text of the page is rendered in
       *   "prepare", so its anchors are judged with the link check.
       */
      target(file, url, options = {}) {
        discoverOnly('links.target');
        const given = known(options, ['as', 'unbuilt', 'complete'], 'ctx.links.target');
        if (given.as !== undefined && given.as !== 'folder' && given.as !== 'file') fail(`ctx.links.target: "as" must be 'folder' or 'file'`);
        if (given.unbuilt !== undefined && given.unbuilt !== 'draft' && given.unbuilt !== 'scheduled') {
          fail(`ctx.links.target: "unbuilt" must be 'draft' or 'scheduled'`);
        }
        if (given.complete !== undefined && typeof given.complete !== 'boolean') fail('ctx.links.target: "complete" must be true or false');
        const source = sourceFile(file, 'ctx.links.target: the file');
        const { page, section } = splitSection(text(url, 'ctx.links.target: the address'));
        address(page, 'ctx.links.target: the address', 'page');
        if (url !== page && (section === '' || BAD_URL_CHARACTERS.test(section))) fail(`ctx.links.target: the fragment of "${url}" is not an id`);
        const entries = targets.get(source) ?? [];
        const [first] = entries;
        // The plugins that a user adds are named for a file that a built-in plugin reads too, whichever came first.
        if (first !== undefined && first.plugin !== plugin.name && BUILT_INS.includes(plugin.name)) {
          throw new PluginError(`plugin "${first.plugin}": ctx.links.target: ${shownPath(source)} already has a page`);
        }
        if (first !== undefined && BUILT_INS.includes(first.plugin) && external) {
          fail(`ctx.links.target: ${shownPath(source)} already has a page`);
        }
        // Two blogs may read one folder; the pages of two plugins from one file would be ambiguous.
        if (first !== undefined && (first.plugin !== plugin.name || entries.some((entry) => entry.owner === owner))) {
          fail(`ctx.links.target: ${shownPath(source)} already has the page ${first.url}, of the plugin "${first.plugin}"`);
        }
        // A fallback claim that another instance took over has no page, so its target leads nowhere.
        const yielded = () => fallbacks.has(page) && !claimer.holds(page);
        const entry = { ...given, file: source, url, page, section, plugin: plugin.name, owner, yielded };
        targets.set(source, [...entries, entry]);
        targetList.push(entry);
      },
    };

    const output = {
      /** @param {unknown} options */
      page(options) {
        const fields = ['url', 'type', 'template', 'data', 'sitemap', 'search', 'meta', 'title', 'modified', 'typography', 'assets'];
        const {
          url,
          type,
          template,
          data = {},
          sitemap = true,
          search = false,
          meta,
          modified = null,
          typography = undefined,
          assets: found = true,
          title: listedAs = undefined,
        } = known(options, fields, 'ctx.output.page');
        address(url, 'ctx.output.page: "url"', 'page');
        text(type, 'ctx.output.page: "type"');
        templateName(template, 'ctx.output.page: "template"');
        if (typeof sitemap !== 'boolean') fail('ctx.output.page: "sitemap" must be true or false');
        if (modified !== null && !(modified instanceof Date && !Number.isNaN(modified.getTime()))) fail('ctx.output.page: "modified" must be a date');
        if (typography !== undefined && !isPlain(typography)) fail('ctx.output.page: "typography" must be an object, such as resolvePostTypography gives');
        if (typeof found !== 'boolean') fail('ctx.output.page: "assets" must be true or false');
        const file = url.endsWith('/') ? fileForUrl(url) : url.slice(1);
        free(url, file);
        const full = external ? `${plugin.name}:${type}` : type;
        if (types.get(url) !== full) fail(`ctx.output.page: "type" of ${url} is "${type}", but its claim has another`);
        const about = known(meta, ['title', 'description', 'url', 'image', 'type', 'published', 'tags'], 'ctx.output.page: "meta"');
        const title = text(about.title, 'ctx.output.page: "meta.title"');
        // The title in the manifest; the meta tags may say more, such as the number of the page.
        const listedTitle = listedAs === undefined ? title : text(listedAs, 'ctx.output.page: "title"');
        if (!isPlain(data)) fail('ctx.output.page: "data" must be an object');
        for (const key of ['site', 'nav', 'meta']) {
          if (Object.hasOwn(data, key)) fail(`ctx.output.page: "data.${key}" is a variable that coffer gives`);
        }
        const filters = search === false || search === true ? [] : filtersOf(search);
        const variables = {
          page: { title: listedTitle, description: about.description ?? '', content: '' },
          ...data,
          site,
          nav: core.nav(),
          meta: core.helpers.metaFor({ url, ...about, title }, typography),
          feedLinks: core.feedLinks(owner, data.feedLinks),
        };
        let html = core.templates.forPlugin(plugin.name).render(template, variables);

        // With "assets: false", "data" says all that the page loads.
        const assets = found ? assetsOf(url, html) : { scripts: [], styles: [], viewerData: '' };
        if (assets.viewerData !== '' && data.viewerData) fail(`ctx.output.page: ${url} has its own "data.viewerData" and images for the viewer`);
        if (assets.scripts.length > 0 || assets.styles.length > 0) {
          // The page is rendered again, now with what its texts need.
          html = core.templates.forPlugin(plugin.name).render(template, {
            ...variables,
            scripts: [...new Set([...assets.scripts, ...(data.scripts ?? [])])],
            styles: [...new Set([...assets.styles, ...(data.styles ?? [])])],
            viewerData: assets.viewerData || (data.viewerData ?? ''),
          });
        }
        if (search !== false) {
          // Without the mark, Pagefind leaves the page out of an index that has marked pages. A theme may leave it off
          // a template of a built-in plugin to keep such a page out.
          if (external && !html.includes('data-pagefind-body')) fail(`ctx.output.page: "search" is set, but the template of ${url} marks no text with data-pagefind-body`);
          html = withFilters(html, filters);
        }
        core.sitePages.write({ url, file, type: /** @type {any} */ (full), title: listedTitle, html, sitemap, search: search !== false, lastModified: modified });
        wrote(url, file);
      },

      /**
       * A file that is not a page.
       *
       * @param {string} url
       * @param {string | Uint8Array} bytes
       * @param {unknown} [options] `manifest`: an object that is added, with `url` and `file`, to the list of the plugin's manifest key.
       */
      file(url, bytes, options = {}) {
        const { manifest: listed } = known(options, ['manifest'], 'ctx.output.file');
        address(url, 'ctx.output.file: the address', 'file');
        if (typeof bytes !== 'string' && !(bytes instanceof Uint8Array)) fail('ctx.output.file: the content must be a string or bytes');
        const file = url.slice(1);
        free(url, file);
        if (listed !== undefined) {
          if (!external) fail('ctx.output.file: "manifest" is for external plugins; set the key with ctx.manifest.set');
          if (!isPlain(listed) || 'url' in listed || 'file' in listed) fail('ctx.output.file: "manifest" must be an object without "url" and "file"');
          const entry = jsonCopy(listed, 'ctx.output.file: "manifest"');
          const key = manifestKey(plugin.name);
          named('output.file', () => core.manifest.add(key, { ...entry, url, file }));
        }
        writeOutput(outDir, file, bytes);
        wrote(url, file);
      },

      /** @param {string} url @param {unknown} feed */
      feed(url, feed) {
        const { title, subtitle = '', page, entries, limit = site.feeds.limit } = known(feed, ['title', 'subtitle', 'page', 'entries', 'limit'], 'ctx.output.feed');
        address(url, 'ctx.output.feed: the address', 'file');
        const file = url.slice(1);
        free(url, file);
        text(title, 'ctx.output.feed: "title"');
        if (typeof subtitle !== 'string') fail('ctx.output.feed: "subtitle" must be a string');
        address(page, 'ctx.output.feed: "page"', 'page');
        if (limit !== null && !(Number.isInteger(limit) && limit > 0)) fail('ctx.output.feed: "limit" must be a positive whole number or null');
        if (!Array.isArray(entries)) fail('ctx.output.feed: "entries" must be a list');
        const made = entries.map((/** @type {unknown} */ entry, /** @type {number} */ index) => {
          const what = `ctx.output.feed: "entries[${index}]"`;
          const { url: at, title: name, date, summary = null, html } = known(entry, ['url', 'title', 'date', 'summary', 'html'], what);
          if (!(date instanceof Date) || Number.isNaN(date.getTime())) fail(`${what}.date must be a date`);
          if (typeof html !== 'string') fail(`${what}.html must be a string`);
          if (summary !== null && typeof summary !== 'string') fail(`${what}.summary must be a string`);
          return createFeedEntry({
            baseUrl: site.baseUrl,
            url: address(at, `${what}.url`),
            title: text(name, `${what}.title`),
            date: new Date(date),
            summary,
            html,
            tags: [],
            tagsIndexUrl: '/',
            typography: site.resolvedTypography,
          });
        });
        core.sitePages.writeFeed({ type: /** @type {any} */ (types.get(url)), blog: null, url, page, title, subtitle, entries: made, limit });
        wrote(url, file);
      },

      /**
       * The feed of a list of a built-in plugin, whose entries it made with
       * `createFeedEntry`. The manifest lists the instance as its blog.
       *
       * @param {string} url
       * @param {unknown} feed
       */
      listFeed(url, feed) {
        if (external) fail('ctx.output.listFeed is for built-in plugins; write a feed with ctx.output.feed');
        const { kind, page, title, subtitle, entries, limit, tag, series } = known(feed, ['kind', 'page', 'title', 'subtitle', 'entries', 'limit', 'tag', 'series'], 'ctx.output.listFeed');
        address(url, 'ctx.output.listFeed: the address', 'file');
        const file = url.slice(1);
        free(url, file);
        if (!['blog', 'tag', 'series'].includes(kind)) fail(`ctx.output.listFeed: "kind" must be 'blog', 'tag' or 'series'`);
        address(page, 'ctx.output.listFeed: "page"', 'page');
        text(title, 'ctx.output.listFeed: "title"');
        if (!Array.isArray(entries)) fail('ctx.output.listFeed: "entries" must be a list');
        core.sitePages.writeFeed({ type: kind, blog: instance.id, url, page, title, subtitle, entries, limit, tag, series });
        wrote(url, file);
      },

      /**
       * A page that can only be written once every page of the full-text index
       * is known.
       *
       * @param {(searchable: boolean) => void} writer `searchable` is false when the index is empty.
       */
      defer(writer) {
        if (typeof writer !== 'function') fail('ctx.output.defer needs a function');
        core.sitePages.defer(writer);
      },

      /** A warning of the build. @param {unknown} message */
      warn(message) {
        core.warnings.push(text(message, 'ctx.output.warn: the message'));
      },

      /** @param {string} from An address the instance claimed. @param {string} to */
      redirect(from, to) {
        address(from, 'ctx.output.redirect: the old address', 'directory');
        address(to, 'ctx.output.redirect: the new address', 'directory');
        // The page at the old address is written last, so it is checked now as every other write is.
        free(from, fileForUrl(from));
        written.set(from, owner);
        redirects.push({ from, to, plugin: plugin.name, member: 'redirect' });
        core.sitePages.addAliases({ url: to, aliasUrls: [from], source: /** @type {string} */ (sources.get(from)) });
      },

      /**
       * Old addresses of a page. They are judged together once every page is
       * written, so that each collision is listed.
       *
       * @param {string} url The address of the page.
       * @param {unknown} from The old addresses.
       * @param {unknown} source The file that names them.
       */
      redirectFrom(url, from, source) {
        claimed(address(url, 'ctx.output.redirectFrom: the address', 'directory'));
        if (!Array.isArray(from)) fail('ctx.output.redirectFrom: the old addresses must be a list');
        const aliasUrls = /** @type {unknown[]} */ (from).map((old) => address(old, 'ctx.output.redirectFrom: an old address', 'directory'));
        core.sitePages.addAliases({ url, aliasUrls, source: text(source, 'ctx.output.redirectFrom: the source') });
        redirects.push(...aliasUrls.map((old) => ({ from: old, to: url, plugin: plugin.name, member: /** @type {const} */ ('redirectFrom') })));
      },

      /**
       * A file in the folder of a page of the instance, such as a track or a
       * share summary. Its name may hold what an address may not, such as a space.
       *
       * @param {string} url The address of the page.
       * @param {string} name
       * @param {string | Uint8Array} bytes
       */
      beside(url, name, bytes) {
        claimed(address(url, 'ctx.output.beside: the address', 'directory'));
        const given = text(name, 'ctx.output.beside: the name');
        if (!isFileName(given)) fail(`ctx.output.beside: "${given}" is not the name of a file`);
        if (typeof bytes !== 'string' && !(bytes instanceof Uint8Array)) fail('ctx.output.beside: the content must be a string or bytes');
        const file = `${url.slice(1)}${given}`;
        if (existsSync(join(outDir, ...file.split('/')))) fail(`writes ${url}${given}, but ${file} is already in the output`);
        writeOutput(outDir, file, bytes);
        if (external) files.set(file, { plugin: plugin.name, hash: hashOf(readFileSync(join(outDir, ...file.split('/')))) });
      },

      /**
       * The title card of a page, for link previews.
       *
       * @param {string} url The address of the page.
       * @param {unknown} data
       * @returns {string} The address of the card.
       */
      card(url, data) {
        const { title } = known(data, ['title'], 'ctx.output.card');
        claimed(address(url, 'ctx.output.card: the address'));
        return core.card(text(title, 'ctx.output.card: "title"'));
      },
    };

    /** Names the plugin and the member in an error of the manifest or of the build information. @param {string} member @param {() => void} run */
    const named = (member, run) => {
      try {
        run();
      } catch (error) {
        fail(`ctx.${member}: ${/** @type {Error} */ (error).message}`);
      }
    };

    /** @param {string} key */
    const manifestKey = (key) => {
      if (external) {
        if (key !== plugin.name) fail(`the manifest key "${key}" is not the name of the plugin, its only key`);
        if (MANIFEST_KEYS.includes(key)) fail(`the manifest key "${key}" is a key of the core`);
      } else if (!BUILT_IN_MANIFEST_KEYS[plugin.name].includes(key)) {
        fail(`the manifest key "${key}" is not one of its keys`);
      }
      return key;
    };

    /**
     * A copy of a value that JSON keeps whole.
     *
     * @param {unknown} value
     * @param {string} what
     * @returns {any}
     */
    const jsonCopy = (value, what) => {
      if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return value;
      if (Array.isArray(value)) return Array.from(value, (item, index) => jsonCopy(item, `${what}[${index}]`));
      if (isPlain(value)) {
        return Object.fromEntries(Object.entries(/** @type {object} */ (value)).map(([key, item]) => [key, jsonCopy(item, `${what}.${key}`)]));
      }
      return fail(`${what} is not a value of JSON`);
    };

    /** The keys that this instance of a plugin of one instance has set. @type {Set<string>} */
    const set = new Set();

    /**
     * Sets a key of the manifest or of the build information. The lists of the
     * instances of a plugin of many are joined.
     *
     * @param {string} member
     * @param {{ set: (key: string, value: unknown) => void, add: (key: string, entry: unknown) => void }} file
     * @param {string} key
     * @param {unknown} value
     */
    const setKey = (member, file, key, value) => {
      const copy = jsonCopy(value, `ctx.${member}.set: "${key}"`);
      if (set.has(`${member}\n${key}`)) fail(`ctx.${member}.set: "${key}" is set twice`);
      set.add(`${member}\n${key}`);
      if (plugin.instances === 'many' && !Array.isArray(copy)) fail(`ctx.${member}.set: "${key}" must be a list, because the instances share it`);
      named(`${member}.set`, () => {
        if (plugin.instances !== 'many') return file.set(key, copy);
        // Makes the key, also when no instance has an entry.
        file.add(key, undefined);
        for (const entry of copy) file.add(key, entry);
      });
    };

    const manifest = {
      /** @param {string} key @param {unknown} value */
      set: (key, value) => setKey('manifest', core.manifest, manifestKey(key), value),
    };

    const buildInfo = {
      /** @param {string} key @param {unknown} value */
      set(key, value) {
        if (!external) fail(`ctx.buildInfo.set: a built-in plugin has no key of its own`);
        if (key !== plugin.name) fail(`the build information key "${key}" is not the name of the plugin, its only key`);
        if (BUILD_INFO_KEYS.includes(key)) fail(`the build information key "${key}" is a key of the core`);
        setKey('buildInfo', core.buildInfo, key, value);
      },
      /** @param {Date} date The site must be built again after it. */
      rebuildAt(date) {
        if (!(date instanceof Date) || Number.isNaN(date.getTime())) fail('ctx.buildInfo.rebuildAt: not a valid date');
        core.buildInfo.rebuildAt(new Date(date));
      },
    };

    // What the features of the built-in plugins take from the build and cannot take from the members above, such as the
    // services that read a text without the check of `ctx.media.renderText`. An external plugin has none of it.
    const engine = external
      ? undefined
      : {
          images: core.images,
          pageImages: core.pageImages,
          textMedia: core.textMedia,
          report: core.report,
          warnings: core.warnings,
          links: core.links,
          carouselLabels: core.helpers.carouselLabels,
          reportVideoWarnings: core.findings.reportVideoWarnings,
          reportTypographyWarnings: core.findings.reportTypographyWarnings,
          withVideos: core.helpers.withVideos,
          onPage: core.helpers.onPage,
          metaFor: core.helpers.metaFor,
          buildInfo: core.buildInfo,
          /** The settings of the site, with the keys of the plugins: the templates of a project page read them. */
          site: core.site,
          /** The cache of the whole build and the options that tests give for what fills it. */
          cache: core.cache,
          /** Writes a page and lists it. */
          writePage: core.sitePages.write,
          writeFeed: core.sitePages.writeFeed,
          /** Every feed written so far. */
          feeds: core.sitePages.feeds,
          nav: core.nav,
          /** @param {import('./feed-links.js').FeedLink[]} [specific] */
          feedLinks: (specific) => core.feedLinks(null, specific),
          card: core.card,
          /** What the build reports when another page is written to the file of a page that has no claim. */
          describePage: core.urls.describe,
          /** Whether the language of the site has a UI string. @param {string} key */
          hasString: (key) => core.templates.translator.has(key),
        };

    return { media, images, templates, urls, links, output, manifest, buildInfo, ...(engine !== undefined && { engine }) };
  }

  /**
   * What the page loads for the texts it shows: those whose HTML it holds, else
   * those that were rendered for its address.
   *
   * @param {string} url
   * @param {string} html
   */
  function assetsOf(url, html) {
    // The longest first, and each takes its place: a text inside a longer one is not shown by it.
    const found = new Set();
    let rest = html;
    for (const { result } of [...texts].sort((a, b) => b.result.html.length - a.result.html.length)) {
      if (result.html === '' || !rest.includes(result.html)) continue;
      found.add(result.html);
      rest = rest.replaceAll(result.html, '\0');
    }
    const held = texts.filter((entry) => found.has(entry.result.html));
    // The same HTML rendered twice is one text of the page.
    const shown = held.length > 0
      ? [...new Map(held.map((entry) => [entry.result.html, entry])).values()]
      : [...new Map(texts.filter((entry) => entry.pageUrl === url).map((entry) => [entry.source, entry])).values()];
    const results = shown.map((entry) => entry.result);
    // Each text numbers its images from the first, so the viewer can serve one text only.
    if (results.filter((result) => result.viewerImages.length > 0).length > 1) {
      throw new PluginError(`the page ${url} shows the images of more than one text in the viewer; give all but one a surface with "viewer: false"`);
    }
    return core.helpers.pageAssetsFor(results.length === 0 ? null : results);
  }

  /**
   * Gives the link check the texts rendered so far.
   *
   * @param {boolean} last No further text joins, so the anchors can be judged.
   */
  function registerTexts(last) {
    /** The ids of every text of a page: an anchor may be in any of them. @type {Map<string, Set<string>>} */
    const ids = new Map();
    const add = (/** @type {string} */ page, /** @type {Iterable<string>} */ more) => ids.set(page, new Set([...(ids.get(page) ?? []), ...more]));
    for (const entry of checked.values()) add(entry.url, entry.ids);
    // The template of the page writes the id of a section; `checkTargets` holds it to that.
    for (const { page, section } of targetTexts.values()) if (section !== '') add(page, [section]);
    // A page is complete when each of its sources says so.
    const incomplete = new Set(targetList.filter((target) => target.unbuilt === undefined && target.complete !== true).map(({ page }) => page));
    unjudged = false;
    /** @param {Checked} rendered @param {string} url @param {boolean} [complete] */
    const update = (rendered, url, complete = false) => {
      const pending = !last && !complete;
      unjudged ||= pending;
      return Object.assign(rendered, { ids: [...(ids.get(url) ?? [])], pending });
    };
    for (const { page, rendered } of targetTexts.values()) update(rendered, page, !incomplete.has(page));
    for (const entry of checked.values()) {
      let rendered = targetTexts.get(`${entry.file}\n${entry.url}`)?.rendered;
      if (rendered === undefined) {
        if (entry.rendered === undefined) {
          entry.rendered = { links: [], ids: [] };
          core.links.add(sourceFileOf(entry.file), entry.url, entry.rendered, { unlisted: true });
        }
        rendered = update(entry.rendered, entry.url);
      }
      rendered.links = [...entry.links.values()];
    }
  }

  return {
    membersOf,
    /** @param {string} next The phase that starts. */
    enter(next) {
      phase = next;
    },
    /**
     * Gives the link check the link targets, so that a render can resolve a
     * link to them. Call it in `prepare`, before the texts that lead to them.
     *
     * @param {readonly string[]} [plugins] Only the targets of these plugins (default: every one not given yet).
     */
    addTargets(plugins) {
      for (const target of targetList) {
        const { file, url, page, section, plugin, as, unbuilt, added, yielded } = target;
        if (added || (plugins !== undefined && !plugins.includes(plugin))) continue;
        target.added = true;
        if (yielded()) continue;
        const source = sourceFileOf(file, as, unbuilt === 'draft');
        if (unbuilt !== undefined) {
          core.links.add(source, url, null);
          continue;
        }
        /** @type {Checked} */
        const rendered = { links: [], ids: [] };
        targetTexts.set(`${file}\n${page}`, { page, section, rendered });
        core.links.add(source, url, rendered);
      }
    },
    /** Gives the link check the texts of the plugins. Call it once `prepare` has run. */
    registerTexts() {
      // The pages of the features that are still in the build are registered by now.
      const pages = core.links.pagesOfFiles();
      for (const [file, entries] of targets) {
        if ((pages.get(file) ?? 0) > entries.length) {
          throw new PluginError(`plugin "${entries[0].plugin}": ctx.links.target: ${shownPath(file)} already has a page`);
        }
      }
      registerTexts(false);
    },
    /**
     * The texts rendered after `prepare` join, and every anchor of a page of a
     * plugin is judged. Call it once `pages` has run.
     *
     * @returns {import('../report.js').ReportIssue[]} The findings not returned before.
     */
    checkLateTexts() {
      if (!unjudged) return [];
      registerTexts(true);
      return core.links.recheck();
    },
    /** A link target whose page was not written, or a redirect to nothing, would be a broken link. Call it once every page is written. */
    checkTargets() {
      for (const { file, url, page, section, plugin, owner, unbuilt, yielded } of targetList) {
        if (unbuilt !== undefined || yielded()) continue;
        if (written.get(page) !== owner) {
          throw new PluginError(`plugin "${plugin}": ctx.links.target gives ${shownPath(file)} the page ${page}, which it did not write`);
        }
        if (section !== '' && !idsOf(readFileSync(join(outDir, ...fileForUrl(page).split('/')), 'utf8')).has(section)) {
          throw new PluginError(`plugin "${plugin}": ctx.links.target gives ${shownPath(file)} the address ${url}, but the page has no id "${section}"`);
        }
      }
      for (const { from, to, plugin, member } of redirects) {
        if (!hasPage(outDir, to)) throw new PluginError(`plugin "${plugin}": ctx.output.${member}: ${from} leads to ${to}, which the site does not publish`);
      }
    },
    /** Nothing the build wrote later may replace a file of a plugin. */
    checkFiles() {
      for (const [file, { plugin, hash }] of files) {
        if (hashOf(readFileSync(join(outDir, ...file.split('/')))) !== hash) writtenAgain(plugin, file);
      }
    },
    /** The same for a file that the build is about to write. @param {string} file */
    checkNotWritten(file) {
      const earlier = files.get(file);
      if (earlier !== undefined) writtenAgain(earlier.plugin, file);
    },
  };
}

/** @param {string} plugin @param {string} file @returns {never} */
function writtenAgain(plugin, file) {
  throw new PluginError(`plugin "${plugin}": ${file} is written by the plugin and again by the build; claim another address`);
}

/**
 * The links and ids of a text as its page holds them: `idPrefix` and
 * `videoIdPrefix` change the ids, and the links of the text to them.
 *
 * @param {import('../markdown/render.js').RenderResult} result
 * @param {Record<string, any>} options What the text was rendered with.
 */
function asOnPage(result, { idPrefix = '', videoIdPrefix = '' }) {
  // The `htmlId` of a video has both prefixes; `ids` has neither.
  const videos = new Map(result.videos.map((video) => [video.htmlId.slice(idPrefix.length + videoIdPrefix.length), video.htmlId]));
  const onPage = (/** @type {string} */ id) => videos.get(id) ?? `${idPrefix}${id}`;
  const own = new Set(result.ids);
  const links = result.links.map((link) => {
    if (!link.url.startsWith('#')) return link;
    let id = link.url.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      // Keep the fragment as written.
    }
    return own.has(id) ? { ...link, url: `#${onPage(id)}` } : link;
  });
  return { links, ids: result.ids.map(onPage) };
}

/**
 * A source of a plugin as the link check sees it. Without `as`, only the file
 * itself leads to it; for `'folder'` also its folder, and for `'file'` also its
 * name without the extension.
 *
 * @param {string} file Absolute path.
 * @param {'folder' | 'file'} [as]
 * @param {boolean} [draft]
 * @returns {import('../check/source-links.js').SourceFile}
 */
function sourceFileOf(file, as = undefined, draft = false) {
  const slug = basename(file, as === 'file' ? extname(file) : '');
  return /** @type {import('../check/source-links.js').SourceFile} */ ({ slug, kind: as ?? 'file', file, dir: dirname(file), draft });
}

/**
 * The filters of a page in the full-text index.
 *
 * @param {unknown} search
 * @returns {[string, string][]}
 */
function filtersOf(search) {
  const problem = () => new PluginError('ctx.output.page: "search" must be true or an object of filter values, such as { shelf: "novels" }');
  if (!isPlain(search)) throw problem();
  return Object.entries(/** @type {object} */ (search)).flatMap(([name, value]) => {
    const values = Array.isArray(value) ? value : [value];
    if (!/^[a-z][a-z0-9_-]*$/i.test(name) || !values.every((item) => typeof item === 'string' && item !== '')) throw problem();
    return values.map((item) => /** @type {[string, string]} */ ([name, item]));
  });
}

/** @param {string} html @param {[string, string][]} filters */
function withFilters(html, filters) {
  if (filters.length === 0) return html;
  const escape = (/** @type {string} */ value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const marks = filters.map(([name, value]) => `<span data-pagefind-filter="${name}" hidden>${escape(value)}</span>\n`).join('');
  const end = html.lastIndexOf('</body>');
  return end < 0 ? `${html}${marks}` : `${html.slice(0, end)}${marks}${html.slice(end)}`;
}

/** The ids of the elements of a page. @param {string} html @returns {Set<string>} */
function idsOf(html) {
  const values = [...html.matchAll(/\sid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)].map((match) => match[1] ?? match[2] ?? match[3]);
  return new Set(values.map((id) => id.replace(/&amp;/g, '&')));
}

/** @param {unknown} value */
function isPlain(value) {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
