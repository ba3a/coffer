import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SURFACES, createTextMedia, renderText } from '../src/text-media.js';

const root = mkdtempSync(join(tmpdir(), 'coffer-text-media-'));
after(() => rmSync(root, { recursive: true, force: true }));
const contentDir = join(root, 'content');
const repo = join(root, 'repo');
const outDir = join(root, 'out');
mkdirSync(contentDir, { recursive: true });
mkdirSync(join(repo, 'docs'), { recursive: true });
writeFileSync(join(contentDir, 'clip.mp4'), 'video');
writeFileSync(join(contentDir, 'photo.png'), 'picture');
writeFileSync(join(repo, 'docs', 'photo.png'), 'picture');

/** @typedef {import('../src/text-media.js').TextSurfaceId} TextSurfaceId */

const TEXT_SURFACES = /** @type {TextSurfaceId[]} */ (
  Object.entries(SURFACES).flatMap(([id, surface]) => (surface.text ? [id] : []))
);

/** A resolver with a pipeline that only records what it is asked for. */
function setUp() {
  /** @type {string[]} */
  const processed = [];
  /** @type {{ file?: string, message: string }[]} */
  const errors = [];
  /** @type {string[]} */
  const warnings = [];
  const file = { name: 'photo.webp', width: 8, height: 6 };
  const textMedia = createTextMedia({
    site: /** @type {any} */ ({ id: 'demo', contentDir, images: { sizes: '100vw', carouselSizes: '50vw' }, video: { load: 'click', rules: [], peertubeHosts: [] } }),
    configDir: root,
    outDir,
    report: { addError: (error) => errors.push(error) },
    warnings,
    images: /** @type {any} */ ({
      process: async (/** @type {string} */ path) => {
        processed.push(path);
        return { key: 'k', slug: 'photo', variants: [file], viewer: file, gps: null };
      },
      publish: () => {},
    }),
    publishImage: () => /** @type {any} */ (file),
    videoPreviews: /** @type {any} */ ({ preview: async () => undefined }),
    untitledVideo: 'Video',
    fail: (message) => {
      throw new Error(message);
    },
  });
  const page = /** @type {import('../src/text-media.js').PageImages} */ (
    /** @type {unknown} */ ({ policyFor: () => ({ location: { value: 'strip' }, camera: { value: 'strip' } }) })
  );
  /**
   * @param {TextSurfaceId} surface
   * @param {import('../src/text-media.js').Lookup} [lookup]
   */
  const mediaFor = (surface, lookup = textMedia.contentLookup(join(contentDir, 'index.md'))) =>
    textMedia.mediaFor(surface, { lookup, pageUrl: `/${surface}/`, page });
  return { textMedia, mediaFor, processed, errors, warnings };
}

const request = { src: 'photo.png', alt: 'A photo', title: '', line: 1, column: 1 };

test('the surfaces are the Markdown texts of the specification, and the post cover, which is not a text', () => {
  assert.deepEqual(Object.keys(SURFACES), [
    'post-body',
    'post-cover',
    'home-page',
    'project-page',
    'landing-file',
    'guide',
    'readme-section',
    'press-kit-short',
    'press-kit-long',
  ]);
  assert.deepEqual(Object.keys(SURFACES).filter((id) => !(/** @type {Record<string, { text: boolean }>} */ (SURFACES)[id]?.text)), ['post-cover']);
});

test('a surface that is not a text of the list gets no resolver', () => {
  const { mediaFor } = setUp();
  assert.throws(() => mediaFor(/** @type {TextSurfaceId} */ ('sidebar')), /"sidebar" is not a Markdown text/);
  assert.throws(() => mediaFor(/** @type {TextSurfaceId} */ ('post-cover')), /"post-cover" is not a Markdown text/);
  assert.throws(() => mediaFor(/** @type {TextSurfaceId} */ ('toString')), /"toString" is not a Markdown text/);
});

test('every text gets images, except a press kit description for now', () => {
  const { mediaFor } = setUp();
  assert.deepEqual(
    TEXT_SURFACES.filter((surface) => mediaFor(surface).images === undefined),
    ['press-kit-short', 'press-kit-long'],
  );
});

test('only a post publishes a local video for now, into the folder of its page', () => {
  for (const surface of TEXT_SURFACES) {
    const { mediaFor } = setUp();
    const url = mediaFor(surface).video.locateFile?.('clip.mp4');
    assert.equal(url, surface === 'post-body' ? '/post-body/clip.mp4' : null, surface);
    assert.equal(existsSync(join(outDir, surface, 'clip.mp4')), surface === 'post-body', surface);
  }
});

test('the pictures of a README section are plain pictures after the first of the page', async () => {
  const { mediaFor } = setUp();
  for (const surface of /** @type {const} */ (['guide', 'readme-section'])) {
    const images = mediaFor(surface).images;
    const image = await images?.resolve(request);
    assert.equal(image?.viewer === undefined, surface === 'readme-section', surface);
    assert.equal(images?.leadingImage === true, surface === 'readme-section', surface);
  }
});

test('the renders of one text resolve each image once', async () => {
  const { mediaFor, processed, warnings } = setUp();
  const media = mediaFor('post-body');
  const source = '![](photo.png)';
  await renderText('post-body', source, media);
  await renderText('post-body', source, media, { headingShift: 1 });
  assert.equal(processed.length, 1);
  assert.equal(warnings.length, 1);
});

test('a lookup in a repository reports what it refuses and finds the pictures beside the file', async () => {
  const { textMedia, mediaFor, processed, errors } = setUp();
  const media = mediaFor('guide', textMedia.repositoryLookup(repo, 'docs/start.md', 'repo:docs/start.md'));
  await media.images?.resolve(request);
  assert.deepEqual(processed.map((path) => path.endsWith('photo.png')), [true]);
  assert.equal(await media.images?.resolve({ ...request, src: 'gone.png', line: 2 }), null);
  assert.equal(errors[0]?.file, 'repo:docs/start.md');
  assert.match(errors[0]?.message ?? '', /^missing image 'gone\.png'/);
});

test('a poster that does not exist fails, in the content directory and in a repository', async () => {
  const { textMedia, mediaFor } = setUp();
  const video = /** @type {any} */ ({ poster: 'gone.png', line: 3, column: 1, match: null });
  await assert.rejects(mediaFor('post-body').resolveVideos([video]), /content\/index\.md:3:1: poster "gone\.png" does not exist/);
  const guide = mediaFor('guide', textMedia.repositoryLookup(repo, 'docs/start.md', 'repo:docs/start.md'));
  await assert.rejects(guide.resolveVideos([video]), /repo:docs\/start\.md:3:1: poster "gone\.png" does not exist/);
});

test('a text is rendered only with the resolver of its own surface', async () => {
  const { mediaFor } = setUp();
  assert.throws(() => renderText('guide', 'Words.', mediaFor('home-page')), /"home-page".*"guide"/);
});
