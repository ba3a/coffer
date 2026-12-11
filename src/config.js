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
import { parseAuthorYaml } from './content/author-yaml.js';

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

/**
 * One blog of a site.
 *
 * @typedef {object} BlogConfig
 * @property {string} id Identifier, unique within the site.
 * @property {string} dir Absolute path of the directory holding the posts.
 * @property {string} prefix URL prefix without slashes at either end; the empty string for a blog at the site root.
 * @property {string} title Display title of the blog.
 * @property {string} [newPostTemplate] Absolute path of the Markdown file whose text `coffer new` puts below the front matter of a new post; absent when the blog has none.
 * @property {true} [shareSummary] Present when every post of the blog gets a copy-friendly share summary: a `share.txt` file and a collapsed block at the end of the post. Absent when the blog has none.
 * @property {true} [shareHashtags] Present when the share summary ends with hashtags made from the tags of the post. Absent when it does not.
 * @property {BlogIndexConfig} index What the index page of the blog lists.
 * @property {string} lang Canonical BCP 47 language tag of the blog's content: its own `lang`, else the site's.
 * @property {import('./typography/settings.js').TypographyInput} typography The `typography` settings of the blog as written; empty when the blog has none.
 * @property {import('./typography/settings.js').TypographySettings} resolvedTypography The settings of the blog with the site's and the defaults applied.
 */

/**
 * What the index page of a blog lists.
 *
 * @typedef {object} BlogIndexConfig
 * @property {'summary' | 'full'} type `summary` lists a card per post, `full` lists whole posts.
 * @property {number | null} pageSize Posts per page of a `full` index; `null` for a single page. Always `null` for `summary`. Feeds are never paginated.
 */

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

/**
 * Where a site keeps its projects.
 *
 * @typedef {object} ProjectsConfig
 * @property {string} dir Absolute path of the directory holding one folder per project.
 * @property {number} latestPosts How many of its latest devlog posts a project's page lists, from 0 to 50; 0 leaves the list out.
 */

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
 * @property {string} [iconUrl] Absolute address of `icon`, set by the build once the file is checked; absent without an icon.
 * @property {string} [logoUrl] Absolute address of `logo`, set by the build once the file is checked; absent without a logo.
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

/**
 * Names at the top of a site's output that the build itself writes: the asset,
 * image and title-card folders, and the files at the root. A site's own pages
 * cannot live at one of them, so `urls.projects` cannot start with one.
 */
export const RESERVED_OUTPUT_NAMES = Object.freeze([
  'assets',
  'img',
  'cards',
  'pagefind',
  '404.html',
  '_redirects',
  'robots.txt',
  'sitemap.xml',
  'feed.xml',
  'build-info.json',
]);

/** Preview image used by pages without one, unless the site says otherwise. It ships with the default theme. */
export const DEFAULT_IMAGE = '/assets/social-default.png';

/** Number of entries in a blog or tag feed unless the site says otherwise. */
export const DEFAULT_FEED_LIMIT = 20;

/** Number of devlog posts a project's page lists unless the site says otherwise. */
export const DEFAULT_PROJECT_LATEST_POSTS = 5;

/** The most posts `projects.latestPosts` may ask for. */
export const MAX_PROJECT_LATEST_POSTS = 50;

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
  'blogs',
  'urls',
  'location',
  'images',
  'tracks',
  'map',
  'analytics',
  'projects',
  'video',
  'typography',
  'deploy',
  'maxMediaFileBytes',
];
/** The values of `analytics.provider`. */
export const ANALYTICS_PROVIDERS = Object.freeze(['none', 'cloudflare', 'custom']);
/**
 * What a Cloudflare Web Analytics token looks like: letters and digits only
 * (Cloudflare issues 32 hexadecimal characters). Anything else could break
 * out of the attribute the token is written into.
 */
const ANALYTICS_TOKEN_RE = /^[A-Za-z0-9]{8,64}$/;
const ID_RE = /^[a-z0-9][a-z0-9._-]*$/i;
const SEGMENT_RE = /^[a-z0-9][a-z0-9._-]*$/i;

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isMapping(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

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
}

/**
 * Reports keys of `mapping` that are not in `allowed`.
 *
 * @param {Record<string, unknown>} mapping
 * @param {readonly string[]} allowed
 * @param {string} path
 * @param {Problems} problems
 */
