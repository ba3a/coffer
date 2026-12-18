import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkDirective from 'remark-directive';
import remarkRehype from 'remark-rehype';
import rehypeSlug from 'rehype-slug';
import rehypeStringify from 'rehype-stringify';
import { toHtml } from 'hast-util-to-html';
import { toString } from 'hast-util-to-string';
import { visit, SKIP } from 'unist-util-visit';
import { bundledLanguages, createHighlighter } from 'shiki';
import { rehypeTypography } from '../typography/rehype.js';
import { remarkEscapes, remarkVerbatim, rehypeRestoreEscapes, VERBATIM_DIRECTIVE } from '../typography/escapes.js';
import { CarouselSyntaxError, remarkCarousels } from './directives/carousel.js';
import { MapSyntaxError, remarkMaps } from './directives/map.js';
import { ReadmeSyntaxError, remarkReadmes } from './directives/readme.js';
import { CHAPTER_TITLES, DEFAULT_VIDEO_OPTIONS, VideoSyntaxError, remarkVideos } from './directives/video.js';
import { dropComments } from './comments.js';

export { removeHtmlComments } from './comments.js';

/** Number of h2/h3 headings from which a post gets a table of contents. */
export const DEFAULT_TOC_MIN_HEADINGS = 4;

/** Reading speed used to turn a word count into minutes. */
export const DEFAULT_WORDS_PER_MINUTE = 200;

/** Shiki themes used for code, one per colour scheme. */
export const DEFAULT_CODE_THEMES = Object.freeze({
  light: 'github-light',
  dark: 'github-dark',
});

/**
 * @typedef {object} RenderOptions
 * @property {string} [file] Path of the Markdown file, used in error messages.
 * @property {number} [startLine] 1-based line of the file on which the text starts (default 1); keeps reported lines right when front matter was cut off.
 * @property {number} [tocMinHeadings] Minimum number of h2/h3 headings for a table of contents (default 4).
 * @property {number} [wordsPerMinute] Reading speed (default 200).
 * @property {{ light: string, dark: string }} [codeThemes] Shiki theme names for the light and the dark scheme.
 * @property {ImageOptions} [images] Turns images into responsive figures; without it an image stays a plain `<img>`.
 * @property {Partial<CarouselLabels>} [carousel] The words the carousels need, in the language of the site (English when left out).
 * @property {boolean} [readme] Whether the text may hold `::readme` directives (default false: one is then an error). Only the page of a project with a docs source can show a section of the project's README.
 * @property {number} [headingShift] Whole number added to the level of every heading the Markdown makes, the result kept between h1 and h6 (default 0). A post shown inside a list page uses 1, so its h2 becomes h3 below the h2 that carries its title. Headings written as raw HTML are left as they are.
 * @property {Partial<import('./directives/video.js').VideoOptions>} [video] The rules that recognise remote videos, how they load, and where the local videos of the text are published (default: `DEFAULT_VIDEO_RULES`, `click`, and no local video exists).
 * @property {string} [idPrefix] Text put in front of every `id` of the output, so that several texts on one page have none in common (default: none; it must not contain whitespace). It applies to the ids of headings, of footnotes and of elements and anchors written as raw HTML, to the `aria-describedby`, `aria-labelledby` and `aria-controls` that point at them, and to every link of the text whose target is `#id` of such an id (links to other pages and to ids the text does not have stay as written). `toc`, `ids` and `links` in the result keep the values without the prefix, since they describe the text, not the page.
 * @property {Pick<import('../typography/settings.js').TypographySettings, 'enabled' | 'locale' | 'dashStyle'> & Partial<Pick<import('../typography/settings.js').TypographySettings, 'headings' | 'keep' | 'hanging' | 'initials' | 'widows'>> & { plain?: boolean }} [typography] The resolved typography settings; `widows` and `hanging` (off when left out) join the last two words and wrap a hanging mark in `<span class="hang">`, and `plain` emits neither and uses normal spaces only. Given, the text is typeset by the rules of `locale` (unless `enabled` is false), backslash escapes and `:verbatim` are honoured, and unpaired quotes come back in `typographyWarnings`. Left out, the output is not typeset at all.
 * @property {boolean} [initial] The text may open with an initial, as a post body does; `typography.initials` then wraps its first letter.
 * @property {boolean} [sourceLines] Internal, set only by `coffer dev --edit`: every top-level block gets `data-source-line`, the 1-based line of the file on which it starts (default false: the output has no such attribute).
 * @property {string} [videoIdPrefix] Text put between `idPrefix` and `video-` in the id of each video, and in everything that points at it, so that the videos of several texts on one page have different ids while the other ids of the texts stay as they are (default: none; it must not contain whitespace). `ids` keeps the ids of the videos without it.
 */

/**
 * The words of a carousel. The label names the region for screen readers; the
 * other two name the buttons that the carousel script adds. The position
 * indicator ("2 / 7") needs no words.
 *
 * @typedef {object} CarouselLabels
 * @property {string} label Name of a carousel that was given none.
 * @property {string} previous Name of the button that shows the previous slide.
 * @property {string} next Name of the button that shows the next slide.
 */

/** The words of a carousel when the site gives none. */
export const DEFAULT_CAROUSEL_LABELS = Object.freeze({
  label: 'Image carousel',
  previous: 'Previous image',
  next: 'Next image',
});

/**
 * A picture ready to be shown: what the renderer needs to write `<picture>`.
 *
 * @typedef {object} ResponsiveImage
 * @property {string} src Address of the variant used where no `srcset` is understood.
 * @property {number} width Width of that variant in pixels.
 * @property {number} height Height of that variant in pixels.
 * @property {{ url: string, width: number }[]} srcset The variants to choose from, narrowest first.
 * @property {string} [type] Media type of the variants (default `image/webp`).
 * @property {string} [still] For an animation, the address of the still WebP of its first frame, which visitors who ask for reduced motion see; left out for a still image.
 * @property {ViewerFile} [viewer] The full-size file for the viewer. When given, the picture is a link to it, and the image joins the list of images of the text; without it the picture is not linked.
 * @property {{ latitude: number, longitude: number, precision: 'exact' | 'coarse' } | null} [location] The position the full-size file publishes, which the viewer offers on a map; null or left out for none.
 * @property {AnimationVideo} [video] For an animation converted to video: the video, shown in place of the picture. `still` is then its poster and is required; `srcset` and `type` are not used. With a `viewer` (the video file), the video is also a slide of the viewer, opened from a link below it. Only for a request that is `convertible`.
 */

