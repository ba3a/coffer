import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

import { MAX_WIDTH, SHOTS, findLeaks, main, processImage } from '../scripts/screenshots.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const script = join(root, 'scripts/screenshots.js');
const templates = join(root, 'templates');

/** All images under templates/ ship in the package, so together they stay small. */
const BUDGET = 2 * 1024 * 1024;

const IMAGE_RE = /\.(jpe?g|png|webp|gif|avif|heic|heif|tiff?|svg|ico)$/i;

/**
 * @param {string} dir
 * @returns {Promise<{ total: number, tagged: string[] }>} The size of all images below `dir`, and those that carry metadata.
 */
async function inspectImages(dir) {
  let total = 0;
  /** @type {string[]} */
  const tagged = [];
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !IMAGE_RE.test(entry.name)) continue;
    const file = join(entry.parentPath, entry.name);
    const name = relative(dir, file).split(sep).join('/');
    total += statSync(file).size;
    if (/\.svg$/i.test(file)) {
      if (/<metadata|xmpmeta|<rdf:/i.test(readFileSync(file, 'utf8'))) tagged.push(`${name}: metadata`);
      continue;
    }
    // sharp cannot read an icon, so one cannot be proven clean and fails here.
    const found = metadataOf(await sharp(readFileSync(file)).metadata());
    if (found.length > 0) tagged.push(`${name}: ${found.join(', ')}`);
  }
  return { total, tagged };
}

/**
 * @param {import('sharp').Metadata} metadata
 * @returns {string[]} The kinds of metadata that are present.
 */
function metadataOf(metadata) {
  const found = /** @type {Record<string, any>} */ (metadata);
  return ['exif', 'xmp', 'iptc', 'comments'].filter((key) => found[key] !== undefined);
}

/**
 * @returns {Promise<Buffer>} A wide JPEG that carries EXIF, XMP and IPTC data.
 */
async function taggedJpeg() {
  const jpeg = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: '#886644' } })
    .withExif({ IFD0: { Artist: 'Sam Example' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '1/1 0/1 0/1' } })
    .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"></x:xmpmeta>')
    .jpeg()
    .toBuffer();
  // sharp cannot write IPTC, so the APP13 segment is made here: one caption record.
  const record = Buffer.from([0x1c, 0x02, 0x78, 0x00, 0x02, 0x68, 0x69, 0x00]);
  const body = Buffer.concat([
    Buffer.from('Photoshop 3.0\0', 'latin1'),
    Buffer.from('8BIM', 'latin1'),
    Buffer.from([0x04, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, record.length - 1]),
    record,
  ]);
  const head = Buffer.from([0xff, 0xed, 0x00, 0x00]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)]);
}

/** @returns {import('../scripts/screenshots.js').Io & { text: () => string }} */
function capture() {
  /** @type {string[]} */
  const lines = [];
  return { out: (text) => void lines.push(text), err: (text) => void lines.push(text), text: () => lines.join('') };
}

/**
 * A stand-in for Playwright: every action succeeds, and a screenshot is a PNG with metadata.
 *
 * @param {{ visible?: (gotos: string[]) => string }} [options] What the page shows as text.
 */
async function fakePlaywright(options = {}) {
  const png = await sharp({ create: { width: 1600, height: 900, channels: 3, background: '#224466' } })
    .withExif({ IFD0: { Artist: 'Sam Example' } })
    .png()
    .toBuffer();
  /** @type {string[]} */
  const gotos = [];
  /** @type {unknown[]} */
  const clips = [];
  const shoot = async (/** @type {{ clip?: unknown }} */ settings) => {
    if (settings.clip) clips.push(settings.clip);
    return png;
  };
  let closed = false;
  /** @type {() => any} */
  const locator = () =>
    new Proxy(
      {},
      {
        get: (_target, key) => {
          if (key === 'then') return undefined;
          if (key === 'screenshot') return shoot;
          if (['nth', 'first', 'locator', 'getByRole', 'getByLabel'].includes(String(key))) return locator;
          return async () => {};
        },
      },
    );
  const page = {
    goto: async (/** @type {string} */ url) => void gotos.push(url),
    setViewportSize: async () => {},
    waitForSelector: async () => {},
    waitForFunction: async () => {},
    evaluate: async (/** @type {string} */ code) => (code.includes('innerText') ? (options.visible?.(gotos) ?? '') : undefined),
    locator,
    frameLocator: locator,
    screenshot: shoot,
  };
  const browser = { newContext: async () => ({ newPage: async () => page }), close: async () => void (closed = true) };
  return {
    gotos,
    clips,
    closed: () => closed,
    importer: async () => ({ chromium: { launch: async () => browser } }),
  };
}

