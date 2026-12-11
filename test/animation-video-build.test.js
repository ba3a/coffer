import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { buildSites } from '../src/build.js';
import { ReportError } from '../src/report.js';
import { checkImages } from '../src/check/output-images.js';
import { loadConfig } from '../src/config.js';
import { readWebm } from '../src/video/webm.js';
import { fakeFfmpeg } from './helpers/ffmpeg.js';
import { TINY_PNG } from './helpers/images.js';
import { ANIMATION, animatedWebpBytes, vp9WebmBytes } from './helpers/media.js';

// The build converts large animations to video (specs/media-parity.md, section 4.7).
// Every test injects a fake ffmpeg: none depends on the ffmpeg of the machine.

const WIDTH = 8;
const HEIGHT = 6;
const DELAYS = [40, 10, 250];
const DURATION = 300;

/**
 * @param {readonly number[]} color
 * @returns {Buffer}
 */
function frameOf(color) {
  const pixels = Buffer.alloc(WIDTH * HEIGHT * 4);
  for (let at = 0; at < pixels.length; at += 4) pixels.set([...color, 255], at);
  return pixels;
}

/** An opaque animation that plays for ever: it can become a video. */
const CONVERTIBLE = () =>
  animatedWebpBytes({ width: WIDTH, height: HEIGHT, frames: [frameOf([220, 20, 20]), frameOf([20, 160, 40]), frameOf([30, 50, 200])], delays: DELAYS, plays: 0 });

/** @type {string[]} */
const directories = [];
after(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
});

/** @returns {string} */
function temporaryDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'coffer-animation-build-'));
  directories.push(directory);
  return directory;
}

/** The pages of the site and the source file of the text on each, for every Markdown surface. */
const TEXTS = Object.freeze([
  { surface: 'post-body', file: 'content/journal/walk/index.md', url: '/journal/walk/' },
  { surface: 'home-page', file: 'content/home.md', url: '/' },
  { surface: 'project-page', file: 'content/projects/tumble/index.md', url: '/made/tumble/' },
  { surface: 'press-kit-short', file: 'content/projects/tumble/project.yaml', url: '/made/tumble/' },
  { surface: 'press-kit-long', file: 'content/projects/tumble/project.yaml', url: '/made/tumble/' },
  { surface: 'landing-file', file: 'tool/site/landing.md', url: '/made/lathe/' },
  { surface: 'guide', file: 'tool/docs/start.md', url: '/made/lathe/docs/start/' },
  { surface: 'readme-section', file: 'tool/README.md', url: '/made/lathe/' },
]);

/**
 * Writes a site that shows the animation `{name}.webp` on the given surface,
 * with a cover, a project card, a CV photo, a press kit screenshot and an image
 * in a link, all of them animated.
 *
 * @param {object} [options]
 * @param {string} [options.threshold] The value of `images.animationToVideoBytes`, as YAML (default 1: every animation is large).
 * @param {string} [options.extra] More site settings, as YAML lines.
 * @param {Buffer} [options.animation] The animation (default one that can become a video).
 * @param {boolean} [options.templates] Whether the template pictures are animated too (default true).
 * @returns {Promise<string>} The root of the site.
 */
