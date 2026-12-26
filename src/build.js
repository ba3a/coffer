import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';

import { CARDS_CACHE_DIR, createCardMaker } from './cards.js';
import { BuildError } from './core/errors.js';
import { createFeedLinks } from './core/feed-links.js';
import { createFindings } from './core/findings.js';
import { NAV_RANK, createNav, fillList } from './core/nav.js';
import { resolveNow } from './core/dates.js';
import { outputServes, posix, writeOutput } from './core/output.js';
import { checkPublishedPositions } from './core/published-positions.js';
import { createPageImages } from './core/page-images.js';
import { createPageHelpers } from './core/page-helpers.js';
import { pluginFolders } from './core/plugin-folders.js';
import { createPluginMembers } from './core/plugin-members.js';
import { createSourceLinks } from './core/links.js';
import { createBuildInfoCollector, createManifest } from './core/manifest.js';
import { createSitePages } from './core/site-pages.js';
import { ENGINE_ASSETS_DIR, ROOT_ICON_FILES, checkRootIcon, checkSitePicture, copyAssets, copyPluginAssets } from './core/site-files.js';
import { createSurfaceRegistry } from './core/surfaces.js';
import { NOT_FOUND_URL, createUrlClaims } from './core/urls.js';
import { manifestVideoOf, needsVideoScript } from './core/videos.js';
import { createTextMedia } from './core/text-media.js';
import { projectsNamedBy, unknownProjectMessage } from './core/post-projects.js';
import { IMAGES_CACHE_DIR, createImagePipeline } from './images/pipeline.js';
import { DEPLOY_EXCLUDES, MANIFEST_FILE_NAME } from './output-files.js';
import { createTemplates } from './render/templates.js';
import { loadPluginStrings } from './render/i18n.js';
import { createHost } from './plugins/host.js';
import { REPORT_DIR_NAME, REPORT_FILE_NAME, Report, ReportError, writeReport } from './report.js';
import { buildSearchIndex } from './search.js';
import { readVersion } from './version.js';
import { VIDEO_CACHE_DIR, createVideoPreviews } from './video/previews.js';

/** Output root used when none is given. */
export const DEFAULT_OUT_DIR = 'dist';

/**
 * The service that the projects provide. The build orders the plugins that provide or read it as it always did: the
 * plugins that read it, such as the home page, are prepared and written after the projects.
 */
const PROJECTS_SERVICE = 'projects';

export { BuildError, DEPLOY_EXCLUDES, ENGINE_ASSETS_DIR, MANIFEST_FILE_NAME, NOT_FOUND_URL, needsVideoScript };

/** Version of the manifest format. */
export const MANIFEST_VERSION = 1;

/**
 * @typedef {import('./config.js').CofferConfig} CofferConfig
 * @typedef {import('./config.js').SiteConfig} SiteConfig
 * @typedef {import('./check/source-links.js').SourceFile} SourceFile
 */

/**
 * @typedef {object} BuildOptions
 * @property {string} [out] Output root, absolute or relative to `cwd` (default `dist`). Each site is written to `{out}/{siteId}`.
 * @property {boolean} [drafts] Preview mode: build drafts and future-dated posts too.
 * @property {Date} [now] The moment that decides which posts are already published. Wins over `nowFlag` and the environment.
 * @property {() => Date} [clock] The clock that gives `builtAt` in `build-info.json` (default the system clock). It is not the "now" that decides which posts are published.
 * @property {string} [nowFlag] Value of `--now`; a date or a date and time, read in the site's time zone when it has no offset.
 * @property {Record<string, string | undefined>} [env] Environment for `COFFER_NOW` (default `process.env`).
 * @property {string} [cwd] Directory that a relative `out` resolves against (default the working directory).
 * @property {string[]} [siteIds] Build only these sites (default all).
 * @property {string} [cacheDir] Directory for work that is worth keeping between builds, such as title cards (default `.cache` beside the configuration file; an absolute path, or relative to the working directory).
 * @property {{ timeoutMs?: number, exec?: import('./core/sources.js').FetchOptions['exec'], env?: Record<string, string | undefined> }} [docsFetch] How the documentation sources of tool projects are fetched: the time one git call can take, a replacement for running git, and the environment git's is made from. Used by tests.
 * @property {{ timeoutMs?: number, env?: Record<string, string | undefined> }} [reference] How the reference commands of tool projects are run: the time one command can take, and the environment it gets (default the process's). Used by tests.
 * @property {{ fetch?: typeof fetch, timeoutMs?: number }} [videoFetch] How the previews of remote videos are fetched: the `fetch` that makes the requests (default the global one) and the time one request can take, in milliseconds (default 10000). Used by tests.
 * @property {boolean} [sourceLines] Internal, set only by `coffer dev --edit`: the page of each post marks its top-level blocks with `data-source-line` (default false).
 * @property {boolean} [dev] Internal, set only by `coffer dev`: `ctx.mode.dev` of the plugins.
 * @property {(path: string) => void} [watch] Internal, for `coffer dev`: gets each path a plugin asks to watch (default: nothing does).
 * @property {(report: import('./report.js').ReportData) => void} [onReport] Internal, set only by `coffer dev --edit`: receives the report of the build (also of a failed one) and `report.json` is not written.
 * @property {import('./video/ffmpeg.js').FfmpegRunner} [ffmpeg] Runs ffmpeg, which converts large animations to video (default the ffmpeg of the `PATH`). Used by tests, so that none depends on the ffmpeg of the machine.
 * @property {string} [reportDir] Directory that receives `report.json`, the errors, warnings and notes of the build (default `.coffer` beside the configuration file; an absolute path, or relative to the working directory). It is never inside the output.
 */

/**
 * One page written by the build, as listed in the manifest.
 *
 * @typedef {object} ManifestPage
 * @property {string} url Site-relative URL, ending in a slash.
 * @property {string} file Path of the HTML file, relative to the site's output directory.
 * @property {'home' | 'not-found' | 'blog-index' | 'post' | 'tag-index' | 'tag' | 'search' | 'series' | 'project-index' | 'project' | 'docs' | 'cv' | 'collection-index' | 'collection-item' | 'catalog-index' | 'catalog-item' | 'catalog-basket'} type
 * @property {string} title
 */