/** @param {(dir: string) => Promise<void>} body */
async function inTempDir(body) {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-shots-test-'));
  try {
    await body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the shot list has editor and site screenshots with unique files in existing posts', () => {
  const files = SHOTS.map((shot) => `${shot.post}/${shot.file}`);
  assert.equal(new Set(files).size, files.length);
  for (const shot of SHOTS) {
    assert.ok(existsSync(join(templates, 'site/content/blog', shot.post, 'index.md')), shot.post);
    assert.match(shot.file, /^[a-z0-9-]+\.webp$/);
    assert.ok(shot.width > 0 && shot.height > 0);
  }
  assert.deepEqual([...new Set(SHOTS.map((shot) => shot.kind))].sort(), ['editor', 'site']);
});

test('post-processing resizes, compresses and removes all metadata', async () => {
  const input = await taggedJpeg();
  assert.deepEqual(metadataOf(await sharp(input).metadata()), ['exif', 'xmp', 'iptc']);
  const output = await processImage(input);
  const metadata = await sharp(output).metadata();
  assert.equal(metadata.format, 'webp');
  assert.equal(metadata.width, MAX_WIDTH);
  assert.equal(metadata.height, MAX_WIDTH / 2);
  assert.deepEqual(metadataOf(metadata), []);
  assert.equal(metadata.icc, undefined);
});

test('post-processing does not enlarge a small picture', async () => {
  const input = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#000' } }).png().toBuffer();
  assert.equal((await sharp(await processImage(input)).metadata()).width, 300);
});

test('a token or a local path in the visible text is found, in either spelling', () => {
  const secrets = ['s3cret-token', 'C:\\Users\\sam\\site'];
  assert.deepEqual(findLeaks('nothing here', secrets), []);
  assert.deepEqual(findLeaks('?token=s3cret-token', secrets), ['s3cret-token']);
  assert.deepEqual(findLeaks('in c:/users/SAM/site/content', secrets), ['C:\\Users\\sam\\site']);
  assert.deepEqual(findLeaks('anything', ['', '/']), []);
});

test('without Playwright the script says what to install and exits 1', async () => {
  const io = capture();
  const code = await main([], {
    io,
    importer: async (name) => {
      throw new Error(`Cannot find package '${name}'`);
    },
  });
  assert.equal(code, 1);
  assert.match(io.text(), /Playwright is not installed/);
  assert.match(io.text(), /npm install --no-save playwright/);
});

test('without a browser the script says how to get one and exits 1', async () => {
  const io = capture();
  const code = await main([], {
    io,
    importer: async () => ({
      chromium: {
        launch: async () => {
          throw new Error("Executable doesn't exist");
        },
      },
    }),
  });
  assert.equal(code, 1);
  assert.match(io.text(), /npx playwright install chromium/);
  assert.match(io.text(), /Executable doesn't exist/);
});

test('an argument is a usage error', async () => {
  const io = capture();
  assert.equal(await main(['--fast'], { io }), 2);
  assert.match(io.text(), /unexpected argument/);
});

const installed = ['playwright', 'playwright-core'].some((name) => existsSync(join(root, 'node_modules', name)));

test('run as a program without Playwright, the script exits non-zero', { skip: installed && 'Playwright is installed' }, () => {
  const result = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Playwright is not installed/);
});

