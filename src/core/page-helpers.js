/**
 * What every page of a site needs: the words of its components, the files it
 * loads, its `meta` object, its HTML and the typography of its posts.
 */

import { htmlWithBasePath, withBasePath } from '../base-path.js';
import { MAP_SCRIPTS, MAP_STYLES } from '../geo/map.js';
import { buildMeta } from '../meta.js';
import { resolveTypography } from '../typography/settings.js';
import { typesetMeta } from '../typography/title.js';
import { VIEWER_SCRIPTS, VIEWER_STYLES, viewerJson } from '../viewer.js';
import { fillVideoPlaceholders, needsVideoScript } from './videos.js';

/** @typedef {import('../config.js').BlogConfig} BlogConfig */
/** @typedef {import('../plugins/blogs/posts.js').Post} Post */

/**
 * The part of a rendered text that decides what its page loads. Only the
 * number of `videos` matters.
 *
 * @typedef {{ carousels: number, animationVideos: number, videos: readonly unknown[], viewerImages: import('../markdown/render.js').ViewerImage[] }} PageText
 */

/**
 * The page helpers of one site. The words are asked of the translator here,
 * so a missing one is warned about when this is called.
 *
 * @param {{ site: import('../config.js').SiteConfig, templates: Pick<import('../render/templates.js').TemplateEngine, 'translator' | 'basePath'> }} options
 */
export function createPageHelpers({ site, templates }) {
  /** The words of carousels, in the language of the site. */
  const carouselLabels = {
    label: templates.translator.t('carousel.label'),
    previous: templates.translator.t('carousel.previous'),
    next: templates.translator.t('carousel.next'),
  };
  /**
   * The words of videos, in the language of the site.
   * @type {import('../video/html.js').VideoLabels}
   */
  const videoLabels = {
    play: templates.translator.t('video.play'),
    watchOn: templates.translator.t('video.watch_on'),
    untitled: templates.translator.t('video.untitled'),
    chapters: templates.translator.t('video.chapters'),
    download: templates.translator.t('video.download'),
  };
  /** The words of the image viewer, in the language of the site. */
  const viewerLabels = {
    close: templates.translator.t('viewer.close'),
    zoom: templates.translator.t('viewer.zoom'),
    previous: templates.translator.t('viewer.previous'),
    next: templates.translator.t('viewer.next'),
    error: templates.translator.t('viewer.error'),
    showOnMap: templates.translator.t('viewer.show_on_map'),
  };

  /**
   * What a page needs besides its HTML, as template variables: the carousel
   * script when the page has a carousel, the video script when it has a video
   * or the video of an animation (the script starts it) and, when it has images the viewer can
   * open, the viewer (PhotoSwipe, its styles, the engine's script and styles)
   * and the list of those images as JSON for it. Pages without such images load
   * nothing of it.
   *
   * A page that shows several texts (a list page of full posts) passes them all,
   * in the order they appear: the images are listed in that order, and each
   * script and style is included once however many texts use it.
   *
   * @param {PageText | PageText[] | null} rendered
   * @param {boolean} [withMap] Whether the page has a map, which needs Leaflet and the engine's map script (after the viewer's, so that a marker finds the viewer ready).
   * @returns {{ scripts: string[], styles: string[], viewerData: string }}
   */
  const pageAssetsFor = (rendered, withMap = false) => {
    const texts = rendered === null ? [] : Array.isArray(rendered) ? rendered : [rendered];
    const viewerImages = texts.flatMap((text) => text.viewerImages);
    const scripts = texts.some((text) => text.carousels > 0) ? ['/assets/carousel.js'] : [];
    if (needsVideoScript(texts)) scripts.push('/assets/video.js');
    if (texts.length > 0 && site.resolvedTypography.enabled && site.resolvedTypography.hangLines) scripts.push('/assets/hang-lines.js');
    const styles = [];
    let viewerData = '';
    if (viewerImages.length > 0) {
      styles.push(...VIEWER_STYLES);
      scripts.push(...VIEWER_SCRIPTS);
      const images = viewerImages.map((image) => ({ ...image, src: withBasePath(image.src, templates.basePath) }));
      viewerData = viewerJson({ labels: viewerLabels, images });
    }
    if (withMap) {
      styles.push(...MAP_STYLES);
      scripts.push(...MAP_SCRIPTS);
    }
    return { scripts, styles, viewerData };
  };

  /**
   * The HTML of a text for its page, with the placeholder of each video
   * replaced by its figure.
   *
   * @param {string} html
   * @param {readonly import('./text-media.js').ResolvedVideo[]} videos
   * @returns {string}
   */
  const withVideos = (html, videos) => fillVideoPlaceholders(html, videos, { sizes: site.images.sizes, labels: videoLabels, feed: false, basePath: templates.basePath });

  /**
   * A rendered text as a page holds it: its links start with the path of the site. Feeds take the text without this.
   *
   * @param {string} html
   */
  const onPage = (html) => htmlWithBasePath(html, templates.basePath);

  /**
   * The `meta` object of a page (see `meta.js`).
   *
   * Title and description are typeset in plain mode (normal spaces, no hang
   * spans) with the given settings, by default those of the site.
   *
   * @param {import('../meta.js').MetaPage} page
   * @param {import('../typography/settings.js').TypographySettings} [typography]
   */
  const metaFor = (page, typography = site.resolvedTypography) =>
    buildMeta(
      { ...site, title: typesetMeta(site.title, typography), description: typesetMeta(site.description, typography) },
      {
        ...page,
        title: typesetMeta(page.title, typography),
        description: page.description === undefined ? undefined : typesetMeta(page.description, typography),
      },
    );

  /**
   * The typography settings of a post: post over blog over site.
   *
   * @param {BlogConfig} blog
   * @param {Post} post
   */
  const typographyOfPost = (blog, post) =>
    resolveTypography(
      { lang: site.lang, typography: site.typography },
      { lang: blog.lang, typography: blog.typography },
      { lang: post.lang ?? undefined, typography: post.typography ?? undefined },
    );

  /**
   * The `lang` of a post's `<article>`: the language of its content when it
   * differs from the language of the page (the site's), else null.
   *
   * @param {BlogConfig} blog
   * @param {Post} post
   * @returns {string | null}
   */
  const articleLangOf = (blog, post) => {
    const lang = post.lang ?? blog.lang;
    return lang === site.lang ? null : lang;
  };

  return { carouselLabels, videoLabels, viewerLabels, pageAssetsFor, withVideos, onPage, metaFor, typographyOfPost, articleLangOf };
}
