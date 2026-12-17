import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';

import { buildSites } from '../src/build.js';
import { ConfigError, loadConfig } from '../src/config.js';
import { cloudflarePages } from '../src/deploy/cloudflare-pages.js';
import { publishBrandFiles } from '../src/plugins/projects/docs/repo-assets.js';
import { createImagePipeline } from '../src/images/pipeline.js';
import { MediaSizeError, assertMediaFileSize } from '../src/media-limit.js';
import { TINY_PNG, noisyImage } from './helpers/images.js';
import { mp4Bytes } from './helpers/media.js';

// The limit on the size of each published media file: site.maxMediaFileBytes.

const MIB = 1024 * 1024;
const LIMIT = 2000;

/**
 * @template T
 * @param {Record<string, string | Uint8Array>} files Relative path (forward slashes) to content.
 * @param {(root: string) => Promise<T>} body
 * @returns {Promise<T>}
 */
async function inTemp(files, body) {
  const root = mkdtempSync(join(tmpdir(), 'coffer-limit-'));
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
 * @param {string} [setting] The lines after `description`, indented by four spaces.
 * @returns {string}
 */
function configOf(setting = `maxMediaFileBytes: ${LIMIT}`) {
  return [
    'sites:',
    '  - id: demo',
    '    baseUrl: https://demo.example',
    '    lang: en',
    '    title: Demo',
    '    description: A demo site.',
    '    typography: { enabled: false }',
    ...(setting === '' ? [] : [`    ${setting}`]),
    '    blogs:',
    '      - { id: journal, dir: content/journal, prefix: journal, title: Journal }',
    '    projects: { dir: content/projects }',
    '',
  ].join('\n');
}

/** @param {Record<string, string | Uint8Array>} [extra] */
function site(extra = {}) {
  return {
    'coffer.yaml': configOf(),
    'content/home.md': '---\ntitle: Demo\n---\n\nAbout.\n',
    'content/journal/first/index.md': '---\ntitle: First\ndate: 2026-01-10\n---\n\nText.\n',
    ...extra,
  };
}

/**
 * @param {string} yaml
 * @param {Record<string, string | Uint8Array>} files More files of the project folder, by name.
 */
function withGame(yaml, files = {}) {
  return site({
    'content/projects/tumble/project.yaml': `name: Tumble\npitch: Falling joints.\nkind: game\nstatus: in-development\ncard: card.png\n${yaml}`,
    'content/projects/tumble/index.md': 'The page text.\n',
    'content/projects/tumble/card.png': TINY_PNG,
    ...Object.fromEntries(Object.entries(files).map(([name, content]) => [`content/projects/tumble/${name}`, content])),
  });
}

/** @param {string} root */
function build(root) {
  return buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
    out: join(root, 'out'),
    cacheDir: join(root, 'cache'),
    now: new Date('2026-06-01T12:00:00Z'),
    videoFetch: { fetch: async () => assert.fail('no network') },
  });
}

/**
 * @param {Record<string, string | Uint8Array>} files
 * @returns {Promise<string>} The message of the failed build.
 */