/**
 * One post listed in the manifest.
 *
 * @typedef {object} ManifestPost
 * @property {string} blog Id of the blog.
 * @property {string} slug
 * @property {string} url Site-relative URL, ending in a slash.
 * @property {string} file Path of the HTML file, relative to the site's output directory.
 * @property {string} source Path of the Markdown file, relative to the configuration file.
 * @property {string} title
 * @property {string} date ISO 8601 moment of publication.
 * @property {string[]} tags
 * @property {boolean} draft True when the post is a draft.
 * @property {boolean} published False for a post that is only built because of preview mode.
 * @property {number} readingMinutes
 * @property {'summary' | 'full'} index How list pages show the post: its own `index` front matter, else the blog's `index.type`.
 * @property {{ url: string, file: string } | null} share The post's share summary text file (`share.txt`: address and path), or null when the blog has no share summary. It is an output file of the build, not a page: it is in neither the sitemap, the feeds nor the search index.
 * @property {{ slug: string, number: number, count: number } | null} series The series the post belongs to, with its place in it ("part number of count"), or null.
 * @property {ManifestTrack[]} tracks The GPX tracks published with the post, in the order they are shown; empty when it has none.
 * @property {import('./geo/post-maps.js').ManifestMap[]} maps The maps of the post in the order they appear; empty when the post has none.
 * @property {ManifestVideo[]} videos The videos of the post in document order; empty when it has none.
 */

/**
 * One video of a post, as listed in the manifest.
 *
 * @typedef {object} ManifestVideo
 * @property {number} index From 0, in document order.
 * @property {string | null} id The `id` attribute.
 * @property {import('./video/rules.js').Provider | 'file'} provider
 * @property {string} src As written.
 * @property {string | null} title The resolved title when it is shown, else null.
 * @property {number | null} start
 * @property {number | null} end
 * @property {'click' | 'iframe' | null} load Null for a local video.
 * @property {string | null} preview Site-relative URL of the preview or poster, or null for none.
 * @property {string | null} file Site-relative URL of the published local video, or null for a remote one.
 * @property {number[]} chapters The times of the chapters, in seconds.
 */

/**
 * One video of a page, as listed in the manifest.
 *
 * @typedef {ManifestVideo & { page: string }} ManifestPageVideo
 */

/**
 * One published local video file, as listed in the manifest.
 *
 * @typedef {import('./core/text-media.js').PublishedVideoFile} ManifestVideoFile
 */

/**
 * One GPX track published with a post, as listed in the manifest. The GPX file
 * is published unchanged, so it carries the exact positions of the track.
 *
 * @typedef {object} ManifestTrack
 * @property {string} title Title given in front matter, else the name inside the file, else the file name.
 * @property {string} source Path of the GPX file, relative to the configuration file.
 * @property {string} gpx Site-relative address of the published GPX file, for download.
 * @property {string} geojson Site-relative address of the simplified geometry as GeoJSON, for the map.
 * @property {number} distanceMeters Length along the recorded points, rounded to a metre.
 * @property {number | null} elevationGainMeters Total climb with small ups and downs smoothed away, rounded to a metre; null when the file has no elevations.
 * @property {{ elevationMeters: number, latitude: number, longitude: number } | null} highest The highest point (elevation rounded to a metre), or null when the file has no elevations.
 * @property {number} points Number of recorded points.
 * @property {number} simplifiedPoints Number of points of the simplified geometry.
 * @property {[number, number, number, number]} bounds West, south, east and north in degrees.
 */

/**
 * One tag page listed in the manifest.
 *
 * @typedef {object} ManifestTag
 * @property {string} blog Id of the blog.
 * @property {string} path Tag path such as `workshop/boxes`.
 * @property {string} url Site-relative URL of the tag page, ending in a slash.
 * @property {string} file Path of the HTML file, relative to the site's output directory.
 * @property {string} name Name shown for the tag.
 * @property {number} count Number of distinct posts in the tag's subtree.
 * @property {string[]} posts Site-relative URLs of those posts, newest first.
 */

/**
 * One series page listed in the manifest.
 *
 * @typedef {object} ManifestSeries
 * @property {string} blog Id of the blog.
 * @property {string} slug Series slug.
 * @property {string} url Site-relative URL of the series page, ending in a slash.
 * @property {string} file Path of the HTML file, relative to the site's output directory.
 * @property {string} name Name shown for the series.
 * @property {number} count Number of parts.
 * @property {string[]} posts Site-relative URLs of the parts, in reading order.
 */

/**
 * One Atom feed listed in the manifest.
 *
 * @typedef {object} ManifestFeed
 * @property {'blog' | 'tag' | 'series' | 'project' | 'collection'} type What the feed lists.
 * @property {string | null} blog Id of the blog; null for a project feed, which lists the posts of every blog, and for the feed of a collection.
 * @property {string} url Site-relative URL of the feed.
 * @property {string} selfUrl Absolute URL of the feed, as its self link says.
 * @property {string} file Path of the feed file, relative to the site's output directory.
 * @property {string} page Site-relative URL of the page the feed belongs to.
 * @property {string} title
 * @property {number} entries Number of entries in the feed.
 * @property {string | null} tag Tag path of a tag feed.
 * @property {string | null} series Series slug of a series feed.
 * @property {string | null} project Slug of the project of a project feed.
 */

/**
 * One file made from an image.
 *
 * @typedef {object} ManifestImageOutput
 * @property {'variant' | 'viewer' | 'still'} role A WebP variant for `srcset`, the full-size file for the viewer, or the still WebP of the first frame of an animation. An animation converted to video has the WebM video (`video/webm`) as its one variant and as its viewer file.
 * @property {string} url Site-relative address.
 * @property {string} file Path of the file, relative to the site's output directory.
 * @property {string} type Media type.
 * @property {number} width
 * @property {number} height
 */

