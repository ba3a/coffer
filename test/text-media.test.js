import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SURFACES } from '../src/core/surfaces.js';
import { createTextMedia, renderText } from '../src/core/text-media.js';
import { mp4Bytes, webmBytes } from './helpers/media.js';

const root = mkdtempSync(join(tmpdir(), 'coffer-text-media-'));
after(() => rmSync(root, { recursive: true, force: true }));
const contentDir = join(root, 'content');
const repo = join(root, 'repo');
const outDir = join(root, 'out');
mkdirSync(contentDir, { recursive: true });
mkdirSync(join(repo, 'docs'), { recursive: true });
const MP4 = mp4Bytes('clip');
const WEBM = webmBytes('clip');
writeFileSync(join(contentDir, 'clip.mp4'), MP4);
writeFileSync(join(contentDir, 'clip.webm'), WEBM);
writeFileSync(join(repo, 'docs', 'clip.mp4'), MP4);
writeFileSync(join(repo, 'docs', 'clip.webm'), WEBM);
writeFileSync(join(contentDir, 'photo.png'), 'picture');
writeFileSync(join(repo, 'docs', 'photo.png'), 'picture');

/** @typedef {import('../src/core/text-media.js').TextSurfaceId} TextSurfaceId */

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
  const file = { file: 'photo.webp', name: 'photo.webp', width: 8, height: 6 };
  const textMedia = createTextMedia({
    site: /** @type {any} */ ({ id: 'demo', contentDir, images: { sizes: '100vw', carouselSizes: '50vw' }, video: { load: 'click', rules: [], peertubeHosts: [] } }),
    configDir: root,
    outDir,
    report: { addError: (error) => errors.push(error) },
    warnings,
    images: /** @type {any} */ ({
      process: async (/** @type {string} */ path) => {
        processed.push(path);
        return { key: 'k', slug: 'photo', url: '/img/k/', variants: [file], viewer: file, gps: null };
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
  const page = /** @type {import('../src/core/text-media.js').PageImages} */ (
    /** @type {unknown} */ ({ policyFor: () => ({ location: { value: 'strip' }, camera: { value: 'strip' } }) })
  );
  /**
   * @param {TextSurfaceId} surface
   * @param {import('../src/core/text-media.js').Lookup} [lookup]
   */
  const mediaFor = (surface, lookup = textMedia.contentLookup(join(contentDir, 'index.md')), pageUrl = `/${surface}/`) =>
    textMedia.mediaFor(surface, { lookup, pageUrl, page });
  return { textMedia, mediaFor, processed, errors, warnings };
}

const request = { src: 'photo.png', alt: 'A photo', title: '', line: 1, column: 1, convertible: true };

test('the surfaces are the Markdown texts of the specification, and the post cover, which is not a text', () => {
  assert.deepEqual(Object.keys(SURFACES), [
    'post-body',
    'post-cover',
    'home-page',
    'cv-page',
    'project-page',
    'landing-file',
    'guide',
    'readme-section',
    'press-kit-short',
    'press-kit-long',
    'collection-item',
    'catalog-item',
  ]);
  assert.deepEqual(Object.keys(SURFACES).filter((id) => !(/** @type {Record<string, { text: boolean }>} */ (SURFACES)[id]?.text)), ['post-cover']);
});

test('a surface that is not a text of the list gets no resolver', () => {
  const { mediaFor } = setUp();
  assert.throws(() => mediaFor(/** @type {TextSurfaceId} */ ('sidebar')), /"sidebar" is not a Markdown text/);
  assert.throws(() => mediaFor(/** @type {TextSurfaceId} */ ('post-cover')), /"post-cover" is not a Markdown text/);
  assert.throws(() => mediaFor(/** @type {TextSurfaceId} */ ('toString')), /"toString" is not a Markdown text/);
});

test('every text gets images', () => {
  const { mediaFor } = setUp();
  assert.deepEqual(
    TEXT_SURFACES.filter((surface) => mediaFor(surface).images === undefined),
    [],
  );
});

test('every text publishes a local video, byte for byte, into the folder of its page', () => {
  for (const surface of TEXT_SURFACES) {
    const { mediaFor } = setUp();
    for (const [name, bytes] of /** @type {const} */ ([
      ['clip.mp4', MP4],
      ['clip.webm', WEBM],
    ])) {
      assert.equal(mediaFor(surface).video.locateFile(name), '/' + surface + '/' + name, surface);
      assert.deepEqual(readFileSync(join(outDir, surface, name)), bytes, surface);
    }
  }
});

test('a lookup in a repository publishes the videos beside the file', () => {
  const { textMedia, mediaFor } = setUp();
  const media = mediaFor('guide', textMedia.repositoryLookup(repo, 'docs/start.md', 'repo:docs/start.md'));
  assert.equal(media.video.locateFile('clip.mp4'), '/guide/clip.mp4');
  assert.equal(media.video.locateFile('gone.mp4'), null);
});

test('a path escape, a symbolic link out of the repository, an LFS pointer and wrong content each fail with their own message', (context) => {
  writeFileSync(join(root, 'outside.mp4'), MP4);
  writeFileSync(join(repo, 'docs', 'pointer.mp4'), 'version https://git-lfs.github.com/spec/v1\noid sha256:' + 'd'.repeat(64) + '\nsize 3\n');
  writeFileSync(join(repo, 'docs', 'text.mp4'), 'plain text');
  writeFileSync(join(repo, 'docs', 'mp4.webm'), MP4);
  let linked = true;
  try {
    symlinkSync(join(root, 'outside.mp4'), join(repo, 'docs', 'link.mp4'));
  } catch {
    linked = false;
    context.diagnostic('symbolic links are not allowed here; the link case is skipped');
  }
  const { textMedia, mediaFor } = setUp();
  const video = mediaFor('guide', textMedia.repositoryLookup(repo, 'docs/start.md', 'repo:docs/start.md')).video;
  /** @param {string} src */
  const refused = (src) => {
    const result = video.locateFile(src);
    assert.ok(result !== null && typeof result === 'object', src + ' is refused');
    return result.error;
  };
  assert.match(refused('../../outside.mp4'), /leads out of the repository/);
  if (linked) assert.match(refused('link.mp4'), /a symbolic link points outside it/);
  assert.match(refused('pointer.mp4'), /is a Git LFS pointer/);
  assert.match(refused('text.mp4'), /is not an MP4 file/);
  assert.match(refused('mp4.webm'), /is not a WebM file/);
  assert.equal(new Set([refused('../../outside.mp4'), refused('pointer.mp4'), refused('text.mp4'), refused('mp4.webm')]).size, 4);
});

test('two different files with one published name on one page fail, naming both; texts that share a page share the names', () => {
  writeFileSync(join(contentDir, 'clip!.mp4'), mp4Bytes('other'));
  const { mediaFor } = setUp();
  const first = mediaFor('project-page', undefined, '/shared/').video;
  assert.equal(first.locateFile('clip.mp4'), '/shared/clip.mp4');
  assert.equal(first.locateFile('clip.mp4'), '/shared/clip.mp4');
  const second = mediaFor('press-kit-short', undefined, '/shared/').video;
  const result = second.locateFile('clip!.mp4');
  assert.ok(result !== null && typeof result === 'object');
  assert.match(result.error, /content\/clip\.mp4".*content\/clip!\.mp4".*\/shared\/clip\.mp4/);
  // Another page folder is another registry.
  assert.equal(mediaFor('guide', undefined, '/elsewhere/').video.locateFile('clip!.mp4'), '/elsewhere/clip.mp4');
});

test('the pictures of a README section are plain pictures after the first of the page', async () => {
  const { mediaFor } = setUp();
  for (const surface of /** @type {const} */ (['guide', 'readme-section', 'press-kit-short', 'press-kit-long'])) {
    const plain = surface !== 'guide';
    const images = mediaFor(surface).images;
    const image = await images?.resolve(request);
    assert.equal(image?.viewer === undefined, plain, surface);
    assert.equal(images?.leadingImage === true, plain, surface);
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
