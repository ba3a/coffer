/**
 * The videos of rendered texts on pages, in feeds, in excerpts and in the manifest.
 */

import { htmlWithBasePath } from '../base-path.js';
import { VIDEO_PLACEHOLDER_ATTRIBUTE } from '../markdown/directives/video.js';
import { renderVideoHtml } from '../video/html.js';

/** @typedef {import('../text-media.js').ResolvedVideo} ResolvedVideo */

const VIDEO_PLACEHOLDER_RE = new RegExp(`<div ${VIDEO_PLACEHOLDER_ATTRIBUTE}="(\\d+)"(?: data-source-line="(\\d+)")?></div>`, 'g');

/**
 * Whether a page needs the video script: it shows a video, or the video of an
 * animation, which only the script starts.
 *
 * @param {readonly { videos: readonly unknown[], animationVideos: number }[]} texts The rendered texts of the page.
 * @returns {boolean}
 */
export function needsVideoScript(texts) {
  return texts.some((text) => text.videos.length > 0 || text.animationVideos > 0);
}

/**
 * The HTML of a text without the placeholders of its videos, for excerpts:
 * meta descriptions and summaries.
 *
 * @param {string} html
 * @returns {string}
 */
export function withoutVideoPlaceholders(html) {
  return html.replace(VIDEO_PLACEHOLDER_RE, '');
}

/**
 * The HTML of a text with the placeholder of each video replaced by its figure.
 *
 * @param {string} html
 * @param {readonly ResolvedVideo[]} videos The videos of the text, by index.
 * @param {{ sizes: string, labels: import('../video/html.js').VideoLabels, feed: boolean, basePath?: string }} options `basePath`: the path of the site, which the figures of a page get; a feed adds it with the rest of the address.
 * @returns {string}
 */
export function fillVideoPlaceholders(html, videos, { sizes, labels, feed, basePath = '' }) {
  return html.replace(VIDEO_PLACEHOLDER_RE, (_whole, index, line) => {
    const resolved = videos[Number(index)];
    if (!resolved) return '';
    const sourceLine = line === undefined || feed ? {} : { sourceLine: Number(line) };
    return htmlWithBasePath(renderVideoHtml({ ...resolved, sizes, labels, feed, ...sourceLine }), basePath);
  });
}

/**
 * A video of a post as the manifest lists it.
 *
 * @param {ResolvedVideo} resolved
 * @returns {import('../build.js').ManifestVideo}
 */
export function manifestVideoOf({ video, title, titleShown, preview }) {
  return {
    index: video.index,
    id: video.id,
    provider: video.provider,
    src: video.src,
    title: titleShown ? title : null,
    start: video.start,
    end: video.end,
    load: video.load,
    preview: preview === null ? null : preview.src,
    file: video.file === null ? null : video.file.url,
    chapters: video.chapters.map((chapter) => chapter.seconds),
  };
}