/**
 * The video of an animation converted to video (specs/media-parity.md, section 4.7).
 *
 * @typedef {object} AnimationVideo
 * @property {string} src Address of the video file.
 * @property {string} [type] Media type of the file (default `video/webm`).
 * @property {boolean} loop Whether the animation plays for ever; one that plays once does not loop.
 */

/**
 * The full-size file of an image, which the viewer shows and which a click opens when scripts are off.
 *
 * @typedef {object} ViewerFile
 * @property {string} src Address of the file.
 * @property {number} width Width in pixels.
 * @property {number} height Height in pixels.
 */

/**
 * An image as written in the text.
 *
 * @typedef {object} ImageRequest
 * @property {string} src The address exactly as written (percent escapes are not decoded).
 * @property {string} alt Alternative text; empty when none was given.
 * @property {string} title The title of the image, which is shown as its caption; empty when none was given.
 * @property {number} line 1-based line of the file.
 * @property {number} column 1-based column of the image on that line.
 * @property {boolean} convertible Whether the image may be shown as a video. False for an image inside a link: a video with controls cannot sit in a link.
 */

/**
 * @typedef {object} ImageOptions
 * @property {(request: ImageRequest) => Promise<ResponsiveImage | null>} resolve Finds the responsive variants of an image, or null to leave the image as it is (a remote image, a missing file). Called once per image, all at the same time.
 * @property {string} sizes The `sizes` attribute of the pictures.
 * @property {string} [carouselSizes] The `sizes` attribute of the pictures in carousels, where a slide is as wide as the carousel (default: `sizes`).
 * @property {boolean} [leadingImage] Whether the page shows an image of its own before the text (a project's logo or key art); that one is the eager image of the page, so every image of the text is lazy.
 * @property {string} [videoDownload] The text of the link to the file inside the video of an animation, for browsers that cannot play it (default `Download the video`).
 * @property {string} [viewerOpen] The text of the link below the video of an animation that opens it in the viewer (default `Open in the viewer`).
 */

/** The text of the link inside the video of an animation when the site gives none. */
export const DEFAULT_VIDEO_DOWNLOAD = 'Download the video';

/** The text of the link that opens the video of an animation in the viewer when the site gives none. */
export const DEFAULT_VIEWER_OPEN = 'Open in the viewer';

/**
 * One entry of the table of contents.
 *
 * @typedef {object} TocEntry
 * @property {string} id The `id` of the heading, usable as `#id`.
 * @property {string} text Plain text of the heading.
 * @property {2 | 3} depth Heading level.
 */

/**
 * A link or an image found in the text, kept for later link checks.
 *
 * @typedef {object} FoundLink
 * @property {string} url The `href` or `src` exactly as written.
 * @property {'link' | 'image'} kind
 * @property {number} line 1-based line of the file.
 * @property {number} column 1-based column of the link on that line.
 */

/**
 * An image of the text, as the viewer needs to know it.
 *
 * @typedef {object} TextImage
 * @property {string} src The address exactly as written.
 * @property {string} alt Alternative text; empty when none was given.
 * @property {string} caption The caption (the title of the image); empty when none was given.
 * @property {boolean} carousel Whether the image is a slide of a carousel.
 */

/**
 * An image as the viewer shows it: the full-size file with its caption and,
 * when it is published, its position. The list of these, in document order,
 * is what a page gives the viewer script.
 *
 * @typedef {object} ViewerImage
 * @property {'video'} [type] `video` for the video of an animation, which the viewer plays; left out for a picture.
 * @property {string} src Address of the full-size file, or of the video.
 * @property {number} width
 * @property {number} height
 * @property {string} [poster] For a video: the still of its first frame.
 * @property {boolean} [loop] For a video: whether it plays for ever.
 * @property {string} alt Alternative text; empty when none was given.
 * @property {string} caption The caption (the title of the image); empty when none was given.
 * @property {number} [latitude] Published latitude, left out when the image publishes no position.
 * @property {number} [longitude] Published longitude, left out when the image publishes no position.
 * @property {'exact' | 'coarse'} [precision] Whether the position is exact or rounded to about a kilometre.
 */

/**
 * @typedef {object} RenderResult
 * @property {string} html Rendered body.
 * @property {TocEntry[]} toc Table of contents; empty when the text has fewer headings than the threshold.
 * @property {number} words Number of words in the text, code blocks excluded.
 * @property {number} readingMinutes Estimated reading time in whole minutes, at least 1.
 * @property {{ src: string, alt: string } | null} firstImage The first Markdown image, or null.
 * @property {TextImage[]} images Every Markdown image of the text, carousel slides included, in document order.
 * @property {number} carousels Number of carousels in the text; a page with any needs the carousel script.
 * @property {number} animationVideos Number of images of the text shown as the video of an animation; a page with any needs the video script, which starts them.
 * @property {ViewerImage[]} viewerImages The images the viewer opens, in document order: every image that has a full-size file and is not already a link to something else. Each picture is wrapped in a link with `data-viewer` set to its index in this list; the video of an animation is followed by such a link. Empty without an image resolver.
 * @property {string[]} viewerSources The address of each image of `viewerImages` as written in the text, in the same order.
 * @property {import('./directives/map.js').MapDirective[]} maps The `::map` directives of the text, in document order. Each one is an empty `<div data-coffer-map="n"></div>` in `html`, n being its `index`, for the caller to fill in.
 * @property {import('./directives/readme.js').ReadmeDirective[]} readmes The `::readme` directives of the text, in document order. Each one is an empty `<div data-coffer-readme="n"></div>` in `html`, n being its `index`, for the caller to fill in.
 * @property {import('../video/types.js').VideoDirective[]} videos The videos of the text, in document order. Each one is an empty `<div data-coffer-video="n"></div>` in `html`, n being its `index`, for the caller to fill in.
 * @property {import('../video/types.js').VideoWarning[]} videoWarnings Features the providers of the videos lack that the text asks for; the text renders without them.
 * @property {FoundLink[]} links Every Markdown link and image written in the text (links the renderer makes up, such as footnote back references and seek links, are left out).
 * @property {import('../typography/rehype.js').HeadingChange[]} typographyHeadingChanges Headings whose case typography changed, with file, line, before and after; empty without the `typography` option. Heading ids are made from the source text and do not change; `toc` holds the typeset text.
 * @property {import('../typography/rehype.js').TypographyWarning[]} typographyWarnings Unpaired quotes that typography kept as typed, with file and line; empty without the `typography` option.
 * @property {string[]} ids Every `id` a link can point at: heading ids, ids of other elements and of videos and ids and names set by raw HTML, without duplicates.
 */

