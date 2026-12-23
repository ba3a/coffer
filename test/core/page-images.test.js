import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

import { createPageImages } from '../../src/core/page-images.js';
import { describeSize } from '../../src/media-limit.js';

/** @typedef {import('../../src/images/pipeline.js').ProcessedImage} ProcessedImage */

const configDir = resolve('site-under-test');
const strip = { value: 'strip', source: { level: 'site', origin: null } };

function setup({ location = 'strip' } = {}) {
  /** @type {string[]} */
  const warnings = [];
  /** @type {string[]} */
  const errors = [];
  /** @type {unknown[][]} */
  const published = [];
  const service = createPageImages({
    site: /** @type {import('../../src/config.js').SiteConfig} */ (
      /** @type {unknown} */ ({ id: 'main', location: { default: location, camera: 'strip' } })
    ),
    configDir,
    outDir: 'out',
    images: {
      publish: (...args) => void published.push(args),
      publishDownload: (...args) => void published.push(args),
    },
    report: { addError: (error) => void errors.push(typeof error === 'string' ? error : error.message) },
    warnings,
  });
  return { service, warnings, errors, published };
}

/**
 * @param {string} name
 * @param {Record<string, unknown>} [more]
 * @returns {ProcessedImage}
 */
const processed = (name, more = {}) =>
  /** @type {ProcessedImage} */ (
    /** @type {unknown} */ ({
      source: resolve(configDir, name),
      url: `/img/${name}/`,
      key: name,
      sha256: 'abc',
      width: 2000,
      height: 1000,
      gps: null,
      camera: null,
      damagedExif: false,
      variants: [
        { file: '600.webp', width: 600, height: 300 },
        { file: '1200.webp', width: 1200, height: 600 },
      ],
      viewer: { file: 'full.jpg', width: 2000, height: 1000 },
      ...more,
    })
  );

const policy = /** @type {import('../../src/images/policy.js').ImagePolicy} */ ({ location: strip, camera: strip });

const post = (/** @type {[string, unknown][]} */ entries = []) =>
  /** @type {import('../../src/plugins/blogs/posts.js').Post} */ (
    /** @type {unknown} */ ({ tags: [], location: null, camera: null, images: new Map(entries) })
  );

/** @param {ReturnType<typeof setup>['service']} service */
const pageOf = (service, name = 'post.md', entries = /** @type {[string, unknown][]} */ ([])) => {
  const page = service.pageImagesOf(resolve(configDir, 'content', name), post(entries), service.createResolver(new Map(), null));
  service.register(name, page);
  return page;
};

describe('a published image', () => {
  it('is published, listed once per page and use, and stands in with its picked variant', () => {
    const { service, published } = setup();
    const page = pageOf(service);
    const image = processed('a.jpg');
    const standIn = service.publishImage(image, '/p/', 'body', page, policy);
    service.publishImage(image, '/p/', 'body', page, policy);
    assert.equal(standIn.file, '1200.webp');
    assert.deepEqual(published, [[image, 'out'], [image, 'out']]);
    const records = service.manifestImages();
    assert.equal(records.length, 1);
    assert.deepEqual(Object.keys(records[0]), ['source', 'post', 'use', 'sha256', 'width', 'height', 'frames', 'durationMs', 'policy', 'gps', 'camera', 'outputs']);
    assert.equal(records[0].source, 'a.jpg');
    assert.deepEqual(records[0].outputs.map((entry) => [entry.role, entry.url, entry.file, entry.type]), [
      ['variant', '/img/a.jpg/600.webp', 'img/a.jpg/600.webp', 'image/webp'],
      ['variant', '/img/a.jpg/1200.webp', 'img/a.jpg/1200.webp', 'image/webp'],
      ['viewer', '/img/a.jpg/full.jpg', 'img/a.jpg/full.jpg', 'image/jpeg'],
    ]);
  });

  it('is listed by page, source and use', () => {
    const { service } = setup();
    const page = pageOf(service);
    for (const [name, url, use] of /** @type {const} */ ([['b.jpg', '/b/', 'body'], ['b.jpg', '/a/', 'cover'], ['b.jpg', '/a/', 'body'], ['a.jpg', '/a/', 'card']])) {
      service.publishImage(processed(name), url, use, page, policy);
    }
    assert.deepEqual(service.manifestImages().map((entry) => `${entry.post} ${entry.source} ${entry.use}`), [
      '/a/ a.jpg card',
      '/a/ b.jpg body',
      '/a/ b.jpg cover',
      '/b/ b.jpg body',
    ]);
  });

  it('with damaged Exif data is warned about once', () => {
    const { service, warnings } = setup();
    const image = processed('a.jpg', { damagedExif: true });
    service.publishImage(image, '/p/', 'body', pageOf(service), policy);
    service.publishImage(image, '/q/', 'body', pageOf(service, 'q.md'), policy);
    assert.deepEqual(warnings, ['content/post.md: the picture "a.jpg" has damaged Exif data that cannot be read, so no position or camera field is published for it']);
  });

  it('that is a large animation is listed, and warned about when it stays a WebP', () => {
    const { service, warnings } = setup();
    const page = pageOf(service);
    service.publishImage(processed('v.gif', { conversion: { reason: null, bytes: 3000, threshold: 1000 } }), '/p/', 'body', page, policy);
    service.publishImage(processed('w.gif', { conversion: { reason: 'it is the cover of a post', bytes: 3000, threshold: 1000 } }), '/p/', 'cover', page, policy);
    assert.deepEqual(service.largeAnimations(), [
      { site: 'main', file: 'content/post.md', source: 'v.gif', bytes: 3000, threshold: 1000, video: true, reason: null },
      { site: 'main', file: 'content/post.md', source: 'w.gif', bytes: 3000, threshold: 1000, video: false, reason: 'it is the cover of a post' },
    ]);
    assert.deepEqual(warnings, [
      `content/post.md: the animation "w.gif" stays an animated WebP of ${describeSize(3000)}, over images.animationToVideoBytes (${describeSize(1000)}), because it is the cover of a post`,
    ]);
  });
});

