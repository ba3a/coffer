import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';

import { buildSites } from '../src/build.js';
import { checkSite } from '../src/check/index.js';
import { ConfigError, loadConfig } from '../src/config.js';
import { readWebpInfo } from '../src/images/animation.js';
import { readPublishedMetadata } from '../src/images/metadata.js';
import { createImagePipeline } from '../src/images/pipeline.js';
import { fakeFfmpeg } from './helpers/ffmpeg.js';
import { PHOTO_POSITION, TINY_PNG, geotaggedTiff } from './helpers/images.js';
import { ANIMATION, animatedWebpBytes, gifBytes, mp4Bytes, readWebpContainer, webpWithChunks } from './helpers/media.js';

// Animated GIF and WebP originals are published as animations (specs/media-parity.md, section 4).

const { width: WIDTH, height: HEIGHT, frames: FRAMES, delays: DELAYS, plays: PLAYS } = ANIMATION;
const PIXELS = WIDTH * HEIGHT * FRAMES.length;
const FACTS = { frames: FRAMES.length, durationMs: DELAYS.reduce((sum, delay) => sum + delay, 0), loop: PLAYS };

/**
 * @template T
 * @param {Record<string, string | Uint8Array>} files Relative path (forward slashes) to content.
 * @param {(root: string) => Promise<T>} body
 * @returns {Promise<T>}
 */