function rejectUnknownKeys(mapping, allowed, path, problems) {
  for (const key of Object.keys(mapping)) {
    if (!allowed.includes(key)) {
      problems.add(
        path === '' ? key : `${path}.${key}`,
        `unknown key (expected one of: ${allowed.join(', ')})`,
      );
    }
  }
}

/**
 * Reads a non-empty string. Returns `undefined` after reporting a problem, and
 * `fallback` when the key is absent and not required.
 *
 * @param {Record<string, unknown>} mapping
 * @param {string} key
 * @param {string} path Path of `mapping`.
 * @param {Problems} problems
 * @param {{ required?: boolean, fallback?: string }} [options]
 * @returns {string | undefined}
 */
function readString(mapping, key, path, problems, options = {}) {
  const here = path === '' ? key : `${path}.${key}`;
  const value = mapping[key];
  if (value === undefined || value === null) {
    if (options.required) {
      problems.add(here, 'is required');
      return undefined;
    }
    return options.fallback;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    problems.add(here, 'must be a non-empty string');
    return undefined;
  }
  return value.trim();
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
 * Reads a yes/no switch. An absent key is `false`; a value that is not a
 * boolean is reported and counts as `false`.
 *
 * @param {Record<string, unknown>} mapping
 * @param {string} key
 * @param {string} path Path of `mapping`.
 * @param {Problems} problems
 * @returns {boolean}
 */
function readFlag(mapping, key, path, problems) {
  const value = mapping[key];
  if (value === undefined || value === null) return false;
  if (typeof value !== 'boolean') {
    problems.add(path === '' ? key : `${path}.${key}`, 'must be true or false');
    return false;
  }
  return value;
}

/**
 * Reads a string that may be empty (descriptions, license text).
 *
 * @param {Record<string, unknown>} mapping
 * @param {string} key
 * @param {string} path
 * @param {Problems} problems
 * @returns {string}
 */
function readText(mapping, key, path, problems) {
  const value = mapping[key];
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    problems.add(path === '' ? key : `${path}.${key}`, 'must be a string');
    return '';
  }
  return value.trim();
}

/**
 * Reads a mapping, or `undefined` when the key is absent.
 *
 * @param {Record<string, unknown>} mapping
 * @param {string} key
 * @param {string} path
 * @param {Problems} problems
 * @returns {Record<string, unknown> | undefined}
 */
function readMapping(mapping, key, path, problems) {
  const value = mapping[key];
  if (value === undefined || value === null) return undefined;
  if (!isMapping(value)) {
    problems.add(`${path}.${key}`, 'must be a mapping');
    return undefined;
  }
  return value;
}

/**
 * Reads a list, or an empty list when the key is absent.
 *
 * @param {Record<string, unknown>} mapping
 * @param {string} key
 * @param {string} path
 * @param {Problems} problems
 * @returns {unknown[]}
 */
function readList(mapping, key, path, problems) {
  const value = mapping[key];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    problems.add(`${path}.${key}`, 'must be a list');
    return [];
  }
  return value;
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
 * Checks a URL path made of segments such as `made` or `notes/2024`.
 *
 * @param {string} value
 * @param {boolean} allowEmpty
 * @returns {string | undefined} A problem description, or undefined when valid.
 */
function checkUrlPath(value, allowEmpty) {
  if (value === '') {
    return allowEmpty ? undefined : 'must not be empty';
  }
  if (value.startsWith('/') || value.endsWith('/')) {
    return 'must not start or end with a slash';
  }
  if (!value.split('/').every((segment) => SEGMENT_RE.test(segment))) {
    return 'must be made of letters, digits, ".", "_" and "-", separated by single slashes';
  }
  return undefined;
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
 * Checks a language tag.
 *
 * @param {string} value
 * @returns {string | undefined} The canonical tag, or undefined when invalid.
 */
function canonicalLang(value) {
  try {
    return Intl.getCanonicalLocales(value)[0];
  } catch {
    return undefined;
  }
}

/**
 * @param {Record<string, unknown>} mapping
 * @param {string} key
 * @param {string} path
 * @param {string} baseDir
 * @param {Problems} problems
 * @param {{ required?: boolean, fallback?: string | null }} [options]
 * @returns {string | null | undefined} Absolute path.
 */
function readPath(mapping, key, path, baseDir, problems, options = {}) {
  const value = readString(mapping, key, path, problems, {
    required: options.required,
  });
  if (value !== undefined) return resolve(baseDir, value);
  // Absent, or invalid (already reported): the fallback keeps later checks quiet.
  const { fallback } = options;
  return fallback === undefined || fallback === null
    ? fallback
    : resolve(baseDir, fallback);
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
 * Whether a link target is an http(s) or `mailto:` URL, or a site-relative
 * path starting with a single `/`.
 *
 * @param {string} value
 * @returns {boolean}
 */
export function isValidLinkUrl(value) {
  if (value.startsWith('/')) return !value.startsWith('//');
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'mailto:') return parsed.pathname !== '';
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      parsed.hostname !== ''
    );
  } catch {
    return false;
  }
}