/**
 * What the collecting plugin learns from the tree.
 *
 * @typedef {object} Collected
 * @property {TocEntry[]} headings
 * @property {import('hast').Element[]} headingNodes The elements of `headings`, in the same order; typography changes their text later.
 * @property {string} text
 * @property {{ src: string, alt: string } | null} firstImage
 * @property {TextImage[]} images
 * @property {number} carousels
 * @property {FoundLink[]} links
 * @property {Set<string>} ids
 */

/**
 * A problem in a Markdown text, located in its file.
 */
export class MarkdownError extends Error {
  /**
   * @param {string} message Description of the problem, without the location.
   * @param {{ file?: string, line?: number, column?: number }} [where]
   */
  constructor(message, where = {}) {
    const place = [where.file, where.line, where.line === undefined ? undefined : where.column]
      .filter((part) => part !== undefined)
      .join(':');
    super(place ? `${place}: ${message}` : message);
    this.name = 'MarkdownError';
    this.file = where.file;
    this.line = where.line;
    this.column = where.column;
  }
}

/**
 * @param {unknown} value
 * @param {string} name
 * @param {number} fallback
 * @returns {number}
 */
function positiveInteger(value, name, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new TypeError(`${name} must be a positive integer`);
  }
  return value;
}

/**
 * Rehype plugin: typography, or nothing when no settings are given.
 *
 * @param {Partial<Parameters<typeof rehypeTypography>[0]>} options
 * @returns {(tree: import('hast').Root) => void}
 */
function typesetting({ settings, ...rest }) {
  return settings ? rehypeTypography({ settings, ...rest }) : () => {};
}

/** A plugin that does nothing, for the steps that are off. */
function noop() {}

const wordSegmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

/**
 * Counts words in a way that does not depend on the language: whatever the
 * Unicode word segmentation of the runtime calls a word, which covers Latin,
 * Cyrillic, Greek and so on, and segments Chinese and Japanese by dictionary.
 *
 * @param {string} text
 * @returns {number}
 */
function countWords(text) {
  let count = 0;
  for (const part of wordSegmenter.segment(text)) {
    if (part.isWordLike) count += 1;
  }
  return count;
}

/** @type {Map<string, Promise<import('shiki').HighlighterGeneric<any, any>>>} */
const highlighters = new Map();

/**
 * @param {{ light: string, dark: string }} themes
 */
function getHighlighter(themes) {
  const key = `${themes.light}\n${themes.dark}`;
  let highlighter = highlighters.get(key);
  if (!highlighter) {
    highlighter = createHighlighter({ themes: [themes.light, themes.dark], langs: [] });
    highlighters.set(key, highlighter);
  }
  return highlighter;
}

/**
 * Remark plugin: a text directive is only a directive when its name starts
 * with a letter and it does not directly follow a letter or a digit. Anything
 * else, such as the time 10:30 or "note:this", is a colon in running text and
 * is turned back into the text it was parsed from.
 *
 * @param {{ source: string }} options
 * @returns {(tree: import('mdast').Root) => void}
 */
function restoreColons({ source }) {
  return (tree) => {
    visit(tree, 'textDirective', (node, index, parent) => {
      const { start, end } = node.position ?? {};
      if (!parent || index === undefined) return;
      if (start?.offset === undefined || end?.offset === undefined) return;
      const before = source.slice(0, start.offset).at(-1) ?? '';
      if (/^\p{L}/u.test(node.name) && !/^[\p{L}\p{N}]$/u.test(before)) return;
      parent.children[index] = { type: 'text', value: source.slice(start.offset, end.offset) };
    });
  };
}

/**
 * Remark plugin: the `:::carousel` directive, with its mistakes reported as
 * errors that name the file and the line.
 *
 * @param {{ file?: string, lineOffset: number, labels: CarouselLabels }} options
 * @returns {(tree: import('mdast').Root) => void}
 */
function carousels({ file, lineOffset, labels }) {
  const transform = remarkCarousels({ labels });
  return (tree) => {
    try {
      transform(tree);
    } catch (error) {
      if (!(error instanceof CarouselSyntaxError)) throw error;
      throw new MarkdownError(error.message, {
        file,
        line: error.line === undefined ? undefined : error.line + lineOffset,
        column: error.column,
      });
    }
  };
}

/**
 * Remark plugin: the `::map` leaf directive, with its mistakes reported as
 * errors that name the file and the line.
 *
 * @param {{ file?: string, lineOffset: number, onFound: (maps: import('./directives/map.js').MapDirective[]) => void }} options
 * @returns {(tree: import('mdast').Root) => void}
 */
function maps({ file, lineOffset, onFound }) {
  const transform = remarkMaps({
    onFound: (found) => onFound(found.map((entry) => ({ ...entry, line: entry.line === undefined ? undefined : entry.line + lineOffset }))),
  });
  return (tree) => {
    try {
      transform(tree);
    } catch (error) {
      if (!(error instanceof MapSyntaxError)) throw error;
      throw new MarkdownError(error.message, {
        file,
        line: error.line === undefined ? undefined : error.line + lineOffset,
        column: error.column,
      });
    }
  };
}

/**
 * Remark plugin: the `::readme` leaf directive, with its mistakes reported as
 * errors that name the file and the line.
 *
 * @param {{ file?: string, lineOffset: number, enabled: boolean, onFound: (readmes: import('./directives/readme.js').ReadmeDirective[]) => void }} options
 * @returns {(tree: import('mdast').Root) => void}
 */
function readmes({ file, lineOffset, enabled, onFound }) {
  const transform = remarkReadmes({
    enabled,
    onFound: (found) => onFound(found.map((entry) => ({ ...entry, line: entry.line === undefined ? undefined : entry.line + lineOffset }))),
  });
  return (tree) => {
    try {
      transform(tree);
    } catch (error) {
      if (!(error instanceof ReadmeSyntaxError)) throw error;
      throw new MarkdownError(error.message, {
        file,
        line: error.line === undefined ? undefined : error.line + lineOffset,
        column: error.column,
      });
    }
  };
}

/**
 * Remark plugin: the `::video` and `:::video` directives, video addresses
 * alone in a paragraph and `:t` seek links, with their mistakes reported as
 * errors that name the file and the line.
 *
 * @param {{ source: string, file?: string, lineOffset: number, video: import('./directives/video.js').VideoOptions, idPrefix: string, onFound: (videos: import('../video/types.js').VideoDirective[], warnings: import('../video/types.js').VideoWarning[]) => void }} options
 * @returns {(tree: import('mdast').Root) => void}
 */