async function inTemp(files, body) {
  const root = mkdtempSync(join(tmpdir(), 'coffer-animated-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      const target = join(root, ...name.split('/'));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
    return await body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/**
 * @param {string} path
 * @returns {Promise<Buffer>} The RGBA pixels of all frames.
 */
const pixelsOf = (path) => sharp(readFileSync(path), { animated: true }).ensureAlpha().raw().toBuffer();

/**
 * @param {Buffer} actual RGBA pixels.
 * @param {readonly Buffer[]} frames
 */
function assertSamePixels(actual, frames) {
  const expected = Buffer.concat([...frames]);
  assert.equal(actual.length, expected.length);
  for (let at = 0; at < expected.length; at += 4) {
    assert.equal(actual[at + 3], expected[at + 3], `transparency of pixel ${at / 4}`);
    if (expected[at + 3] !== 0) assert.deepEqual([...actual.subarray(at, at + 3)], [...expected.subarray(at, at + 3)], `colour of pixel ${at / 4}`);
  }
}

for (const [name, file, make] of /** @type {const} */ ([
  ['GIF', 'spin.gif', async () => gifBytes(ANIMATION)],
  ['lossless WebP', 'spin.webp', () => animatedWebpBytes(ANIMATION)],
])) {
  test(`an animated ${name} gets one lossless variant at its own width, a viewer and a still, above the widest width too`, async () => {
    await inTemp({ [file]: await make() }, async (root) => {
      const pipeline = createImagePipeline({ cacheDir: join(root, 'cache'), widths: [16], viewerMaxEdge: 64 });
      const image = await pipeline.process(join(root, file));
      assert.deepEqual([image.width, image.height], [WIDTH, HEIGHT]);
      assert.deepEqual(image.animation, FACTS);
      assert.deepEqual(
        [...image.variants, image.viewer, image.still].map((entry) => [entry?.file, entry?.width, entry?.height]),
        [`spin-${WIDTH}.webp`, 'spin-full.webp', 'spin-still.webp'].map((published) => [published, WIDTH, HEIGHT]),
      );
      for (const entry of [...image.variants, image.viewer]) {
        const path = join(image.dir, entry.file);
        assert.deepEqual(readWebpContainer(readFileSync(path)), { width: WIDTH, height: HEIGHT, frames: FRAMES.length, delays: DELAYS, plays: PLAYS });
        assert.equal(readWebpInfo(readFileSync(path)).lossless, true);
        assertSamePixels(await pixelsOf(path), FRAMES);
      }
      const still = join(image.dir, /** @type {{ file: string }} */ (image.still).file);
      assert.equal(readWebpInfo(readFileSync(still)).frames, 1);
      assertSamePixels(await pixelsOf(still), FRAMES.slice(0, 1));
    });
  });
}

/**
 * A lossy animated WebP of noisy frames, which all differ.
 *
 * @param {number} width
 * @param {number} height
 * @param {number} count
 * @returns {Promise<Buffer>}
 */
function lossyAnimation(width, height, count) {
  const pixels = Buffer.alloc(width * height * count * 3);
  for (let frame = 0; frame < count; frame += 1) {
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) pixels.set([(x + frame * 9) % 256, (y * 3) % 256, (x * y + frame) % 256], ((frame * height + y) * width + x) * 3);
    }
  }
  return sharp(pixels, { raw: { width, height: height * count, channels: 3, pageHeight: height } })
    .webp({ quality: 90, delay: Array.from({ length: count }, () => 40), loop: 0 })
    .toBuffer();
}

test('a lossy WebP is encoded at webpQuality', async () => {
  const original = await lossyAnimation(64, 48, 4);
  assert.equal(readWebpInfo(original).lossless, false);
  await inTemp({ 'noise.webp': original }, async (root) => {
    /** @type {number[]} */
    const sizes = [];
    for (const webpQuality of [10, 90]) {
      const image = await createImagePipeline({ cacheDir: join(root, 'cache'), webpQuality }).process(join(root, 'noise.webp'));
      const written = readFileSync(join(image.dir, image.variants[0]?.file ?? ''));
      assert.deepEqual([readWebpInfo(written).frames, readWebpInfo(written).lossless], [4, false]);
      sizes.push(written.length);
    }
    assert.ok(/** @type {number} */ (sizes[0]) < /** @type {number} */ (sizes[1]), sizes.join(' < '));
  });
});

test('the viewer of an animation carries the position its policy allows, and no other file does', async () => {
  const original = webpWithChunks(await animatedWebpBytes(ANIMATION), { exif: await geotaggedTiff(1) });
  await inTemp({ 'spin.webp': original }, async (root) => {
    const image = await createImagePipeline({ cacheDir: join(root, 'cache') }).process(join(root, 'spin.webp'), { location: 'keep' });
    assert.equal(image.gps?.precision, 'exact');
    const found = await readPublishedMetadata(readFileSync(join(image.dir, image.viewer.file)));
    assert.ok(Math.abs((found.gps?.latitude ?? 0) - PHOTO_POSITION.latitude) < 1e-6);
    for (const entry of [...image.variants, /** @type {{ file: string }} */ (image.still)]) {
      assert.equal((await sharp(join(image.dir, entry.file)).metadata()).exif, undefined, entry.file);
    }
  });
});

test('a still GIF is a still image and downloads as PNG; an animated GIF downloads as GIF', async () => {
  const still = await sharp({ create: { width: 20, height: 10, channels: 3, background: '#468' } }).gif().toBuffer();
  await inTemp({ 'still.gif': still, 'spin.gif': gifBytes(ANIMATION) }, async (root) => {
    const pipeline = createImagePipeline({ cacheDir: join(root, 'cache') });
    const image = await pipeline.process(join(root, 'still.gif'));
    assert.deepEqual([image.animation, image.still, image.viewer.file], [undefined, undefined, 'still-full.jpg']);
    const png = await pipeline.download(join(root, 'still.gif'));
    assert.deepEqual([png.format, png.extension, (await sharp(png.path).metadata()).format], ['png', '.png', 'png']);

    const gif = await pipeline.download(join(root, 'spin.gif'));
    assert.deepEqual([gif.format, gif.mime, gif.extension, gif.width, gif.height], ['gif', 'image/gif', '.gif', WIDTH, HEIGHT]);
    const metadata = await sharp(gif.path, { animated: true }).metadata();
    assert.deepEqual([metadata.format, metadata.pages, metadata.loop], ['gif', FRAMES.length, PLAYS]);
    assertSamePixels(await pixelsOf(gif.path), FRAMES);
    const again = await createImagePipeline({ cacheDir: join(root, 'cache') }).download(join(root, 'spin.gif'));
    assert.deepEqual([again.cached, again.format], [true, 'gif']);
  });
});

/**
 * @param {Buffer} bytes An animated lossless WebP.
 * @returns {Buffer} A copy whose headers are whole and whose frames cannot be decoded.
 */
function withBrokenFrames(bytes) {
  const copy = Buffer.from(bytes);
  for (let at = copy.indexOf('VP8L'); at >= 0; at = copy.indexOf('VP8L', at + 4)) {
    copy.fill(0xff, at + 8 + 5, at + 8 + copy.readUInt32LE(at + 4));
  }
  return copy;
}

test('an animation over maxAnimationPixels is refused before its frames are decoded, with both numbers', async () => {
  const webp = await animatedWebpBytes(ANIMATION);
  await inTemp({ 'spin.webp': webp, 'spin.gif': gifBytes(ANIMATION), 'broken.webp': withBrokenFrames(webp) }, async (root) => {
    const cacheDir = join(root, 'cache');
    const tight = createImagePipeline({ cacheDir, maxAnimationPixels: PIXELS - 1 });
    const message = new RegExp(`the animation has ${PIXELS} pixels \\(${WIDTH}x${HEIGHT}, ${FRAMES.length} frames\\), over the limit of ${PIXELS - 1} \\(images\\.maxAnimationPixels\\)`);
    for (const name of ['spin.webp', 'spin.gif', 'broken.webp']) {
      await assert.rejects(tight.process(join(root, name)), message, name);
      await assert.rejects(tight.download(join(root, name)), message, name);
    }
    const exact = createImagePipeline({ cacheDir, maxAnimationPixels: PIXELS });
    const image = await exact.process(join(root, 'spin.webp'));
    assert.equal(image.animation?.frames, FRAMES.length);
    await assert.rejects(exact.process(join(root, 'broken.webp')), (error) => error instanceof Error && !/over the limit/.test(error.message));
    // The limit is part of the cache key, so a lower one is not answered from the cache.
    const looser = await createImagePipeline({ cacheDir, maxAnimationPixels: PIXELS + 1 }).process(join(root, 'spin.webp'));
    assert.notEqual(looser.key, image.key);
  });
});

/**
 * @param {string} [images] The `images` block of the site.
 * @returns {Record<string, string | Uint8Array>} A site with a tool project whose page is a landing file.
 */
function landingSite(images) {
  return {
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
      ...(images === undefined ? [] : [`    images: ${images}`]),
      '',
    ].join('\n'),
    'content/home.md': '---\ntitle: Demo\n---\n\nAbout.\n',
    'content/journal/first/index.md': '---\ntitle: First\ndate: 2026-01-10\n---\n\nText.\n',
    'content/projects/lathe/project.yaml':
      'name: Lathe\npitch: Turns wood.\nkind: tool\nstatus: released\ncard: card.png\nrepo: https://github.example/me/lathe\nlanding: { file: site/landing.md }\ndocs:\n  source: { path: ../../../tool }\n  github: me/lathe\n  guides:\n    - { dir: docs }\n',
    'content/projects/lathe/card.png': TINY_PNG,
    'tool/site/landing.md': '![The roto in motion](hero.webp)\n',
    'tool/docs/start.md': '# Start\n\nText.\n',
  };
}