test('a run makes a site, serves it and writes every shot into its post folder, without metadata', async () => {
  await inTempDir(async (dir) => {
    for (const shot of SHOTS) mkdirSync(join(dir, shot.post), { recursive: true });
    const fake = await fakePlaywright();
    const io = capture();
    assert.equal(await main([], { io, importer: fake.importer, postsDir: dir }), 0, io.text());
    for (const shot of SHOTS) {
      assert.deepEqual(metadataOf(await sharp(readFileSync(join(dir, shot.post, shot.file))).metadata()), []);
    }
    assert.match(fake.gotos[0], /^http:\/\/[^/]+:\d+\/__coffer\/edit\/\?token=/);
    assert.ok(fake.closed());
    assert.doesNotMatch(io.text(), /token=/);
  });
});

test('a visible token stops the run and writes nothing', async () => {
  await inTempDir(async (dir) => {
    for (const shot of SHOTS) mkdirSync(join(dir, shot.post), { recursive: true });
    // The first address carries the token; show it on a later page.
    const fake = await fakePlaywright({ visible: (gotos) => (gotos.length > 2 ? gotos[0] : '') });
    const io = capture();
    assert.equal(await main([], { io, importer: fake.importer, postsDir: dir }), 1);
    assert.match(io.text(), /shows a token or a local path/);
    assert.doesNotMatch(io.text(), /token=/);
    assert.deepEqual(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()), []);
    assert.ok(fake.closed());
  });
});

test('the insert dialog is captured with its list scrolled back to the first image', async () => {
  /** @type {string[]} */
  const calls = [];
  const rows = { scrollTop: 400 };
  /** @type {(path: string) => any} */
  const node = (path) =>
    new Proxy(
      {},
      {
        get: (_target, key) => {
          if (key === 'then') return undefined;
          if (['nth', 'first', 'locator', 'getByLabel'].includes(String(key))) return (/** @type {unknown} */ arg) => node(`${path} ${arg}`);
          return async (/** @type {unknown} */ arg) => {
            calls.push(`${String(key)} ${path}`);
            // As in Playwright, a function runs with the element. A string would not be called.
            if (key === 'evaluate' && typeof arg === 'function') arg(rows);
          };
        },
      },
    );
  const page = { goto: async () => {}, waitForSelector: async () => {}, evaluate: async () => {}, locator: node, frameLocator: () => node('preview') };
  const shot = SHOTS.find((entry) => entry.file === 'insert-dialog.webp');
  assert.ok(shot);
  await shot.open(page, 'http://localhost');
  const lastFill = calls.findLastIndex((call) => call.startsWith('fill '));
  const scrolled = calls.findIndex((call) => call.startsWith('evaluate dialog.insert-dialog .insert-rows'));
  assert.ok(lastFill >= 0 && scrolled > lastFill, calls.join('\n'));
  assert.equal(rows.scrollTop, 0);
});

test('the script is not shipped in the package and is type-checked', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.ok(!pkg.files.some((/** @type {string} */ entry) => entry.startsWith('scripts')));
  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  assert.deepEqual(Object.keys(all).filter((name) => name.startsWith('playwright')), []);
  const jsconfig = JSON.parse(readFileSync(join(root, 'jsconfig.json'), 'utf8'));
  assert.ok(jsconfig.include.includes('scripts/**/*.js'));
});

test('the images under templates/ total less than 2 MB and carry no EXIF, XMP or IPTC data', async () => {
  const { total, tagged } = await inspectImages(templates);
  assert.ok(total < BUDGET, `${total} bytes`);
  assert.deepEqual(tagged, []);
});

/** How far the width-to-height ratios of the slides of a carousel may differ. */
const SHAPE_TOLERANCE = 0.02;

/**
 * @param {string} dir The folder of the posts.
 * @returns {Promise<{ carousels: number, uneven: string[] }>} The number of carousels in the posts, and those whose
 *   slides differ in shape. A carousel is as high as its tallest slide, so the others leave blank areas.
 */