async function writeSite({ threshold = '1', extra = '', animation, templates = true } = {}) {
  const root = temporaryDirectory();
  const bytes = animation ?? (await CONVERTIBLE());
  /** @param {string} slug */
  const image = (slug) => `![Spin ${slug}](${slug}.webp)`;
  /** @param {string} text */
  const indented = (text) => `    ${text}`;
  /** @type {Record<string, string | Buffer>} */
  const files = {
    'coffer.yaml': [
      'sites:',
      '  - id: demo',
      '    baseUrl: https://demo.example',
      '    typography: { enabled: false }',
      '    lang: en',
      '    title: Demo',
      '    description: A demo site.',
      `    images: { animationToVideoBytes: ${threshold} }`,
      ...(extra === '' ? [] : [extra]),
      '    blogs:',
      '      - { id: journal, dir: content/journal, prefix: journal, title: Journal }',
      '    projects: { dir: content/projects }',
      '',
    ].join('\n'),
    'content/home.md': `---\ntitle: Demo\n---\n\n${image('home-page')}\n\n[${image('linked')}](https://example.org/)\n`,
    'content/journal/walk/index.md': `---\ntitle: Walk\ndate: 2026-02-10\n${templates ? 'cover: cover.webp\n' : ''}---\n\n${image('post-body')}\n`,
    'content/projects/tumble/project.yaml': [
      'name: Tumble',
      'pitch: Falling joints.',
      'kind: game',
      'status: in-development',
      `card: ${templates ? 'card.webp' : 'card.png'}`,
      'pressKit:',
      '  shortDescription: |',
      indented(image('press-kit-short')),
      '  longDescription: |',
      indented(image('press-kit-long')),
      ...(templates ? ['  screenshots: [shot.webp]'] : []),
      '',
    ].join('\n'),
    'content/projects/tumble/index.md': `${image('project-page')}\n`,
    'content/projects/tumble/card.png': TINY_PNG,
    'content/projects/lathe/project.yaml': [
      'name: Lathe',
      'pitch: Turns wood.',
      'kind: tool',
      'status: released',
      'card: card.png',
      'repo: https://github.example/me/lathe',
      'landing: { file: site/landing.md }',
      'docs:',
      '  source: { path: ../../../tool }',
      '  github: me/lathe',
      '  guides:',
      '    - { dir: docs }',
      '',
    ].join('\n'),
    'content/projects/lathe/card.png': TINY_PNG,
    'tool/site/landing.md': `${image('landing-file')}\n\n::readme{section="Media"}\n`,
    'tool/docs/start.md': `# Start\n\n${image('guide')}\n`,
    'tool/README.md': `# Lathe\n\n## Media\n\n${image('readme-section')}\n`,
    'content/cv.yaml': `basics:\n  name: Demo Person\n${templates ? '  image: photo.webp\n' : ''}`,
  };
  for (const { surface, file } of TEXTS) files[`${dirname(file)}/${surface}.webp`] = bytes;
  files['content/linked.webp'] = bytes;
  if (templates) {
    files['content/journal/walk/cover.webp'] = bytes;
    files['content/projects/tumble/card.webp'] = bytes;
    files['content/projects/tumble/shot.webp'] = bytes;
    files['content/photo.webp'] = bytes;
  }
  for (const [name, content] of Object.entries(files)) {
    const target = join(root, ...name.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return root;
}

/**
 * @param {string} root
 * @param {import('../src/video/ffmpeg.js').FfmpegRunner} ffmpeg
 */
async function build(root, ffmpeg) {
  const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
    out: join(root, 'out'),
    cacheDir: join(root, '.cache'),
    reportDir: join(root, '.coffer'),
    now: new Date('2026-06-01T12:00:00Z'),
    videoFetch: { fetch: async () => assert.fail('no network') },
    ffmpeg,
  });
  assert.ok(result);
  const report = JSON.parse(readFileSync(join(root, '.coffer', 'report.json'), 'utf8'));
  return { result, report };
}

/**
 * @param {import('../src/build.js').SiteResult} result
 * @param {string} url
 */
function pageOf(result, url) {
  return readFileSync(join(result.outDir, ...url.split('/').filter(Boolean), 'index.html'), 'utf8');
}

/**
 * The manifest entries of an original.
 *
 * @param {import('../src/build.js').SiteResult} result
 * @param {string} source
 */
function entriesOf(result, source) {
  return result.manifest.images.filter((entry) => entry.source === source);
}

/** The surfaces whose texts have no viewer: their videos get no link to it. */
const WITHOUT_VIEWER = new Set(['readme-section', 'press-kit-short', 'press-kit-long']);

/**
 * The list of images a page gives the viewer, or null.
 *
 * @param {string} html
 * @returns {{ images: import('../src/markdown/render.js').ViewerImage[] } | null}
 */