/**
 * @param {string} root
 * @returns {Promise<import('../src/build.js').SiteResult>}
 */
async function build(root) {
  const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
    out: join(root, 'out'),
    cacheDir: join(root, 'cache'),
    now: new Date('2026-06-01T12:00:00Z'),
    videoFetch: { fetch: async () => assert.fail('no network') },
    // The roto hero must stay an animated WebP whatever its size: no ffmpeg.
    ffmpeg: fakeFfmpeg({ absent: true }).runner,
  });
  return /** @type {import('../src/build.js').SiteResult} */ (result);
}

/**
 * @param {string} root
 * @returns {Promise<string>} The errors of a build that fails.
 */
async function errorsOf(root) {
  try {
    await build(root);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return assert.fail('the build should have failed');
}

/**
 * Builds a landing page whose hero is the given animation and checks that all its frames are published.
 *
 * @param {Buffer} original
 */
async function assertRotoHero(original) {
  const source = readWebpInfo(original);
  assert.deepEqual([source.width, source.height, source.frames], [774, 570, 48]);
  await inTemp({ ...landingSite(), 'tool/site/hero.webp': original }, async (root) => {
    const result = await build(root);
    const image = result.manifest.images.find((entry) => entry.source.endsWith('hero.webp'));
    assert.ok(image);
    assert.deepEqual([image.width, image.height, image.frames], [774, 570, 48]);
    assert.deepEqual(image.outputs.map((output) => output.role), ['variant', 'viewer', 'still']);
    for (const output of image.outputs) {
      const written = readWebpInfo(readFileSync(join(result.outDir, ...output.file.split('/'))));
      assert.deepEqual([written.width, written.height], [774, 570], output.role);
      if (output.role === 'still') assert.equal(written.frames, 1);
      else assert.deepEqual([written.frames, written.delays, written.loop], [48, source.delays, source.loop], output.role);
    }
    const html = readFileSync(join(result.outDir, 'made', 'lathe', 'index.html'), 'utf8');
    assert.ok(html.includes(`src="${image.outputs[0]?.url}"`) && html.includes('width="774"'));
    const checked = await checkSite(result.outDir, 'demo', { rootDir: root });
    assert.deepEqual(checked.failures, []);
  });
}

test('a landing page with a lossy animated WebP of 774x570 and 48 frames builds with 48 frames', async () => {
  await assertRotoHero(await lossyAnimation(774, 570, 48));
});

const realHero = process.env.COFFER_ROTO_HERO;

test('the real roto hero builds with 48 frames', { skip: realHero ? false : 'COFFER_ROTO_HERO is not set' }, async () => {
  assert.ok(realHero && existsSync(realHero), `COFFER_ROTO_HERO names no file: ${realHero}`);
  await assertRotoHero(readFileSync(realHero));
});

test('a build with an animation over images.maxAnimationPixels fails and gives both numbers', async () => {
  await inTemp({ ...landingSite(`{ maxAnimationPixels: ${PIXELS - 1} }`), 'tool/site/hero.webp': await animatedWebpBytes(ANIMATION) }, async (root) => {
    assert.match(await errorsOf(root), new RegExp(`site/landing\\.md:1:1 image 'hero\\.webp': the animation has ${PIXELS} pixels .* over the limit of ${PIXELS - 1} `));
  });
});

test('an animated poster of a video fails the build with a message, in a text and for a trailer', async () => {
  const files = {
    ...landingSite(),
    'tool/site/landing.md': 'Text.\n',
    'content/journal/clip/index.md': '---\ntitle: A clip\ndate: 2026-01-11\n---\n\n::video{src="clip.mp4" poster="poster.gif"}\n',
    'content/journal/clip/poster.gif': gifBytes(ANIMATION),
    'content/journal/clip/clip.mp4': mp4Bytes('clip'),
    'content/projects/tumble/project.yaml': 'name: Tumble\npitch: Falling joints.\nkind: game\nstatus: in-development\ncard: card.png\ntrailer: trailer.mp4\ntrailerPoster: poster.webp\n',
    'content/projects/tumble/index.md': 'The page text.\n',
    'content/projects/tumble/card.png': TINY_PNG,
    'content/projects/tumble/trailer.mp4': mp4Bytes('trailer'),
    'content/projects/tumble/poster.webp': await animatedWebpBytes(ANIMATION),
  };
  await inTemp(files, async (root) => {
    const errors = await errorsOf(root);
    assert.match(errors, /content\/journal\/clip\/index\.md:6:1 poster "poster\.gif" is animated, but the poster of a video is a still picture/);
    assert.match(errors, /content\/projects\/tumble\/project\.yaml trailerPoster: image 'poster\.webp' is animated, but the poster of a video is a still picture/);
  });
});

/**
 * @param {string} yaml Lines of `project.yaml` after the common ones.
 * @param {Record<string, string | Uint8Array>} extra More files of the game's folder, by name.
 * @returns {Record<string, string | Uint8Array>} The landing site with a game beside the tool.
 */
function siteWithGame(yaml, extra) {
  return {
    ...landingSite(),
    'tool/site/landing.md': 'Text.\n',
    'content/projects/tumble/project.yaml': `name: Tumble\npitch: Falling joints.\nkind: game\nstatus: in-development\n${yaml}`,
    'content/projects/tumble/index.md': 'The page text.\n',
    ...Object.fromEntries(Object.entries(extra).map(([name, content]) => [`content/projects/tumble/${name}`, content])),
  };
}

test('an animated trailerPoster beside an embedded trailer is not shown, so it does not fail the build', async () => {
  const files = siteWithGame('card: card.png\ntrailer: https://youtu.be/aBcD3fGh1_-\ntrailerPoster: poster.gif\n', {
    'card.png': TINY_PNG,
    'poster.gif': gifBytes(ANIMATION),
  });
  await inTemp(files, async (root) => {
    const result = await build(root);
    assert.match(readFileSync(join(result.outDir, 'made', 'tumble', 'index.html'), 'utf8'), /<iframe class="game-embed"/);
  });
});

test('a project with an animated card and an animated GIF screenshot publishes both as animations', async () => {
  const files = siteWithGame('card: card.webp\npressKit:\n  screenshots: [shot.gif]\n', {
    'card.webp': await animatedWebpBytes(ANIMATION),
    'shot.gif': gifBytes(ANIMATION),
  });
  await inTemp(files, async (root) => {
    const result = await build(root);
    /** @param {string} address Site-relative address of a published file. */
    const published = (address) => readFileSync(join(result.outDir, ...address.split('/').filter(Boolean)));
    /** @param {string} name */
    const outputsOf = (name) => {
      const image = result.manifest.images.find((entry) => entry.source.endsWith(name));
      assert.ok(image, name);
      assert.equal(image.frames, FRAMES.length, name);
      return Object.fromEntries(image.outputs.map((output) => [output.role, output.url]));
    };
    const card = outputsOf('card.webp');
    const shot = outputsOf('shot.gif');
    for (const url of [card.variant, shot.variant]) assert.equal(readWebpInfo(published(String(url))).frames, FRAMES.length);
    assert.equal(readWebpInfo(published(String(card.still))).frames, 1);

    const list = published('/made/index.html').toString('utf8');
    assert.ok(list.includes(`<img src="${card.variant}"`), 'the card uses the animated variant');
    const page = published('/made/tumble/index.html').toString('utf8');
    assert.ok(page.includes(`<meta property="og:image" content="https://demo.example${card.still}">`), 'og:image is the still');

    const asset = /<li class="press-asset [\s\S]*?<\/li>/.exec(page)?.[0] ?? '';
    assert.ok(asset.includes(`<img src="${shot.variant}"`), 'the thumbnail uses the animated variant');
    assert.match(asset, /download="tumble-screenshot-01\.gif">[^<]*\(GIF, /);
    const download = result.manifest.projects.find((project) => project.slug === 'tumble')?.downloads[0];
    assert.equal(download?.type, 'image/gif');
    assert.equal((await sharp(published('/made/tumble/press-kit/tumble-screenshot-01.gif')).metadata()).pages, FRAMES.length);

    const checked = await checkSite(result.outDir, 'demo', { rootDir: root });
    assert.deepEqual(checked.failures, []);
  });
});

test('images.maxAnimationPixels defaults to 200000000 and must be a positive integer', async () => {
  await inTemp(landingSite(), async (root) => {
    assert.equal(loadConfig({ configPath: join(root, 'coffer.yaml') }).sites[0]?.images.maxAnimationPixels, 200_000_000);
  });
  await inTemp(landingSite('{ maxAnimationPixels: 0 }'), async (root) => {
    assert.throws(
      () => loadConfig({ configPath: join(root, 'coffer.yaml') }),
      (error) => error instanceof ConfigError && /sites\[0\]\.images\.maxAnimationPixels: must be an integer from 1 /.test(error.message),
    );
  });
});

/** The first child of every picture of an animation, with the address of its still. */
const reducedMotionSource = (/** @type {string} */ still) => `<source media="(prefers-reduced-motion: reduce)" type="image/webp" srcset="${still}">`;

test('every picture of an animation starts with a still for reduced motion, and its feed content is a plain img', async () => {
  const spin = await animatedWebpBytes(ANIMATION);
  const files = {
    ...siteWithGame('card: card.webp\nlogo: logo.gif\nkeyArt: art.webp\nkeyArtAlt: A spinning joint.\npressKit:\n  logos: [mark.webp]\n  screenshots: [shot.gif, still.png]\n', {
      'card.webp': spin,
      'logo.gif': gifBytes(ANIMATION),
      'art.webp': spin,
      'mark.webp': spin,
      'shot.gif': gifBytes(ANIMATION),
      'still.png': TINY_PNG,
    }),
    'content/journal/moving/index.md': [
      '---\ntitle: Moving\ndate: 2026-01-12\nindex: full\n---',
      '![Alone](alone.gif "A caption")',
      'In a [![Linked](linked.webp)](https://example.com/) link.',
      ':::carousel\n![One](one.gif)\n![Two](two.webp)\n:::',
      '![Still](still.png)',
      '',
    ].join('\n\n'),
    'content/journal/moving/alone.gif': gifBytes(ANIMATION),
    'content/journal/moving/linked.webp': spin,
    'content/journal/moving/one.gif': gifBytes(ANIMATION),
    'content/journal/moving/two.webp': spin,
    'content/journal/moving/still.png': TINY_PNG,
  };
  await inTemp(files, async (root) => {
    const result = await build(root);
    /** The still of each animation, by the address of its variant. @type {Map<string, string>} */
    const stills = new Map();
    for (const image of result.manifest.images) {
      const [variant, still] = ['variant', 'still'].map((role) => image.outputs.find((output) => output.role === role)?.url);
      if (variant && still) stills.set(variant, still);
    }
    const outputs = readdirSync(result.outDir, { recursive: true, encoding: 'utf8' }).map((name) => name.replaceAll('\\', '/'));
    const read = (/** @type {string} */ name) => readFileSync(join(result.outDir, ...name.split('/')), 'utf8');

    /** How many pictures of animations and of stills each page shows. @type {Map<string, [number, number]>} */
    const counts = new Map();
    for (const name of outputs.filter((entry) => entry.endsWith('.html'))) {
      for (const [picture] of read(name).matchAll(/<picture>[\s\S]*?<\/picture>/g)) {
        const src = /<img src="([^"]+)"/.exec(picture)?.[1] ?? '';
        const still = stills.get(src);
        const count = counts.get(name) ?? [0, 0];
        counts.set(name, count);
        if (still === undefined) {
          count[1] += 1;
          assert.ok(!picture.includes('prefers-reduced-motion'), `${name}: ${picture}`);
        } else {
          count[0] += 1;
          assert.equal(/^<picture>\s*(<source [^>]*>)/.exec(picture)?.[1], reducedMotionSource(still), `${name}: ${picture}`);
          assert.equal(picture.split('<source ').length - 1, 2, picture);
        }
      }
    }
    assert.deepEqual(counts.get('journal/moving/index.html'), [4, 1], 'a post body with a carousel and a linked picture');
    assert.deepEqual(counts.get('journal/index.html'), [4, 1], 'the post in full on its list page');
    assert.deepEqual(counts.get('made/index.html'), [1, 1], 'project cards');
    assert.deepEqual(counts.get('made/tumble/index.html'), [4, 1], 'logo, key art and press kit thumbnails');
    // A still picture is written as before: one source, then the img, on lines of their own in a template.
    assert.match(read('made/tumble/index.html'), /<picture>\n<source type="image\/webp" srcset="[^"]+" sizes="[^"]+">\n<img /);

    const feeds = outputs.filter((entry) => entry.endsWith('.xml')).map(read).filter((xml) => xml.includes('Moving') && xml.includes('<entry>'));
    assert.ok(feeds.length > 0, 'a feed holds the post');
    for (const feed of feeds) {
      assert.doesNotMatch(feed, /(?:<|&lt;)\/?(?:picture|source)\b/);
      assert.equal(feed.match(/(?:<|&lt;)img /g)?.length, 5);
      assert.ok([...stills.keys()].some((variant) => feed.includes(`https://demo.example${variant}`)), 'the feed shows the animation');
    }
  });
});