async function inspectCarousels(dir) {
  let carousels = 0;
  /** @type {string[]} */
  const uneven = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    // A carousel in a code sample shows no pictures.
    const text = readFileSync(join(dir, entry.name, 'index.md'), 'utf8')
      .replace(/\r\n/g, '\n')
      .replace(/^```[\s\S]*?^```/gm, '');
    for (const [, body] of text.matchAll(/^:::carousel[^\n]*\n([\s\S]*?)^:::$/gm)) {
      carousels += 1;
      /** @type {string[]} */
      const shapes = [];
      /** @type {number[]} */
      const ratios = [];
      for (const [, file] of body.matchAll(/!\[[^\]]*\]\(([^\s)]+)/g)) {
        const { width, height } = await sharp(readFileSync(join(dir, entry.name, file))).metadata();
        shapes.push(`${file} ${width}x${height}`);
        ratios.push(width / height);
      }
      if (Math.max(...ratios) / Math.min(...ratios) > 1 + SHAPE_TOLERANCE) uneven.push(`${entry.name}: ${shapes.join(', ')}`);
    }
  }
  return { carousels, uneven };
}

test('the slides of each carousel in a starter post have one shape', async () => {
  const { carousels, uneven } = await inspectCarousels(join(templates, 'site/content/blog'));
  assert.ok(carousels > 0, 'no carousel found');
  assert.deepEqual(uneven, []);
});

test('the check of carousels finds slides of different shapes and skips code samples', async () => {
  await inTempDir(async (dir) => {
    const picture = (/** @type {number} */ width, /** @type {number} */ height) =>
      sharp({ create: { width, height, channels: 3, background: '#000' } }).webp().toBuffer();
    mkdirSync(join(dir, 'post'));
    writeFileSync(join(dir, 'post/wide.webp'), await picture(500, 400));
    writeFileSync(join(dir, 'post/same.webp'), await picture(1000, 801));
    writeFileSync(join(dir, 'post/tall.webp'), await picture(400, 500));
    const carousel = (/** @type {string[]} */ ...files) => `:::carousel\n${files.map((file) => `![](${file})`).join('\n\n')}\n:::`;
    const sample = ['```', carousel('missing.webp'), '```'].join('\n');
    writeFileSync(join(dir, 'post/index.md'), [carousel('wide.webp', 'same.webp'), carousel('wide.webp', 'tall.webp'), sample, ''].join('\n\n'));
    assert.deepEqual(await inspectCarousels(dir), { carousels: 2, uneven: ['post: wide.webp 500x400, tall.webp 400x500'] });
  });
});

test('a shot with a clip captures only that region of its window', async () => {
  await inTempDir(async (dir) => {
    for (const shot of SHOTS) mkdirSync(join(dir, shot.post), { recursive: true });
    const fake = await fakePlaywright();
    assert.equal(await main([], { io: capture(), importer: fake.importer, postsDir: dir }), 0);
    const clipped = SHOTS.filter((shot) => shot.clip);
    assert.ok(clipped.length > 0);
    assert.deepEqual(fake.clips, clipped.map((shot) => shot.clip));
    for (const { file, width, height, clip } of clipped) {
      assert.ok(clip && clip.x + clip.width <= width && clip.y + clip.height <= height, file);
    }
  });
});

test('the check of images finds each kind of metadata and counts the size', async () => {
  await inTempDir(async (dir) => {
    const file = join(dir, 'a/photo.JPG');
    mkdirSync(dirname(file), { recursive: true });
    const bytes = await taggedJpeg();
    writeFileSync(file, bytes);
    writeFileSync(join(dir, 'a/drawing.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><metadata/></svg>');
    writeFileSync(join(dir, 'a/notes.md'), 'text');
    const { total, tagged } = await inspectImages(dir);
    assert.ok(total > bytes.length);
    assert.deepEqual(tagged.sort(), ['a/drawing.svg: metadata', 'a/photo.JPG: exif, xmp, iptc']);
  });
});