function viewerDataOf(html) {
  const match = /<script type="application\/json" id="coffer-viewer">(.*?)<\/script>/s.exec(html);
  return match ? JSON.parse(/** @type {string} */ (match[1])) : null;
}

/** The template pictures and the image in a link, with the reason each one is not convertible. */
const REFUSED = Object.freeze([
  ['content/journal/walk/cover.webp', 'it is the cover of a post'],
  ['content/projects/tumble/card.webp', 'it is the card picture of the project'],
  ['content/projects/tumble/shot.webp', 'it is a thumbnail of the press kit'],
  ['content/photo.webp', 'it is the photo of the CV, a picture of the page template'],
  ['content/linked.webp', 'it is inside a link'],
]);

test('a large animation becomes a video on every Markdown surface, and the manifest and the report record it', async () => {
  const root = await writeSite();
  const ffmpeg = fakeFfmpeg();
  const { result, report } = await build(root, ffmpeg.runner);

  for (const { surface, file, url } of TEXTS) {
    const source = `${dirname(file)}/${surface}.webp`;
    const entries = entriesOf(result, source);
    assert.equal(entries.length, 1, `${surface}: one manifest entry`);
    const entry = /** @type {import('../src/build.js').ManifestImage} */ (entries[0]);
    assert.deepEqual(entry.conversion && { video: entry.conversion.video, reason: entry.conversion.reason, threshold: entry.conversion.threshold }, { video: true, reason: null, threshold: 1 }, surface);
    assert.deepEqual([entry.frames, entry.durationMs], [3, DURATION]);
    const video = entry.outputs.filter((output) => output.type === 'video/webm');
    assert.deepEqual(video.map((output) => output.role), ['variant', 'viewer'], `${surface}: the video is the variant and the viewer file`);
    const still = entry.outputs.find((output) => output.role === 'still');
    assert.equal(still?.type, 'image/webp');
    const address = /** @type {(typeof video)[number]} */ (video[0]).url;
    assert.ok(address.endsWith(`/${surface}.webm`), address);
    const info = readWebm(readFileSync(join(result.outDir, ...address.split('/').filter(Boolean))));
    assert.deepEqual([info.frameCount, info.durationMs, info.width, info.height], [3, DURATION, WIDTH, HEIGHT]);

    const html = pageOf(result, url);
    const tag = new RegExp(`<video [^>]*aria-label="Spin ${surface}"[^>]*>`).exec(html)?.[0];
    assert.ok(tag, `${url} shows the video of ${surface}`);
    assert.match(tag, / loop/, 'the animation plays for ever');
    assert.match(tag, /data-video-animation/);
    assert.ok(tag.includes(`poster="${still?.url}"`), 'the still is the poster');
    assert.ok(html.includes(`<source src="${address}" type="video/webm">`), `${url} plays ${address}`);
    const open = new RegExp(`<a href="${address}" class="viewer-open" data-viewer="(\\d+)">Open in the viewer</a>`).exec(html);
    const listed = viewerDataOf(html)?.images.filter((item) => item.src === address) ?? [];
    if (WITHOUT_VIEWER.has(surface)) {
      assert.equal(open, null, `${surface}: a text without a viewer has no link to it`);
      assert.deepEqual(listed, [], `${surface}: nor a slide`);
    } else {
      assert.ok(open, `${surface}: a link below the video opens it in the viewer`);
      const slide = viewerDataOf(html)?.images[Number(open[1])];
      assert.deepEqual(
        slide && { type: slide.type, src: slide.src, poster: slide.poster, loop: slide.loop, width: slide.width, height: slide.height, alt: slide.alt },
        { type: 'video', src: address, poster: still?.url, loop: true, width: WIDTH, height: HEIGHT, alt: `Spin ${surface}` },
        `${surface}: the viewer lists the video as a video slide at the place of its link`,
      );
    }
    assert.ok(report.largeAnimations.some((/** @type {any} */ item) => item.source === source && item.video === true), `the report lists ${source}`);
  }
  assert.equal(ffmpeg.calls.encodes.length, TEXTS.length, 'ffmpeg encodes each converted animation once');
  assert.equal(ffmpeg.calls.probes, 1, 'ffmpeg is asked once per build');

  for (const [source, reason] of REFUSED) {
    const entries = entriesOf(result, source);
    assert.ok(entries.length > 0, `${source} is published`);
    for (const entry of entries) {
      assert.equal(entry.conversion?.video, false, source);
      assert.equal(entry.conversion?.reason, reason, source);
      assert.ok(entry.outputs.every((output) => output.type !== 'video/webm'), `${source} has no video`);
    }
    const warning = result.warnings.find((message) => message.includes(`"${source}"`));
    assert.ok(warning, `a warning names ${source}`);
    assert.match(warning, /stays an animated WebP of .* over images\.animationToVideoBytes \(1 bytes\), because /);
    assert.ok(warning.endsWith(reason), warning);
    assert.ok(report.largeAnimations.some((/** @type {any} */ item) => item.source === source && item.video === false && item.reason === reason), `the report lists ${source}`);
  }
  // The linked image stays a picture in its link.
  assert.match(pageOf(result, '/'), /<a href="https:\/\/example\.org\/"><picture>/);

  // coffer check accepts the build.
  const checked = await checkImages(result.outDir, result.manifest, { rootDir: root });
  assert.deepEqual(checked.findings, []);
});