function videos({ source, file, lineOffset, video, idPrefix, onFound }) {
  const transform = remarkVideos({
    source,
    video,
    idPrefix,
    onFound: (found, warnings) =>
      onFound(
        found.map((entry) => ({ ...entry, line: entry.line + lineOffset })),
        warnings.map((entry) => ({ ...entry, line: entry.line + lineOffset })),
      ),
  });
  return (tree) => {
    try {
      transform(tree);
    } catch (error) {
      if (!(error instanceof VideoSyntaxError)) throw error;
      throw new MarkdownError(error.message, {
        file,
        line: error.line === undefined ? undefined : error.line + lineOffset,
        column: error.column,
      });
    }
  };
}

/**
 * Remark plugin: apart from the ones that are defined (see `carousels`, `maps`,
 * `readmes`, and `videos` for `video` and `t`), directives are reserved syntax,
 * so each one is an error that names the file and the line. The defined ones
 * are gone from the tree by now, except where a directive that is not defined
 * holds them.
 *
 * @param {{ file?: string, lineOffset: number, allowed?: ReadonlySet<string> }} options `allowed` names directives that another plugin defines and that must pass (none by default).
 * @returns {(tree: import('mdast').Root) => void}
 */
export function rejectDirectives({ file, lineOffset, allowed }) {
  return (tree) => {
    visit(tree, (node) => {
      if (
        node.type !== 'textDirective' &&
        node.type !== 'leafDirective' &&
        node.type !== 'containerDirective'
      ) {
        return;
      }
      const directive = /** @type {{ name: string }} */ (/** @type {unknown} */ (node));
      if (allowed?.has(directive.name)) return;
      const start = node.position?.start;
      throw new MarkdownError(
        `unknown directive "${directive.name}" (a colon followed by a letter starts a directive; write \\: for a plain colon)`,
        {
          file,
          line: start ? start.line + lineOffset : undefined,
          column: start?.column,
        },
      );
    });
  };
}

/**
 * Rehype plugin: marks each top-level element with `data-source-line`, the
 * line of the file on which it starts. Used by the editor only. The
 * placeholder of a video keeps the mark for the figure that replaces it.
 *
 * @param {{ lineOffset: number }} options
 * @returns {(tree: import('hast').Root) => void}
 */
function markSourceLines({ lineOffset }) {
  return (tree) => {
    for (const node of tree.children) {
      if (node.type !== 'element' || !node.position) continue;
      // The placeholders of maps and README sections are matched as written.
      if (node.properties.dataCofferMap !== undefined || node.properties.dataCofferReadme !== undefined) continue;
      node.properties.dataSourceLine = String(node.position.start.line + lineOffset);
    }
  };
}

/**
 * @param {import('hast').Element} node
 * @returns {boolean} Whether the element is the region of a carousel.
 */
function isCarousel(node) {
  return node.tagName === 'section' && node.properties.dataCarousel !== undefined;
}

/**
 * Rehype plugin: collects everything the result reports besides the HTML.
 * It runs before code highlighting, on the plain tree.
 *
 * @param {{ lineOffset: number, onResult: (found: Collected) => void }} options
 * @returns {(tree: import('hast').Root) => void}
 */
function collect({ lineOffset, onResult }) {
  return (tree) => {
    /** @type {Collected} */
    const found = { headings: [], headingNodes: [], text: '', firstImage: null, images: [], carousels: 0, links: [], ids: new Set() };
    /** @type {string[]} */
    const textParts = [];
    /** @type {WeakSet<object>} */
    const slideImages = new WeakSet();

    visit(tree, (node) => {
      if (node.type === 'text') {
        textParts.push(node.value);
        return;
      }
      if (/** @type {string} */ (node.type) === 'raw') {
        // Raw HTML is not parsed; the anchors it declares are found by their attributes.
        const html = String(/** @type {{ value?: unknown }} */ (node).value ?? '');
        for (const match of html.matchAll(/\s(?:id|name)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi)) {
          const id = match[1] ?? match[2] ?? match[3];
          if (id) found.ids.add(id);
        }
        return;
      }
      if (node.type !== 'element') return;
      if (typeof node.properties.id === 'string' && node.properties.id !== '') {
        found.ids.add(node.properties.id);
      }
      if (node.tagName === 'pre' || node.tagName === 'script' || node.tagName === 'style') {
        return SKIP;
      }
      const line = (node.position?.start.line ?? 1) + lineOffset;
      const column = node.position?.start.column ?? 1;

      if (isCarousel(node)) {
        found.carousels += 1;
        visit(node, 'element', (inner) => {
          if (inner.tagName === 'img') slideImages.add(inner);
        });
      }
      if (node.tagName === 'h2' || node.tagName === 'h3') {
        const id = node.properties.id;
        if (typeof id === 'string') {
          found.headingNodes.push(node);
          found.headings.push({
            id,
            text: toString(node).trim(),
            depth: node.tagName === 'h2' ? 2 : 3,
          });
        }
      } else if (node.tagName === 'a' && typeof node.properties.href === 'string') {
        if (node.position) found.links.push({ url: node.properties.href, kind: 'link', line, column });
      } else if (node.tagName === 'img' && typeof node.properties.src === 'string') {
        const alt = typeof node.properties.alt === 'string' ? node.properties.alt : '';
        if (node.position) found.links.push({ url: node.properties.src, kind: 'image', line, column });
        found.firstImage ??= { src: node.properties.src, alt };
        found.images.push({
          src: node.properties.src,
          alt,
          caption: plainCaption(node.properties.title),
          carousel: slideImages.has(node),
        });
      }
      // Words of adjacent blocks must not run together.
      if (!INLINE_TAGS.has(node.tagName)) textParts.push(' ');
    });

    found.text = textParts.join('');
    onResult(found);
  };
}

/**
 * @param {string} value
 * @returns {string}
 */