function failureOf(files) {
  return inTemp(files, async (root) => {
    try {
      await build(root);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    return assert.fail('the build should have failed');
  });
}

/** What every message says: the file, its size and the limit. */
const OVER = new RegExp(`is \\d+(?:\\.\\d)? (?:bytes|KiB|MiB).*over the limit of 2\\.0 KiB \\(${LIMIT} bytes\\)`);

const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60"><!-- ${'x'.repeat(LIMIT * 2)} --><rect width="120" height="60" fill="#c33"/></svg>\n`;

test('a default build with small files passes under a small limit', async () => {
  await inTemp(withGame('trailer: trailer.mp4\n', { 'trailer.mp4': mp4Bytes('small') }), async (root) => {
    await build(root);
    assert.ok(existsSync(join(root, 'out', 'demo', 'made', 'tumble', 'trailer.mp4')));
  });
});

test('a local video of a post over the limit fails the build with its file, size and limit', async () => {
  const message = await failureOf(
    site({
      'content/journal/clip/index.md': '---\ntitle: A clip\ndate: 2026-01-11\n---\n\n::video{src="clip.mp4"}\n',
      'content/journal/clip/clip.mp4': mp4Bytes('v'.repeat(LIMIT * 2)),
    }),
  );
  assert.match(message, /content\/journal\/clip\/index\.md/);
  assert.match(message, /local video "[^"]*clip\.mp4"/);
  assert.match(message, OVER);
});

test('an image variant over the limit fails the build with its file, size and limit', async () => {
  const message = await failureOf(
    site({
      'content/journal/photo/index.md': '---\ntitle: A photo\ndate: 2026-01-11\n---\n\n![A photo.](noise.jpg)\n',
      'content/journal/photo/noise.jpg': await noisyImage(200, 150),
    }),
  );
  assert.match(message, /image file \/img\/[^ ]+\.webp/);
  assert.match(message, /noise\.jpg/);
  assert.match(message, OVER);
});

test('a trailer over the limit fails the build with its file, size and limit', async () => {
  const message = await failureOf(withGame('trailer: trailer.mp4\n', { 'trailer.mp4': mp4Bytes('t'.repeat(LIMIT * 2)) }));
  assert.match(message, /content\/projects\/tumble\/trailer\.mp4/);
  assert.match(message, /\(trailer\): the local video ".*trailer\.mp4" \(published as \/made\/tumble\/trailer\.mp4\)/);
  assert.match(message, OVER);
});

test('a press kit download over the limit fails the build with its file, size and limit', async () => {
  // Noise of four levels: a lossless PNG keeps it, so the download is large and the WebP files are small.
  const size = 128;
  const raw = Buffer.alloc(size * size * 3);
  let state = 7;
  for (let index = 0; index < raw.length; index += 1) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    raw[index] = 100 + ((state >> 16) & 3);
  }
  const flat = await sharp(raw, { raw: { width: size, height: size, channels: 3 } }).png().toBuffer();
  assert.ok(flat.length > LIMIT * 2);
  const message = await failureOf(withGame('pressKit:\n  screenshots: [shot.png]\n', { 'shot.png': flat }));
  assert.match(message, /the download \/made\/tumble\/press-kit\/tumble-screenshot-01\.png \(from [^)]*shot\.png\)/);
  assert.match(message, OVER);
});

test('an SVG logo of a press kit over the limit fails the build with its file, size and limit', async () => {
  const message = await failureOf(withGame('pressKit:\n  logos: [logo.svg]\n', { 'logo.svg': LOGO_SVG }));
  assert.match(message, /logo\.svg: the SVG logo \(published as \/made\/tumble\/press-kit\/tumble-logo-01\.svg\)/);
  assert.match(message, OVER);
});

test('a limit of null and a larger limit publish the same files', async () => {
  for (const setting of ['maxMediaFileBytes: null', `maxMediaFileBytes: ${MIB}`]) {
    const files = { ...withGame('trailer: trailer.mp4\n', { 'trailer.mp4': mp4Bytes('t'.repeat(LIMIT * 2)) }), 'coffer.yaml': configOf(setting) };
    await inTemp(files, async (root) => {
      await build(root);
      assert.ok(readFileSync(join(root, 'out', 'demo', 'made', 'tumble', 'trailer.mp4')).length > LIMIT, setting);
    });
  }
});

test('the pipeline guards every file that publish and publishDownload copy: variants, viewer, still and downloads', async () => {
  await inTemp({ 'noise.jpg': await noisyImage(600, 400) }, async (root) => {
    const original = join(root, 'noise.jpg');
    const options = { cacheDir: join(root, 'cache'), widths: [100], viewerMaxEdge: 600 };
    const image = await createImagePipeline(options).process(original);
    const sizes = [...image.variants, image.viewer].map((file) => readFileSync(join(image.dir, file.file)).length);
    const [variantSize = 0, viewerSize = 0] = sizes;
    assert.ok(variantSize < viewerSize, sizes.join(' < '));

    // The variant fits, the viewer does not.
    const limited = createImagePipeline({ ...options, maxFileBytes: variantSize });
    assert.throws(() => limited.publish(image, join(root, 'out-a')), (error) => error instanceof MediaSizeError && /noise-full\.jpg/.test(error.message) && OVER_ANY.test(error.message));
    // Without a limit, and with exactly the size of the largest file, it publishes.
    createImagePipeline({ ...options, maxFileBytes: null }).publish(image, join(root, 'out-b'));
    createImagePipeline({ ...options, maxFileBytes: viewerSize }).publish(image, join(root, 'out-c'));
    assert.ok(existsSync(join(root, 'out-c', 'img', image.key, 'noise-full.jpg')));

    const download = await createImagePipeline(options).download(original);
    const tight = createImagePipeline({ ...options, maxFileBytes: 10 });
    assert.throws(() => tight.publishDownload(download, join(root, 'out-d'), '/made/noise.jpg'), (error) => error instanceof MediaSizeError && /the download \/made\/noise\.jpg/.test(error.message));
    assert.equal(existsSync(join(root, 'out-d')), false, 'nothing is copied');
  });
});