/**
 * One image used by a page, as listed in the manifest. The original is never
 * published; `outputs` are the files made from it.
 *
 * @typedef {object} ManifestImage
 * @property {string} source Path of the original, relative to the configuration file.
 * @property {string} post Site-relative URL of the page that uses the image (`/` for the home page).
 * @property {'body' | 'cover' | 'card' | 'press-kit'} use A Markdown image in the text, the cover of the post, a picture of a project (its card, logo or key art), or the thumbnail of a press kit's logo or screenshot.
 * @property {string} sha256 Hash of the original.
 * @property {number} width Upright width of the original.
 * @property {number} height Upright height of the original.
 * @property {number} frames Number of frames; 1 for a still image.
 * @property {number} durationMs How long the frames of an animation are shown together, in milliseconds; 0 for a still image.
 * @property {ManifestImagePolicy} policy The metadata policy the image was published under, and where each setting came from.
 * @property {import('./images/metadata.js').PublishedPosition | null} gps The position the viewer JPEG carries, which is what a map may show: the exact one (`precision: "exact"`), a rounded one (`"coarse"`) or none. It is never more precise than the policy allows, and no other file carries a position.
 * @property {import('./images/metadata.js').CameraFields | null} camera The camera fields the viewer JPEG carries, or null.
 * @property {ManifestImageOutput[]} outputs The variants, narrowest first, then the viewer image, then the still of an animation.
 * @property {ManifestImageConversion} [conversion] Present for an animation whose animated WebP variant is larger than `images.animationToVideoBytes`.
 */

/**
 * What became of a large animation (specs/media-parity.md, section 4.7).
 *
 * @typedef {object} ManifestImageConversion
 * @property {boolean} video True when the image became a VP9 WebM video; its outputs then have the type `video/webm`.
 * @property {number} bytes Size of the animated WebP variant.
 * @property {number} threshold The setting `images.animationToVideoBytes` it is larger than.
 * @property {string | null} reason Why the image stays an animated WebP; null when it became a video.
 */

/**
 * The effective metadata policy of an image, one decision per setting.
 *
 * @typedef {object} ManifestImagePolicy
 * @property {import('./images/policy.js').PolicyDecision<'strip' | 'coarse' | 'keep'>} location
 * @property {import('./images/policy.js').PolicyDecision<'strip' | 'keep'>} camera
 */

/**
 * The build manifest of one site. Checks read this file instead of guessing
 * what the build wrote.
 *
 * @typedef {object} Manifest
 * @property {number} manifestVersion
 * @property {{ name: string, version: string }} generator
 * @property {{ id: string, baseUrl: string, lang: string, timezone: string }} site
 * @property {string} now ISO 8601 moment used to decide which posts are published.
 * @property {boolean} drafts True for a preview build.
 * @property {import('./build-info.js').BuildInfo} buildInfo What `build-info.json` says (see `docs/scheduling.md`).
 * @property {ManifestPage[]} pages
 * @property {ManifestPost[]} posts
 * @property {ManifestTag[]} tags Every tag page, with the posts it lists.
 * @property {ManifestSeries[]} series Every series page, with its parts in order.
 * @property {ManifestProject[]} projects Every project, in showcase order; empty when the site has no projects.
 * @property {ManifestRedirect[]} redirects Permanent redirects from old post addresses.
 * @property {ManifestFeed[]} feeds Every Atom feed, with the page it belongs to.
 * @property {string[]} sitemap Site-relative URLs listed in `sitemap.xml`, sorted.
 * @property {ManifestPageVideo[]} videos Every video of every page (posts, home, projects, guides, README sections, press kit descriptions), with the page it is on, sorted by page; a text's own order is kept. `posts[].videos` lists those of posts as before.
 * @property {ManifestVideoFile[]} videoFiles Every local video file the build published, trailers included, sorted by address. `coffer check` reads each one back.
 * @property {ManifestImage[]} images Every image used by a page, with the files made from it; sorted by page, then original.
 * @property {ManifestCv | null} cv The CV of the site, or null.
 * @property {ManifestCollection[]} [collections] Every collection with its items, in the order of the configuration; absent without collections.
 * @property {ManifestCatalog[]} [catalogs] Every catalog with its items, in the order of the configuration; absent without catalogs.
 * @property {ManifestRootFile[]} files The files the build copies to the root of the site from the `favicon` and `appleTouchIcon` settings (`/favicon.ico`, `/apple-touch-icon.png`); empty without those settings. They are files, not pages, so they are not in `pages` or the sitemap.
 */

/**
 * A collection listed in the manifest.
 *
 * @typedef {object} ManifestCollection
 * @property {string} id
 * @property {string} prefix
 * @property {string} url Site-relative URL of the index, ending in a slash.
 * @property {ManifestCollectionItem[]} items The built items, in the order of the index.
 */

/**
 * @typedef {object} ManifestCollectionItem
 * @property {string} slug
 * @property {string} url Site-relative URL, ending in a slash.
 * @property {string} file Path of the HTML file, relative to the site's output directory.
 * @property {string} source Path of the Markdown file, relative to the configuration file.
 * @property {string} title
 * @property {string | null} date ISO 8601 moment, or null for an item without a date.
 * @property {boolean} draft
 * @property {boolean} published False for an item that is only built because of preview mode.
 * @property {ManifestProjectFile[]} files The published files of its `file` fields.
 */

/**
 * A catalog listed in the manifest.
 *
 * @typedef {object} ManifestCatalog
 * @property {string} id
 * @property {string} prefix Empty for a catalog on the front page.
 * @property {string} url Site-relative URL of the index, ending in a slash.
 * @property {string | null} basket Site-relative URL of the page of the basket; null without one.
 * @property {(ManifestCollectionItem & ManifestOffer)[]} items The built cards and entries, in the order of the catalog. The `url` of an
 *   entry without a page of its own is that of its card with a fragment.
 */

/**
 * What a catalog adds to an item.
 *
 * @typedef {object} ManifestOffer
 * @property {string | null} in The slug of the card of an entry.
 * @property {'fixed' | 'amount' | 'size' | 'from' | 'range' | 'agreement' | null} priceForm Null for an item that shows no price.
 * @property {{ components: { slug: string, count: number }[], optional: string[] } | null} kit The slugs of what a kit holds, and of what can be added.
 * @property {{ state: 'open' | 'unavailable' | 'early' | 'closed', opens: string | null, closes: string | null, notice: number | null }} orders
 *   Whether the item could be ordered at `now`, and the ISO 8601 moments when its orders open and close.
 */

