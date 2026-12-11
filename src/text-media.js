import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { locateGuideFile, locateGuideImage } from './docs/guides.js';
import { IMAGE_EXTENSIONS, IMAGE_FORMAT_NAMES } from './images/defaults.js';
import { ImageError, imageFileUrl, stillStandIn } from './images/pipeline.js';
import { assertMediaFileSize } from './media-limit.js';
import { isAbsoluteUrl, mapHtmlUrls } from './html-urls.js';
import { MarkdownError, renderMarkdown } from './markdown/render.js';
import { resolveVideoRules } from './video/rules.js';
import { applyVideoLocationPolicy, isVideoLocationError } from './video/location.js';

/**
 * The media of every Markdown text: its images, posters and videos come from
 * here. A surface may differ only in where a relative address is looked up, the
 * page address its files are published under and the metadata policy.
 */

/**
 * @typedef {object} TextSurface
 * @property {true} text A Markdown text.
 * @property {boolean} images Whether the images of the text are published.
 * @property {boolean} viewer Whether the images of the text open in the viewer of the page.
 * @property {boolean} followsPageImage Whether the page always shows a picture before the text, so that every image of the text is lazy.
 * @property {boolean} plain Whether the loader of the file accepts plain Markdown only, with no raw HTML, image or video in the text. Its own error then says so.
 * @property {string | null} notConvertible Why no image of the text can be shown as a video, such as a picture of the page template; null when a large animation may become one.
 */

/**
 * @param {Partial<Omit<TextSurface, 'text'>>} [differences]
 * @returns {Readonly<TextSurface>}
 */
const textSurface = (differences = {}) =>
  Object.freeze({ text: true, images: true, viewer: true, followsPageImage: false, plain: false, notConvertible: null, ...differences });

/** A description of a press kit is on the project's page, after its picture, and has no viewer, like a README section. */
const pressKitDescription = textSurface({ viewer: false, followsPageImage: true });

/** Everything that shows media (specs/media-parity.md, section 3). */
export const SURFACES = Object.freeze({
  'post-body': textSurface(),
  /** A single file that the front matter names, not a Markdown text. */
  'post-cover': Object.freeze({ text: /** @type {const} */ (false) }),
  'home-page': textSurface(),
  /** The fields of cv.yaml. Its loader refuses images, videos and raw HTML in them; only the photo of `basics.image` is a picture, and it has no viewer. */
  'cv-page': textSurface({ viewer: false, plain: true, notConvertible: 'it is the photo of the CV, a picture of the page template' }),
  'project-page': textSurface(),
  'landing-file': textSurface(),
  guide: textSurface(),
  // The viewer of the project's page lists the images of the page's own text, and the page's first picture is not among those of a section.
  'readme-section': textSurface({ viewer: false, followsPageImage: true }),
  'press-kit-short': pressKitDescription,
  'press-kit-long': pressKitDescription,
});

/** @typedef {Exclude<keyof typeof SURFACES, 'post-cover'>} TextSurfaceId */

/**
 * A local video file the build published.
 *
 * @typedef {object} PublishedVideoFile
 * @property {string} page Site-relative URL of the page whose folder holds it; the first page that published it.
 * @property {string} source Path of the original, relative to the configuration file.
 * @property {string} url Site-relative address of the published file.
 * @property {string} file Path of the published file, relative to the site's output directory.
 * @property {string} sha256 Hash of the published bytes.
 * @property {number} bytes Size of the published file.
 * @property {{ location: import('./images/policy.js').PolicyDecision<'strip' | 'coarse' | 'keep'> }} policy The location policy the file was published under, and where it came from.
 * @property {import('./images/metadata.js').PublishedPosition | null} gps The position the published file carries: the exact one, a rounded one or none.
 */

