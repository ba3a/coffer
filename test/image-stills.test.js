import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';

import { buildSites } from '../src/build.js';
import { checkImages } from '../src/check/output-images.js';
import { loadConfig } from '../src/config.js';
import { exifFor } from '../src/images/metadata.js';
import { createImagePipeline, imageFileUrl, pickVariant, stillStandIn } from '../src/images/pipeline.js';
import { solidImage } from './helpers/images.js';
import { mp4Bytes } from './helpers/media.js';

/** @type {string[]} */
const directories = [];
after(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
});

/** @returns {string} A new temporary directory, removed after the tests. */
function temporaryDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'coffer-stills-'));
  directories.push(directory);
  return directory;
}

/**
 * @param {string} root
 * @param {Record<string, string | Uint8Array>} files Relative path (forward slashes) to content.
 */
function write(root, files) {
  for (const [name, content] of Object.entries(files)) {
    const target = join(root, ...name.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
}

const ANIMATION_FACTS = Object.freeze({ frames: 3, durationMs: 300, loop: 0 });

/**
 * Makes every cached image look like an animation, as the pipeline will record
 * one: adds the facts and a still file to each cache folder. The pictures that
 * an author gives as a poster stay stills: an animated one fails the build.
 *
 * @param {string} cacheDir The folder of the image cache.
 */
async function addStills(cacheDir) {
  for (const folder of readdirSync(cacheDir)) {
    const infoFile = join(cacheDir, folder, 'info.json');
    if (!existsSync(infoFile)) continue;
    const info = JSON.parse(readFileSync(infoFile, 'utf8'));
    if (/^(?:poster|still)-\d+\.webp$/.test(info.variants[0].file)) continue;
    const file = info.variants[0].file.replace(/-\d+\.webp$/, '-still.webp');
    const written = await sharp({ create: { width: info.width, height: info.height, channels: 3, background: '#224466' } })
      .webp()
      .toFile(join(cacheDir, folder, file));
    info.animation = ANIMATION_FACTS;
    info.still = { file, width: written.width, height: written.height, bytes: written.size };
    writeFileSync(infoFile, JSON.stringify(info));
  }
}

// ---------------------------------------------------------------------------
// The pipeline.

/** @returns {Promise<{ source: string, cacheDir: string, outDir: string }>} A photo of 600 by 400 and an empty cache. */
async function onePhoto() {
  const root = temporaryDirectory();
  write(root, { 'photo.jpg': await solidImage(600, 400, 'jpeg') });
  return { source: join(root, 'photo.jpg'), cacheDir: join(root, 'cache'), outDir: join(root, 'out') };
}

test('a still image has no animation facts and no still file, and stands for itself', async () => {
  const { source, cacheDir } = await onePhoto();
  const image = await createImagePipeline({ cacheDir }).process(source);
  assert.equal(image.animation, undefined);
  assert.equal(image.still, undefined);
  const variant = pickVariant(image.variants);
  assert.deepEqual(stillStandIn(image), {
    src: imageFileUrl(image, variant),
    width: variant.width,
    height: variant.height,
    srcset: image.variants.map((entry) => ({ url: imageFileUrl(image, entry), width: entry.width })),
  });
});

test('the still of a cached animation is read back, stands for it and is published', async () => {
  const { source, cacheDir, outDir } = await onePhoto();
  await createImagePipeline({ cacheDir }).process(source);
  await addStills(cacheDir);

  const pipeline = createImagePipeline({ cacheDir });
  const image = await pipeline.process(source);
  assert.equal(pipeline.stats.reused, 1);
  assert.deepEqual(image.animation, ANIMATION_FACTS);
  assert.equal(image.still?.file, 'photo-still.webp');
  const src = `${image.url}photo-still.webp`;
  assert.deepEqual(stillStandIn(image), { src, width: 600, height: 400, srcset: [{ url: src, width: 600 }] });
  pipeline.publish(image, outDir);
  assert.ok(existsSync(join(outDir, ...src.split('/').filter(Boolean))));
});

for (const [name, damage] of /** @type {[string, (folder: string) => void][]} */ ([
  ['a missing still', (folder) => unlinkSync(join(folder, 'photo-still.webp'))],
  ['a still of another size', (folder) => writeFileSync(join(folder, 'photo-still.webp'), 'cut')],
  [
    'an animation without a still',
    (folder) => {
      const info = JSON.parse(readFileSync(join(folder, 'info.json'), 'utf8'));
      delete info.still;
      writeFileSync(join(folder, 'info.json'), JSON.stringify(info));
    },
  ],
])) {
  test(`a cache folder with ${name} is made again`, async () => {
    const { source, cacheDir } = await onePhoto();
    const first = await createImagePipeline({ cacheDir }).process(source);
    await addStills(cacheDir);
    damage(first.dir);
    const pipeline = createImagePipeline({ cacheDir });
    await pipeline.process(source);
    assert.deepEqual(pipeline.stats, { generated: 1, reused: 0 });
  });
}

// ---------------------------------------------------------------------------
// coffer check, with a made manifest.

const POSITION = Object.freeze({ latitude: 47.012305, longitude: 11.045611, precision: /** @type {const} */ ('exact') });
const CAMERA = Object.freeze({ make: 'Examplecam', model: 'Made-up 1' });

/**
 * @param {Record<string, Record<string, string>> | null} [exif]
 * @returns {Promise<Buffer>} A small WebP file.
 */
async function webp(exif = null) {
  const image = sharp({ create: { width: 8, height: 6, channels: 3, background: '#224466' } }).webp();
  if (exif !== null) image.withExif(exif);
  return image.toBuffer();
}

/**
 * Checks a made output that holds one image with a WebP viewer and a still.
 *
 * @param {object} made
 * @param {'strip' | 'keep'} made.policy Both policies.
 * @param {Buffer} made.viewer
 * @param {Buffer} [made.still]
 * @returns {Promise<string[]>} The findings.
 */
async function checkMade({ policy, viewer, still }) {
  const outDir = temporaryDirectory();
  write(outDir, { 'img/k/a-8.webp': await webp(), 'img/k/a-full.webp': viewer, 'img/k/a-still.webp': still ?? (await webp()) });
  const output = (/** @type {string} */ role, /** @type {string} */ name) => ({ role, url: `/img/k/${name}`, file: `img/k/${name}`, type: 'image/webp', width: 8, height: 6 });
  const decision = (/** @type {string} */ value) => ({ value, source: { level: 'site', origin: null } });
  const manifest = {
    images: [
      {
        source: 'content/a.webp',
        post: '/',
        use: 'body',
        sha256: '0'.repeat(64),
        width: 8,
        height: 6,
        frames: 3,
        durationMs: 300,
        policy: { location: decision(policy), camera: decision(policy) },
        gps: policy === 'keep' ? POSITION : null,
        camera: policy === 'keep' ? CAMERA : null,
        outputs: [output('variant', 'a-8.webp'), output('viewer', 'a-full.webp'), output('still', 'a-still.webp')],
      },
    ],
  };
  const { findings } = await checkImages(outDir, /** @type {any} */ (manifest));
  return findings.map((finding) => `${finding.file}: ${finding.message}`);
}

test('coffer check accepts a WebP viewer that follows its policy', async () => {
  assert.deepEqual(await checkMade({ policy: 'strip', viewer: await webp() }), []);
  assert.deepEqual(await checkMade({ policy: 'keep', viewer: await webp(exifFor(POSITION, CAMERA)) }), []);
});

test('coffer check reads the metadata of a WebP viewer', async () => {
  const leaking = await checkMade({ policy: 'strip', viewer: await webp(exifFor(POSITION, CAMERA)) });
  assert.ok(leaking.some((message) => /a-full\.webp: publishes a position/.test(message)), leaking.join('\n'));
  assert.ok(leaking.some((message) => /a-full\.webp: has camera fields/.test(message)), leaking.join('\n'));
  const bare = await checkMade({ policy: 'keep', viewer: await webp() });
  assert.ok(bare.some((message) => /a-full\.webp: has no position/.test(message)), bare.join('\n'));
});

test('coffer check allows a still no metadata, whatever the policy', async () => {
  const exif = exifFor(POSITION, CAMERA);
  const findings = await checkMade({ policy: 'keep', viewer: await webp(exif), still: await webp(exif) });
  assert.deepEqual(findings, ['img/k/a-still.webp: carries EXIF data, but only the viewer file may']);
});

// ---------------------------------------------------------------------------
// The build.

const WATCH = 'https://youtu.be/aBcD3fGh1_-';
const THUMBNAIL = await solidImage(480, 360, 'jpeg');

/** @type {typeof fetch} */
const host = async (input) =>
  String(input).includes('oembed')
    ? Response.json({ title: 'A clip', thumbnail_url: 'https://i.ytimg.com/vi/aBcD3fGh1_-/hqdefault.jpg' })
    : new Response(new Uint8Array(THUMBNAIL), { headers: { 'content-type': 'image/jpeg' } });

describe('a build', () => {
  /** @type {import('../src/build.js').SiteResult} */
  let stills;
  /** @type {import('../src/build.js').SiteResult} */
  let animations;

  before(async () => {
    const root = temporaryDirectory();
    const picture = await solidImage(1600, 900, 'jpeg');
    write(root, {
      'coffer.yaml': [
        'sites:',
        '  - id: demo',
        '    baseUrl: https://demo.example',
        '    lang: en',
        '    title: Demo',
        '    description: A demo site.',
        '    blogs:',
        '      - { id: journal, dir: content/journal, prefix: journal, title: Journal }',
        '    projects: { dir: content/projects }',
        '',
      ].join('\n'),
      'content/home.md': '---\ntitle: Demo\n---\n\nAbout.\n',
      'content/journal/clip/index.md': `---\ntitle: A clip\ndate: 2026-01-10\ncover: cover.jpg\n---\n\n::video{src="clip.mp4" poster="poster.jpg"}\n\n${WATCH}\n`,
      'content/journal/clip/cover.jpg': picture,
      'content/journal/clip/poster.jpg': await solidImage(800, 450, 'jpeg'),
      'content/journal/clip/clip.mp4': mp4Bytes('clip'),
      'content/projects/tumble/project.yaml':
        'name: Tumble\npitch: Falling joints.\nkind: game\nstatus: in-development\ncard: card.jpg\ntrailer: trailer.mp4\ntrailerPoster: still.jpg\n',
      'content/projects/tumble/index.md': 'The page text.\n',
      'content/projects/tumble/card.jpg': picture,
      'content/projects/tumble/still.jpg': await solidImage(960, 540, 'jpeg'),
      'content/projects/tumble/trailer.mp4': mp4Bytes('trailer'),
      'content/projects/lathe/project.yaml':
        'name: Lathe\npitch: Turns wood.\nkind: tool\nstatus: released\ncard: card.jpg\nrepo: https://github.example/me/lathe\ndocs:\n  source: { path: ../../../tool }\n  github: me/lathe\n  guides:\n    - { dir: docs }\n',
      'content/projects/lathe/index.md': 'The page text.\n',
      'content/projects/lathe/card.jpg': picture,
      'tool/docs/start.md': '# Start\n\nText.\n',
    });
    const config = loadConfig({ configPath: join(root, 'coffer.yaml') });
    const cacheDir = join(root, 'cache');
    const build = async (/** @type {string} */ out) => {
      const [result] = await buildSites(config, { out: join(root, out), cacheDir, now: new Date('2026-06-01T12:00:00Z'), videoFetch: { fetch: host } });
      return /** @type {import('../src/build.js').SiteResult} */ (result);
    };
    stills = await build('stills');
    await addStills(join(cacheDir, 'images'));
    animations = await build('animations');
  });

  /**
   * @param {import('../src/build.js').SiteResult} result
   * @param {string} url Address of a page.
   */
  const page = (result, url) => readFileSync(join(result.outDir, ...url.split('/').filter(Boolean), 'index.html'), 'utf8');

  /**
   * Every address that a page gives as a link preview picture, a poster or the picture of a video.
   *
   * @param {import('../src/build.js').SiteResult} result
   */
  const standIns = (result) => {
    const post = page(result, '/journal/clip/');
    const meta = (/** @type {string} */ url) => /<meta property="og:image" content="https:\/\/demo\.example([^"]+)"/.exec(page(result, url))?.[1] ?? '';
    return {
      cover: meta('/journal/clip/'),
      project: meta('/made/tumble/'),
      docsIndex: meta('/made/lathe/docs/'),
      guide: meta('/made/lathe/docs/start/'),
      trailerPoster: /<video [^>]*loop[^>]* poster="([^"]+)"/.exec(page(result, '/made/tumble/'))?.[1] ?? '',
      authorPoster: /<video controls preload="metadata" poster="([^"]+)"/.exec(post)?.[1] ?? '',
      fetchedPreview: /<img src="([^"]+youtube-preview[^"]+)"/.exec(post)?.[1] ?? '',
    };
  };

  test('of still images shows a variant wherever a still is needed, and lists one frame', () => {
    for (const [place, address] of Object.entries(standIns(stills))) assert.match(address, /^\/img\/.+-(?:480|800|960|1200)\.webp$/, place);
    assert.ok(stills.manifest.images.length > 0);
    for (const image of stills.manifest.images) {
      assert.deepEqual([image.frames, image.durationMs], [1, 0]);
      assert.ok(image.outputs.every((output) => output.role !== 'still'));
    }
  });

  test('of animations shows the still in link previews and video previews', () => {
    const { trailerPoster, authorPoster, ...places } = standIns(animations);
    // The posters of the author are stills.
    for (const address of [trailerPoster, authorPoster]) assert.match(address, /-(?:800|960)\.webp$/);
    for (const [place, address] of Object.entries(places)) {
      assert.match(address, /^\/img\/.+-still\.webp$/, place);
      assert.ok(statSync(join(animations.outDir, ...address.split('/').filter(Boolean))).size > 0, place);
    }
    const preview = new RegExp(`<img src="[^"]+youtube-preview-still\\.webp" srcset="[^" ]+youtube-preview-still\\.webp 480w"`);
    assert.match(page(animations, '/journal/clip/'), preview);
    const videos = animations.manifest.posts[0]?.videos ?? [];
    assert.equal(videos.length, 2);
    assert.deepEqual(videos.map((video) => /-still\.webp$/.test(video.preview ?? '')).sort(), [false, true]);
  });

  test('of animations lists the frames, the duration and the still of each image', () => {
    const moving = animations.manifest.images.filter((image) => !/\/(?:poster|still)\.jpg$/.test(image.source));
    assert.ok(moving.length > 0);
    for (const image of moving) {
      assert.deepEqual([image.frames, image.durationMs], [3, 300]);
      const still = image.outputs.at(-1);
      assert.deepEqual([still?.role, still?.type, still?.width], ['still', 'image/webp', image.width]);
      assert.ok(existsSync(join(animations.outDir, ...(still?.file ?? '').split('/'))));
    }
  });
});