/**
 * A file the build copies to the root of the site.
 *
 * @typedef {object} ManifestCv
 * @property {string} url Address of the CV page.
 * @property {string} file Path of the page in the output.
 * @property {string} source The source file of the CV, relative to the configuration file.
 * @property {{ format: 'pdf' | 'docx', url: string, file: string }[]} downloads The files the CV can be downloaded as.
 */

/**
 * @typedef {object} ManifestRootFile
 * @property {'favicon' | 'appleTouchIcon'} setting The site setting that names it.
 * @property {string} source Value of the setting: the path of the original in the output (a theme asset), relative to the root of the site.
 * @property {string} url Site-relative address of the copy.
 * @property {string} file Path of the copy, relative to the site's output directory.
 */

/**
 * One project listed in the manifest.
 *
 * @typedef {object} ManifestProject
 * @property {string} slug
 * @property {string} [section] The `id` of the projects section, on a site with the list form of `projects`.
 * @property {string} url Site-relative URL of the project's page, ending in a slash.
 * @property {string} file Path of the HTML file, relative to the site's output directory.
 * @property {string} source Path of `project.yaml`, relative to the configuration file.
 * @property {string} name
 * @property {string} pitch
 * @property {string} kind
 * @property {string} status
 * @property {boolean} featured
 * @property {number | null} order
 * @property {string | null} tag The devlog tag that marks posts about the project.
 * @property {string[]} posts Site-relative URLs of the published posts about the project (by its tag or by `projects:`), newest first, from every blog.
 * @property {string | null} feed Site-relative URL of the project's feed; null when the site has no blog.
 * @property {string} card Path of the card picture, relative to the configuration file; `repo:` and its path in the docs source for a card written `repo:path`.
 * @property {ManifestProjectFile[]} files The files copied unchanged to the output for the project, such as a trailer video or a font; empty when it has none. Pictures are listed under `images`.
 * @property {ManifestProjectDocs | null} docs The documentation of a tool: where it comes from (for a git repository the address without credentials, the ref and the commit that was built; for a folder its path and the commit of the repository it is in), the GitHub repository, the guides, and the pages built from them. Null when the project has no `docs`.
 * @property {ManifestDownload[]} downloads The full-resolution logos and screenshots of the project's press kit; empty when it has none. `coffer check` reads each one back against its policy.
 */

/**
 * The documentation of a project in the manifest: the source and guides as
 * configured (see `ManifestDocs`), the pages built from them, and the
 * generated reference.
 *
 * @typedef {import('./core/sources.js').ManifestDocs & { pages: ManifestDocsPage[], reference: ManifestReference | null }} ManifestProjectDocs
 */

/**
 * The generated reference of a project. Its pages are not in the manifest's
 * `pages` or in the sitemap: they are generated content, outside the theme.
 *
 * @typedef {object} ManifestReference
 * @property {string} url Site-relative URL of the reference, ending in a slash.
 * @property {string} file Path of its index page, relative to the site's output directory.
 * @property {'html' | 'json'} format
 * @property {string} title The configured title.
 * @property {number} files The number of files published; 1 for a json reference.
 * @property {number | null} items The number of elements of a json reference; null for html.
 * @property {string[]} undocumented The names of the elements without documentation, in the order found.
 * @property {boolean} cached Whether the result came from the cache of this build (the command did not run).
 */

/**
 * A page of a project's documentation.
 *
 * @typedef {object} ManifestDocsPage
 * @property {string} url Site-relative URL, ending in a slash.
 * @property {string} file Path of the HTML file, relative to the site's output directory.
 * @property {string | null} source Path of the guide file inside the documentation source, with `/`; null for the docs index that the build generates when no file is one.
 * @property {string} title
 */

/**
 * A file of a press kit that people download. A picture is re-encoded at the
 * size of the original, so its metadata follows the policy; an SVG logo is
 * published as it is, and is checked for anything that could run script.
 *
 * @typedef {object} ManifestDownload
 * @property {'logos' | 'screenshots'} field The list of `pressKit` in `project.yaml` that names it.
 * @property {string} source Path of the original, relative to the configuration file.
 * @property {string} sha256 Hash of the original.
 * @property {string} url Site-relative address of the published file.
 * @property {string} file Path of the published file, relative to the site's output directory.
 * @property {string} fileName The descriptive file name that the `download` attribute suggests.
 * @property {string} type Media type of the published file.
 * @property {number | null} width Width in pixels of the published file (the upright original's, never reduced); null for an SVG that declares none.
 * @property {number | null} height Height in pixels, likewise.
 * @property {number} frames Number of frames of the published file; 1 for a still picture and for an SVG.
 * @property {number} durationMs How long the frames of an animation are shown together, in milliseconds; 0 for a still picture.
 * @property {number} bytes Size of the published file.
 * @property {ManifestImagePolicy | null} policy The metadata policy the file was published under; null for an SVG, which is published as it is.
 * @property {import('./images/metadata.js').PublishedPosition | null} gps The position the file carries, never more precise than the policy allows.
 * @property {import('./images/metadata.js').CameraFields | null} camera The camera fields the file carries.
 */

/**
 * A file of a project or of a collection item that is published as it is.
 *
 * @typedef {object} ManifestProjectFile
 * @property {string} field The field that names it: of `project.yaml`, or a `file` field of a collection item.
 * @property {string} source Path of the original, relative to the configuration file.
 * @property {string} url Site-relative address of the published file.
 * @property {string} file Path of the published file, relative to the site's output directory.
 */

/**
 * One redirect listed in the manifest.
 *
 * @typedef {object} ManifestRedirect
 * @property {string} from Site-relative URL of the old address, ending in a slash.
 * @property {string} to Site-relative URL of the live page, ending in a slash.
 * @property {number} status
 */