/**
 * Reads the `index` setting of a blog: `summary`, `full`, or a mapping with
 * `type` and an optional `pageSize`.
 *
 * @param {Record<string, unknown>} entry The blog entry.
 * @param {string} here Path of the blog entry.
 * @param {string | undefined} id Id of the blog, for messages.
 * @param {Problems} problems
 * @returns {BlogIndexConfig}
 */
function readBlogIndex(entry, here, id, problems) {
  /** @type {BlogIndexConfig} */
  const fallback = { type: 'summary', pageSize: null };
  const raw = entry.index;
  if (raw === undefined || raw === null) return fallback;
  const path = `${here}.index`;
  const blog = id === undefined ? 'the blog' : `blog "${id}"`;
  /** @type {unknown} */
  let type = raw;
  /** @type {unknown} */
  let pageSize;
  if (isMapping(raw)) {
    for (const key of Object.keys(raw)) {
      if (key !== 'type' && key !== 'pageSize') {
        problems.add(`${path}.${key}`, `unknown key (expected one of: type, pageSize) (${blog})`);
      }
    }
    type = raw.type;
    pageSize = raw.pageSize;
  }
  if (type !== 'summary' && type !== 'full') {
    problems.add(
      isMapping(raw) ? `${path}.type` : path,
      `must be "summary" or "full"${isMapping(raw) ? '' : ', or a mapping with "type" and "pageSize"'} (${blog})`,
    );
    return fallback;
  }
  if (pageSize === undefined || pageSize === null) return { type, pageSize: null };
  if (type === 'summary') {
    problems.add(`${path}.pageSize`, `only has an effect with type full (${blog})`);
    return fallback;
  }
  if (typeof pageSize !== 'number' || !Number.isInteger(pageSize) || pageSize < 1) {
    problems.add(`${path}.pageSize`, `must be a positive whole number (${blog})`);
    return fallback;
  }
  return { type, pageSize };
}

/**
 * @param {unknown[]} list
 * @param {string} path
 * @param {string} baseDir
 * @param {string} siteTitle
 * @param {string | undefined} siteLang Canonical language of the site; undefined when it is invalid (already reported).
 * @param {Problems} problems
 * @returns {Omit<BlogConfig, 'resolvedTypography'>[]}
 */
