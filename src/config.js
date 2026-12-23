import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { LineCounter } from 'yaml';

import {
  DEFAULT_ANIMATION_TO_VIDEO_BYTES,
  DEFAULT_CAROUSEL_SIZES,
  DEFAULT_JPEG_QUALITY,
  DEFAULT_MAX_ANIMATION_PIXELS,
  DEFAULT_SIZES,
  DEFAULT_VIEWER_MAX_EDGE,
  DEFAULT_WEBP_QUALITY,
  DEFAULT_WIDTHS as DEFAULT_IMAGE_WIDTHS,
} from './images/defaults.js';
import { DEFAULT_MAX_MEDIA_FILE_BYTES } from './media-limit.js';
import { STRATEGIES } from './deploy/registry.js';
import { DEFAULT_ELEVATION_THRESHOLD_METERS, DEFAULT_TOLERANCE_METERS } from './geo/gpx.js';
import { CAMERA_POLICIES, LOCATION_POLICIES } from './images/policy.js';
import { normalizeMediaConfig } from './media/config.js';
import { DEFAULT_ATTRIBUTION, DEFAULT_MAX_ZOOM, DEFAULT_TILE_URL, isTileUrl } from './geo/map.js';
import { readTypographyInput, resolveTypography } from './typography/settings.js';
import { PROVIDER_NAMES } from './video/rules.js';
import { patternGroupNames, templateProblem } from './video/urls.js';
import { parseAuthorYaml } from './core/author-yaml.js';
import { ID_PROBLEM, ID_RE } from './core/ids.js';
import { withBuiltIns } from './plugins/builtin.js';
import { folderProblems, loadPlugins } from './plugins/load.js';
import { RESERVED_OUTPUT_NAMES } from './core/urls.js';
import {
  canonicalLang,
  checkUrlPath,
  isMapping,
  isValidLinkUrl,
  readList,
  readMapping,
  readPath,
  readString,
  readText,
  rejectUnknownKeys,
} from './core/config-helpers.js';
import { configurePlugins, loadedNames, pluginProblems, readDisable } from './plugins/configure.js';
import { keyOf } from './plugins/host.js';

/**
 * The file name coffer looks for when no `--config` path is given.
 */
export const CONFIG_FILE_NAME = 'coffer.yaml';

/**
 * A link shown on a site, for example in the header or the home page.
 *
 * @typedef {object} LinkConfig
 * @property {string} label Text of the link.
 * @property {string} url Absolute `http(s)`/`mailto:` URL, or a site-relative path starting with `/`.
 */

/** @typedef {import('./plugins/blogs/config.js').BlogConfig} BlogConfig */
/** @typedef {import('./plugins/blogs/config.js').BlogIndexConfig} BlogIndexConfig */

/**
 * URL prefixes of the generated sections of a site.
 *
 * @typedef {object} UrlsConfig
 * @property {string} projects Prefix of the projects index and project pages.
 * @property {string} docs Segment under a project page that holds its documentation.
 * @property {string} tags Segment under a blog that holds the tag pages.
 * @property {string} series Segment under a blog that holds the series pages.
 * @property {string} cv Address of the CV page, on a site with a `cv.yaml`.
 */

/**
 * What happens to the location and the camera metadata of published images.
 *
 * @typedef {object} LocationConfig
 * @property {'strip' | 'coarse' | 'keep'} default Site-wide location policy.
 * @property {'strip' | 'keep'} camera Site-wide camera metadata policy.
 */

/**
 * How published images are made.
 *
 * @typedef {object} ImagesConfig
 * @property {number[]} widths Widths in pixels of the WebP variants, ascending. A variant is never wider than the original.
 * @property {number} viewerMaxEdge Longest edge in pixels of the full-size JPEG kept for the viewer and for downloads.
 * @property {number} webpQuality WebP quality, 1 to 100.
 * @property {number} jpegQuality JPEG quality of the full-size image, 1 to 100.
 * @property {number} maxAnimationPixels Most pixels (width x height x frames) of an animation.
 * @property {number | null} animationToVideoBytes An animation whose animated WebP variant is larger than this many bytes becomes a VP9 WebM video when ffmpeg is usable; null never converts.
 * @property {string} sizes The `sizes` attribute of the pictures: how wide the image is shown at each screen width.
 * @property {string} carouselSizes The `sizes` attribute of the pictures in carousels.
 */

/**
 * How GPX tracks are simplified and summarized.
 *
 * @typedef {object} TracksConfig
 * @property {number} tolerance Tolerance of the simplification of the drawn track in metres: the drawn line stays within this distance of the recorded one. 0 keeps every point.
 * @property {number} elevationThreshold Smoothing threshold of the elevation gain in metres: ups and downs smaller than this count as noise.
 */

/**
 * The map tiles of a site.
 *
 * @typedef {object} MapConfig
 * @property {string} tileUrl Address of the tiles with `{z}`, `{x}` and `{y}` in place of the zoom level and the tile (`{s}` and `{r}` work as in Leaflet). The default is OpenStreetMap's own server, which needs no key.
 * @property {string} attribution The credit of the tile provider, shown in the corner of every map; may contain links.
 * @property {number} maxZoom The deepest zoom level the tile server serves.
 */

/** @typedef {import('./plugins/projects/config.js').ProjectsConfig} ProjectsConfig */

/**
 * The author named in the site's feeds.
 *
 * @typedef {object} AuthorConfig
 * @property {string} name Name of the author; the site title when the configuration gives none.
 * @property {string | null} email Email address, or null.
 * @property {string | null} url Absolute `http(s)` URL of the author's home page, or null.
 */

/**
 * Settings of the Atom feeds.
 *
 * @typedef {object} FeedsConfig
 * @property {number} limit Number of entries in the feed of a blog or a tag; series feeds always list every part.
 */

/**
 * The analytics snippet of a site: nothing, the Cloudflare Web Analytics
 * beacon, or a snippet of the site author's own.
 *
 * @typedef {{ provider: 'none' } | { provider: 'cloudflare', token: string } | { provider: 'custom', html: string }} AnalyticsConfig
 */