/**
 * The outcome of building one site.
 *
 * @typedef {object} SiteResult
 * @property {string} id
 * @property {string} outDir Absolute path of the site's output directory.
 * @property {Manifest} manifest
 * @property {string[]} warnings
 * @property {{ generated: number, reused: number }} cards Title cards drawn by this build, and cards found in the cache.
 * @property {{ generated: number, reused: number }} images Images processed by this build, and images found in the cache.
 * @property {import('./report.js').ExactLocation[]} exactLocations The posts (and other pages) whose published images, videos or GPX tracks carry exact positions, by file.
 * @property {import('./report.js').LargeAnimation[]} largeAnimations Each use of an animation larger than `images.animationToVideoBytes`: converted to video or not, and why not.
 * @property {{ pages: number }} search Pages put in the full-text search index.
 */

/** @typedef {import('./core/feed-links.js').FeedLink} FeedLink */

/**
 * A post as rendered from Markdown.
 *
 * @typedef {import('./markdown/render.js').RenderResult} RenderedPost
 */

/**
 * @param {import('./config.js').CofferConfig} config
 * @param {SiteConfig} loaded
 * @param {BuildOptions} options
 * @param {string} outRoot
 * @param {string} version
 * @param {Report} report Receives the errors found in the sources.
 * @returns {Promise<SiteResult>}
 */