describe('the exact locations of a site', () => {
  it('list the pages with exact images, videos, downloads or tracks, by file', () => {
    const { service, published } = setup();
    const z = pageOf(service, 'z.md');
    const a = pageOf(service, 'a.md');
    pageOf(service, 'none.md');
    const exact = processed('a.jpg', { gps: { precision: 'exact' } });
    service.publishImage(exact, '/p/', 'body', z, policy);
    service.publishImage(processed('b.jpg', { gps: { precision: 'coarse' } }), '/p/', 'body', z, policy);
    const download = /** @type {import('../../src/images/pipeline.js').DownloadImage} */ (/** @type {unknown} */ ({ source: 'c.jpg', gps: { precision: 'exact' } }));
    service.publishDownload(download, '/p/press-kit/c.jpg', a);
    a.exactVideos.add('v.mp4');
    a.tracks = 2;
    assert.deepEqual(published.at(-1), [download, 'out', '/p/press-kit/c.jpg']);
    assert.deepEqual(service.exactLocations(), [
      { site: 'main', file: 'content/a.md', images: 1, videos: 1, tracks: 2 },
      { site: 'main', file: 'content/z.md', images: 1 },
    ]);
  });
});

describe('the images of a page source', () => {
  it('are kept by key', () => {
    const { service } = setup();
    const page = pageOf(service);
    assert.equal(service.get('post.md'), page);
    assert.equal(service.get('other.md'), undefined);
  });

  it('warn about images entries that no image uses', () => {
    const { service, warnings } = setup();
    const override = { location: null, camera: null };
    const page = pageOf(service, 'post.md', [['used.jpg', override], ['unused.jpg', override]]);
    page.policyFor('used.jpg');
    service.warnUnusedImageEntries(page);
    assert.deepEqual(warnings, ['content/post.md: images: "unused.jpg" matches no image of the post']);
  });

  it('strip everything when the settings are wrong, and report them', () => {
    const { service, errors } = setup({ location: 'nowhere' });
    const resolver = service.createResolver(new Map(), resolve(configDir, 'blog', 'tags.yaml'));
    assert.equal(resolver, null);
    assert.equal(errors.length, 1);
    const found = service.pageImagesOf(resolve(configDir, 'post.md'), null, resolver).policyFor('a.jpg');
    assert.deepEqual(found, policy);
  });

  it('report a wrong value of the page itself', () => {
    const { service, errors } = setup();
    const wrong = /** @type {import('../../src/plugins/blogs/posts.js').Post} */ (/** @type {unknown} */ ({ ...post(), camera: 'nope' }));
    const page = service.pageImagesOf(resolve(configDir, 'post.md'), wrong, service.createResolver(new Map(), null));
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^post\.md: camera: /);
    assert.deepEqual(page.policyFor('a.jpg'), policy);
  });
});

describe('build.js', () => {
  it('keeps no image records or metadata policy of its own', () => {
    const source = readFileSync(new URL('../../src/build.js', import.meta.url), 'utf8');
    const names = [
      'createResolver',
      'pageImagesOf',
      'warnUnusedImageEntries',
      'publishImage',
      'manifestImages',
      'recordedImages',
      'warnedDamagedExif',
      'largeAnimations',
      'exactLocations',
      'strictestPolicy',
    ];
    const defined = names.filter((name) => new RegExp(`(?:function|const|let)\\s+${name}\\b`).test(source));
    assert.deepEqual(defined, []);
  });
});