test('coffer check fails on a build where a published animation or download was replaced by a still, and names the file', async () => {
  const files = siteWithGame('card: card.webp\npressKit:\n  screenshots: [shot.gif]\n', {
    'card.webp': await animatedWebpBytes(ANIMATION),
    'shot.gif': gifBytes(ANIMATION),
  });
  await inTemp(files, async (root) => {
    const result = await build(root);
    const download = result.manifest.projects.find((project) => project.slug === 'tumble')?.downloads[0];
    assert.deepEqual([download?.frames, download?.durationMs], [FRAMES.length, ANIMATION.delays.reduce((sum, delay) => sum + delay, 0)]);
    assert.deepEqual((await checkSite(result.outDir, 'demo', { rootDir: root })).failures, []);

    const card = result.manifest.images.find((entry) => entry.source.endsWith('card.webp'));
    const variant = card?.outputs.find((entry) => entry.role === 'variant')?.file ?? '';
    const stillWebp = await sharp(ANIMATION.frames[0], { raw: { width: ANIMATION.width, height: ANIMATION.height, channels: 4 } }).webp({ lossless: true }).toBuffer();
    writeFileSync(join(result.outDir, ...variant.split('/')), stillWebp);
    const stillGif = await sharp(ANIMATION.frames[0], { raw: { width: ANIMATION.width, height: ANIMATION.height, channels: 4 } }).gif().toBuffer();
    writeFileSync(join(result.outDir, 'made', 'tumble', 'press-kit', 'tumble-screenshot-01.gif'), stillGif);

    const failures = (await checkSite(result.outDir, 'demo', { rootDir: root })).failures;
    assert.ok(failures.some((failure) => failure.file === variant && /has 1 frame/.test(failure.message)), JSON.stringify(failures));
    assert.ok(
      failures.some((failure) => failure.file === 'made/tumble/press-kit/tumble-screenshot-01.gif' && /has 1 frame/.test(failure.message)),
      JSON.stringify(failures),
    );
  });
});