async function buildSite(config, loaded, options, outRoot, version, report) {
  // What the build adds to the settings, such as `iconUrl`, is not written to the configuration, which is built again.
  const site = { ...loaded };
  const outDir = join(outRoot, site.id);
  const drafts = options.drafts === true;
  // Internal: only `coffer dev --edit` marks the blocks of a post with their source lines.
  const sourceLines = options.sourceLines === true;

  /** @type {Date} */
  let now;
  if (options.now) {
    now = options.now;
  } else {
    try {
      now = resolveNow({ flag: options.nowFlag, env: options.env, timezone: site.timezone });
    } catch (error) {
      throw new BuildError(error instanceof Error ? error.message : String(error));
    }
  }

  // The projects of a disabled plugin are not in `site`, and it has no instance of another one.
  const disabled = (/** @type {string} */ name) => site.disable?.includes(name) === true;
  /** Whether an instance claimed "/"; known after `discover`. */
  let rootPublished = false;

  /** @type {string[]} */
  const warnings = [...(site.configWarnings ?? [])];
  const sitePath = `sites[${config.sites.indexOf(loaded)}]`;
  // The warning comes first among those of the build, and is known after `discover`.
  const rootWarningAt = warnings.length;
  // The plugins that have an instance on this site; a disabled one has none.
  const plugins = config.plugins ?? [];
  const running = new Set((site.instances ?? []).map((instance) => instance.plugin));
  // Of every loaded plugin, so that a missing folder or a UI string of two plugins fails on each site.
  const folders = pluginFolders(plugins, config.pluginDirs);
  const runningFolders = folders.filter((folder) => running.has(folder.name));
  /** @type {ReturnType<typeof createHost>} */
  let host;
  const templates = createTemplates({
    pluginFolders: runningFolders,
    pluginStrings: loadPluginStrings(folders),
    // Templates render once the host is made.
    slot: (name, data) => host.slot(name, data),
    lang: site.lang,
    theme: site.theme,
    baseUrl: site.baseUrl,
    timezone: site.timezone,
    // The snippet is for the published site only; a preview build (`coffer dev`,
    // `--drafts`) must not count the author's own visits.
    analytics: drafts ? null : site.analytics,
    onMissing: (message) => warnings.push(message),
  });

  const navigation = createNav();
  // What `ctx.site` holds: the core settings, without what belongs to the features.
  const notSettings = new Set([...plugins.flatMap((plugin) => plugin.keys), 'disable', 'instances', 'configWarnings']);
  const settings = Object.fromEntries(Object.entries(site).filter(([key]) => !notSettings.has(key)));
  /** @param {'nav' | 'core.feeds'} slot */
  const listOf = (slot) =>
    fillList({ plugins, instances: site.instances ?? [], slot, t: (key, values) => templates.translator.t(key, values), site: settings });
  for (const { entry: { rank, ...entry } } of listOf('nav')) navigation.add(rank, entry);
  /** The entries of the navigation; known after `discover`, which decides the entry of the front page. @type {ReturnType<typeof navigation.entries>} */
  let nav = [];

  const t = (/** @type {string} */ key, /** @type {Record<string, unknown>} */ params = {}) =>
    templates.translator.t(key, params);
  const {
    carouselLabels,
    videoLabels,
    pageAssetsFor,
    withVideos,
    onPage,
    metaFor,
  } = createPageHelpers({ site, templates });
  const { reportVideoWarnings, reportTypographyWarnings } = createFindings({ siteId: site.id, warnings, report });
  const feedLinks = createFeedLinks();
  // By the instance whose pages advertise the feed first.
  // By plugin too: a collection may have the id of a blog.
  for (const { instance, entry } of listOf('core.feeds')) feedLinks.add(`${instance.plugin}/${instance.id}`, entry);
  /** The feeds of a page that belongs to no instance. @param {FeedLink[]} [specific] */
  const feedLinksFor = (specific) => feedLinks.linksFor(null, specific);
  const urls = createUrlClaims({ warn: (message) => warnings.push(message) });
  const sitePages = createSitePages({ site, outDir, templates, urls, version, now, warn: (message) => warnings.push(message) });

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  copyAssets(site, outDir);
  copyPluginAssets(runningFolders, outDir);
  if (site.defaultImage.startsWith('/') && !existsSync(join(outDir, ...site.defaultImage.split('/').filter(Boolean)))) {
    warnings.push(
      `defaultImage: "${site.defaultImage}" is not in the output; put the file in the "assets" folder of the theme`,
    );
  }

  // Pages that have no picture of their own are shown in link previews with a
  // card that carries the site title and the page title.
  const cacheRoot = resolve(options.cacheDir ?? join(config.dir, '.cache'));
  const cards = createCardMaker({
    themeDir: site.theme,
    cacheDir: join(cacheRoot, CARDS_CACHE_DIR),
    siteTitle: site.title,
  });
  /** @param {string} title */
  const cardFor = (title) => cards.makeAndPublish(title, outDir);

  // Every image a page uses is resized once, kept in the cache by the hash of the
  // original and the options, and published as WebP variants plus a full-size
  // JPEG. The original itself never reaches the output.
  const images = createImagePipeline({
    cacheDir: join(cacheRoot, IMAGES_CACHE_DIR),
    widths: site.images.widths,
    viewerMaxEdge: site.images.viewerMaxEdge,
    webpQuality: site.images.webpQuality,
    jpegQuality: site.images.jpegQuality,
    maxAnimationPixels: site.images.maxAnimationPixels,
    maxFileBytes: site.maxMediaFileBytes,
    animationToVideoBytes: site.images.animationToVideoBytes,
    ...(options.ffmpeg && { ffmpeg: options.ffmpeg }),
  });
  const pageImages = createPageImages({ site, configDir: config.dir, outDir, images, report, warnings });

  /** @typedef {import('./core/text-media.js').PageImages} PageImages */

  /**
   * The previews of the remote videos of the site: a title and a thumbnail
   * from the host, fetched once per video address and kept in the cache. The
   * thumbnail is made by the image pipeline under the name `{provider}-preview`
   * with no position and no camera fields.
   */
  const videoPreviews = createVideoPreviews({
    cacheDir: join(cacheRoot, VIDEO_CACHE_DIR),
    fetch: options.videoFetch?.fetch,
    timeoutMs: options.videoFetch?.timeoutMs,
    userAgent: `coffer/${version}`,
    enabled: site.video.fetchPreviews,
    processImage: (file, match) =>
      images.process(file, { location: 'strip', camera: 'strip' }, { name: `${match.provider}-preview`, notConvertible: 'it is the preview of a remote video' }),
  });

  /** The media of every text of the site: the only source of its images, posters and videos. */
  const textMedia = createTextMedia({
    site,
    configDir: config.dir,
    outDir,
    report,
    warnings,
    images,
    publishImage: pageImages.publishImage,
    videoPreviews,
    untitledVideo: videoLabels.untitled,
    videoDownload: videoLabels.download,
    viewerOpen: templates.translator.t('viewer.open'),
    surfaces: createSurfaceRegistry(plugins),
    fail: (message) => {
      throw new BuildError(message);
    },
  });

  const manifest = createManifest({
    manifestVersion: MANIFEST_VERSION,
    generator: { name: 'coffer', version },
    site: { id: site.id, baseUrl: site.baseUrl, lang: site.lang, timezone: site.timezone },
    now: now.toISOString(),
    drafts,
  });
  const buildInfo = createBuildInfoCollector({ now });
  // Every post is read and rendered first, in the phases of the plugins that provide `posts`, so that links
  // between posts can be resolved before any page is written.
  const postPlugins = plugins.filter((plugin) => plugin.provides.includes('posts')).map((plugin) => plugin.name);
  // The plugins that provide the projects; the plugins that read them are prepared and written once these have made their data.
  const projectPlugins = plugins.filter((plugin) => plugin.provides.includes(PROJECTS_SERVICE)).map((plugin) => plugin.name);
  const afterFeatures = plugins
    .filter((plugin) => plugin.uses.some((use) => use.name === PROJECTS_SERVICE))
    .map((plugin) => plugin.name);
  const links = createSourceLinks({ rootDir: config.dir, contentDir: site.contentDir });

  const pluginMembers = createPluginMembers({
    site,
    configDir: config.dir,
    outDir,
    textMedia,
    images,
    pageImages,
    templates,
    helpers: { carouselLabels, videoLabels, pageAssetsFor, withVideos, onPage, metaFor },
    findings: { reportVideoWarnings, reportTypographyWarnings },
    warnings,
    report,
    urls,
    links,
    sitePages,
    manifest,
    buildInfo,
    nav: () => nav,
    feedLinks: (owner, specific) => feedLinks.linksFor(owner, specific),
    card: cardFor,
    // The checkouts of the documentation sources and the generated references are kept in the cache of the build.
    cache: { root: cacheRoot, docsFetch: options.docsFetch, reference: options.reference },
  });
  host = createHost(plugins, { disable: site.disable }, {
    path: sitePath,
    instances: site.instances ?? [],
    // The plugins of the posts and of the projects report what the build has always collected to its end.
    collecting: [...postPlugins, ...projectPlugins],
    context: {
      settings,
      paths: { configDir: config.dir, contentDir: site.contentDir, outDir, cacheDir: cacheRoot },
      mode: { drafts, now, dev: options.dev === true, edit: sourceLines, ...(options.env !== undefined && { env: options.env }) },
      report,
      t,
      watch: options.watch ?? (() => {}),
      members: (instance, plugin) => pluginMembers.membersOf(plugin, instance),
    },
  });
  await host.runPhase('discover');

  // The front page is whatever an instance claimed at "/".
  rootPublished = urls.isClaimed('/');
  templates.setRootPublished(rootPublished);
  if (rootPublished) navigation.add(NAV_RANK.home, { key: 'nav.home', url: '/' });
  else warnings.splice(rootWarningAt, 0, `${sitePath}: nothing is published at /`);
  nav = navigation.entries();

  // The order in which the link targets join is the order of the findings: the posts, then the plugins that neither
  // provide nor read projects, then the plugins that read them, then the projects.
  pluginMembers.enter('prepare');
  pluginMembers.addTargets(postPlugins);
  const preparing = host.beginPhase('prepare');

  // A page of the projects may lead to a page of any other plugin, such as an item of a collection, and is rendered in the
  // next step. So the other targets join now, except those of the plugins that read the projects, which join below.
  pluginMembers.addTargets(plugins.map((plugin) => plugin.name).filter((name) => !projectPlugins.includes(name) && !afterFeatures.includes(name)));

  // The projects read, render and publish what they have in the plugin.
  await preparing.run([...postPlugins, ...projectPlugins]);

  // The plugins that read the projects and the person, such as the home page, are prepared here, in the order of the build.
  pluginMembers.addTargets(afterFeatures);
  await preparing.run(afterFeatures);

  pluginMembers.addTargets();
  await preparing.run();
  preparing.end(() => {
    pluginMembers.registerTexts();
    for (const issue of links.check()) report.addError({ site: site.id, ...issue });
  });
  // A post that names a project no project has fails the build, whichever plugin provides the projects, or none. This is reported
  // before the icon and logo checks and before any page is written, so that no later error hides it. The field is never dropped silently.
  {
    const registered = new Set(host.services(PROJECTS_SERVICE).flatMap((service) => service.slugs()));
    for (const posts of host.services('posts')) {
      for (const view of posts.all()) {
        for (const slug of projectsNamedBy(view.extra)) {
          if (registered.has(slug)) continue;
          report.addError({ site: site.id, file: posix(relative(config.dir, view.file)), message: unknownProjectMessage(slug, registered) });
        }
      }
    }
  }
  pluginMembers.enter('pages');
  const paging = host.beginPhase('pages');

  // The pictures of the site settings `icon` and `logo` are checked once the
  // theme assets are in the output and before any feed is written.
  if (site.icon !== null) site.iconUrl = checkSitePicture(site, outDir, 'icon', site.icon, true);
  if (site.logo !== null) site.logoUrl = checkSitePicture(site, outDir, 'logo', site.logo, false);
  // The files for the root of the site are read now, so that a wrong setting fails early, and written once every page is.
  /** @type {{ setting: 'favicon' | 'appleTouchIcon', source: string, file: string, bytes: Buffer }[]} */
  const rootIcons = [];
  for (const setting of /** @type {const} */ (['favicon', 'appleTouchIcon'])) {
    const source = site[setting];
    if (source !== null) rootIcons.push({ setting, source, file: ROOT_ICON_FILES[setting], bytes: checkRootIcon(site, outDir, setting, source) });
  }

  await paging.run(postPlugins);
  // The projects after the posts, whose feed entries the feeds of the projects list.
  await paging.run(projectPlugins);

  // The plugins that make the person, such as the CV, write their pages before the plugins that read it, such as the home page.
  await paging.run(plugins.filter((plugin) => plugin.provides.includes('person')).map((plugin) => plugin.name));
  await paging.run(afterFeatures);

  sitePages.writeNotFound({ nav, feedLinks: feedLinksFor(), metaFor });

  // After the pages of the features, so that a plugin cannot take the file of one unnoticed.
  await paging.run();
  paging.end(() => {
    for (const issue of pluginMembers.checkLateTexts()) report.addError({ site: site.id, ...issue });
  });

  // The full-text index covers the published posts and the guides; the search pages say so when it is empty.
  sitePages.writeDeferred();
  pluginMembers.checkTargets();
  const { pages } = sitePages;

  // Two pages written to the same file overwrite each other without a trace. A page that says what is reported for it,
  // such as the CV page and the pages of the projects, gives its own message, which names the file the author can change.
  {
    /** @type {Map<string, ManifestPage[]>} */
    const byFile = new Map();
    for (const entry of pages) byFile.set(entry.file, [...(byFile.get(entry.file) ?? []), entry]);
    for (const [file, entries] of byFile) {
      if (entries.length < 2) continue;
      for (const entry of entries) {
        // A page that says what is reported for it, such as the CV page and a page of a project, gives its own message.
        const described = urls.describedOf(entry.url);
        for (const found of [urls.claimOf(entry.url), described?.type === entry.type ? described : undefined]) {
          if (found?.inFile === undefined) continue;
          const others = entries.filter((other) => other !== entry).map((other) => `${other.type} ${other.url}`);
          report.addError({ site: site.id, file: found.source, message: found.inFile({ url: entry.url, file, others }) });
        }
      }
    }
  }

  const redirects = sitePages.writeRedirects();

  // The icons for the root of the site. Anything already there (a page, a
  // redirect, a file of a project) would be overwritten or hidden, so it is an error.
  for (const icon of rootIcons) {
    if (existsSync(join(outDir, icon.file))) {
      const url = `/${icon.file}`;
      const page = pages.find((entry) => entry.file === icon.file || entry.file.startsWith(`${icon.file}/`));
      const redirect = redirects.find((entry) => entry.from === url || entry.from.startsWith(`${url}/`));
      const what = page ? `the ${page.type} page ${page.url}` : redirect ? `the redirect from ${redirect.from}` : 'a file of the content';
      throw new BuildError(
        `site "${site.id}": ${icon.setting}: "${icon.source}" would be copied to ${url}, where ${what} is already; move or rename it, or remove the setting`,
      );
    }
    writeOutput(outDir, icon.file, icon.bytes);
    manifest.add('files', /** @type {ManifestRootFile} */ ({ setting: icon.setting, source: icon.source, url: `/${icon.file}`, file: icon.file }));
  }

  // The sitemap lists the canonical pages a visitor can reach. The 404 page, the
  // redirect stubs, the search pages and, in a preview build, posts that are not published yet
  // (and tag or series pages with nothing else on them) stay out.
  const sitemapEntries = sitePages.writeSitemap();

  // Links that start with "/" can only be checked now that every page is written.
  for (const issue of links.verifyOutput((path) => outputServes(outDir, path))) {
    report.addError({ site: site.id, ...issue });
  }

  // The full-text index covers the published posts and the guides, once the HTML is final.
  const search = await buildSearchIndex({
    outDir,
    lang: site.lang,
    pages: sitePages.searchPages(),
  });

  pluginMembers.enter('finish');
  await host.runPhase('finish');

  // Last, so that every way to publish a file is covered.
  const positions = await checkPublishedPositions({ outDir, policy: site.location.default, applied: (file) => images.wrote(file) || textMedia.wroteVideo(file) });
  for (const issue of positions) report.addError({ site: site.id, ...issue });

  // What the deployed site says about itself, for the scheduled job that decides whether to rebuild (see docs/scheduling.md). The posts waiting
  // for their date are judged against the same "now" that decided which posts this build published.
  manifest.set('buildInfo', buildInfo.write(outDir, { builtAt: (options.clock ?? (() => new Date()))(), engineVersion: version }));
  manifest.set('pages', pages);
  manifest.set('redirects', redirects.map(({ from, to, status }) => ({ from, to, status })));
  manifest.set('feeds', sitePages.feeds);
  manifest.set('sitemap', sitemapEntries.map((entry) => entry.url));
  manifest.set(
    'videos',
    textMedia.resolvedVideos().map(({ page, resolved }) => ({ page, ...manifestVideoOf(resolved) })),
  );
  manifest.set('videoFiles', textMedia.videoFiles());
  manifest.set('images', pageImages.manifestImages());
  const written = manifest.write(outDir);

  // Last, so that no file of the build is written after it.
  pluginMembers.checkFiles();

  return {
    id: site.id,
    outDir,
    manifest: written,
    warnings,
    cards: { ...cards.stats },
    images: { ...images.stats },
    exactLocations: pageImages.exactLocations(),
    largeAnimations: pageImages.largeAnimations(),
    search,
  };
}