/**
 * A site as configured, with defaults applied and paths made absolute.
 *
 * @typedef {object} SiteConfig
 * @property {string} id Identifier, unique within the configuration; also the output directory name.
 * @property {string} baseUrl Absolute https URL of the site, without a trailing slash.
 * @property {string} lang Canonical BCP 47 language tag.
 * @property {string} timezone IANA time zone used to interpret dates without a time.
 * @property {string} title Title of the site.
 * @property {string} description Short description of the site; may be empty.
 * @property {string} contentDir Absolute path of the content directory.
 * @property {string | null} theme Absolute path of the theme directory, or null for the default theme.
 * @property {string} contentLicense Content license text shown in the footer; may be empty.
 * @property {string} defaultImage Preview image of pages that have none: a site-relative path starting with `/` or an absolute http(s) URL.
 * @property {string | null} icon Path, relative to the root of the built site (no leading `/`), of the site's square PNG icon of at least 128 px; null when the site sets none. The build checks the file.
 * @property {string | null} logo Path, relative to the root of the built site, of the site's PNG logo; null when the site sets none. The build checks the file.
 * @property {string | null} favicon Path, relative to the root of the built site, of the file the build copies to `/favicon.ico` (an `.ico` or PNG file); null when the site sets none. The build checks the file.
 * @property {string | null} appleTouchIcon Path, relative to the root of the built site, of the PNG the build copies to `/apple-touch-icon.png`; null when the site sets none. The build checks the file.
 * @property {string} [iconUrl] Absolute address of `icon`, set by the build, on its own copy of the site, once the file is checked; absent without an icon.
 * @property {string} [logoUrl] Absolute address of `logo`, set by the build, on its own copy of the site, once the file is checked; absent without a logo.
 * @property {AuthorConfig} author Author named in feeds.
 * @property {FeedsConfig} feeds Settings of the Atom feeds.
 * @property {LinkConfig[]} links Links of the site.
 * @property {BlogConfig[]} blogs Blogs of the site.
 * @property {UrlsConfig} urls URL prefixes of the generated sections.
 * @property {LocationConfig} location Image metadata policy.
 * @property {ImagesConfig} images How published images are made.
 * @property {TracksConfig} tracks How GPX tracks are simplified and summarized.
 * @property {MapConfig} map The tiles of the maps of posts.
 * @property {AnalyticsConfig} analytics The optional analytics snippet; `{ provider: 'none' }` when the site has none.
 * @property {ProjectsConfig | null} projects Projects location, or null when the site has no projects.
 * @property {import('./typography/settings.js').TypographyInput} typography The `typography` settings of the site as written; empty when the site has none.
 * @property {import('./typography/settings.js').TypographySettings} resolvedTypography The settings of the site with the defaults applied.
 * @property {SiteVideoConfig} video How the videos of the site load and which addresses are recognised as videos.
 * @property {number | null} maxMediaFileBytes The largest media file in bytes that a build publishes; null for no limit.
 * @property {import('./deploy/strategy.js').DeployConfig} [deploy] How the site is deployed; absent without a `deploy` block.
 * @property {string[]} [disable] Names of the disabled plugins; absent when none is. The `blogs` and `projects` of a disabled plugin are not in the site.
 * @property {import('./plugins/host.js').Instance[]} [instances] The instances of the loaded plugins, with their options; absent without one.
 * @property {string[]} [configWarnings] What the build warns about the configuration; absent without a warning.
 */

/** @typedef {import('./video/rules.js').SiteVideoConfig} SiteVideoConfig */
/** @typedef {import('./video/rules.js').VideoRule} VideoRule */
/** @typedef {import('./video/rules.js').GenericProvider} GenericProvider */
/** @typedef {import('./video/rules.js').Provider} Provider */

/**
 * The normalized configuration returned by {@link loadConfig} and
 * {@link normalizeConfig}.
 *
 * @typedef {object} CofferConfig
 * @property {string} file Absolute path of the configuration file.
 * @property {string} dir Absolute path of the directory holding the configuration file.
 * @property {SiteConfig[]} sites The configured sites, in file order.
 * @property {readonly import('./plugins/api.js').Plugin[]} [plugins] The loaded plugins, the built-in ones included.
 * @property {ReadonlyMap<string, string>} [pluginDirs] The folder of the module of each plugin, by name, for its own folders.
 * @property {import('./media/config.js').MediaConfig} [media] Where the originals of the media are kept and which files they are; absent when the file has no `media` block (everything stays in git).
 */

/**
 * Raised when the configuration cannot be found, parsed or validated. Every
 * problem is listed in {@link ConfigError#errors}; the message joins them.
 */
export class ConfigError extends Error {
  /**
   * @param {string[]} errors One entry per problem, each starting with the file name.
   */
  constructor(errors) {
    super(errors.join('\n'));
    this.name = 'ConfigError';
    /** @type {string[]} */
    this.errors = errors;
  }
}

/** @type {Readonly<UrlsConfig>} */
export const DEFAULT_URLS = Object.freeze({
  projects: 'made',
  docs: 'docs',
  tags: 'tags',
  series: 'series',
  cv: 'cv',
});

export { RESERVED_OUTPUT_NAMES, isValidLinkUrl };

/** Preview image used by pages without one, unless the site says otherwise. It ships with the default theme. */
export const DEFAULT_IMAGE = '/assets/social-default.png';

/** Number of entries in a blog or tag feed unless the site says otherwise. */
export const DEFAULT_FEED_LIMIT = 20;

const IMAGE_KEYS = ['widths', 'viewerMaxEdge', 'webpQuality', 'jpegQuality', 'maxAnimationPixels', 'animationToVideoBytes', 'sizes', 'carouselSizes'];
const SITE_KEYS = [
  'id',
  'baseUrl',
  'lang',
  'timezone',
  'title',
  'description',
  'contentDir',
  'theme',
  'contentLicense',
  'defaultImage',
  'icon',
  'logo',
  'favicon',
  'appleTouchIcon',
  'author',
  'feeds',
  'links',
  'urls',
  'location',
  'images',
  'tracks',
  'map',
  'analytics',
  'video',
  'typography',
  'deploy',
  'maxMediaFileBytes',
  'disable',
];
/** The values of `analytics.provider`. */
export const ANALYTICS_PROVIDERS = Object.freeze(['none', 'cloudflare', 'custom']);
/**
 * What a Cloudflare Web Analytics token looks like: letters and digits only
 * (Cloudflare issues 32 hexadecimal characters). Anything else could break
 * out of the attribute the token is written into.
 */
const ANALYTICS_TOKEN_RE = /^[A-Za-z0-9]{8,64}$/;

/**
 * @param {string} value
 * @returns {string}
 */
function posix(value) {
  return sep === '/' ? value : value.split(sep).join('/');
}

/**
 * Collects validation problems for one configuration file.
 */
class Problems {
  /**
   * @param {string} fileLabel Name of the file as shown to the user.
   */
  constructor(fileLabel) {
    this.fileLabel = fileLabel;
    /** @type {string[]} */
    this.list = [];
  }

  /**
   * @param {string} path Key path such as `sites[1].baseUrl`; empty for the whole file.
   * @param {string} message
   */
  add(path, message) {
    this.list.push(
      path === ''
        ? `${this.fileLabel}: ${message}`
        : `${this.fileLabel}: ${path}: ${message}`,
    );
  }

  /**
   * An empty list for the same file, for problems to be listed at another place.
   */
  apart() {
    return new Problems(this.fileLabel);
  }

  /**
   * @param {number} at Index in the list.
   * @param {Problems} other
   */
  insert(at, other) {
    this.list.splice(at, 0, ...other.list);
  }
}

/**
 * Reads a path inside the built site, such as `assets/brand/icon-192.png`: a
 * plain relative path with `/` between the segments. An absolute URL, a path
 * that starts with `/`, an empty, `.` or `..` segment, a backslash, a query,
 * a fragment, a space or a `%` is reported. An absent key is `null`. With
 * `extensions`, the file name must end in one of them (in any case).
 *
 * @param {Record<string, unknown>} mapping
 * @param {string} key
 * @param {string} path Path of `mapping`.
 * @param {Problems} problems
 * @param {string[]} [extensions] Allowed endings of the file name, such as `['.png']`; any when absent.
 * @returns {string | null}
 */
function readOutputPath(mapping, key, path, problems, extensions) {
  const here = path === '' ? key : `${path}.${key}`;
  const value = mapping[key];
  if (value === undefined || value === null) return null;
  const example = 'a path relative to the root of the built site, such as "assets/brand/icon-192.png"';
  if (typeof value !== 'string' || value.trim() === '') {
    problems.add(here, `must be ${example}`);
    return null;
  }
  const text = value.trim();
  const reason = outputPathProblem(text);
  if (reason !== null) {
    problems.add(here, `${reason}; use ${example}`);
    return null;
  }
  if (extensions && !extensions.some((extension) => text.toLowerCase().endsWith(extension))) {
    problems.add(here, `must be a ${extensions.map((extension) => `"${extension}"`).join(' or ')} file, but "${text}" is not`);
    return null;
  }
  return text;
}

/**
 * @param {string} text
 * @returns {string | null} What is wrong with `text` as a path inside the built site, or null.
 */