/**
 * What decides the metadata policy of the images of one page source, and what
 * the build records about them.
 *
 * @typedef {object} PageImages
 * @property {string} shown Path of the source file, relative to the configuration file.
 * @property {(reference: string) => import('./images/policy.js').ImagePolicy} policyFor The metadata policy of an image, given as the page refers to it (a Markdown address, or the cover).
 * @property {ReadonlyMap<string, import('./images/policy.js').ImageOverride>} overrides The page's `images:` map.
 * @property {Set<string>} used Keys of `overrides` that matched an image.
 * @property {Set<string>} exact Originals of the page whose published file carries the exact position.
 * @property {Set<string>} exactVideos Local videos of the page (paths relative to the configuration file) whose published file carries the exact position.
 * @property {number} tracks Number of GPX files the page publishes; each carries the exact positions of its track.
 */

/**
 * Where the relative addresses of a text are looked up.
 *
 * @typedef {object} Lookup
 * @property {string} shown How findings name the text's file.
 * @property {(src: string, what?: 'image' | 'video') => { file: string } | { error: string } | null} locate The file an address names (an image unless `what` says video); `{ error }` for one that fails the build; null for an address that is left as it is or names nothing. For a video, a file of a repository that is not there is `{ error }` with a message that starts `missing video`; a content lookup gives null.
 */

/**
 * A video of a text with what its figure shows besides the video itself.
 *
 * @typedef {Pick<import('./video/html.js').VideoRenderInput, 'video' | 'title' | 'titleShown' | 'preview'>} ResolvedVideo
 */

/**
 * The media of one text. All renders of the text share it, so that each image is
 * processed, published and reported once, and each local video is published once.
 *
 * @typedef {object} TextMedia
 * @property {TextSurfaceId} surface
 * @property {import('./markdown/render.js').ImageOptions | undefined} images Undefined when the surface publishes no images.
 * @property {import('./markdown/directives/video.js').VideoOptions} video
 * @property {(videos: readonly import('./video/types.js').VideoDirective[]) => Promise<ResolvedVideo[]>} resolveVideos The videos of the text with their titles and previews.
 */

/**
 * @typedef {object} TextMediaContext
 * @property {Pick<import('./config.js').SiteConfig, 'id' | 'contentDir' | 'images' | 'video' | 'maxMediaFileBytes'>} site
 * @property {string} configDir Folder of the configuration file; findings name files relative to it.
 * @property {string} outDir
 * @property {{ addError: (error: { site: string, file: string, line: number, column: number, message: string }) => void }} report
 * @property {string[]} warnings
 * @property {ReturnType<typeof import('./images/pipeline.js').createImagePipeline>} images
 * @property {(processed: import('./images/pipeline.js').ProcessedImage, pageUrl: string, use: 'body', page: PageImages, policy: import('./images/policy.js').ImagePolicy) => import('./images/pipeline.js').ImageFile} publishImage Publishes a processed image, lists it in the manifest and returns the variant that stands in for it.
 * @property {ReturnType<typeof import('./video/previews.js').createVideoPreviews<import('./images/pipeline.js').ProcessedImage>>} videoPreviews
 * @property {string} untitledVideo The title of a video that has none.
 * @property {string} [videoDownload] The text of the link to the file inside the video of an animation (default the renderer's English one).
 * @property {string} [viewerOpen] The text of the link below the video of an animation that opens it in the viewer (default the renderer's English one).
 * @property {(message: string) => never} fail Stops the build.
 */

/** Why an animated picture of the author cannot be the poster of a video: a poster shows one picture, so the rest would be lost. */
export const ANIMATED_POSTER = 'is animated, but the poster of a video is a still picture; use a still picture';

/**
 * The path in an image address, without a query or a fragment.
 *
 * @param {string} address
 * @returns {string}
 */