function normalizeBlogs(list, path, baseDir, siteTitle, siteLang, problems) {
  /** @type {Omit<BlogConfig, 'resolvedTypography'>[]} */
  const blogs = [];
  /** @type {Map<string, number>} */
  const ids = new Map();
  /** @type {Map<string, number>} */
  const prefixes = new Map();
  list.forEach((entry, index) => {
    const here = `${path}[${index}]`;
    if (!isMapping(entry)) {
      problems.add(here, 'must be a mapping');
      return;
    }
    rejectUnknownKeys(entry, ['id', 'dir', 'prefix', 'title', 'newPostTemplate', 'shareSummary', 'shareHashtags', 'index', 'lang', 'typography'], here, problems);
    const id = readString(entry, 'id', here, problems, { required: true });
    if (id !== undefined) {
      if (!ID_RE.test(id)) {
        problems.add(
          `${here}.id`,
          'must be made of letters, digits, ".", "_" and "-"',
        );
      } else if (ids.has(id)) {
        problems.add(`${here}.id`, `duplicates ${path}[${ids.get(id)}].id`);
      } else {
        ids.set(id, index);
      }
    }
    const dirValue = readString(entry, 'dir', here, problems, {
      fallback: id,
    });
    const dir = dirValue === undefined ? undefined : resolve(baseDir, dirValue);

    /** @type {string | undefined} */
    let prefix;
    const rawPrefix = entry.prefix;
    if (rawPrefix === undefined || rawPrefix === null) {
      prefix = id;
    } else if (typeof rawPrefix !== 'string') {
      problems.add(`${here}.prefix`, 'must be a string');
    } else {
      const trimmed = rawPrefix.trim();
      const problem = checkUrlPath(trimmed, true);
      if (problem === undefined) {
        prefix = trimmed;
      } else {
        problems.add(`${here}.prefix`, problem);
      }
    }
    if (prefix !== undefined) {
      if (prefixes.has(prefix)) {
        problems.add(
          `${here}.prefix`,
          `duplicates ${path}[${prefixes.get(prefix)}].prefix`,
        );
      } else {
        prefixes.set(prefix, index);
      }
    }
    const title = readString(entry, 'title', here, problems, {
      fallback: siteTitle,
    });
    const templateValue = readString(entry, 'newPostTemplate', here, problems);
    const shareSummary = readFlag(entry, 'shareSummary', here, problems);
    const shareHashtags = readFlag(entry, 'shareHashtags', here, problems);
    if (shareHashtags && !shareSummary) {
      problems.add(`${here}.shareHashtags`, 'only has an effect together with "shareSummary: true"');
    }
    const blogIndex = readBlogIndex(entry, here, id, problems);
    const langText = readString(entry, 'lang', here, problems);
    let blogLang = siteLang;
    if (langText !== undefined) {
      blogLang = canonicalLang(langText);
      if (blogLang === undefined) problems.add(`${here}.lang`, 'must be a valid language tag such as "en" or "ru"');
    }
    const typography = readTypographyInput(entry.typography, `${here}.typography`, (key, message) => problems.add(key, message));
    if (
      id !== undefined &&
      dir !== undefined &&
      prefix !== undefined &&
      title !== undefined &&
      blogLang !== undefined
    ) {
      blogs.push({
        id,
        dir,
        prefix,
        title,
        ...(templateValue === undefined
          ? {}
          : { newPostTemplate: resolve(baseDir, templateValue) }),
        ...(shareSummary ? { shareSummary: true } : {}),
        ...(shareHashtags ? { shareHashtags: true } : {}),
        index: blogIndex,
        lang: blogLang,
        typography,
      });
    }
  });
  return blogs;
}

/**
 * @param {Record<string, unknown> | undefined} raw
 * @param {string} path
 * @param {Problems} problems
 * @returns {UrlsConfig}
 */