/**
 * Builds the sites of a configuration. Each site is written to
 * `{out}/{siteId}`, replacing what an earlier build left there:
 *
 * - every published post at `{blogPrefix}/{slug}/index.html`;
 * - the blog index at `{blogPrefix}/index.html`, newest post first;
 * - the front page at `index.html`: the index of a blog with an empty prefix,
 *   else the page of the plugin that claims `/`;
 * - `404.html`, the page hosts show for an unknown address;
 * - for every blog, the tag tree at `{blogPrefix}/{tags}/index.html` and a page
 *   per tag at `{blogPrefix}/{tags}/{path}/index.html`, listing the posts with
 *   the tag or any tag below it, newest first;
 * - for every `aliases` entry of a published post, a redirect page at the old
 *   address and a rule in `_redirects`;
 * - for every series, a page at `{blogPrefix}/{series}/{slug}/` listing its
 *   parts in order, and on every part a navigation block (series name, "part
 *   n of m", previous and next) at the top and at the end;
 * - for the blog, every tag, every series and every project, a full-content Atom feed named
 *   `feed.xml` under the page's address, newest first (see `docs/feeds.md`);
 * - on every post about a project (by its tag or by `projects:`), a badge near the title and
 *   a project block at the end; on every project page the latest posts about it (see `docs/projects.md`);
 * - `sitemap.xml` (published canonical pages only) and `robots.txt` (see `docs/seo.md`),
 *   and `title`, description, canonical, Open Graph and Twitter card tags on every page;
 * - for every post, tag, series and blog index without a picture of its own, a 1200 by 630 title card in `cards/{hash}.png`, cached in `.cache/cards/`
 *   (see `docs/seo.md`); a post's `cover` is the preview image of a post that has one;
 * - for every blog, a search page at `{blogPrefix}/search/` and, in `pagefind/`, the full-text index of the published posts
 *   and guides (Pagefind, built for the site's language; see `docs/full-text-search.md`);
 * - the assets of the default theme, then of the site's theme, in `assets/`;
 * - `build-info.json`, the build time, the commits of the documentation sources and the time of the next scheduled post (see `docs/scheduling.md`);
 * - the build manifest `.coffer-manifest.json`.
 *
 * Before any page is written, every Markdown link and image of every post is resolved (see
 * `docs/links.md`): a broken link, a missing image or an unknown `project:` reference is an
 * error, and relative links to other posts become their canonical URLs. All errors are collected
 * and thrown together as a `ReportError`. The errors, warnings and notes of the build are also
 * written to `report.json` in `reportDir`, outside the output.
 *
 * Drafts and posts dated after `now` are left out unless `drafts` is set.
 *
 * @param {CofferConfig} config
 * @param {BuildOptions} [options]
 * @returns {Promise<SiteResult[]>}
 * @throws {BuildError} For an unknown site id, an invalid `--now`, an alias that collides with a live address or a post whose slug is the address of the tag pages.
 * @throws {Error} A `PostError` when posts are invalid.
 * @throws {Error} When the file of the front page is invalid; the message lists each problem.
 * @throws {Error} A `TagsError` or `SeriesError` when a blog's `tags.yaml` or `series.yaml` is invalid.
 * @throws {import('./markdown/render.js').MarkdownError} When a post's Markdown is invalid.
 * @throws {import('./report.js').ReportError} When the sources have broken links, missing images or unknown project references; it lists them all.
 */