function decodeFragment(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * What goes in front of an id the text has to make its id on the page, or
 * null for an id the text does not have.
 *
 * @typedef {(id: string) => string | null} PrefixOf
 */

/**
 * Puts its prefix in front of each id of a space separated list that the text has.
 *
 * @param {string} value
 * @param {PrefixOf} prefixOf
 * @returns {string}
 */
function prefixReferences(value, prefixOf) {
  return value
    .split(/(\s+)/)
    .map((part) => (prefixOf(part) ?? '') + part)
    .join('');
}

/**
 * Rewrites the ids, anchor names and `#id` links that raw HTML declares inside
 * its tags. Text between the tags is not touched.
 *
 * @param {string} html
 * @param {string} prefix
 * @param {PrefixOf} prefixOf
 * @returns {string}
 */
function prefixRawHtml(html, prefix, prefixOf) {
  return html.replace(/<[a-zA-Z][^>]*>/g, (tag) => {
    const anchor = /^<a\s/i.test(tag);
    return tag.replace(
      /(\s)(id|name|href)(\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi,
      (match, space, name, equals, double, single, bare) => {
        const attribute = String(name).toLowerCase();
        const value = String(double ?? single ?? bare);
        const quote = double !== undefined ? '"' : single !== undefined ? "'" : '';
        let next;
        if (attribute === 'id' || (attribute === 'name' && anchor)) {
          next = value === '' ? value : prefix + value;
        } else if (attribute === 'href' && value.startsWith('#') && prefixOf(decodeFragment(value.slice(1))) !== null) {
          next = `#${prefixOf(decodeFragment(value.slice(1)))}${value.slice(1)}`;
        } else {
          return match;
        }
        return `${space}${name}${equals}${quote}${next}${quote}`;
      },
    );
  });
}

/**
 * Rehype plugin: shifts the level of the headings and puts a prefix in front
 * of the ids, together with everything that points at them. It runs after
 * `collect`, so the table of contents, the ids and the links of the result
 * describe the text as written.
 *
 * The ids of the videos also get `videoPrefix` after the prefix. Their
 * elements are made later with the whole id, so only what points at them
 * changes here.
 *
 * The titles of the chapters of the videos are HTML of their own, outside the
 * tree; they get the same treatment and their `html` is written again.
 *
 * @param {{ shift: number, prefix: string, videoPrefix: string, ids: () => Set<string>, videoIds: () => Set<string>, chapters: () => import('../video/types.js').VideoChapter[] }} options
 * @returns {(tree: import('hast').Root) => void}
 */
function shiftAndPrefix({ shift, prefix, videoPrefix, ids, videoIds, chapters }) {
  return (tree) => {
    if (shift === 0 && prefix === '' && videoPrefix === '') return;
    const known = ids();
    const videos = videoIds();
    /** @type {PrefixOf} */
    const prefixOf = (id) => (known.has(id) ? prefix + (videos.has(id) ? videoPrefix : '') : null);
    const rewrite = (/** @type {import('hast').Root} */ root) => {
      visit(root, (node) => {
        if (/** @type {string} */ (node.type) === 'raw') {
          const raw = /** @type {{ value: string }} */ (/** @type {unknown} */ (node));
          if (prefix !== '' || videoPrefix !== '') raw.value = prefixRawHtml(raw.value, prefix, prefixOf);
          return;
        }
        if (node.type !== 'element') return;
        if (shift !== 0) {
          const level = /^h([1-6])$/.exec(node.tagName);
          if (level) node.tagName = `h${Math.min(6, Math.max(1, Number(level[1]) + shift))}`;
        }
        if (prefix === '' && videoPrefix === '') return;
        const properties = node.properties;
        if (typeof properties.id === 'string' && properties.id !== '') properties.id = prefix + properties.id;
        const href = properties.href;
        if (node.tagName === 'a' && typeof href === 'string' && href.startsWith('#')) {
          const fragment = href.slice(1);
          const decoded = decodeFragment(fragment);
          const before = prefixOf(decoded);
          // A fragment in a link is percent-encoded when it holds more than ASCII.
          if (before !== null) properties.href = `#${decoded === fragment ? before : encodeURIComponent(before)}${fragment}`;
        }
        for (const name of ['ariaDescribedBy', 'ariaLabelledBy', 'ariaControls']) {
          const value = properties[name];
          if (typeof value === 'string') properties[name] = prefixReferences(value, prefixOf);
          else if (Array.isArray(value)) properties[name] = value.map((entry) => prefixReferences(String(entry), prefixOf));
        }
      });
    };
    rewrite(tree);
    for (const chapter of chapters()) {
      const title = CHAPTER_TITLES.get(chapter);
      if (!title) continue;
      const root = /** @type {import('hast').Root} */ ({ type: 'root', children: structuredClone(title) });
      rewrite(root);
      chapter.html = toHtml(root, { allowDangerousHtml: true });
    }
  };
}

/**
 * @param {string} tagName
 * @param {Record<string, string | number | undefined>} properties Properties with undefined values are left out.
 * @param {import('hast').ElementContent[]} [children]
 * @returns {import('hast').Element}
 */
function element(tagName, properties, children = []) {
  /** @type {Record<string, string | number>} */
  const kept = {};
  for (const [name, value] of Object.entries(properties)) {
    if (value !== undefined) kept[name] = value;
  }
  return { type: 'element', tagName, properties: kept, children };
}

const CAPTION_ELEMENTS = new Set(['em', 'strong', 'code', 'del']);

/**
 * The caption of an image (its title) as the nodes of its `<figcaption>`.
 * The caption is inline Markdown: emphasis, strong text, code and strikethrough
 * keep their markup. Anything else (a link, an image, raw HTML, a block such as
 * a list) is reduced to its text, so a caption never adds a link the build did
 * not check. A caption that is not a single paragraph stays plain text.
 *
 * @param {string} caption
 * @returns {import('hast').ElementContent[]}
 */
function captionNodes(caption) {
  const processor = unified().use(remarkParse).use(remarkGfm).use(remarkRehype, { allowDangerousHtml: true });
  const root = processor.runSync(processor.parse(caption));
  const only = root.children.length === 1 ? root.children[0] : undefined;
  if (!only || only.type !== 'element' || only.tagName !== 'p') return [{ type: 'text', value: caption }];
  /** @param {import('hast').ElementContent[]} nodes @returns {import('hast').ElementContent[]} */
  const keep = (nodes) => {
    /** @type {import('hast').ElementContent[]} */
    const kept = [];
    for (const node of nodes) {
      if (node.type === 'text') kept.push(node);
      // Raw HTML is shown as written, as before captions had markup.
      else if (/** @type {string} */ (node.type) === 'raw') kept.push({ type: 'text', value: /** @type {{ value: string }} */ (/** @type {unknown} */ (node)).value });
      else if (node.type !== 'element') continue;
      else if (CAPTION_ELEMENTS.has(node.tagName)) kept.push({ ...node, properties: {}, children: node.tagName === 'code' ? node.children : keep(node.children) });
      else if (node.tagName === 'br') kept.push({ type: 'text', value: ' ' });
      else if (toString(node) !== '') kept.push({ type: 'text', value: toString(node) });
    }
    return kept;
  };
  return keep(only.children);
}

/**
 * The caption of an image as plain text, without its inline Markdown (for the
 * viewer, the lists of images and the name of a link).
 *
 * @param {unknown} title The title of the image.
 * @returns {string}
 */
function plainCaption(title) {
  const caption = typeof title === 'string' ? title.trim() : '';
  if (caption === '') return '';
  return captionNodes(caption).map((node) => (node.type === 'text' ? node.value : toString(node))).join('').trim();
}

/**
 * Rehype plugin: turns every image into a `<picture>` with a `srcset`, and an
 * image that stands alone in a paragraph into a `<figure>`, with its title as
 * the `<figcaption>`. Every `<img>` gets `width` and `height` (so the page
 * does not jump while it loads), and every one but the first of the page gets
 * `loading="lazy"` and `decoding="async"`. The pictures of a carousel use the
 * sizes of carousels; its slides are images like the others, so the first
 * slide is eager only when it is the first image of the page.
 *
 * An image that has a full-size file (`viewer`) is wrapped in a link to that
 * file, which is what a click opens when scripts are off and what the viewer
 * script takes over otherwise. An image that is already inside a link keeps
 * that link. The wrapped images are listed in document order; the link of the
 * n-th has `data-viewer="n"`.
 *
 * An animation converted to video (`video`) becomes a silent `<video>` with
 * controls in place of the `<picture>`: its still is the poster, its alt text
 * (else its caption) its name, and a link to the file is inside it for
 * browsers that cannot play it. It loops only when the animation plays for
 * ever. It has no `autoplay`: the video script starts it, and only when the
 * visitor does not ask for reduced motion. It is not a link itself: when it
 * has a `viewer` file, a small link to that file with `data-viewer` follows
 * it, and the viewer lists it as a video slide. An image inside a link is
 * asked for as not convertible.
 *
 * @param {{ images: ImageOptions | null, lineOffset: number, onViewerImages: (list: ViewerImage[], sources: string[]) => void, onAnimationVideos: (count: number) => void }} options
 * @returns {(tree: import('hast').Root) => Promise<void>}
 */
function responsiveImages({ images, lineOffset, onViewerImages, onAnimationVideos }) {
  return async (tree) => {
    if (images === null) return;
    /** @type {import('hast').Element[]} */
    const found = [];
    visit(tree, 'element', (node) => {
      if (node.tagName === 'pre' || node.tagName === 'script' || node.tagName === 'style') return SKIP;
      if (node.tagName === 'img' && typeof node.properties.src === 'string') found.push(node);
      return undefined;
    });
    if (found.length === 0) return;

    // The images that are already inside a link, which stays what it is. A video with controls cannot sit there.
    /** @type {Set<import('hast').Element>} */
    const linked = new Set();
    visit(tree, 'element', (node) => {
      if (node.tagName === 'pre' || node.tagName === 'script' || node.tagName === 'style') return SKIP;
      if (node.tagName !== 'a') return undefined;
      visit(node, 'element', (inner) => {
        if (inner.tagName === 'img') linked.add(inner);
      });
      return SKIP;
    });

    /** @type {Map<import('hast').Element, ResponsiveImage>} */
    const resolved = new Map();
    await Promise.all(
      found.map(async (node) => {
        const result = await images.resolve({
          src: String(node.properties.src),
          alt: typeof node.properties.alt === 'string' ? node.properties.alt : '',
          title: typeof node.properties.title === 'string' ? node.properties.title : '',
          line: (node.position?.start.line ?? 1) + lineOffset,
          column: node.position?.start.column ?? 1,
          convertible: !linked.has(node),
        });
        if (!result) return;
        if (result.video && linked.has(node)) {
          throw new TypeError(`the resolver made the image "${String(node.properties.src)}" a video, but it is inside a link and was asked for as not convertible`);
        }
        if (result.video && !result.still) {
          throw new TypeError(`the video of the animation "${String(node.properties.src)}" has no still for its poster`);
        }
        resolved.set(node, result);
      }),
    );
    onAnimationVideos(found.filter((node) => resolved.get(node)?.video).length);

    const first = images.leadingImage === true ? undefined : found[0];
    // The images the viewer opens, in document order, and the place of each in that list.
    /** @type {ViewerImage[]} */
    const viewerImages = [];
    /** @type {string[]} */
    const viewerSources = [];
    /** @type {Map<import('hast').Element, number>} */
    const viewerIndex = new Map();
    for (const node of found) {
      const image = resolved.get(node);
      if (!image?.viewer || linked.has(node)) continue;
      const alt = typeof node.properties.alt === 'string' ? node.properties.alt : '';
      const caption = plainCaption(node.properties.title);
      viewerIndex.set(node, viewerImages.length);
      viewerSources.push(String(node.properties.src));
      viewerImages.push({
        // The video of an animation keeps its own controls on the page and is a video slide in the viewer.
        ...(image.video ? { type: /** @type {const} */ ('video') } : {}),
        src: image.viewer.src,
        width: image.viewer.width,
        height: image.viewer.height,
        ...(image.video ? { poster: image.still, loop: image.video.loop } : {}),
        alt,
        caption,
        ...(image.location
          ? { latitude: image.location.latitude, longitude: image.location.longitude, precision: image.location.precision }
          : {}),
      });
    }
    onViewerImages(viewerImages, viewerSources);
    // The images that are slides of a carousel.
    /** @type {Set<import('hast').Element>} */
    const slides = new Set();
    visit(tree, 'element', (node) => {
      if (!isCarousel(node)) return undefined;
      visit(node, 'element', (inner) => {
        if (inner.tagName === 'img') slides.add(inner);
      });
      return SKIP;
    });
    /**
     * @param {import('hast').Element} node
     * @param {boolean} keepTitle
     * @returns {import('hast').ElementContent[] | null} The picture, or the video of an animation and its link to the viewer.
     */
    const picture = (node, keepTitle) => {
      const image = resolved.get(node);
      if (!image) return null;
      if (image.video) {
        const video = animationVideo(node, image, image.video, keepTitle);
        const index = viewerIndex.get(node);
        if (index === undefined || !image.viewer) return [video];
        // Without the viewer script the link opens the video file itself.
        const open = element('a', { href: image.viewer.src, className: 'viewer-open', dataViewer: String(index) }, [
          { type: 'text', value: images.viewerOpen ?? DEFAULT_VIEWER_OPEN },
        ]);
        // Inside a sentence a space keeps the link apart from the video.
        return keepTitle ? [video, { type: 'text', value: ' ' }, open] : [video, open];
      }
      const lazy = node !== first;
      const source = element('source', {
        type: image.type ?? 'image/webp',
        srcSet: image.srcset.map((entry) => `${entry.url} ${entry.width}w`).join(', '),
        sizes: slides.has(node) ? (images.carouselSizes ?? images.sizes) : images.sizes,
      });
      const still = image.still
        ? [element('source', { media: '(prefers-reduced-motion: reduce)', type: 'image/webp', srcSet: image.still })]
        : [];
      const img = element('img', {
        src: image.src,
        alt: typeof node.properties.alt === 'string' ? node.properties.alt : '',
        title: keepTitle && typeof node.properties.title === 'string' ? plainCaption(node.properties.title) : undefined,
        width: image.width,
        height: image.height,
        loading: lazy ? 'lazy' : undefined,
        decoding: lazy ? 'async' : undefined,
      });
      const inner = element('picture', {}, [...still, source, img]);
      const index = viewerIndex.get(node);
      if (index === undefined || !image.viewer) return [inner];
      const caption = plainCaption(node.properties.title);
      const alt = typeof node.properties.alt === 'string' ? node.properties.alt : '';
      return [
        element(
          'a',
          {
            href: image.viewer.src,
            className: 'viewer-link',
            dataViewer: String(index),
            // A link with a picture without alt text still needs a name.
            ariaLabel: alt.trim() === '' && caption !== '' ? caption : undefined,
          },
          [inner],
        ),
      ];
    };

    /**
     * The video of an animation, in place of its picture.
     *
     * @param {import('hast').Element} node
     * @param {ResponsiveImage} image
     * @param {AnimationVideo} video
     * @param {boolean} keepTitle
     * @returns {import('hast').Element}
     */
    const animationVideo = (node, image, video, keepTitle) => {
      const alt = typeof node.properties.alt === 'string' ? node.properties.alt.trim() : '';
      const caption = plainCaption(node.properties.title);
      return {
        type: 'element',
        tagName: 'video',
        properties: {
          className: ['animated-video'],
          muted: true,
          playsInline: true,
          controls: true,
          loop: video.loop,
          preload: 'metadata',
          poster: image.still,
          width: image.width,
          height: image.height,
          // A video has no alt text; its name comes from the alt text, else from the caption.
          ariaLabel: alt !== '' ? alt : caption !== '' ? caption : undefined,
          title: keepTitle && caption !== '' ? caption : undefined,
          dataVideoAnimation: '',
        },
        children: [
          element('source', { src: video.src, type: video.type ?? 'video/webm' }),
          element('a', { href: video.src }, [{ type: 'text', value: images.videoDownload ?? DEFAULT_VIDEO_DOWNLOAD }]),
        ],
      };
    };

    /**
     * An image on its own, with an optional caption.
     *
     * @param {import('hast').Element} node
     * @returns {import('hast').Element | null}
     */
    const figure = (node) => {
      const inner = picture(node, false);
      if (!inner) return null;
      const caption = typeof node.properties.title === 'string' ? node.properties.title.trim() : '';
      return element('figure', {}, [
        ...inner,
        ...(caption === '' ? [] : [element('figcaption', {}, captionNodes(caption))]),
      ]);
    };

    visit(tree, 'element', (node, index, parent) => {
      if (node.tagName === 'pre' || node.tagName === 'script' || node.tagName === 'style') return SKIP;
      if (!parent || index === undefined) return undefined;
      if (node.tagName === 'p') {
        const pictures = node.children.filter((child) => child.type === 'element' && child.tagName === 'img');
        const alone =
          pictures.length > 0 &&
          node.children.every(
            (child) =>
              (child.type === 'element' && child.tagName === 'img') ||
              (child.type === 'text' && child.value.trim() === ''),
          );
        if (alone && pictures.some((image) => resolved.has(/** @type {import('hast').Element} */ (image)))) {
          // An image the resolver left alone, such as a remote one, keeps a paragraph of its own.
          const replacement = node.children.flatMap((child) =>
            child.type === 'element' ? [figure(child) ?? element('p', {}, [child])] : [],
          );
          const mark = node.properties.dataSourceLine;
          const [head] = replacement;
          if (mark !== undefined && head?.type === 'element') head.properties.dataSourceLine = mark;
          parent.children.splice(index, 1, ...replacement);
          return [SKIP, index + replacement.length];
        }
        return undefined;
      }
      if (node.tagName === 'img') {
        const inline = picture(node, true);
        if (!inline) return SKIP;
        parent.children.splice(index, 1, ...inline);
        return [SKIP, index + inline.length];
      }
      return undefined;
    });
  };
}

const INLINE_TAGS = new Set(['a', 'em', 'strong', 'code', 'del', 'span', 'sup', 'sub', 'time']);

/**
 * Rehype plugin: replaces each fenced code block with Shiki's output, which
 * colours every token with `--shiki-light` and `--shiki-dark` variables so a
 * stylesheet can pick the scheme and no script is needed.
 *
 * @param {{ themes: { light: string, dark: string } }} options
 * @returns {(tree: import('hast').Root) => Promise<void>}
 */
function highlightCode({ themes }) {
  return async (tree) => {
    /** @type {{ parent: import('hast').Parents, index: number, code: string, lang: string, mark: import('hast').Properties[string] }[]} */
    const blocks = [];

    visit(tree, 'element', (node, index, parent) => {
      if (node.tagName !== 'pre' || !parent || index === undefined) return;
      const code = node.children.find(
        (child) => child.type === 'element' && child.tagName === 'code',
      );
      if (!code || code.type !== 'element') return;
      const classes = Array.isArray(code.properties.className) ? code.properties.className : [];
      const marker = classes.find(
        (name) => typeof name === 'string' && name.startsWith('language-'),
      );
      const requested = typeof marker === 'string' ? marker.slice('language-'.length) : '';
      const lang = Object.hasOwn(bundledLanguages, requested) ? requested : 'text';
      blocks.push({ parent, index, code: toString(code).replace(/\n$/, ''), lang, mark: node.properties.dataSourceLine });
      return SKIP;
    });

    if (blocks.length === 0) return;
    const highlighter = await getHighlighter(themes);
    for (const block of blocks) {
      if (block.lang !== 'text') await highlighter.loadLanguage(/** @type {any} */ (block.lang));
      const root = highlighter.codeToHast(block.code, {
        lang: block.lang,
        themes: { light: themes.light, dark: themes.dark },
        defaultColor: false,
        // Shiki's default stops a line after 500 ms and leaves the rest uncoloured, so the output depends on the load.
        tokenizeTimeLimit: 0,
      });
      const pre = root.children[0];
      if (pre) {
        if (block.mark !== undefined && pre.type === 'element') pre.properties.dataSourceLine = block.mark;
        block.parent.children[block.index] = /** @type {import('hast').ElementContent} */ (pre);
      }
    }
  };
}

/**
 * Renders Markdown to HTML.
 *
 * Supported on top of CommonMark: GFM (tables, task lists, strikethrough,
 * autolinks), heading ids, Shiki-highlighted code with light and dark colours,
 * and raw HTML, which is passed through unchanged (use it for embeds), except
 * that HTML comments are dropped.
 *
 * @param {string} source Markdown text without front matter.
 * @param {RenderOptions} [options]
 * @returns {Promise<RenderResult>}
 * @throws {MarkdownError} for an unknown directive, or a carousel, map, README section, video or seek link that is written wrongly.
 * @throws {TypeError} for an invalid option.
 */
export async function renderMarkdown(source, options = {}) {
  const tocMinHeadings = positiveInteger(options.tocMinHeadings, 'tocMinHeadings', DEFAULT_TOC_MIN_HEADINGS);
  const wordsPerMinute = positiveInteger(options.wordsPerMinute, 'wordsPerMinute', DEFAULT_WORDS_PER_MINUTE);
  const startLine = positiveInteger(options.startLine, 'startLine', 1);
  const themes = options.codeThemes ?? DEFAULT_CODE_THEMES;
  const lineOffset = startLine - 1;
  const labels = { ...DEFAULT_CAROUSEL_LABELS, ...options.carousel };
  const headingShift = options.headingShift ?? 0;
  if (typeof headingShift !== 'number' || !Number.isInteger(headingShift)) {
    throw new TypeError('headingShift must be a whole number');
  }
  const idPrefix = options.idPrefix ?? '';
  if (typeof idPrefix !== 'string' || /\s/.test(idPrefix)) {
    throw new TypeError('idPrefix must be a string without whitespace');
  }
  const videoIdPrefix = options.videoIdPrefix ?? '';
  if (typeof videoIdPrefix !== 'string' || /\s/.test(videoIdPrefix)) {
    throw new TypeError('videoIdPrefix must be a string without whitespace');
  }

  /** @type {Collected | undefined} */
  let collected;
  /** @type {ViewerImage[]} */
  let viewerImages = [];
  /** @type {string[]} */
  let viewerSources = [];
  let animationVideos = 0;
  /** @type {import('./directives/map.js').MapDirective[]} */
  let mapDirectives = [];
  /** @type {import('./directives/readme.js').ReadmeDirective[]} */
  let readmeDirectives = [];
  /** @type {import('../video/types.js').VideoDirective[]} */
  let videoDirectives = [];
  /** @type {import('../video/types.js').VideoWarning[]} */
  let videoWarnings = [];
  const videoOptions = { ...DEFAULT_VIDEO_OPTIONS, ...options.video };
  /** The ids of the videos of the text, without either prefix. */
  const videoIds = () => videoDirectives.map((video) => `video-${video.id ?? String(video.index + 1)}`);

  const typography = options.typography;
  /** @type {import('../typography/rehype.js').TypographyWarning[]} */
  let typographyWarnings = [];
  /** @type {import('../typography/rehype.js').HeadingChange[]} */
  let typographyHeadingChanges = [];
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkDirective)
    .use(restoreColons, { source })
    .use(carousels, { file: options.file, lineOffset, labels })
    .use(maps, {
      file: options.file,
      lineOffset,
      onFound: (found) => {
        mapDirectives = found;
      },
    })
    .use(readmes, {
      file: options.file,
      lineOffset,
      enabled: options.readme === true,
      onFound: (found) => {
        readmeDirectives = found;
      },
    })
    .use(videos, {
      source,
      file: options.file,
      lineOffset,
      video: videoOptions,
      idPrefix: idPrefix + videoIdPrefix,
      onFound: (found, warnings) => {
        videoDirectives = found;
        videoWarnings = warnings;
      },
    })
    .use(typography ? remarkVerbatim : noop)
    .use(typography ? remarkEscapes : noop)
    .use(rejectDirectives, {
      file: options.file,
      lineOffset,
      allowed: typography ? new Set([VERBATIM_DIRECTIVE]) : undefined,
    })
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(dropComments)
    .use(options.sourceLines === true ? markSourceLines : noop, { lineOffset })
    .use(rehypeSlug)
    .use(collect, {
      lineOffset,
      onResult: (found) => {
        // A video's figure has its id only once the build fills the placeholder in.
        for (const video of videoIds()) found.ids.add(video);
        collected = found;
      },
    })
    .use(shiftAndPrefix, {
      shift: headingShift,
      prefix: idPrefix,
      videoPrefix: videoIdPrefix,
      ids: () => collected?.ids ?? new Set(),
      videoIds: () => new Set(videoIds()),
      chapters: () => videoDirectives.flatMap((video) => video.chapters),
    })
    .use(responsiveImages, {
      images: options.images ?? null,
      lineOffset,
      onViewerImages: (list, sources) => {
        viewerImages = list;
        viewerSources = sources;
      },
      onAnimationVideos: (count) => {
        animationVideos = count;
      },
    })
    .use(highlightCode, { themes })
    .use(typesetting, {
      settings: typography,
      initial: options.initial,
      plain: typography?.plain,
      file: options.file,
      lineOffset,
      onWarnings: (found) => {
        typographyWarnings = found;
      },
      onHeadingChanges: (found) => {
        typographyHeadingChanges = found;
      },
    })
    .use(typography ? rehypeRestoreEscapes : noop)
    .use(rehypeStringify, { allowDangerousHtml: true });

  const file = await processor.process({ value: source, path: options.file });
  if (!collected) throw new Error('the Markdown pipeline did not run');

  // Typography has changed the text of the headings in place; the ids are those of the source.
  collected.headings.forEach((entry, i) => {
    entry.text = toString(/** @type {import('hast').Element} */ (collected?.headingNodes[i])).trim();
  });
  // The placeholders of the videos are empty, so the titles of their chapters
  // are counted here. The title of a video is not a word of the text.
  const chapterText = videoDirectives.flatMap((video) => video.chapters.map((chapter) => chapter.text));
  const words = countWords([collected.text, ...chapterText].join(' '));
  return {
    html: String(file),
    toc: collected.headings.length >= tocMinHeadings ? collected.headings : [],
    words,
    readingMinutes: Math.max(1, Math.ceil(words / wordsPerMinute)),
    firstImage: collected.firstImage,
    images: collected.images,
    carousels: collected.carousels,
    animationVideos,
    viewerImages,
    viewerSources,
    maps: mapDirectives,
    readmes: readmeDirectives,
    videos: videoDirectives,
    videoWarnings,
    links: collected.links,
    typographyWarnings,
    typographyHeadingChanges,
    ids: [...collected.ids],
  };
}