function outputPathProblem(text) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) || text.startsWith('//')) return 'must not be a URL';
  if (text.startsWith('/')) return 'must not start with "/"';
  if (/[\\?#]/.test(text)) return 'must not contain a backslash, "?" or "#"';
  if (/[\s%]/.test(text)) return 'must not contain spaces or "%", which would need encoding in an address';
  const segments = text.split('/');
  if (segments.includes('..')) return 'must not contain ".." segments';
  if (segments.some((segment) => segment === '' || segment === '.')) return 'must not contain empty or "." segments';
  return null;
}

/**
 * Checks and normalizes an absolute https URL: no credentials, query or
 * fragment, no trailing slash.
 *
 * @param {string} value
 * @returns {{ url: string } | { error: string }}
 */
export function parseBaseUrl(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return { error: 'must be an absolute https URL' };
  }
  if (parsed.protocol !== 'https:' || parsed.hostname === '') {
    return { error: 'must be an absolute https URL' };
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return { error: 'must not contain credentials' };
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    return { error: 'must not contain a query or a fragment' };
  }
  return { url: `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '') };
}

/**
 * Checks an IANA time zone name.
 *
 * @param {string} value
 * @returns {string | undefined} The canonical name, or undefined when invalid.
 */
function canonicalTimeZone(value) {
  if (/^[+-]/.test(value)) return undefined;
  try {
    return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions()
      .timeZone;
  } catch {
    return undefined;
  }
}

/**
 * @param {unknown} raw
 * @param {string} path
 * @param {Problems} problems
 * @returns {LinkConfig[]}
 */
function normalizeLinks(raw, path, problems) {
  /** @type {LinkConfig[]} */
  const links = [];
  const list = Array.isArray(raw) ? raw : [];
  list.forEach((entry, index) => {
    const here = `${path}[${index}]`;
    if (!isMapping(entry)) {
      problems.add(here, 'must be a mapping with "label" and "url"');
      return;
    }
    rejectUnknownKeys(entry, ['label', 'url'], here, problems);
    const label = readString(entry, 'label', here, problems, { required: true });
    const url = readString(entry, 'url', here, problems, { required: true });
    if (url !== undefined && !isValidLinkUrl(url)) {
      problems.add(
        `${here}.url`,
        'must be an http(s) or mailto: URL, or a path starting with "/"',
      );
      return;
    }
    if (label !== undefined && url !== undefined) links.push({ label, url });
  });
  return links;
}

/**
 * @param {Record<string, unknown> | undefined} raw
 * @param {string} path
 * @param {Problems} problems
 * @param {readonly string[]} [ownedByPlugins] The subkeys that the plugin of each validates itself. They keep what was
 *   written, trimmed when it is a string, for that plugin.
 * @param {{ start: number }} [at] Receives where the problems of the keys start, after those of unknown keys.
 * @returns {UrlsConfig}
 */
function normalizeUrls(raw, path, problems, ownedByPlugins = [], at = { start: 0 }) {
  const urls = { ...DEFAULT_URLS };
  at.start = problems.list.length;
  if (raw === undefined) return urls;
  rejectUnknownKeys(raw, Object.keys(DEFAULT_URLS), path, problems);
  at.start = problems.list.length;
  for (const key of /** @type {(keyof UrlsConfig)[]} */ (
    Object.keys(DEFAULT_URLS)
  )) {
    const value = raw[key];
    if (value === undefined || value === null) continue;
    if (ownedByPlugins.includes(key)) {
      // A value that is not valid fails the configuration in the plugin, so it is never used.
      urls[key] = /** @type {string} */ (typeof value === 'string' ? value.trim() : value);
      continue;
    }
    if (typeof value !== 'string') {
      problems.add(`${path}.${key}`, 'must be a string');
      continue;
    }
    const trimmed = value.trim();
    const problem = checkUrlPath(trimmed, false);
    if (problem !== undefined) {
      problems.add(`${path}.${key}`, problem);
    } else {
      urls[key] = trimmed;
    }
  }
  return urls;
}

/**
 * @param {Record<string, unknown> | undefined} raw
 * @param {string} path
 * @param {Problems} problems
 * @returns {LocationConfig}
 */
function normalizeLocation(raw, path, problems) {
  /** @type {LocationConfig} */
  const location = { default: 'strip', camera: 'strip' };
  if (raw === undefined) return location;
  rejectUnknownKeys(raw, ['default', 'camera'], path, problems);
  const policy = raw.default;
  if (policy !== undefined && policy !== null) {
    if (typeof policy === 'string' && LOCATION_POLICIES.includes(policy)) {
      location.default = /** @type {LocationConfig['default']} */ (policy);
    } else {
      problems.add(
        `${path}.default`,
        `must be one of: ${LOCATION_POLICIES.join(', ')}`,
      );
    }
  }
  const camera = raw.camera;
  if (camera !== undefined && camera !== null) {
    if (typeof camera === 'string' && CAMERA_POLICIES.includes(camera)) {
      location.camera = /** @type {LocationConfig['camera']} */ (camera);
    } else {
      problems.add(
        `${path}.camera`,
        `must be one of: ${CAMERA_POLICIES.join(', ')}`,
      );
    }
  }
  return location;
}

/**
 * @param {Record<string, unknown>} raw
 * @param {string} key
 * @param {string} path
 * @param {Problems} problems
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
function readBoundedInteger(raw, key, path, problems, min, max, fallback) {
  const value = raw[key];
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max) return value;
  problems.add(`${path}.${key}`, `must be an integer from ${min} to ${max}`);
  return fallback;
}

/**
 * @param {Record<string, unknown> | undefined} raw
 * @param {string} path
 * @param {Problems} problems
 * @returns {ImagesConfig}
 */
function normalizeImages(raw, path, problems) {
  /** @type {ImagesConfig} */
  const images = {
    widths: [...DEFAULT_IMAGE_WIDTHS],
    viewerMaxEdge: DEFAULT_VIEWER_MAX_EDGE,
    webpQuality: DEFAULT_WEBP_QUALITY,
    jpegQuality: DEFAULT_JPEG_QUALITY,
    maxAnimationPixels: DEFAULT_MAX_ANIMATION_PIXELS,
    animationToVideoBytes: DEFAULT_ANIMATION_TO_VIDEO_BYTES,
    sizes: DEFAULT_SIZES,
    carouselSizes: DEFAULT_CAROUSEL_SIZES,
  };
  if (raw === undefined) return images;
  rejectUnknownKeys(raw, IMAGE_KEYS, path, problems);
  const widths = raw.widths;
  if (widths !== undefined && widths !== null) {
    if (
      Array.isArray(widths) &&
      widths.length > 0 &&
      widths.every((width) => typeof width === 'number' && Number.isInteger(width) && width >= 16 && width <= 20000)
    ) {
      images.widths = [...new Set(/** @type {number[]} */ (widths))].sort((a, b) => a - b);
    } else {
      problems.add(`${path}.widths`, 'must be a non-empty list of integers from 16 to 20000');
    }
  }
  images.viewerMaxEdge = readBoundedInteger(raw, 'viewerMaxEdge', path, problems, 64, 30000, images.viewerMaxEdge);
  images.webpQuality = readBoundedInteger(raw, 'webpQuality', path, problems, 1, 100, images.webpQuality);
  images.jpegQuality = readBoundedInteger(raw, 'jpegQuality', path, problems, 1, 100, images.jpegQuality);
  images.maxAnimationPixels = readBoundedInteger(raw, 'maxAnimationPixels', path, problems, 1, Number.MAX_SAFE_INTEGER, images.maxAnimationPixels);
  const toVideo = raw.animationToVideoBytes;
  if (toVideo === null) images.animationToVideoBytes = null;
  else if (toVideo !== undefined) {
    if (typeof toVideo === 'number' && Number.isSafeInteger(toVideo) && toVideo > 0) images.animationToVideoBytes = toVideo;
    else problems.add(`${path}.animationToVideoBytes`, 'must be a positive integer (bytes), or null to never convert an animation to video');
  }
  const sizes = readString(raw, 'sizes', path, problems);
  if (sizes !== undefined) images.sizes = sizes;
  const carouselSizes = readString(raw, 'carouselSizes', path, problems);
  if (carouselSizes !== undefined) images.carouselSizes = carouselSizes;
  return images;
}

/**
 * @param {Record<string, unknown> | undefined} raw
 * @param {string} path
 * @param {Problems} problems
 * @returns {TracksConfig}
 */
function normalizeTracks(raw, path, problems) {
  /** @type {TracksConfig} */
  const tracks = {
    tolerance: DEFAULT_TOLERANCE_METERS,
    elevationThreshold: DEFAULT_ELEVATION_THRESHOLD_METERS,
  };
  if (raw === undefined) return tracks;
  rejectUnknownKeys(raw, ['tolerance', 'elevationThreshold'], path, problems);
  /** @type {[keyof TracksConfig, number][]} */
  const limits = [
    ['tolerance', 1000],
    ['elevationThreshold', 100],
  ];
  for (const [key, max] of limits) {
    const value = raw[key];
    if (value === undefined || value === null) continue;
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max) tracks[key] = value;
    else problems.add(`${path}.${key}`, `must be a number of metres from 0 to ${max}`);
  }
  return tracks;
}

/**
 * @param {Record<string, unknown> | undefined} raw
 * @param {string} path
 * @param {Problems} problems
 * @returns {MapConfig}
 */
function normalizeMap(raw, path, problems) {
  /** @type {MapConfig} */
  const map = { tileUrl: DEFAULT_TILE_URL, attribution: DEFAULT_ATTRIBUTION, maxZoom: DEFAULT_MAX_ZOOM };
  if (raw === undefined) return map;
  rejectUnknownKeys(raw, ['tileUrl', 'attribution', 'maxZoom'], path, problems);
  const tileUrl = readString(raw, 'tileUrl', path, problems);
  if (tileUrl !== undefined) {
    if (isTileUrl(tileUrl)) map.tileUrl = tileUrl;
    else problems.add(`${path}.tileUrl`, 'must be an http(s) address with {z}, {x} and {y} in it, such as https://tiles.example/{z}/{x}/{y}.png');
    // The credit of the default server does not belong to another one.
    if (raw.attribution === undefined || raw.attribution === null) {
      problems.add(`${path}.attribution`, 'is required with tileUrl: it names the provider of the tiles');
    }
  }
  const attribution = readString(raw, 'attribution', path, problems);
  if (attribution !== undefined) map.attribution = attribution;
  map.maxZoom = readBoundedInteger(raw, 'maxZoom', path, problems, 1, 24, map.maxZoom);
  return map;
}

/**
 * Reads the `author` key: a name, or a mapping with `name`, `email` and `url`.
 *
 * @param {unknown} raw
 * @param {string} path
 * @param {string} siteTitle Name used when the configuration gives no author.
 * @param {Problems} problems
 * @returns {AuthorConfig}
 */
function normalizeAuthor(raw, path, siteTitle, problems) {
  /** @type {AuthorConfig} */
  const author = { name: siteTitle, email: null, url: null };
  if (raw === undefined || raw === null) return author;
  if (typeof raw === 'string') {
    if (raw.trim() === '') {
      problems.add(path, 'must be a non-empty string or a mapping');
    } else {
      author.name = raw.trim();
    }
    return author;
  }
  if (!isMapping(raw)) {
    problems.add(path, 'must be a name or a mapping with "name", "email" and "url"');
    return author;
  }
  rejectUnknownKeys(raw, ['name', 'email', 'url'], path, problems);
  const name = readString(raw, 'name', path, problems, { fallback: siteTitle });
  if (name !== undefined) author.name = name;
  const email = readString(raw, 'email', path, problems);
  if (email !== undefined) {
    if (/^[^\s@<>]+@[^\s@<>]+$/.test(email)) author.email = email;
    else problems.add(`${path}.email`, 'must be an email address');
  }
  const url = readString(raw, 'url', path, problems);
  if (url !== undefined) {
    if (/^https?:/i.test(url) && isValidLinkUrl(url)) author.url = url;
    else problems.add(`${path}.url`, 'must be an absolute http(s) URL');
  }
  return author;
}

/**
 * @param {Record<string, unknown> | undefined} raw
 * @param {string} path
 * @param {Problems} problems
 * @returns {FeedsConfig}
 */
function normalizeFeeds(raw, path, problems) {
  /** @type {FeedsConfig} */
  const feeds = { limit: DEFAULT_FEED_LIMIT };
  if (raw === undefined) return feeds;
  rejectUnknownKeys(raw, ['limit'], path, problems);
  const limit = raw.limit;
  if (limit !== undefined && limit !== null) {
    if (typeof limit === 'number' && Number.isInteger(limit) && limit >= 1) {
      feeds.limit = limit;
    } else {
      problems.add(`${path}.limit`, 'must be a positive integer');
    }
  }
  return feeds;
}

/**
 * @param {Record<string, unknown> | undefined} raw
 * @param {string} path
 * @param {Problems} problems
 * @returns {AnalyticsConfig}
 */
function normalizeAnalytics(raw, path, problems) {
  /** @type {AnalyticsConfig} */
  const none = { provider: 'none' };
  if (raw === undefined) return none;
  rejectUnknownKeys(raw, ['provider', 'token', 'html'], path, problems);
  const provider = readString(raw, 'provider', path, problems, { fallback: 'none' });
  if (provider === undefined) return none;
  if (!ANALYTICS_PROVIDERS.includes(provider)) {
    problems.add(`${path}.provider`, `must be one of: ${ANALYTICS_PROVIDERS.join(', ')}`);
    return none;
  }
  const given = (/** @type {string} */ key) => raw[key] !== undefined && raw[key] !== null;
  const token = readString(raw, 'token', path, problems);
  const html = readString(raw, 'html', path, problems);
  if (given('token') && provider !== 'cloudflare') {
    problems.add(`${path}.token`, 'only has an effect with "provider: cloudflare"');
  }
  if (given('html') && provider !== 'custom') {
    problems.add(`${path}.html`, 'only has an effect with "provider: custom"');
  }
  if (provider === 'cloudflare') {
    if (!given('token')) {
      problems.add(`${path}.token`, 'is required with "provider: cloudflare"');
    } else if (token !== undefined) {
      if (ANALYTICS_TOKEN_RE.test(token)) return { provider: 'cloudflare', token };
      problems.add(`${path}.token`, 'must be the 8 to 64 letters and digits of the Cloudflare Web Analytics token, nothing else');
    }
  }
  if (provider === 'custom') {
    if (!given('html')) {
      problems.add(`${path}.html`, 'is required with "provider: custom"');
    } else if (html !== undefined) {
      return { provider: 'custom', html };
    }
  }
  return none;
}

const VIDEO_KEYS = ['load', 'fetchPreviews', 'builtinRules', 'peertubeHosts', 'rules'];
const VIDEO_LOADS = ['click', 'iframe'];
/** @type {readonly Provider[]} */
const VIDEO_PROVIDERS = [.../** @type {Provider[]} */ (Object.keys(PROVIDER_NAMES)), 'generic'];
/** The keys a rule may have only when its provider is `generic`, in the order they are checked. */
const GENERIC_VIDEO_KEYS = /** @type {const} */ ([
  'name',
  'embed',
  'watch',
  'startParam',
  'endParam',
  'autoplayParam',
  'thumbnail',
  'oembed',
]);
const VIDEO_RULE_KEYS = ['pattern', 'flags', 'provider', ...GENERIC_VIDEO_KEYS];
const VIDEO_TEMPLATE_KEYS = /** @type {const} */ (['embed', 'watch', 'thumbnail', 'oembed']);
const VIDEO_PARAM_KEYS = /** @type {const} */ (['startParam', 'endParam', 'autoplayParam']);
const VIDEO_HOST_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const QUERY_PARAM_RE = /^[A-Za-z0-9_.-]+$/;

/**
 * Reads a yes/no switch that is on unless the configuration turns it off.
 *
 * @param {Record<string, unknown>} mapping
 * @param {string} key
 * @param {string} path Path of `mapping`.
 * @param {Problems} problems
 * @returns {boolean}
 */
function readSwitchOn(mapping, key, path, problems) {
  const value = mapping[key];
  if (value === undefined || value === null) return true;
  if (typeof value !== 'boolean') {
    problems.add(`${path}.${key}`, 'must be true or false');
    return true;
  }
  return value;
}

/**
 * Reads the `video` key of a site. Every key is optional.
 *
 * @param {Record<string, unknown> | undefined} raw
 * @param {string} path
 * @param {Problems} problems
 * @returns {SiteVideoConfig}
 */
function normalizeVideo(raw, path, problems) {
  /** @type {SiteVideoConfig} */
  const video = { load: 'click', fetchPreviews: true, builtinRules: true, peertubeHosts: [], rules: [] };
  if (raw === undefined) return video;
  rejectUnknownKeys(raw, VIDEO_KEYS, path, problems);
  const load = raw.load;
  if (load !== undefined && load !== null) {
    if (load === 'click' || load === 'iframe') video.load = load;
    else problems.add(`${path}.load`, `must be one of: ${VIDEO_LOADS.join(', ')}`);
  }
  video.fetchPreviews = readSwitchOn(raw, 'fetchPreviews', path, problems);
  video.builtinRules = readSwitchOn(raw, 'builtinRules', path, problems);
  readList(raw, 'peertubeHosts', path, problems).forEach((host, index) => {
    if (typeof host === 'string' && VIDEO_HOST_RE.test(host)) video.peertubeHosts.push(host);
    else problems.add(`${path}.peertubeHosts[${index}]`, 'must be a host name such as video.example.org');
  });
  readList(raw, 'rules', path, problems).forEach((entry, index) => {
    const rule = normalizeVideoRule(entry, `${path}.rules[${index}]`, problems);
    if (rule !== undefined) video.rules.push(rule);
  });
  return video;
}

/**
 * Reads one of the site's own video rules. Returns `undefined` after
 * reporting a problem.
 *
 * @param {unknown} raw
 * @param {string} path Path of the rule, such as `sites[0].video.rules[1]`.
 * @param {Problems} problems
 * @returns {VideoRule | undefined}
 */
function normalizeVideoRule(raw, path, problems) {
  if (!isMapping(raw)) {
    problems.add(path, 'must be a mapping');
    return undefined;
  }
  const before = problems.list.length;
  rejectUnknownKeys(raw, VIDEO_RULE_KEYS, path, problems);
  const given = (/** @type {string} */ key) => raw[key] !== undefined && raw[key] !== null;

  /** @type {'' | 'i' | undefined} */
  let flags = '';
  if (given('flags')) flags = raw.flags === '' || raw.flags === 'i' ? raw.flags : undefined;
  /** @type {Provider | undefined} */
  let provider;
  if (given('provider')) provider = VIDEO_PROVIDERS.find((name) => name === raw.provider);

  const pattern = given('pattern') ? raw.pattern : undefined;
  /** @type {string[] | undefined} */
  let groupNames;
  if (pattern === undefined) {
    problems.add(`${path}.pattern`, 'is required');
  } else if (typeof pattern !== 'string' || pattern === '') {
    problems.add(`${path}.pattern`, 'must be a non-empty string');
  } else if (!compiles(pattern, flags ?? '')) {
    problems.add(`${path}.pattern`, 'is not a valid regular expression');
  } else {
    groupNames = patternGroupNames(pattern);
    if (!groupNames.includes('id')) {
      problems.add(`${path}.pattern`, 'must have a named group "id"');
    } else if (provider === 'peertube' && !groupNames.includes('host')) {
      problems.add(`${path}.pattern`, 'must have a named group "host" for provider peertube');
    } else if (provider === 'vkvideo' && !groupNames.includes('oid')) {
      problems.add(`${path}.pattern`, 'must have a named group "oid" for provider vkvideo');
    }
  }
  if (flags === undefined) problems.add(`${path}.flags`, 'must be "" or "i"');
  if (!given('provider')) {
    problems.add(`${path}.provider`, 'is required');
  } else if (provider === undefined) {
    problems.add(`${path}.provider`, `must be one of: ${VIDEO_PROVIDERS.join(', ')}`);
  }

  /** @type {GenericProvider | null} */
  let generic = null;
  if (provider === 'generic') {
    generic = normalizeGenericProvider(raw, path, groupNames, problems);
  } else if (provider !== undefined) {
    for (const key of GENERIC_VIDEO_KEYS) {
      if (given(key)) problems.add(`${path}.${key}`, 'is only allowed for provider generic');
    }
  }

  if (problems.list.length > before || typeof pattern !== 'string' || flags === undefined || provider === undefined) {
    return undefined;
  }
  return { pattern, flags, provider, generic };
}

/**
 * Reads the keys of a rule whose provider is `generic`.
 *
 * @param {Record<string, unknown>} raw The rule.
 * @param {string} path Path of the rule.
 * @param {string[] | undefined} groupNames The named groups of the rule's pattern; undefined when the pattern is missing or invalid, which leaves the placeholders of the templates unchecked.
 * @param {Problems} problems
 * @returns {GenericProvider | null} Null after reporting a problem.
 */
function normalizeGenericProvider(raw, path, groupNames, problems) {
  const before = problems.list.length;
  /** @type {Record<string, string | null>} */
  const values = {};
  for (const key of GENERIC_VIDEO_KEYS) {
    const required = key === 'name' || key === 'embed' || key === 'watch';
    const value = readString(raw, key, path, problems, { required, fallback: undefined });
    values[key] = value ?? null;
    if (value === undefined) continue;
    if (groupNames !== undefined && VIDEO_TEMPLATE_KEYS.some((name) => name === key)) {
      const problem = templateProblem(value, groupNames, /** @type {import('./video/urls.js').TemplateKey} */ (key));
      if (problem !== null) problems.add(`${path}.${key}`, problem);
    }
    if (VIDEO_PARAM_KEYS.some((name) => name === key) && !QUERY_PARAM_RE.test(value)) {
      problems.add(`${path}.${key}`, 'must be a query parameter name');
    }
  }
  if (values.thumbnail !== null && values.oembed !== null) {
    problems.add(`${path}.thumbnail`, 'cannot be used together with oembed');
  }
  if (problems.list.length > before) return null;
  return {
    name: /** @type {string} */ (values.name),
    embed: /** @type {string} */ (values.embed),
    watch: /** @type {string} */ (values.watch),
    startParam: values.startParam,
    endParam: values.endParam,
    autoplayParam: values.autoplayParam,
    thumbnail: values.thumbnail,
    oembed: values.oembed,
  };
}

/**
 * Whether a rule pattern compiles on its own with the `u` flag plus the
 * rule's flags. Compiling it bare, not wrapped in `^(?:...)$` as
 * `matchVideoUrl` does, rejects unbalanced parentheses such as `a)|(b` that
 * the wrapper would close.
 *
 * @param {string} pattern
 * @param {'' | 'i'} flags
 * @returns {boolean}
 */
function compiles(pattern, flags) {
  try {
    new RegExp(pattern, `u${flags}`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Reads the `deploy` block of a site. Its strategy checks the other keys.
 *
 * @param {Record<string, unknown> | undefined} raw
 * @param {string} path
 * @param {import('./deploy/strategy.js').StrategyRegistry} registry
 * @param {Problems} problems
 * @returns {import('./deploy/strategy.js').DeployConfig | undefined} Undefined without a block or after reporting a problem.
 */
function normalizeDeploy(raw, path, registry, problems) {
  if (raw === undefined) return undefined;
  const { strategy: name, ...settings } = raw;
  const known = Object.keys(registry).join(', ');
  if (name === undefined || name === null) {
    problems.add(`${path}.strategy`, `is required (known strategies: ${known})`);
    return undefined;
  }
  const strategy = typeof name === 'string' && Object.hasOwn(registry, name) ? registry[name] : undefined;
  if (strategy === undefined) {
    problems.add(`${path}.strategy`, `must be one of: ${known}`);
    return undefined;
  }
  const checked = strategy.validate(settings);
  for (const problem of checked.problems) problems.add(`${path}.${problem.key}`, problem.message);
  return checked.problems.length > 0 ? undefined : { ...checked.value, strategy: strategy.name };
}

/**
 * Reads `maxMediaFileBytes`: absent, the limit of the deployment strategy, or
 * 25 MiB without a `deploy` block; null, no limit.
 *
 * @param {Record<string, unknown>} raw
 * @param {string} path
 * @param {import('./deploy/strategy.js').DeployStrategy | undefined} strategy
 * @param {Problems} problems
 * @returns {number | null}
 */
function normalizeMaxMediaFileBytes(raw, path, strategy, problems) {
  const fallback = strategy?.maxFileBytes ?? DEFAULT_MAX_MEDIA_FILE_BYTES;
  const value = raw.maxMediaFileBytes;
  if (value === undefined) return fallback;
  if (value === null) return null;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value;
  problems.add(`${path}.maxMediaFileBytes`, 'must be a positive integer (bytes), or null for no limit');
  return fallback;
}

/**
 * @param {unknown} raw
 * @param {number} index
 * @param {string} baseDir
 * @param {import('./deploy/strategy.js').StrategyRegistry} registry
 * @param {readonly import('./plugins/api.js').Plugin[]} plugins
 * @param {Problems} problems
 * @returns {SiteConfig | undefined}
 */
function normalizeSite(raw, index, baseDir, registry, plugins, problems) {
  const path = `sites[${index}]`;
  if (!isMapping(raw)) {
    problems.add(path, 'must be a mapping');
    return undefined;
  }
  const before = problems.list.length;
  const known = new Set([...SITE_KEYS, ...plugins.map(keyOf)]);
  for (const key of Object.keys(raw)) {
    if (!known.has(key)) {
      problems.add(path, `unknown key "${key}" (no loaded plugin owns it; loaded plugins: ${loadedNames(plugins).join(', ')})`);
    }
  }
  const { disabled, warnings } = readDisable(raw, path, plugins, problems);

  const id = readString(raw, 'id', path, problems, { required: true });
  if (id !== undefined && !ID_RE.test(id)) {
    problems.add(`${path}.id`, ID_PROBLEM);
  }

  const baseUrlText = readString(raw, 'baseUrl', path, problems, {
    required: true,
  });
  let baseUrl;
  if (baseUrlText !== undefined) {
    const parsed = parseBaseUrl(baseUrlText);
    if ('error' in parsed) {
      problems.add(`${path}.baseUrl`, parsed.error);
    } else {
      baseUrl = parsed.url;
    }
  }

  const langText = readString(raw, 'lang', path, problems, { fallback: 'en' });
  /** @type {string | undefined} */
  let lang;
  if (langText !== undefined) {
    lang = canonicalLang(langText);
    if (lang === undefined) {
      problems.add(`${path}.lang`, 'must be a valid language tag such as "en" or "ru"');
    }
  }

  const zoneText = readString(raw, 'timezone', path, problems, {
    fallback: 'UTC',
  });
  let timezone;
  if (zoneText !== undefined) {
    timezone = canonicalTimeZone(zoneText);
    if (timezone === undefined) {
      problems.add(
        `${path}.timezone`,
        'must be an IANA time zone such as "UTC" or "Europe/Samara"',
      );
    }
  }

  const title = readString(raw, 'title', path, problems, { required: true });
  const description = readText(raw, 'description', path, problems);
  const contentDir = readPath(raw, 'contentDir', path, baseDir, problems, {
    fallback: 'content',
  });
  const theme = readPath(raw, 'theme', path, baseDir, problems, {
    fallback: null,
  });
  const contentLicense = readText(raw, 'contentLicense', path, problems);
  const defaultImage = readString(raw, 'defaultImage', path, problems, {
    fallback: DEFAULT_IMAGE,
  });
  if (
    defaultImage !== undefined &&
    (defaultImage.startsWith('mailto:') || !isValidLinkUrl(defaultImage))
  ) {
    problems.add(
      `${path}.defaultImage`,
      'must be an http(s) URL or a path starting with "/"',
    );
  }
  const icon = readOutputPath(raw, 'icon', path, problems);
  const logo = readOutputPath(raw, 'logo', path, problems);
  const favicon = readOutputPath(raw, 'favicon', path, problems, ['.ico', '.png']);
  const appleTouchIcon = readOutputPath(raw, 'appleTouchIcon', path, problems, ['.png']);
  const author = normalizeAuthor(raw.author, `${path}.author`, title ?? '', problems);
  const feeds = normalizeFeeds(
    readMapping(raw, 'feeds', path, problems),
    `${path}.feeds`,
    problems,
  );
  const links = normalizeLinks(
    readList(raw, 'links', path, problems),
    `${path}.links`,
    problems,
  );
  // The blogs are checked below, when the settings are known; their problems are listed here.
  const blogProblemsAt = problems.list.length;
  const typography = readTypographyInput(raw.typography, `${path}.typography`, (key, message) => problems.add(key, message));
  const urlKeysAt = { start: problems.list.length };
  const urls = normalizeUrls(
    readMapping(raw, 'urls', path, problems),
    `${path}.urls`,
    problems,
    plugins.flatMap((plugin) => plugin.urlKeys),
    urlKeysAt,
  );
  const urlProblemsAt = problems.list.length;
  const location = normalizeLocation(
    readMapping(raw, 'location', path, problems),
    `${path}.location`,
    problems,
  );
  const images = normalizeImages(
    readMapping(raw, 'images', path, problems),
    `${path}.images`,
    problems,
  );
  const tracks = normalizeTracks(
    readMapping(raw, 'tracks', path, problems),
    `${path}.tracks`,
    problems,
  );
  const map = normalizeMap(readMapping(raw, 'map', path, problems), `${path}.map`, problems);
  const analytics = normalizeAnalytics(
    readMapping(raw, 'analytics', path, problems),
    `${path}.analytics`,
    problems,
  );

  const video = normalizeVideo(readMapping(raw, 'video', path, problems), `${path}.video`, problems);
  const deploy = normalizeDeploy(readMapping(raw, 'deploy', path, problems), `${path}.deploy`, registry, problems);
  const maxMediaFileBytes = normalizeMaxMediaFileBytes(raw, path, deploy === undefined ? undefined : registry[deploy.strategy], problems);

  // The key is one mapping (the short form) or a list of sections. A value that is neither is reported here, with
  // the message of the short form, and the plugin does not see it.
  const projectsListed = Array.isArray(raw.projects);
  const projectsMapping = projectsListed ? undefined : readMapping(raw, 'projects', path, problems);
  const { projects: projectsWritten, ...withoutProjects } = raw;
  const forPlugins = !projectsListed && projectsMapping === undefined && projectsWritten !== undefined && projectsWritten !== null ? withoutProjects : raw;
  // `urls.projects` is the prefix of the short form. With a list of sections each one has its own, so a value is an error.
  const projectsOff = disabled.includes('projects');
  const urlsWritten = /** @type {Record<string, unknown>} */ (isMapping(raw.urls) ? raw.urls : {});

  const settings = {
    id: id ?? '',
    baseUrl: baseUrl ?? '',
    lang: lang ?? 'en',
    timezone: timezone ?? 'UTC',
    title: title ?? '',
    description,
    contentDir: /** @type {string} */ (contentDir),
    theme: theme ?? null,
    contentLicense,
    defaultImage: defaultImage ?? DEFAULT_IMAGE,
    icon,
    logo,
    favicon,
    appleTouchIcon,
    author,
    feeds,
    links,
    urls,
    location,
    images,
    tracks,
    map,
    analytics,
    video,
    typography,
    resolvedTypography: resolveTypography({ lang: lang ?? 'en', typography }),
    maxMediaFileBytes,
    ...(deploy === undefined ? {} : { deploy }),
  };
  // Before the return below, so that the problems of the plugins are listed with those of the core.
  const ofBlogs = problems.apart();
  const ofBlogUrls = problems.apart();
  // The problems of the `urls` keys of the other plugins, such as `urls.cv`, by plugin.
  /** @type {Map<string, ReturnType<typeof problems.apart>>} */
  const ofOtherUrls = new Map();
  const ofProjects = problems.apart();
  const ofProjectUrls = problems.apart();
  if (projectsListed && !projectsOff && urlsWritten.projects !== undefined && urlsWritten.projects !== null) {
    ofProjectUrls.add(
      `${path}.urls.projects`,
      'not used with a list of projects sections; give each section a "prefix"',
    );
  }
  const ofOthers = problems.apart();
  const { instances, configured } = configurePlugins({
    plugins,
    disabled,
    site: forPlugins,
    path,
    // With a list, a written `urls.projects` is reported above and not used, so its value is not checked too.
    settings: projectsListed && urlsWritten.projects !== undefined ? { ...settings, urls: { ...urls, projects: DEFAULT_URLS.projects } } : settings,
    paths: { configDir: baseDir, contentDir: settings.contentDir },
    sinkOf: (plugin, inUrls, hook) => {
      // The section is listed after the other settings of the site; the checks of `urls.projects` and `urls.docs` come first among those of `urls`.
      if (plugin === 'projects') return hook === 'config' ? ofProjects : ofProjectUrls;
      if (plugin === 'blogs') return inUrls ? ofBlogUrls : ofBlogs;
      // The problems of a `urls` key that another plugin owns, such as `urls.cv`, are listed where the core listed that key.
      if (!inUrls) return ofOthers;
      if (!ofOtherUrls.has(plugin)) ofOtherUrls.set(plugin, problems.apart());
      return /** @type {ReturnType<typeof problems.apart>} */ (ofOtherUrls.get(plugin));
    },
    warnings,
  });
  // The later place first, so that the earlier index stays right.
  problems.insert(urlProblemsAt, ofBlogUrls);
  for (const group of ofOtherUrls.values()) problems.insert(urlProblemsAt, group);
  // `urls.projects` and `urls.docs` come first among the keys of `urls`, after the unknown ones.
  problems.insert(urlKeysAt.start, ofProjectUrls);
  problems.insert(blogProblemsAt, ofBlogs);
  problems.insert(problems.list.length, ofProjects);

  // A disabled plugin claims no address.
  const claiming = projectsOff ? [] : /** @type {Partial<BlogConfig>[]} */ (configured.get('blogs') ?? []);
  // One for each of `claiming`: the entries that are mappings.
  const written = Array.isArray(raw.blogs) ? raw.blogs.filter(isMapping) : [];
  /** The blogs that claim their prefix. @type {Partial<BlogConfig>[]} */
  const claimed = [];
  claiming.forEach((blog, at) => {
    // Only a blog with every setting claims its prefix. Without a valid language of the site, it needs its own.
    const complete = [blog.id, blog.dir, blog.prefix, blog.title, blog.lang].every((value) => value !== undefined)
      && (lang !== undefined || typeof written[at].lang === 'string' && written[at].lang.trim() !== '');
    if (complete) claimed.push(blog);
    // The prefix of the short form is `urls.projects`; with a list of sections it is not used.
    if (complete && !projectsListed && blog.prefix === urls.projects) {
      problems.add(`${path}.urls.projects`, `collides with the prefix of blog "${blog.id}"`);
    }
  });
  /** @type {Partial<ProjectsConfig>[]} */
  const sections = projectsListed ? /** @type {Partial<ProjectsConfig>[]} */ (configured.get('projects') ?? []) : [];
  // One for each of `sections`: the entries that are mappings.
  const writtenSections = projectsListed ? /** @type {unknown[]} */ (raw.projects).flatMap((entry, at) => (isMapping(entry) ? [at] : [])) : [];
  sections.forEach((section, at) => {
    const blog = claimed.find((other) => other.prefix === section.prefix);
    if (section.prefix !== undefined && blog) {
      problems.add(`${path}.projects[${writtenSections[at]}].prefix`, `collides with the prefix of blog "${blog.id}"`);
    }
  });
  problems.insert(problems.list.length, ofOthers);

  if (problems.list.length > before) return undefined;
  if (
    id === undefined ||
    baseUrl === undefined ||
    lang === undefined ||
    timezone === undefined ||
    title === undefined ||
    typeof contentDir !== 'string' ||
    defaultImage === undefined ||
    theme === undefined
  ) {
    return undefined;
  }
  // `site.projects` and `urls.projects` are those of the first section of a list; the plugin and the commands read
  // every section from `instances`.
  const section = sections[0];
  return {
    ...settings,
    ...(section?.prefix === undefined ? {} : { urls: { ...urls, projects: section.prefix } }),
    blogs: instances.filter((instance) => instance.plugin === 'blogs').map((instance) => /** @type {BlogConfig} */ (instance.options)),
    projects: disabled.includes('projects') ? null : /** @type {ProjectsConfig | null} */ (configured.get('projects')?.[0] ?? null),
    ...(disabled.length === 0 ? {} : { disable: disabled }),
    ...(instances.length === 0 ? {} : { instances }),
    ...(warnings.length === 0 ? {} : { configWarnings: warnings }),
  };
}

/**
 * Validates a parsed configuration and applies defaults.
 *
 * @param {unknown} raw The parsed YAML document.
 * @param {{ file: string, label?: string, registry?: import('./deploy/strategy.js').StrategyRegistry,
 *   plugins?: readonly import('./plugins/api.js').Plugin[], pluginDirs?: ReadonlyMap<string, string> }} source
 *   `file` is the absolute path of the configuration file; relative paths inside
 *   it resolve against its directory. `label` is how the file is named in
 *   messages (default: base name). `registry` holds the deployment strategies
 *   (default: those of the engine). `plugins` are the loaded plugins, whose
 *   keys are accepted and whose `config` and `configAll` run (default: none) besides the built-in ones
 *   and those that the key `plugins` of the file names, which are loaded and run.
 * @returns {CofferConfig}
 * @throws {ConfigError} When any rule is violated; all problems are reported at once.
 */
export function normalizeConfig(raw, source) {
  const file = resolve(source.file);
  const dir = dirname(file);
  const label = source.label ?? file.slice(dir.length + 1);
  const problems = new Problems(label);
  // First: without its plugins, the keys of the file would be unknown.
  const { plugins, dirs } = withExternal(raw, file, source, problems);
  if (problems.list.length > 0) throw new ConfigError(problems.list);

  /** @type {SiteConfig[]} */
  const sites = [];
  if (!isMapping(raw)) {
    problems.add('', 'must be a mapping with a "sites" list');
  } else {
    rejectUnknownKeys(raw, ['sites', 'media', 'plugins'], '', problems);
    const list = raw.sites;
    if (list === undefined || list === null) {
      problems.add('sites', 'is required');
    } else if (!Array.isArray(list)) {
      problems.add('sites', 'must be a list');
    } else if (list.length === 0) {
      problems.add('sites', 'must contain at least one site');
    } else {
      /** @type {Map<string, number>} */
      const seen = new Map();
      list.forEach((entry, index) => {
        const site = normalizeSite(entry, index, dir, source.registry ?? STRATEGIES, plugins, problems);
        const id = isMapping(entry) ? entry.id : undefined;
        if (typeof id === 'string' && id.trim() !== '') {
          const key = id.trim();
          if (seen.has(key)) {
            problems.add(`sites[${index}].id`, `duplicates sites[${seen.get(key)}].id`);
          } else {
            seen.set(key, index);
          }
        }
        if (site !== undefined) sites.push(site);
      });
    }
  }

  /** @type {import('./media/config.js').MediaConfig | undefined} */
  let media;
  if (isMapping(raw) && raw.media !== undefined && raw.media !== null) {
    const checked = normalizeMediaConfig(raw.media, { dir, file, contentDirs: sites.map((site) => site.contentDir) });
    for (const problem of checked.problems) problems.add(problem.path === '' ? 'media' : `media.${problem.path}`, problem.message);
    media = checked.value;
  }

  if (problems.list.length > 0) throw new ConfigError(problems.list);
  return {
    file,
    dir,
    sites,
    ...(media === undefined ? {} : { media }),
    plugins,
    ...(dirs.size === 0 ? {} : { pluginDirs: dirs }),
  };
}

/**
 * The loaded plugins of a configuration: the built-in ones, the given ones and
 * those of the key `plugins`; what is wrong with them goes to `problems`.
 *
 * @param {unknown} raw The parsed configuration.
 * @param {string} file
 * @param {{ plugins?: readonly import('./plugins/api.js').Plugin[], pluginDirs?: ReadonlyMap<string, string> }} given
 * @param {Problems} problems
 */
function withExternal(raw, file, given, problems) {
  const known = withBuiltIns(given.plugins ?? []);
  const external = loadPlugins(isMapping(raw) ? raw.plugins : undefined, { file, loaded: known });
  for (const { path, message } of external.problems) problems.add(path, message);
  const plugins = external.plugins.length === 0 ? known : Object.freeze([...known, ...external.plugins]);
  const dirs = new Map([...(given.pluginDirs ?? []), ...external.dirs]);
  if (external.problems.length === 0) {
    let broken = pluginProblems(plugins, SITE_KEYS);
    if (broken.length === 0 && external.plugins.length > 0) broken = folderProblems(plugins, dirs);
    for (const problem of broken) problems.add('', problem);
  }
  return { plugins, dirs };
}

/**
 * Finds the configuration file: the explicit path when given, otherwise
 * `coffer.yaml` in `cwd` or the nearest parent directory that has one.
 *
 * @param {{ cwd?: string, configPath?: string }} [options]
 * @returns {string} Absolute path.
 * @throws {ConfigError} When no file is found.
 */
export function findConfigFile(options = {}) {
  const cwd = resolve(options.cwd ?? process.cwd());
  if (options.configPath !== undefined) {
    const explicit = isAbsolute(options.configPath)
      ? options.configPath
      : resolve(cwd, options.configPath);
    if (!existsSync(explicit) || !statSync(explicit).isFile()) {
      throw new ConfigError([`${options.configPath}: file not found`]);
    }
    return explicit;
  }
  for (let current = cwd; ; current = dirname(current)) {
    const candidate = join(current, CONFIG_FILE_NAME);
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    if (dirname(current) === current) break;
  }
  throw new ConfigError([
    `${CONFIG_FILE_NAME}: not found in ${cwd} or any parent directory (use --config <path>)`,
  ]);
}

/**
 * The external plugins that the configuration names, without a check of the
 * sites: for the command names of the CLI and `coffer help`. Without a
 * configuration file there are none.
 *
 * @param {{ cwd?: string, configPath?: string, plugins?: readonly import('./plugins/api.js').Plugin[] }} [options]
 *   As for {@link loadConfig}.
 * @returns {{ plugins: readonly import('./plugins/api.js').Plugin[], errors: string[], unread?: string }}
 *   `plugins` are the built-in, the given and the external ones; only the
 *   built-in and given ones when `errors` are those of a plugin. `unread` says
 *   why the file could not be read, so that its plugins are not known.
 */
export function loadPluginList(options = {}) {
  const known = withBuiltIns(options.plugins ?? []);
  const cwd = resolve(options.cwd ?? process.cwd());
  let file;
  let raw;
  try {
    file = findConfigFile({ ...options, cwd });
    const document = parseAuthorYaml(readFileSync(file, 'utf8'), { prettyErrors: false, uniqueKeys: true });
    if (document.errors.length > 0) throw new ConfigError([`${file}: ${document.errors[0].message.split('\n')[0]}`]);
    raw = document.toJS();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    // No file and none asked for: a folder that is not a site.
    const none = file === undefined && options.configPath === undefined;
    return { plugins: known, errors: [], ...(none ? {} : { unread: error.message }) };
  }
  const label = options.configPath ?? (posix(relative(cwd, file)) || file);
  const problems = new Problems(label);
  const { plugins } = withExternal(raw, file, options, problems);
  return { plugins: problems.list.length > 0 ? known : plugins, errors: problems.list };
}

/**
 * Finds, parses and validates the configuration.
 *
 * @param {{ cwd?: string, configPath?: string, registry?: import('./deploy/strategy.js').StrategyRegistry,
 *   plugins?: readonly import('./plugins/api.js').Plugin[], pluginDirs?: ReadonlyMap<string, string> }} [options]
 *   `configPath` is the `--config` value, resolved against `cwd` (default: the
 *   working directory). `registry` and `plugins` are as for {@link normalizeConfig}.
 * @returns {CofferConfig}
 * @throws {ConfigError} When the file is missing, is not valid YAML or breaks a rule.
 */
export function loadConfig(options = {}) {
  const cwd = resolve(options.cwd ?? process.cwd());
  const file = findConfigFile({ ...options, cwd });
  const shown = posix(relative(cwd, file));
  const label =
    options.configPath !== undefined ? options.configPath : shown || file;

  const lineCounter = new LineCounter();
  const document = parseAuthorYaml(readFileSync(file, 'utf8'), {
    lineCounter,
    prettyErrors: false,
    uniqueKeys: true,
  });
  if (document.errors.length > 0) {
    throw new ConfigError(
      document.errors.map((error) => {
        const line = error.pos ? lineCounter.linePos(error.pos[0]).line : undefined;
        const where = line === undefined ? '' : `line ${line}: `;
        return `${label}: ${where}${error.message.split('\n')[0]}`;
      }),
    );
  }
  const { registry, plugins, pluginDirs } = options;
  return normalizeConfig(document.toJS(), { file, label, registry, plugins, pluginDirs });
}
