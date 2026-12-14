import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { createPageHelpers } from '../../src/core/page-helpers.js';
import { MAP_SCRIPTS, MAP_STYLES } from '../../src/geo/map.js';
import { VIDEO_PLACEHOLDER_ATTRIBUTE } from '../../src/markdown/directives/video.js';
import { VIEWER_SCRIPTS, VIEWER_STYLES, viewerJson } from '../../src/viewer.js';

/** @typedef {import('../../src/config.js').SiteConfig} SiteConfig */
/** @typedef {import('../../src/render/templates.js').TemplateEngine} TemplateEngine */

/** @param {{ hangLines?: boolean }} [options] */
function setup({ hangLines = false } = {}) {
  /** @type {string[]} */
  const keys = [];
  const site = /** @type {SiteConfig} */ (
    /** @type {unknown} */ ({
      lang: 'en',
      typography: undefined,
      resolvedTypography: { enabled: true, hangLines, lang: 'en' },
      images: { sizes: '100vw' },
      baseUrl: 'https://example.com',
      title: 'Site',
      description: 'About',
      defaultImage: '/og.png',
    })
  );
  const templates = /** @type {TemplateEngine} */ (
    /** @type {unknown} */ ({
      basePath: '/base',
      translator: {
        t: (/** @type {string} */ key) => {
          keys.push(key);
          return `<${key}>`;
        },
      },
    })
  );
  return { keys, helpers: createPageHelpers({ site, templates }) };
}

const text = { carousels: 0, animationVideos: 0, videos: [], viewerImages: [] };
const image = /** @type {import('../../src/markdown/render.js').ViewerImage} */ (/** @type {unknown} */ ({ src: '/a.jpg' }));

describe('the labels of a site', () => {
  it('are asked for in the order carousel, video, viewer', () => {
    const { keys, helpers } = setup();
    assert.deepEqual(keys, [
      'carousel.label',
      'carousel.previous',
      'carousel.next',
      'video.play',
      'video.watch_on',
      'video.untitled',
      'video.chapters',
      'video.download',
      'viewer.close',
      'viewer.zoom',
      'viewer.previous',
      'viewer.next',
      'viewer.error',
      'viewer.show_on_map',
    ]);
    assert.equal(helpers.carouselLabels.next, '<carousel.next>');
    assert.equal(helpers.videoLabels.watchOn, '<video.watch_on>');
    assert.equal(helpers.viewerLabels.showOnMap, '<viewer.show_on_map>');
  });
});

describe('the assets of a page', () => {
  it('are none for a page without texts', () => {
    assert.deepEqual(setup({ hangLines: true }).helpers.pageAssetsFor(null), { scripts: [], styles: [], viewerData: '' });
  });

  it('follow the texts, then the map', () => {
    const { helpers } = setup({ hangLines: true });
    const assets = helpers.pageAssetsFor(
      [
        { ...text, carousels: 1 },
        { ...text, animationVideos: 1, viewerImages: [image] },
      ],
      true,
    );
    assert.deepEqual(assets.scripts, ['/assets/carousel.js', '/assets/video.js', '/assets/hang-lines.js', ...VIEWER_SCRIPTS, ...MAP_SCRIPTS]);
    assert.deepEqual(assets.styles, [...VIEWER_STYLES, ...MAP_STYLES]);
    assert.equal(assets.viewerData, viewerJson({ labels: helpers.viewerLabels, images: [{ ...image, src: '/base/a.jpg' }] }));
  });
});

describe('the HTML of a text on its page', () => {
  it('starts its links with the path of the site and fills its videos', () => {
    const { helpers } = setup();
    assert.equal(helpers.onPage('<a href="/x/">x</a>'), '<a href="/base/x/">x</a>');
    assert.equal(helpers.withVideos(`a<div ${VIDEO_PLACEHOLDER_ATTRIBUTE}="0"></div>b`, []), 'ab');
  });
});

describe('the typography helpers', () => {
  const blog = /** @type {import('../../src/config.js').BlogConfig} */ (/** @type {unknown} */ ({ lang: 'ru', typography: undefined }));
  /** @param {string | null} lang */
  const post = (lang) => /** @type {import('../../src/plugins/blogs/posts.js').Post} */ (/** @type {unknown} */ ({ lang, typography: null }));

  it('take the language of the post over that of the blog', () => {
    const { helpers } = setup();
    assert.equal(helpers.typographyOfPost(blog, post(null)).locale, 'ru');
    assert.equal(helpers.typographyOfPost(blog, post('fr')).locale, 'fr');
  });

  it('mark an article whose language is not that of the site', () => {
    const { helpers } = setup();
    assert.equal(helpers.articleLangOf(blog, post(null)), 'ru');
    assert.equal(helpers.articleLangOf(blog, post('en')), null);
  });

  it('typeset the meta of a page', () => {
    const meta = setup().helpers.metaFor({ title: 'A "quote"', url: '/x/' });
    assert.match(meta.title, /A “quote”/);
  });
});

describe('build.js', () => {
  it('defines none of the page rendering helpers itself', () => {
    const source = readFileSync(new URL('../../src/build.js', import.meta.url), 'utf8');
    const names = [
      'needsVideoScript',
      'fillVideoPlaceholders',
      'withoutVideoPlaceholders',
      'manifestVideoOf',
      'pageAssetsFor',
      'withVideos',
      'onPage',
      'metaFor',
      'carouselLabels',
      'videoLabels',
      'viewerLabels',
      'reportVideoWarnings',
      'reportTypographyWarnings',
      'typographyOfPost',
      'articleLangOf',
    ];
    const defined = names.filter((name) => new RegExp(`(?:function|const|let)\\s+${name}\\b`).test(source));
    assert.deepEqual(defined, []);
  });
});