test('on a list page of full posts the videos of animations count on in the one viewer of the page', async () => {
  const root = temporaryDirectory();
  const spin = await CONVERTIBLE();
  /** @type {Record<string, string | Buffer>} */
  const files = {
    'coffer.yaml': [
      'sites:',
      '  - id: demo',
      '    baseUrl: https://demo.example',
      '    lang: en',
      '    title: Demo',
      '    description: A demo site.',
      '    images: { animationToVideoBytes: 1 }',
      '    blogs:',
      '      - { id: journal, dir: content/journal, prefix: journal, title: Journal, index: full }',
      '',
    ].join('\n'),
    'content/journal/newer/index.md': '---\ntitle: Newer\ndate: 2026-02-11\n---\n\n![Photo newer](photo.png)\n\n![Spin newer](spin.webp)\n',
    'content/journal/newer/photo.png': TINY_PNG,
    'content/journal/newer/spin.webp': spin,
    'content/journal/older/index.md': '---\ntitle: Older\ndate: 2026-02-10\n---\n\n![Spin older](spin.webp)\n\n![Photo older](photo.png)\n',
    'content/journal/older/photo.png': TINY_PNG,
    'content/journal/older/spin.webp': spin,
  };
  for (const [name, content] of Object.entries(files)) {
    const target = join(root, ...name.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  const { result } = await build(root, fakeFfmpeg().runner);
  const html = pageOf(result, '/journal/');
  const data = viewerDataOf(html);
  assert.ok(data, 'the list page has a viewer');
  assert.deepEqual(
    data.images.map((image) => [image.type ?? 'image', image.alt]),
    [
      ['image', 'Photo newer'],
      ['video', 'Spin newer'],
      ['video', 'Spin older'],
      ['image', 'Photo older'],
    ],
  );
  const links = [...html.matchAll(/<a href="([^"]+)" class="viewer-(?:link|open)" data-viewer="(\d+)"/g)];
  assert.deepEqual(links.map((link) => Number(link[2])), [0, 1, 2, 3], 'the n-th link of the page opens the n-th slide');
  assert.deepEqual(
    links.map((link) => link[1]),
    data.images.map((image) => image.src),
  );
  // Each post page keeps its own list, which starts at 0.
  const older = pageOf(result, '/journal/older/');
  assert.deepEqual([...older.matchAll(/data-viewer="(\d+)"/g)].map((match) => Number(match[1])), [0, 1]);
  assert.equal(viewerDataOf(older)?.images[0]?.type, 'video');
});

test('without a usable ffmpeg a large animation stays an animated WebP, with a warning that gives the size, the threshold and the reason', async () => {
  for (const [given, reason] of /** @type {const} */ ([
    [{ absent: true }, 'ffmpeg does not run: ffmpeg was not found on the PATH'],
    [{ vp9: false }, 'ffmpeg 7.1.1 has no libvpx-vp9 encoder'],
  ])) {
    const root = await writeSite({ templates: false });
    const ffmpeg = fakeFfmpeg(given);
    const { result, report } = await build(root, ffmpeg.runner);
    assert.equal(ffmpeg.calls.encodes.length, 0);
    const source = 'content/journal/walk/post-body.webp';
    const [entry] = entriesOf(result, source);
    assert.ok(entry?.conversion);
    assert.deepEqual([entry.conversion.video, entry.conversion.reason, entry.conversion.threshold], [false, reason, 1]);
    assert.ok(entry.conversion.bytes > 1);
    assert.deepEqual(entry.outputs.map((output) => [output.role, output.type]), [['variant', 'image/webp'], ['viewer', 'image/webp'], ['still', 'image/webp']]);
    assert.ok(result.warnings.includes(
      `content/journal/walk/index.md: the animation "${source}" stays an animated WebP of ${entry.conversion.bytes} bytes, over images.animationToVideoBytes (1 bytes), because ${reason}`,
    ));
    // Each Markdown surface, and the image in a link.
    assert.equal(report.largeAnimations.filter((/** @type {any} */ item) => item.video === false).length, TEXTS.length + 1);
    assert.match(pageOf(result, '/journal/walk/'), /<picture>/);
    assert.deepEqual((await checkImages(result.outDir, result.manifest, { rootDir: root })).findings, []);
  }
});

test('an animation that is not convertible stays an animated WebP with a warning that gives the reason', async () => {
  // The animation of the fixtures has transparent pixels.
  const root = await writeSite({ templates: false, animation: await animatedWebpBytes(ANIMATION) });
  const ffmpeg = fakeFfmpeg();
  const { result, report } = await build(root, ffmpeg.runner);
  assert.equal(ffmpeg.calls.encodes.length, 0);
  const [entry] = entriesOf(result, 'content/home-page.webp');
  assert.equal(entry?.conversion?.video, false);
  assert.match(entry?.conversion?.reason ?? '', /transparency/);
  assert.ok(result.warnings.some((message) => message.startsWith('content/home.md: the animation "content/home-page.webp" stays an animated WebP') && message.includes('because it has transparency')));
  assert.ok(report.largeAnimations.every((/** @type {any} */ item) => item.video === false));
});

test('an animation not larger than the threshold, or a site that turns conversion off, keeps the animated WebP without a warning', async () => {
  for (const threshold of ['5242880', 'null']) {
    const root = await writeSite({ threshold, templates: false });
    const ffmpeg = fakeFfmpeg();
    const { result, report } = await build(root, ffmpeg.runner);
    assert.equal(ffmpeg.calls.encodes.length, 0, threshold);
    if (threshold === 'null') assert.equal(ffmpeg.calls.probes, 0, 'conversion off: ffmpeg is not asked');
    assert.ok(result.manifest.images.every((entry) => entry.conversion === undefined && entry.outputs.every((output) => output.type !== 'video/webm')));
    assert.ok(!result.warnings.some((message) => message.includes('animationToVideoBytes')), threshold);
    assert.deepEqual(report.largeAnimations, []);
    assert.deepEqual(result.largeAnimations, []);
  }
});

test('the default threshold is 5 MiB', async () => {
  const root = await writeSite({ templates: false });
  const config = loadConfig({ configPath: join(root, 'coffer.yaml') });
  writeFileSync(join(root, 'coffer.yaml'), readFileSync(join(root, 'coffer.yaml'), 'utf8').replace(/^ {4}images: .*\n/m, ''));
  assert.equal(config.sites[0]?.images.animationToVideoBytes, 1);
  assert.equal(loadConfig({ configPath: join(root, 'coffer.yaml') }).sites[0]?.images.animationToVideoBytes, 5 * 1024 * 1024);
});

test('a failed ffmpeg run fails the build and names each image', async () => {
  const root = await writeSite({ templates: false });
  await assert.rejects(build(root, fakeFfmpeg({ fail: true }).runner), (error) => {
    assert.ok(error instanceof ReportError, String(error));
    assert.ok(
      error.errors.includes("content/journal/walk/index.md:6:1 image 'post-body.webp': cannot process the image: ffmpeg failed to encode the animation: exit code 1: Conversion failed!"),
      error.message,
    );
    assert.equal(error.errors.filter((message) => message.includes('ffmpeg failed')).length, TEXTS.length);
    return true;
  });
  const report = JSON.parse(readFileSync(join(root, '.coffer', 'report.json'), 'utf8'));
  assert.equal(report.errors.filter((/** @type {any} */ item) => /ffmpeg failed/.test(item.message)).length, TEXTS.length);
});

test('the media size limit applies to a converted video', async () => {
  const root = await writeSite({ templates: false, extra: '    maxMediaFileBytes: 1' });
  await assert.rejects(build(root, fakeFfmpeg().runner), /the image file \/img\/[0-9a-f]+\/[a-z-]+\.webm \(from .*\) is \d+ bytes, over the limit of 1 bytes/);
});

test('coffer check fails when a converted video is replaced, or has other frames or another duration', async () => {
  const root = await writeSite({ templates: false });
  const { result } = await build(root, fakeFfmpeg().runner);
  const [entry] = entriesOf(result, 'content/home-page.webp');
  const output = entry?.outputs.find((item) => item.type === 'video/webm');
  assert.ok(output);
  const path = join(result.outDir, ...output.file.split('/'));
  const original = readFileSync(path);
  /** @param {Buffer} bytes */
  const findingsWith = async (bytes) => {
    writeFileSync(path, bytes);
    try {
      return (await checkImages(result.outDir, result.manifest, { rootDir: root })).findings.filter((finding) => finding.file === output.file).map((finding) => finding.message);
    } finally {
      writeFileSync(path, original);
    }
  };
  assert.deepEqual(await findingsWith(original), []);

  const replaced = await findingsWith(await CONVERTIBLE());
  assert.ok(replaced.some((message) => message.startsWith('is not the WebM video the manifest lists')), replaced.join('\n'));

  const fewer = await findingsWith(vp9WebmBytes({ width: WIDTH, height: HEIGHT, delays: [50, 250] }));
  assert.ok(fewer.some((message) => message === 'has 2 frames, but the animation it was made from must have 3 frames (the manifest lists 3)'), fewer.join('\n'));

  const longer = await findingsWith(vp9WebmBytes({ width: WIDTH, height: HEIGHT, delays: [40, 10, 500] }));
  assert.ok(longer.some((message) => message === `lasts 550 ms, but the manifest says ${DURATION} ms`), longer.join('\n'));

  const other = await findingsWith(vp9WebmBytes({ width: WIDTH, height: HEIGHT, delays: DELAYS, codec: 'V_VP8' }));
  assert.ok(other.some((message) => message.startsWith('has the codec V_VP8')), other.join('\n'));

  // A manifest that lists animated WebP files for an image it says became a video is caught too.
  const claimed = structuredClone(result.manifest);
  const image = claimed.images.find((item) => item.source === 'content/home-page.webp');
  assert.ok(image);
  image.outputs = image.outputs.map((item) => (item.type === 'video/webm' ? { ...item, type: 'image/webp' } : item));
  const messages = (await checkImages(result.outDir, claimed)).findings.map((finding) => finding.message);
  assert.ok(messages.some((message) => /the manifest says the animation became a video, but this variant is image\/webp/.test(message)), messages.join('\n'));
  assert.ok(existsSync(path));
});