export function addressPath(address) {
  const cut = address.search(/[?#]/);
  return cut < 0 ? address : address.slice(0, cut);
}

/**
 * The name under which a local video is published in the folder of its page:
 * the stem lower-cased, each run of characters other than a-z and 0-9 turned
 * into one "-", leading and trailing "-" removed, plus the lower-cased
 * extension. A stem with none of those characters (a name in another script)
 * becomes `video`.
 *
 * @param {string} file Path of the original.
 * @returns {string}
 */
function localVideoName(file) {
  const extension = extname(file);
  const stem = basename(file, extension)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${stem === '' ? 'video' : stem}${extension.toLowerCase()}`;
}

/**
 * Position in the source of the first raw tag that names the address; falls back
 * to the first occurrence of the address.
 *
 * @param {string} source
 * @param {string} tag
 * @param {string} url
 * @returns {number} -1 when not found.
 */
function positionOfTag(source, tag, url) {
  for (const match of source.matchAll(new RegExp(`<${tag}\\b[^>]*>`, 'gi'))) {
    if (match[0].includes(url)) return match.index + match[0].indexOf(url);
  }
  return source.indexOf(url);
}

/**
 * Fails the build for a relative `src`, `srcset` or `poster` that is left in the
 * HTML of a text once its media are resolved. Only raw HTML can leave one: coffer
 * publishes no file that raw HTML names.  An image of Markdown that
 * could not be made keeps its address and is not reported here: the build fails
 * for it as a missing image.
 *
 * @param {import('./markdown/render.js').RenderResult} result
 * @param {string} source
 * @param {Map<string, number>} unresolved How many Markdown images of each address were left as written.
 * @param {{ file?: string, startLine?: number }} where
 * @throws {MarkdownError}
 */
function assertPublishedAddresses(result, source, unresolved, { file, startLine = 1 }) {
  mapHtmlUrls(result.html, (url, site) => {
    const address = url.trim();
    if (site.attribute === 'href' || address === '' || address.startsWith('/') || address.startsWith('#') || isAbsoluteUrl(address)) return url;
    // A Markdown image that could not be made keeps its address; the build fails for it as a missing image.
    const left = unresolved.get(url) ?? 0;
    if (site.tag === 'img' && site.attribute === 'src' && left > 0) {
      unresolved.set(url, left - 1);
      return url;
    }
    const at = positionOfTag(source, site.tag, url);
    const before = at < 0 ? '' : source.slice(0, at);
    throw new MarkdownError(
      `the relative address "${url}" in the ${site.attribute} of <${site.tag}> is not published: coffer publishes no file that raw HTML names. Use a Markdown image or ::video, or write an absolute address`,
      { file, line: startLine + (before.split(String.fromCharCode(10)).length - 1), column: at < 0 ? 1 : at - before.lastIndexOf(String.fromCharCode(10)) },
    );
  });
}

/**
 * Renders a text of a surface. The build renders Markdown only through this
 * function, with the media of `mediaFor`. A relative `src`, `srcset` or
 * `poster` in the text's raw HTML fails the build, on every surface.
 *
 * @param {TextSurfaceId} surface
 * @param {string} source Markdown text without front matter.
 * @param {TextMedia} media The media of this text.
 * @param {Omit<import('./markdown/render.js').RenderOptions, 'images' | 'video'> & { leadingImage?: boolean }} [options] `leadingImage`: whether this page shows a picture of its own before the text.
 * @returns {ReturnType<typeof renderMarkdown>}
 * @throws {MarkdownError} As `renderMarkdown`, and for a relative address in raw HTML.
 */
export function renderText(surface, source, media, { leadingImage = false, ...options } = {}) {
  if (media.surface !== surface) throw new TypeError(`the media of a "${media.surface}" cannot render a "${surface}"`);
  /** @type {Map<string, number>} */
  const unresolved = new Map();
  const base = media.images && leadingImage ? { ...media.images, leadingImage } : media.images;
  const images = base && {
    ...base,
    resolve: async (/** @type {Parameters<typeof base.resolve>[0]} */ image) => {
      const found = await base.resolve(image);
      if (!found) unresolved.set(image.src, (unresolved.get(image.src) ?? 0) + 1);
      return found;
    },
  };
  return renderMarkdown(source, { ...options, ...(images ? { images } : {}), video: media.video }).then((result) => {
    assertPublishedAddresses(result, source, unresolved, options);
    return result;
  });
}

/**
 * The resolver of the media of the texts of one site.
 *
 * @param {TextMediaContext} context
 */
export function createTextMedia({ site, configDir, outDir, report, warnings, images, publishImage, videoPreviews, untitledVideo, videoDownload, viewerOpen, fail }) {
  /** The rules that recognise the remote videos of the site, in the order they are tried. */
  const videoRules = resolveVideoRules(site.video);

  /** @param {string} path */
  const shownPath = (path) => {
    const shown = relative(configDir, path);
    return sep === '/' ? shown : shown.split(sep).join('/');
  };

  /**
   * The file an image address names, when it is a file inside the content
   * directory. Remote addresses and addresses that start with "/" are not
   * source files; a name that matches nothing is for the link check to report.
   *
   * @param {string} sourceFile Markdown file that holds the address.
   * @param {string} address
   * @returns {string | null}
   */
  const localFile = (sourceFile, address) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(address) || address.startsWith('/')) return null;
    const raw = addressPath(address);
    let path = raw;
    try {
      path = decodeURIComponent(raw);
    } catch {
      // Keep the address as written.
    }
    if (path === '') return null;
    const target = resolve(dirname(sourceFile), path);
    const inside = relative(site.contentDir, target);
    if (inside.startsWith('..') || isAbsolute(inside)) return null;
    return existsSync(target) && statSync(target).isFile() ? target : null;
  };

  /**
   * The lookup of a text in the content directory.
   *
   * @param {string} sourceFile File that holds the text.
   * @returns {Lookup}
   */
  const contentLookup = (sourceFile) => ({
    shown: shownPath(sourceFile),
    locate: (src) => {
      const file = localFile(sourceFile, src);
      return file === null ? null : { file };
    },
  });

  /**
   * The lookup of a text of a documentation source.
   *
   * @param {string} root The fetched documentation source.
   * @param {string} rel Path of the text's file in it.
   * @param {string} shown How findings name the file.
   * @returns {Lookup}
   */
  const repositoryLookup = (root, rel, shown) => ({
    shown,
    locate: (src, what = 'image') => (what === 'video' ? locateGuideFile(root, rel, src, 'video') : locateGuideImage(root, rel, src)),
  });

  /**
   * Processes and publishes an image of a text, the way a Markdown image is:
   * under the page's metadata policy, listed in the manifest with the use
   * `body`. A problem is reported with the position of the image.
   *
   * @param {object} image
   * @param {string} image.file Absolute path of the original.
   * @param {string} image.src The address as written in the text.
   * @param {string} image.shown How findings name the text's file.
   * @param {number} image.line
   * @param {number} image.column
   * @param {string} pageUrl Site-relative URL of the page the text appears on.
   * @param {PageImages} page Decides the metadata policy of the image.
   * @param {string | null} notConvertible Why this use cannot show a video; null when a large animation becomes one.
   * @returns {Promise<{ processed: import('./images/pipeline.js').ProcessedImage, standIn: import('./images/pipeline.js').ImageFile } | null>} The image and the variant that stands in for it; null when the image cannot be made, and the problem is reported.
   */
  const processBodyImage = async ({ file, src, shown, line, column }, pageUrl, page, notConvertible) => {
    if (!IMAGE_EXTENSIONS.includes(extname(file).toLowerCase())) {
      report.addError({
        site: site.id,
        file: shown,
        line,
        column,
        message: `unsupported image format '${src}' (use ${IMAGE_FORMAT_NAMES})`,
      });
      return null;
    }
    try {
      const policy = page.policyFor(addressPath(src));
      const processed = await images.process(file, { location: policy.location.value, camera: policy.camera.value }, notConvertible === null ? {} : { notConvertible });
      return { processed, standIn: publishImage(processed, pageUrl, 'body', page, policy) };
    } catch (error) {
      if (!(error instanceof ImageError)) throw error;
      report.addError({ site: site.id, file: shown, line, column, message: `image '${src}': ${error.message}` });
      return null;
    }
  };

  /**
   * @param {NonNullable<Awaited<ReturnType<typeof processBodyImage>>>} made
   * @returns {import('./markdown/render.js').ResponsiveImage} The picture of a text.
   */
  const responsiveImage = ({ processed, standIn }) => ({
    ...(processed.video && { video: { src: imageFileUrl(processed, processed.video), loop: processed.animation?.loop === 0 } }),
    src: imageFileUrl(processed, standIn),
    width: standIn.width,
    height: standIn.height,
    srcset: processed.variants.map((entry) => ({ url: imageFileUrl(processed, entry), width: entry.width })),
    ...(processed.still && { still: imageFileUrl(processed, processed.still) }),
    viewer: {
      src: imageFileUrl(processed, processed.viewer),
      width: processed.viewer.width,
      height: processed.viewer.height,
    },
    location: processed.gps,
  });

  /**
   * How the Markdown renderer turns the images of a text into responsive
   * pictures. Problems are reported with the file, line and column of the image.
   *
   * @param {Readonly<TextSurface>} surface
   * @param {Lookup} lookup
   * @param {string} pageUrl
   * @param {PageImages} page
   * @returns {import('./markdown/render.js').ImageOptions}
   */
  const imageOptions = (surface, { shown, locate }, pageUrl, page) => {
    /** @param {import('./markdown/render.js').ImageRequest} request */
    const make = async ({ src, alt, line, column, convertible }) => {
      if (alt.trim() === '') warnings.push(`${shown}:${line}:${column}: the image "${src}" has no alt text`);
      const located = locate(src);
      if (located === null) return null;
      if ('error' in located) {
        report.addError({ site: site.id, file: shown, line, column, message: located.error });
        return null;
      }
      const refused = surface.notConvertible ?? (convertible ? null : 'it is inside a link');
      const done = await processBodyImage({ file: located.file, src, shown, line, column }, pageUrl, page, refused);
      if (done === null) return null;
      const image = responsiveImage(done);
      return surface.viewer ? image : { ...image, viewer: undefined };
    };
    /** The images made so far, by place and address: a later render of the text takes them from here. @type {Map<string, ReturnType<typeof make>>} */
    const made = new Map();
    return {
      sizes: site.images.sizes,
      carouselSizes: site.images.carouselSizes,
      ...(videoDownload === undefined ? {} : { videoDownload }),
      ...(viewerOpen === undefined || !surface.viewer ? {} : { viewerOpen }),
      ...(surface.followsPageImage ? { leadingImage: true } : {}),
      resolve: (request) => {
        const key = `${request.line}:${request.column}:${request.src}`;
        const image = made.get(key) ?? make(request);
        made.set(key, image);
        return image;
      },
    };
  };

  /**
   * The local videos published so far, by site-relative address: the original as
   * found and its real path, which tells whether two addresses name the same
   * file. The registry of a page folder is the part of the address up to the
   * name, so texts that share a page, and its trailer, share it. Each entry
   * keeps the location policy it was published under and the position it carries.
   * @type {Map<string, { file: string, real: string, page: string, sha256: string, bytes: number, location: import('./images/policy.js').PolicyDecision<'strip' | 'coarse' | 'keep'>, gps: import('./images/metadata.js').PublishedPosition | null }>}
   */
  const publishedVideos = new Map();

  /**
   * The videos of every text, as resolved, with the page each text is on.
   * @type {{ page: string, resolved: ResolvedVideo }[]}
   */
  const resolvedVideos = [];

  /**
   * Why a file cannot be a local video: it is a Git LFS pointer, or its content
   * is not that of its extension. The extension alone is not enough.
   *
   * @param {string} file
   * @returns {string | null}
   */
  const refusedVideo = (file) => {
    const head = Buffer.alloc(64);
    let length = 0;
    const descriptor = openSync(file, 'r');
    try {
      length = readSync(descriptor, head, 0, head.length, 0);
    } finally {
      closeSync(descriptor);
    }
    const shownFile = shownPath(file);
    if (head.subarray(0, length).toString('latin1').startsWith('version https://git-lfs.github.com/spec/')) {
      return `the local video "${shownFile}" is a Git LFS pointer, not the video; fetch the real file (git lfs pull) before the build`;
    }
    const extension = extname(file).toLowerCase();
    if (extension === '.webm') {
      return length >= 4 && head.readUInt32BE(0) === 0x1a45dfa3 ? null : `the local video "${shownFile}" is not a WebM file: its content does not start with an EBML header`;
    }
    return length >= 8 && head.toString('latin1', 4, 8) === 'ftyp' ? null : `the local video "${shownFile}" is not an MP4 file: its content does not start with an ftyp box`;
  };

  /**
   * Publishes a local video into the folder of its page, under the location
   * policy of the page for it (site, tags, post and the post's `images:` entry
   * for the file). Only location data changes; a file that needs no change is
   * published byte for byte. Two different originals that would be published
   * under one name are refused, and the message names both; so is one original
   * that two texts of a page folder would publish under two location policies.
   *
   * @param {object} video
   * @param {string} video.file Path of the original.
   * @param {string} video.pageUrl Site-relative URL of the page; the file is published in its folder.
   * @param {string} [video.name] The published name; by default the name rules of posts.
   * @param {string} video.shown How findings name the text's file.
   * @param {PageImages} video.page Decides the location policy of the file.
   * @param {string} video.reference The file as the page refers to it, for the page's `images:` map.
   * @returns {{ url: string } | { error: string }}
   * @throws {import('./media-limit.js').MediaSizeError} When the file is larger than the limit.
   */
  const publishVideo = ({ file, pageUrl, name = localVideoName(file), shown, page, reference }) => {
    const url = `${pageUrl}${name}`;
    const real = realpathSync.native(file);
    const location = page.policyFor(reference).location;
    const shownFile = shownPath(file);
    const earlier = publishedVideos.get(url);
    if (earlier !== undefined) {
      if (earlier.real !== real) {
        return { error: `the local videos "${shownPath(earlier.file)}" and "${shownFile}" would both be published as ${url}; rename one of them` };
      }
      if (earlier.location.value !== location.value) {
        return {
          error: `the local video "${shownFile}" would be published as ${url} under two location policies, "${earlier.location.value}" and "${location.value}"; give it one policy`,
        };
      }
      if (earlier.gps?.precision === 'exact') page.exactVideos.add(shownFile);
      return { url };
    }
    const refused = refusedVideo(file);
    if (refused !== null) return { error: refused };
    assertMediaFileSize({ file, limit: site.maxMediaFileBytes, name: `${shown}: the local video "${shownFile}" (published as ${url})` });
    /** @type {import('./video/location-mp4.js').LocationResult} */
    let result;
    try {
      result = applyVideoLocationPolicy(readFileSync(file), file, location.value);
    } catch (error) {
      if (!isVideoLocationError(error)) throw error;
      return { error: `the local video "${shownFile}" cannot be published under the location policy "${location.value}": ${error.message}` };
    }
    const target = join(outDir, ...url.split('/').filter(Boolean));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, result.bytes);
    if (result.position?.precision === 'exact') page.exactVideos.add(shownFile);
    publishedVideos.set(url, {
      file,
      real,
      page: pageUrl,
      sha256: createHash('sha256').update(result.bytes).digest('hex'),
      bytes: result.bytes.length,
      location,
      gps: result.position,
    });
    return { url };
  };

  /**
   * The video option of a text. A local video is found like a Markdown image of
   * the text and published into the folder of the page, under the page's
   * location policy, the first time a render asks for it.
   *
   * @param {Readonly<TextSurface>} _surface
   * @param {Lookup} lookup
   * @param {string} pageUrl
   * @param {PageImages} page Decides the location policy of a video.
   * @returns {import('./markdown/directives/video.js').VideoOptions}
   */
  const videoOptions = (_surface, { shown, locate }, pageUrl, page) => ({
    rules: videoRules,
    load: site.video.load,
    locateFile: (src) => {
      const located = locate(src, 'video');
      if (located === null) return null;
      if ('error' in located) return located.error.startsWith('missing video ') ? null : { error: located.error };
      const published = publishVideo({ file: located.file, pageUrl, shown, page, reference: addressPath(src) });
      return 'error' in published ? { error: published.error } : published.url;
    },
  });

  /**
   * The videos of a text with their titles and previews. A poster is looked up
   * and made like a Markdown image of the text; one that does not exist fails
   * the build, and so does an animated one. A remote video without a poster
   * shows the preview of its host, fetched or from the cache; one that cannot be
   * fetched is a warning, never an error. A fetched preview is published but is not an image of the author,
   * so the manifest does not list it under `images`.
   *
   * @param {readonly import('./video/types.js').VideoDirective[]} videos
   * @param {Lookup} lookup
   * @param {string} pageUrl
   * @param {PageImages} page Decides the metadata policy of a poster.
   * @returns {Promise<ResolvedVideo[]>}
   */
  const resolveVideos = async (videos, { shown, locate }, pageUrl, page) => {
    /** @type {ResolvedVideo[]} */
    const resolved = [];
    for (const video of videos) {
      const { poster, line, column } = video;
      /** @type {ResolvedVideo['preview']} */
      let preview = null;
      /** @type {string | null} */
      let hostTitle = null;
      if (poster !== null) {
        const located = locate(poster);
        // A poster that is not there is not found; any other refusal is reported.
        if (located === null || ('error' in located && located.error.startsWith('missing image '))) {
          fail(`${shown}:${line}:${column}: poster "${poster}" does not exist`);
        } else if ('error' in located) {
          report.addError({ site: site.id, file: shown, line, column, message: `poster: ${located.error}` });
        } else {
          const done = await processBodyImage({ file: located.file, src: poster, shown, line, column }, pageUrl, page, 'it is the poster of a video');
          if (done?.processed.animation) report.addError({ site: site.id, file: shown, line, column, message: `poster "${poster}" ${ANIMATED_POSTER}` });
          else if (done !== null) preview = stillStandIn(done.processed);
        }
      } else if (video.match !== null) {
        const found = await videoPreviews.preview(video.match);
        if (found !== undefined) {
          hostTitle = found.title;
          if ('image' in found) {
            images.publish(found.image, outDir);
            preview = stillStandIn(found.image);
          } else {
            warnings.push(`${shown}:${line}:${column}: video "${video.src}": preview not fetched: ${found.warning}`);
          }
        }
      }
      const title = video.title ?? hostTitle;
      resolved.push({ video, title: title ?? untitledVideo, titleShown: title !== null, preview });
    }
    return resolved;
  };

  /**
   * The media of one text of a surface, from the differences a surface may have.
   *
   * @param {TextSurfaceId} id
   * @param {object} differences
   * @param {Lookup} differences.lookup Where a relative address is looked up.
   * @param {string} differences.pageUrl Site-relative URL of the page the text appears on; its files are published under it.
   * @param {PageImages} differences.page Decides the metadata policy.
   * @returns {TextMedia}
   */
  const mediaFor = (id, { lookup, pageUrl, page }) => {
    const surface = Object.hasOwn(SURFACES, id) ? SURFACES[id] : undefined;
    if (!surface?.text) throw new TypeError(`"${id}" is not a Markdown text of SURFACES`);
    return {
      surface: id,
      images: surface.images ? imageOptions(surface, lookup, pageUrl, page) : undefined,
      video: videoOptions(surface, lookup, pageUrl, page),
      resolveVideos: async (videos) => {
        const resolved = await resolveVideos(videos, lookup, pageUrl, page);
        for (const entry of resolved) resolvedVideos.push({ page: pageUrl, resolved: entry });
        return resolved;
      },
    };
  };

  /**
   * Every local video file published so far, trailers included, by address.
   *
   * @returns {PublishedVideoFile[]}
   */
  const videoFiles = () =>
    [...publishedVideos]
      .map(([url, { file, page, sha256, bytes, location, gps }]) => ({ page, source: shownPath(file), url, file: url.slice(1), sha256, bytes, policy: { location }, gps }))
      .sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));

  return { contentLookup, repositoryLookup, mediaFor, publishVideo, videoFiles, resolvedVideos: () => resolvedVideos };
}