const OVER_ANY = /is [\d.]+ (?:bytes|KiB|MiB).*over the limit of/;

test('assertMediaFileSize names the file, its size and the limit, and a null limit allows any size', () => {
  assert.throws(
    () => assertMediaFileSize({ file: 'big.mp4', limit: 25 * MIB, name: 'the video big.mp4', size: 26 * MIB }),
    /the video big\.mp4 is 26\.0 MiB \(27262976 bytes\), over the limit of 25\.0 MiB \(26214400 bytes\)/,
  );
  assertMediaFileSize({ file: 'big.mp4', limit: null, name: 'x', size: 26 * MIB });
  assertMediaFileSize({ file: 'big.mp4', limit: 25 * MIB, name: 'x', size: 25 * MIB });
});

// The default and the setting.

/** @param {string} setting @param {object} [deploy] */
function limitOf(setting, deploy) {
  return inTemp(
    { 'coffer.yaml': configOf(setting) + (deploy === undefined ? '' : `    deploy: ${JSON.stringify(deploy)}\n`) },
    async (root) => loadConfig({ configPath: join(root, 'coffer.yaml') }).sites[0]?.maxMediaFileBytes,
  );
}

test('without a deploy block the limit is 25 MiB; a site can change it or turn it off', async () => {
  assert.equal(await limitOf(''), 25 * MIB);
  assert.equal(await limitOf('maxMediaFileBytes: 1000'), 1000);
  assert.equal(await limitOf('maxMediaFileBytes: null'), null);
});

test('with a deploy block the default is the limit of the strategy: 25 MiB for cloudflare-pages', async () => {
  assert.equal(cloudflarePages.maxFileBytes, 25 * MIB);
  const deploy = { strategy: 'cloudflare-pages', project: 'demo' };
  assert.equal(await limitOf('', deploy), 25 * MIB);
  assert.equal(await limitOf('maxMediaFileBytes: 99', deploy), 99);
  assert.equal(await limitOf('maxMediaFileBytes: null', deploy), null);
});

test('the default comes from the strategy of the registry', async () => {
  const harbor = { ...cloudflarePages, name: 'harbor', maxFileBytes: 12345 };
  await inTemp({ 'coffer.yaml': `${configOf('')}    deploy: { strategy: harbor, project: demo }\n` }, async (root) => {
    const config = loadConfig({ configPath: join(root, 'coffer.yaml'), registry: { harbor } });
    assert.equal(config.sites[0]?.maxMediaFileBytes, 12345);
  });
});

test('a limit that is not a positive integer is a configuration problem', async () => {
  for (const value of ['0', '-5', '1.5', '"big"', 'true']) {
    await inTemp({ 'coffer.yaml': configOf(`maxMediaFileBytes: ${value}`) }, async (root) => {
      assert.throws(
        () => loadConfig({ configPath: join(root, 'coffer.yaml') }),
        (error) => error instanceof ConfigError && /maxMediaFileBytes: must be a positive integer \(bytes\), or null for no limit/.test(error.message),
        value,
      );
    });
  }
});

test('a brand file of a docs source over the limit is a problem and is not copied', async () => {
  await inTemp({ 'src/brand/big.png': TINY_PNG, 'src/brand/small.txt': 'x' }, async (root) => {
    const fetched = /** @type {any} */ ({ root: join(root, 'src'), slug: 'src', source: { type: 'path' }, github: 'me/src' });
    const publish = (/** @type {number | null} */ maxFileBytes, /** @type {string} */ out) =>
      publishBrandFiles({ fetched, dir: 'brand', slug: 'tumble', outDir: join(root, out), claims: new Map(), maxFileBytes });
    const limited = publish(TINY_PNG.length - 1, 'out-a');
    assert.equal(limited.problems.length, 1);
    assert.match(limited.problems[0] ?? '', /big\.png of the project "tumble" is \d+ bytes, over the limit of \d+ bytes/);
    assert.deepEqual(limited.published, ['/assets/tumble/small.txt']);
    assert.equal(existsSync(join(root, 'out-a', 'assets', 'tumble', 'big.png')), false);
    assert.deepEqual(publish(null, 'out-b').problems, []);
    assert.deepEqual(publish(TINY_PNG.length, 'out-c').problems, []);
  });
});
