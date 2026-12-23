import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import * as build from '../../src/build.js';
import { fillVideoPlaceholders, manifestVideoOf, needsVideoScript, withoutVideoPlaceholders } from '../../src/core/videos.js';
import { VIDEO_PLACEHOLDER_ATTRIBUTE } from '../../src/markdown/directives/video.js';
import { renderVideoHtml } from '../../src/video/html.js';

/** @typedef {import('../../src/core/text-media.js').ResolvedVideo} ResolvedVideo */

const labels = { play: 'Play', watchOn: 'Watch on {provider}', untitled: 'Video', chapters: 'Chapters', download: 'Download' };

const resolved = /** @type {ResolvedVideo} */ (
  /** @type {unknown} */ ({
    video: {
      index: 0,
      id: 'intro',
      provider: 'file',
      src: 'intro.mp4',
      title: null,
      start: 1,
      end: null,
      load: null,
      file: { url: '/a/intro.mp4', type: 'video/mp4' },
      chapters: [{ seconds: 3, label: 'Three' }],
    },
    title: 'Intro',
    titleShown: false,
    preview: null,
  })
);

/**
 * @param {number} index
 * @param {number} [line]
 */
const placeholder = (index, line) =>
  `<div ${VIDEO_PLACEHOLDER_ATTRIBUTE}="${index}"${line === undefined ? '' : ` data-source-line="${line}"`}></div>`;

describe('the video placeholders', () => {
  it('become figures with the path of the site and the source line', () => {
    const html = fillVideoPlaceholders(`<p>a</p>${placeholder(0, 7)}${placeholder(5)}`, [resolved], { sizes: '100vw', labels, feed: false, basePath: '/base' });
    const figure = renderVideoHtml({ ...resolved, sizes: '100vw', labels, feed: false, sourceLine: 7 }).replaceAll('="/a/', '="/base/a/');
    assert.equal(html, `<p>a</p>${figure}`);
  });

  it('carry no source line in a feed', () => {
    const html = fillVideoPlaceholders(placeholder(0, 7), [resolved], { sizes: '100vw', labels, feed: true });
    assert.equal(html, renderVideoHtml({ ...resolved, sizes: '100vw', labels, feed: true }));
  });

  it('are removed from an excerpt', () => {
    assert.equal(withoutVideoPlaceholders(`a${placeholder(0)}b${placeholder(1, 2)}c`), 'abc');
  });
});

describe('a video in the manifest', () => {
  it('lists the fields in order, without a title that is not shown', () => {
    assert.equal(
      JSON.stringify(manifestVideoOf(resolved)),
      JSON.stringify({ index: 0, id: 'intro', provider: 'file', src: 'intro.mp4', title: null, start: 1, end: null, load: null, preview: null, file: '/a/intro.mp4', chapters: [3] }),
    );
  });
});

describe('the video script', () => {
  it('is still exported by build.js', () => {
    assert.equal(build.needsVideoScript, needsVideoScript);
  });
});