export async function buildSites(config, options = {}) {
  const cwd = resolve(options.cwd ?? process.cwd());
  const outOption = options.out ?? DEFAULT_OUT_DIR;
  const outRoot = isAbsolute(outOption) ? outOption : resolve(cwd, outOption);

  let sites = config.sites;
  if (options.siteIds !== undefined) {
    const wanted = options.siteIds;
    for (const id of wanted) {
      if (!config.sites.some((site) => site.id === id)) {
        throw new BuildError(
          `unknown site "${id}" (configured: ${config.sites.map((site) => site.id).join(', ')})`,
        );
      }
    }
    sites = config.sites.filter((site) => wanted.includes(site.id));
  }

  const version = readVersion();

  const report = new Report();
  const reportFile = join(resolve(options.reportDir ?? join(config.dir, REPORT_DIR_NAME)), REPORT_FILE_NAME);

  /** @type {SiteResult[]} */
  const results = [];
  /** @type {unknown} */
  let failure;
  try {
    for (const site of sites) {
      const result = await buildSite(config, site, options, outRoot, version, report);
      for (const message of result.warnings) report.addWarning({ site: result.id, message });
      for (const entry of result.exactLocations) report.addExactLocation(entry);
      for (const entry of result.largeAnimations) report.addLargeAnimation(entry);
      report.addInfo({
        site: result.id,
        message: `${result.manifest.posts.length} post(s), ${result.manifest.pages.length} page(s) built`,
      });
      results.push(result);
    }
    report.throwIfFailed();
  } catch (error) {
    failure = error;
    if (!(error instanceof ReportError)) {
      const lines =
        error instanceof Error && 'errors' in error && Array.isArray(error.errors)
          ? error.errors.map(String)
          : [error instanceof Error ? error.message : String(error)];
      for (const message of lines) report.addError(message);
    }
  }
  if (options.onReport === undefined) writeReport(report, reportFile);
  else options.onReport(report.toJSON());
  if (failure !== undefined) throw failure;
  return results;
}