function normalizeUrls(raw, path, problems) {
  const urls = { ...DEFAULT_URLS };
  if (raw === undefined) return urls;
  rejectUnknownKeys(raw, Object.keys(DEFAULT_URLS), path, problems);
  for (const key of /** @type {(keyof UrlsConfig)[]} */ (
    Object.keys(DEFAULT_URLS)
  )) {
    const value = raw[key];
    if (value === undefined || value === null) continue;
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
  if (urls.tags === urls.series) {
    problems.add(`${path}.series`, `must differ from ${path}.tags`);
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
 * @param {Problems} problems
 * @returns {SiteConfig | undefined}
 */
function normalizeSite(raw, index, baseDir, registry, problems) {
  const path = `sites[${index}]`;
  if (!isMapping(raw)) {
    problems.add(path, 'must be a mapping');
    return undefined;
  }
  const before = problems.list.length;
  rejectUnknownKeys(raw, SITE_KEYS, path, problems);

  const id = readString(raw, 'id', path, problems, { required: true });
  if (id !== undefined && !ID_RE.test(id)) {
    problems.add(
      `${path}.id`,
      'must be made of letters, digits, ".", "_" and "-"',
    );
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
  const blogs = normalizeBlogs(
    readList(raw, 'blogs', path, problems),
    `${path}.blogs`,
    baseDir,
    title ?? '',
    lang,
    problems,
  );
  const typography = readTypographyInput(raw.typography, `${path}.typography`, (key, message) => problems.add(key, message));
  const urls = normalizeUrls(
    readMapping(raw, 'urls', path, problems),
    `${path}.urls`,
    problems,
  );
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

  /** @type {ProjectsConfig | null} */
  let projects = null;
  const projectsRaw = readMapping(raw, 'projects', path, problems);
  if (projectsRaw !== undefined) {
    rejectUnknownKeys(projectsRaw, ['dir', 'latestPosts'],`${path}.projects`, problems);
    const dir = readPath(projectsRaw, 'dir', `${path}.projects`, baseDir, problems, {
      required: true,
    });
    let latestPosts = DEFAULT_PROJECT_LATEST_POSTS;
    const rawLatest = projectsRaw.latestPosts;
    if (rawLatest !== undefined && rawLatest !== null) {
      if (
        typeof rawLatest === 'number' &&
        Number.isInteger(rawLatest) &&
        rawLatest >= 0 &&
        rawLatest <= MAX_PROJECT_LATEST_POSTS
      ) {
        latestPosts = rawLatest;
      } else {
        problems.add(`${path}.projects.latestPosts`, `must be a whole number from 0 to ${MAX_PROJECT_LATEST_POSTS}`);
      }
    }
    if (typeof dir === 'string') {
      projects = { dir, latestPosts };
      const inside = typeof contentDir === 'string' ? relative(contentDir, dir) : '';
      if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) {
        problems.add(
          `${path}.projects.dir`,
          'must be a folder inside contentDir: the links and images of a project page are resolved against the content directory, and a folder outside it cannot be reached',
        );
      }
      const first = urls.projects.split('/')[0];
      if (RESERVED_OUTPUT_NAMES.includes(first)) {
        problems.add(
          `${path}.urls.projects`,
          `"${first}" is a name the build writes itself (${RESERVED_OUTPUT_NAMES.join(', ')}); choose another prefix`,
        );
      }
    }
  }

  for (const blog of blogs) {
    if (blog.prefix === urls.projects) {
      problems.add(
        `${path}.urls.projects`,
        `collides with the prefix of blog "${blog.id}"`,
      );
    }
  }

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
  const siteLevel = { lang, typography };
  return {
    id,
    baseUrl,
    lang,
    timezone,
    title,
    description,
    contentDir,
    theme,
    contentLicense,
    defaultImage,
    icon,
    logo,
    favicon,
    appleTouchIcon,
    author,
    feeds,
    links,
    blogs: blogs.map((blog) => ({ ...blog, resolvedTypography: resolveTypography(siteLevel, blog) })),
    urls,
    location,
    images,
    tracks,
    map,
    analytics,
    projects,
    video,
    typography,
    resolvedTypography: resolveTypography(siteLevel),
    maxMediaFileBytes,
    ...(deploy === undefined ? {} : { deploy }),
  };
}

/**
 * Validates a parsed configuration and applies defaults.
 *
 * @param {unknown} raw The parsed YAML document.
 * @param {{ file: string, label?: string, registry?: import('./deploy/strategy.js').StrategyRegistry }} source
 *   `file` is the absolute path of the configuration file; relative paths inside
 *   it resolve against its directory. `label` is how the file is named in
 *   messages (default: base name). `registry` holds the deployment strategies
 *   (default: those of the engine).
 * @returns {CofferConfig}
 * @throws {ConfigError} When any rule is violated; all problems are reported at once.
 */
export function normalizeConfig(raw, source) {
  const file = resolve(source.file);
  const dir = dirname(file);
  const label = source.label ?? file.slice(dir.length + 1);
  const problems = new Problems(label);

  /** @type {SiteConfig[]} */
  const sites = [];
  if (!isMapping(raw)) {
    problems.add('', 'must be a mapping with a "sites" list');
  } else {
    rejectUnknownKeys(raw, ['sites', 'media'], '', problems);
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
        const site = normalizeSite(entry, index, dir, source.registry ?? STRATEGIES, problems);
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
  return media === undefined ? { file, dir, sites } : { file, dir, sites, media };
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
 * Finds, parses and validates the configuration.
 *
 * @param {{ cwd?: string, configPath?: string, registry?: import('./deploy/strategy.js').StrategyRegistry }} [options]
 *   `configPath` is the `--config` value, resolved against `cwd` (default: the
 *   working directory). `registry` is as for {@link normalizeConfig}.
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
  return normalizeConfig(document.toJS(), { file, label, registry: options.registry });
}
