import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import ts from 'typescript';

import { BuildError, buildSites } from '../src/build.js';
import { loadConfig } from '../src/config.js';
import { ReportError } from '../src/report.js';
import { BUILT_IN_PLUGINS } from '../src/plugins/builtin.js';
import { SURFACES as TEXT_MEDIA_SURFACES } from '../src/core/surfaces.js';
import { fakeFfmpeg } from './helpers/ffmpeg.js';
import { TINY_PNG } from './helpers/images.js';
import {
  ANIMATION,
  animatedWebpBytes,
  apngBytes,
  ebmlElements,
  gifBytes,
  mp4Boxes,
  mp4Bytes,
  pngBytes,
  pngChunks,
  readWebpContainer,
  webmBytes,
} from './helpers/media.js';

// The media matrix (specs/media-parity.md, section 8 item 1): every surface that
// shows media, with every format. A cell puts one medium on one surface of a
// made-up site, builds it and reads the output and the manifest.

const BASE_URL = 'https://demo.example';
const { width: WIDTH, height: HEIGHT } = ANIMATION;

/** Everything that shows media: the list of the engine. */
const SURFACES = Object.freeze(Object.keys(TEXT_MEDIA_SURFACES));

/**
 * @typedef {object} Format
 * @property {string} extension
 * @property {(label: string) => Buffer | Promise<Buffer>} bytes The original. `label` makes the videos of two cells differ.
 */

/** @type {Readonly<Record<string, Format>>} */
const FORMATS = Object.freeze({
  png: { extension: '.png', bytes: () => pngBytes(/** @type {Buffer} */ (ANIMATION.frames[0]), WIDTH, HEIGHT) },
  gif: { extension: '.gif', bytes: () => gifBytes(ANIMATION) },
  apng: { extension: '.png', bytes: () => apngBytes(ANIMATION) },
  'apng-named': { extension: '.apng', bytes: () => apngBytes(ANIMATION) },
  'webp-animated': { extension: '.webp', bytes: () => animatedWebpBytes(ANIMATION) },
  mp4: { extension: '.mp4', bytes: mp4Bytes },
  webm: { extension: '.webm', bytes: webmBytes },
});

/** The name in the made-up CV. */
const CV_NAME = 'Demo Person';

/** What a Markdown text must do with each format. */
const TEXT = Object.freeze({ png: 'still', gif: 'animation', apng: 'animation', 'apng-named': 'animation', 'webp-animated': 'animation', mp4: 'video', webm: 'video' });

/** A post cover is not a text: a video there gives a warning and a generated card. */
const COVER = Object.freeze({ ...TEXT, mp4: 'refused-cover', webm: 'refused-cover' });

/** The photo of a CV is one image, and a video cannot be one: the build fails and names the file. */
const PHOTO = Object.freeze({ ...TEXT, mp4: 'refused-photo', webm: 'refused-photo' });

/** @type {Readonly<Record<string, Readonly<Record<string, string>>>>} */
const EXPECTATIONS = Object.freeze({
  'post-body': TEXT,
  'collection-item': TEXT,
  'post-cover': COVER,
  'home-page': TEXT,
  'cv-page': PHOTO,
  'project-page': TEXT,
  'landing-file': TEXT,
  guide: TEXT,
  'readme-section': TEXT,
  'press-kit-short': TEXT,
  'press-kit-long': TEXT,
});

/**
 * @typedef {object} Cell
 * @property {string} surface
 * @property {string} format
 */

/** @param {Cell} cell */
const idOf = ({ surface, format }) => `${surface}/${format}`;

/**
 * The pairs of surface and format that a table says nothing about.
 *
 * @param {readonly string[]} surfaces
 * @param {readonly string[]} formats
 * @param {Readonly<Record<string, Readonly<Record<string, string>>>>} table
 * @returns {string[]}
 */
function missingExpectations(surfaces, formats, table) {
  return surfaces.flatMap((surface) =>
    formats.filter((format) => table[surface]?.[format] === undefined).map((format) => idOf({ surface, format })),
  );
}

/** Surfaces of a plugin that writes no page yet, so that no site can be built with them. */
const NOT_BUILT = Object.freeze(['collection-item']);

/** @type {Cell[]} */
const CELLS = SURFACES.filter((surface) => !NOT_BUILT.includes(surface)).flatMap((surface) => Object.keys(FORMATS).map((format) => ({ surface, format })));

// ---------------------------------------------------------------------------
// The made-up site.

/**
 * Where the medium of a cell lies, how its text names it and where it appears.
 *
 * @param {Cell} cell
 * @returns {{ name: string, alt: string, path: string, url: string, markdown: string }} `path` is the original, relative to the configuration; `url` the page.
 */
function placeOf({ surface, format }) {
  const { extension } = /** @type {Format} */ (FORMATS[format]);
  const slug = `${surface}-${format}`;
  const name = `${slug}${extension}`;
  // The alternative text of the photo of a CV is the name of the person.
  const alt = surface === 'cv-page' ? CV_NAME : `Cell ${slug}`;
  const markdown = extension === '.mp4' || extension === '.webm' ? `::video[${alt}]{src="${name}"}` : `![${alt}](${name})`;
  const places = /** @type {Record<string, [string, string]>} */ ({
    'post-body': [`content/journal/${slug}`, `/journal/${slug}/`],
    'collection-item': [`content/gallery/${slug}`, `/gallery/${slug}/`],
    'post-cover': [`content/journal/${slug}`, `/journal/${slug}/`],
    'home-page': ['content', '/'],
    'cv-page': ['content', '/cv/'],
    'project-page': ['content/projects/tumble', '/made/tumble/'],
    'landing-file': ['tool/site', '/made/lathe/'],
    guide: ['tool/docs', '/made/lathe/docs/start/'],
    'readme-section': ['tool', '/made/lathe/'],
    'press-kit-short': ['content/projects/tumble', '/made/tumble/'],
    'press-kit-long': ['content/projects/tumble', '/made/tumble/'],
  });
  const place = places[surface];
  assert.ok(place, `the made-up site has no place for the surface "${surface}"`);
  return { name, alt, path: `${place[0]}/${name}`, url: place[1], markdown };
}

/**
 * The files of a site that shows the media of the given cells.
 *
 * @param {readonly Cell[]} cells
 * @returns {Promise<Record<string, string | Buffer>>}
 */
async function siteOf(cells) {
  /** @param {string} surface */
  const textOf = (surface) =>
    ['Words.', ...cells.filter((cell) => cell.surface === surface).map((cell) => placeOf(cell).markdown)].join('\n\n');
  /** @param {string} text */
  const indented = (text) => text.replace(/^(?=.)/gm, '    ');

  /** @type {Record<string, string | Buffer>} */
  const files = {
    'coffer.yaml': [
      'sites:',
      '  - id: demo',
      `    baseUrl: ${BASE_URL}`,
      '    typography: { enabled: false }',
      '    lang: en',
      '    title: Demo',
      '    description: A demo site.',
      '    blogs:',
      '      - { id: journal, dir: content/journal, prefix: journal, title: Journal }',
      '    projects: { dir: content/projects }',
      '',
    ].join('\n'),
    'content/home.md': `---\ntitle: Demo\n---\n\n${textOf('home-page')}\n`,
    'content/journal/first/index.md': '---\ntitle: First\ndate: 2026-01-10\n---\n\nText.\n',
    'content/projects/tumble/project.yaml': [
      'name: Tumble',
      'pitch: Falling joints.',
      'kind: game',
      'status: in-development',
      'card: card.png',
      'pressKit:',
      '  shortDescription: |',
      indented(textOf('press-kit-short')),
      '  longDescription: |',
      indented(textOf('press-kit-long')),
      '',
    ].join('\n'),
    'content/projects/tumble/index.md': `${textOf('project-page')}\n`,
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
    'tool/site/landing.md': `${textOf('landing-file')}\n\n::readme{section="Media"}\n`,
    'tool/docs/start.md': `# Start\n\n${textOf('guide')}\n`,
    'tool/README.md': `# Lathe\n\n## Media\n\n${textOf('readme-section')}\n`,
  };
  // The photo of a CV is a single file, so a build holds at most one cell of the CV page.
  const photos = cells.filter((cell) => cell.surface === 'cv-page');
  assert.ok(photos.length <= 1, 'a CV has one photo, so one cell of the CV page at a time');
  const [photo] = photos;
  files['content/cv.yaml'] = `basics:
  name: ${CV_NAME}
${photo ? `  image: ${placeOf(photo).name}
` : ''}`;
  for (const cell of cells) {
    const place = placeOf(cell);
    files[place.path] = await /** @type {Format} */ (FORMATS[cell.format]).bytes(idOf(cell));
    if (cell.surface === 'post-body' || cell.surface === 'post-cover') {
      const cover = cell.surface === 'post-cover';
      files[`${dirname(place.path)}/index.md`] =
        `---\ntitle: ${place.alt}\ndate: 2026-02-10\n${cover ? `cover: ${place.name}\n` : ''}---\n\n${cover ? 'Text.' : place.markdown}\n`;
    }
  }
  return files;
}

/**
 * @typedef {object} Built
 * @property {string} root
 * @property {import('../src/build.js').SiteResult} result
 */

/** @returns {string} A new temporary directory, removed after the tests. */
function temporaryDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'coffer-matrix-'));
  directories.push(directory);
  return directory;
}

/** @type {string[]} */
const directories = [];
after(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
});

/** The cache of all builds, which run one at a time: title cards are drawn once. @type {string | undefined} */
let cacheDir;

/**
 * Writes and builds the site of the given cells.
 *
 * @param {readonly Cell[]} cells
 * @returns {Promise<Built>}
 */
async function buildCells(cells) {
  const root = temporaryDirectory();
  for (const [name, content] of Object.entries(await siteOf(cells))) {
    const target = join(root, ...name.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
    out: join(root, 'out'),
    cacheDir: (cacheDir ??= temporaryDirectory()),
    now: new Date('2026-06-01T12:00:00Z'),
    videoFetch: { fetch: async () => assert.fail('the matrix uses no network') },
    // No cell may depend on the ffmpeg of the machine.
    ffmpeg: fakeFfmpeg().runner,
  });
  assert.ok(result);
  return { root, result };
}

// ---------------------------------------------------------------------------
// Reading the output.

/**
 * @param {Built} built
 * @param {string} url Site-relative address of a published file.
 * @returns {Buffer}
 */
function published({ result }, url) {
  const file = join(result.outDir, ...url.split('/').filter(Boolean));
  assert.ok(existsSync(file), `${url} is published`);
  return readFileSync(file);
}

/**
 * @param {Built} built
 * @param {string} url Site-relative address of a page.
 * @returns {string}
 */
function pageOf(built, url) {
  return published(built, `${url}index.html`).toString('utf8');
}

/**
 * @param {string} html
 * @returns {string} The address of the page's `og:image`, without the base address of the site.
 */
function metaImageOf(html) {
  const address = /<meta property="og:image" content="([^"]+)"/.exec(html)?.[1];
  assert.ok(address !== undefined && address.startsWith(`${BASE_URL}/`), 'the page has an og:image on the site');
  return address.slice(BASE_URL.length);
}

/**
 * Asserts that decoded frames have the transparency of the originals and, when
 * the output must be lossless, the same visible pixels.
 *
 * @param {Buffer} bytes A published image.
 * @param {readonly Buffer[]} frames The RGBA pixels each frame must show.
 * @param {boolean} lossless
 */
async function assertFrames(bytes, frames, lossless) {
  const { data, info } = await sharp(bytes, { animated: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [WIDTH, HEIGHT * frames.length], 'size of one frame and number of decoded frames');
  frames.forEach((expected, number) => {
    const actual = data.subarray(number * expected.length, (number + 1) * expected.length);
    for (let at = 0; at < expected.length; at += 4) {
      const where = `frame ${number + 1}, pixel ${at / 4}`;
      assert.equal(actual[at + 3], expected[at + 3], `transparency of ${where}`);
      if (lossless && expected[at + 3] !== 0) assert.deepEqual([...actual.subarray(at, at + 3)], [...expected.subarray(at, at + 3)], `colour of ${where}`);
    }
  });
}

/**
 * Asserts that a published file is the whole animation.
 *
 * @param {Buffer} bytes
 */
async function assertAnimation(bytes) {
  assert.deepEqual(
    readWebpContainer(bytes),
    { width: WIDTH, height: HEIGHT, frames: ANIMATION.frames.length, delays: ANIMATION.delays, plays: ANIMATION.plays },
    'frame size, frame count, delays and loop count',
  );
  await assertFrames(bytes, ANIMATION.frames, true);
}

/**
 * Asserts that a published file is one still picture of the size of a frame
 * that shows the first frame, as nearly as a lossy encoding does.
 *
 * @param {Buffer} bytes A link preview image.
 */
async function assertStillOfFirstFrame(bytes) {
  const metadata = await sharp(bytes).metadata();
  assert.ok(metadata.format === 'webp' || metadata.format === 'jpeg', `a JPEG or WebP, not ${metadata.format}`);
  assert.deepEqual([metadata.width, metadata.height, metadata.pages ?? 1], [WIDTH, HEIGHT, 1]);
  const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
  // The middle of the lower half lies in the colour of the frame, away from edges.
  const at = ((HEIGHT - 4) * WIDTH + WIDTH / 2) * info.channels;
  const expected = /** @type {Buffer} */ (ANIMATION.frames[0]).subarray(((HEIGHT - 4) * WIDTH + WIDTH / 2) * 4);
  for (const channel of [0, 1, 2]) {
    assert.ok(Math.abs((data[at + channel] ?? 0) - (expected[channel] ?? 0)) <= 40, 'the colour of the first frame');
  }
}

/**
 * Checks an image cell: the manifest entry, every published file of it and the
 * place where the page shows it.
 *
 * @param {Built} built
 * @param {Cell} cell
 * @param {boolean} animated
 */
async function checkImage(built, cell, animated) {
  const { path, url, alt } = placeOf(cell);
  const cover = cell.surface === 'post-cover';
  const use = cover ? 'cover' : 'body';
  const entries = built.result.manifest.images.filter((image) => image.source === path && image.post === url && image.use === use);
  assert.equal(entries.length, 1, `the manifest lists ${path} once with the use "${use}"`);
  const entry = /** @type {(typeof entries)[number]} */ (entries[0]);
  assert.deepEqual([entry.width, entry.height], [WIDTH, HEIGHT], 'size of one frame in the manifest');

  const roles = entry.outputs.map((output) => /** @type {string} */ (output.role));
  assert.ok(roles.includes('variant') && roles.includes('viewer'), `variants and a viewer file, not: ${roles.join(', ')}`);
  for (const output of entry.outputs) {
    const role = /** @type {string} */ (output.role);
    const bytes = published(built, output.url);
    assert.deepEqual([output.width, output.height], [WIDTH, HEIGHT], `size of the ${role} in the manifest`);
    const metadata = await sharp(bytes).metadata();
    assert.deepEqual([metadata.width, metadata.pageHeight ?? metadata.height], [WIDTH, HEIGHT], `frame size of the ${role}`);
    if (animated && (role === 'variant' || role === 'viewer')) {
      assert.equal(output.type, 'image/webp', `type of the ${role}`);
      if (role === 'viewer') assert.ok(output.url.endsWith('-full.webp'), output.url);
      await assertAnimation(bytes);
    } else if (role === 'variant') {
      assert.equal(metadata.pages ?? 1, 1);
      await assertFrames(bytes, ANIMATION.frames.slice(0, 1), false);
    } else {
      assert.ok(role === 'viewer' || role === 'still', `no expectation for an output with the role "${role}"`);
      assert.equal(metadata.pages ?? 1, 1, `the ${role} is one frame`);
    }
  }

  const html = pageOf(built, url);
  if (cover) {
    await assertStillOfFirstFrame(published(built, metaImageOf(html)));
    return;
  }
  const tag = new RegExp(`<img [^>]*alt="${alt}"[^>]*>`).exec(html)?.[0];
  assert.ok(tag, `${url} shows the picture`);
  const src = / src="([^"]+)"/.exec(tag)?.[1];
  assert.ok(entry.outputs.some((output) => output.role === 'variant' && output.url === src), `the page shows a variant, not ${src}`);
  assert.match(tag, new RegExp(` width="${WIDTH}"`));
  assert.match(tag, new RegExp(` height="${HEIGHT}"`));
  const picture = [...html.matchAll(/<picture>[\s\S]*?<\/picture>/g)].map((match) => match[0]).find((entry) => entry.includes(tag));
  assert.ok(picture, `${url} shows the picture in a <picture>`);
  const still = entry.outputs.find((output) => output.role === 'still')?.url;
  const first = /^<picture>\s*(<source [^>]*>)/.exec(picture)?.[1];
  if (animated) assert.equal(first, `<source media="(prefers-reduced-motion: reduce)" type="image/webp" srcset="${still}">`, 'the still comes first, for reduced motion');
  else assert.doesNotMatch(picture, /prefers-reduced-motion/);
}

/**
 * Checks a video cell: the file is published unchanged in the folder of the
 * page, and the page plays it.
 *
 * @param {Built} built
 * @param {Cell} cell
 */
function checkVideo(built, cell) {
  const { path, name, url } = placeOf(cell);
  const address = `${url}${name}`;
  assert.ok(published(built, address).equals(readFileSync(join(built.root, ...path.split('/')))), `${address} is a copy, byte for byte`);
  assert.ok(pageOf(built, url).includes(`<source src="${address}" type="video/${cell.format}">`), `${url} plays ${address}`);
  if (cell.surface === 'post-body') {
    const post = built.result.manifest.posts.find((entry) => entry.url === url);
    assert.deepEqual(post?.videos.map((video) => video.file), [address], 'the manifest lists the video of the post');
  }
}

/**
 * Checks a video as the cover of a post: a warning, a generated card and no
 * published video.
 *
 * @param {Built} built
 * @param {Cell} cell
 */
function checkRefusedCover(built, cell) {
  const { name, url } = placeOf(cell);
  const warning = built.result.warnings.find((message) => message.includes(`cover: "${name}"`));
  assert.match(warning ?? '', /must be one of .*; using a generated card$/);
  const image = metaImageOf(pageOf(built, url));
  assert.match(image, /^\/cards\/[^/]+\.png$/);
  published(built, image);
  assert.deepEqual(readdirSync(join(built.result.outDir, ...url.split('/').filter(Boolean))), ['index.html']);
}

/**
 * A video as the photo of a CV: the build fails, and the finding names the file
 * of the CV. The cell is built alone, because the build is the result.
 *
 * @param {Cell} cell
 */
async function assertRefusedPhoto(cell) {
  await assert.rejects(buildCells([cell]), (error) => {
    assert.ok(error instanceof ReportError || error instanceof BuildError, `a build error, not ${error}`);
    assert.match(error.message, /cv.yaml/);
    return true;
  });
}

/** The surfaces that hold one file only, so that each of their cells is built alone. */
const ALONE = Object.freeze(['cv-page']);

/** @type {Readonly<Record<string, (built: Built, cell: Cell) => void | Promise<void>>>} */
const CHECKS = Object.freeze({
  still: (built, cell) => checkImage(built, cell, false),
  animation: (built, cell) => checkImage(built, cell, true),
  video: checkVideo,
  'refused-cover': checkRefusedCover,
  // The cell is built by `assertRefusedPhoto`, and the build it is given is the one that failed to refuse.
  'refused-photo': (_built, cell) => assertRefusedPhoto(cell),
});

/** @type {Promise<Built> | undefined} */
let together;

/** @returns {Promise<Built>} The one build of all cells that work, made when it is first asked for. */
function buildWorking() {
  together ??= buildCells(CELLS.filter((cell) => !ALONE.includes(cell.surface)));
  return together;
}

// ---------------------------------------------------------------------------
// The tests of the matrix itself.

test('every pair of surface and format has an expectation, and no row is left over', () => {
  assert.deepEqual(missingExpectations(SURFACES, Object.keys(FORMATS), EXPECTATIONS), []);
  assert.deepEqual(Object.keys(EXPECTATIONS).sort(), [...SURFACES].sort());
  for (const [surface, row] of Object.entries(EXPECTATIONS)) {
    assert.deepEqual(Object.keys(row).sort(), Object.keys(FORMATS).sort(), surface);
    for (const [format, expectation] of Object.entries(row)) assert.ok(Object.hasOwn(CHECKS, expectation), `${surface}/${format}: ${expectation}`);
  }
});

test('a surface has no cells only while its plugin writes no page', () => {
  for (const surface of NOT_BUILT) {
    const owner = BUILT_IN_PLUGINS.find((plugin) => Object.hasOwn(plugin.surfaces, surface));
    assert.ok(owner && owner.pages === undefined, `${surface} has pages now: remove it from NOT_BUILT and give it its files`);
  }
});

test('a new surface or format without an expectation is found', () => {
  assert.deepEqual(missingExpectations(['guide', 'sidebar'], ['png'], EXPECTATIONS), ['sidebar/png']);
  assert.deepEqual(missingExpectations(['guide'], ['png', 'avif'], EXPECTATIONS), ['guide/avif']);
});

test('CLAUDE.md holds the rule of the media parity specification', () => {
  const rule = readFileSync(new URL('../CLAUDE.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(rule.includes('A Markdown surface gets media only through the shared resolver.'));
  assert.ok(rule.includes('A pipeline never drops a property of an input silently: keep it, or fail the build.'));
});

test('the example site shows an animation', () => {
  const post = readFileSync(new URL('../example/content/journal/walnut-box.md', import.meta.url), 'utf8');
  assert.match(post, /\]\(lid-click\.webp\)/);
  assert.ok(readFileSync(new URL('../example/content/journal/lid-click.webp', import.meta.url)).includes('ANIM'));
});

test('the made-up site builds without any cell', async () => {
  await buildCells([]);
});

// ---------------------------------------------------------------------------
// Completeness: the build renders texts only through the shared resolver, and
// only for surfaces of its list.

/** The functions that take a surface as their first argument. */
const SURFACE_FUNCTIONS = Object.freeze(['mediaFor', 'forText', 'renderText']);

/**
 * How a source file uses the shared resolver.
 *
 * @param {string} source JavaScript.
 * @returns {{ surfaces: string[], problems: string[] }} The surface ids the file names, and what a reader of the source cannot accept.
 */
function surfaceUses(source) {
  const file = ts.createSourceFile('source.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  /** @type {Set<string>} */
  const surfaces = new Set();
  /** @type {string[]} */
  const problems = [];
  /** @type {Map<string, ts.Expression[]>} */
  const constants = new Map();
  /** @type {ts.Expression[]} */
  const named = [];
  /** @param {ts.Node} node */
  const lineOf = (node) => file.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  /** @param {ts.Node} node */
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.getCombinedNodeFlags(node) & ts.NodeFlags.Const) {
      constants.set(node.name.text, [...(constants.get(node.name.text) ?? []), node.initializer]);
    }
    if (ts.isImportDeclaration(node) && /markdown\/render\.js/.test(node.moduleSpecifier.getText()) && node.importClause?.namedBindings && ts.isNamespaceImport(node.importClause.namedBindings)) {
      problems.push(`line ${lineOf(node)}: the Markdown renderer is imported as a namespace`);
    }
    if (ts.isIdentifier(node) && node.text === 'renderMarkdown') problems.push(`line ${lineOf(node)}: renderMarkdown is used directly`);
    if (ts.isIdentifier(node) && SURFACE_FUNCTIONS.includes(node.text) && !ts.isImportSpecifier(node.parent)) {
      const target = ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent : node;
      const call = target.parent;
      const surface = ts.isCallExpression(call) && call.expression === target ? call.arguments[0] : undefined;
      if (surface) named.push(surface);
      else problems.push(`line ${lineOf(node)}: ${node.text} is used other than by calling it with a surface`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);

  /** @param {ts.Expression} expression @param {Set<string>} seen */
  const read = (expression, seen) => {
    if (ts.isStringLiteralLike(expression)) surfaces.add(expression.text);
    else if (ts.isParenthesizedExpression(expression)) read(expression.expression, seen);
    else if (ts.isConditionalExpression(expression)) {
      read(expression.whenTrue, seen);
      read(expression.whenFalse, seen);
    } else if (ts.isIdentifier(expression) && constants.has(expression.text) && !seen.has(expression.text)) {
      for (const initializer of constants.get(expression.text) ?? []) read(initializer, new Set([...seen, expression.text]));
    } else problems.push(`line ${lineOf(expression)}: the surface "${expression.getText()}" cannot be read from the source`);
  };
  for (const expression of named) read(expression, new Set());
  return { surfaces: [...surfaces].sort(), problems };
}

/**
 * @param {readonly string[]} used
 * @param {readonly string[]} listed
 * @returns {string[]} The surfaces that are used and not listed.
 */
const unlisted = (used, listed) => used.filter((surface) => !listed.includes(surface));

const sourceDirectory = new URL('../src/', import.meta.url);

test('the build renders every text of the list through the shared resolver, and no other', () => {
  // build.js and the built-in plugins that render their own texts.
  const plugins = ['blogs', 'collections', 'cv', 'home', 'projects'].flatMap((plugin) =>
    readdirSync(new URL(`plugins/${plugin}/`, sourceDirectory))
      .filter((name) => name.endsWith('.js'))
      .map((name) => `plugins/${plugin}/${name}`),
  );
  const uses = ['build.js', ...plugins].map((name) => surfaceUses(readFileSync(new URL(name, sourceDirectory), 'utf8')));
  assert.deepEqual(uses.flatMap((use) => use.problems), []);
  const surfaces = [...new Set(uses.flatMap((use) => use.surfaces))].sort();
  assert.deepEqual(unlisted(surfaces, SURFACES), [], 'surfaces that the build uses and SURFACES does not list');
  const texts = Object.entries(TEXT_MEDIA_SURFACES).flatMap(([id, surface]) => (surface.text ? [id] : []));
  assert.deepEqual(surfaces, texts.filter((id) => !NOT_BUILT.includes(id)).sort());
});

test('only the shared resolver and the deck of the editor call the Markdown renderer', () => {
  const callers = readdirSync(sourceDirectory, { recursive: true, encoding: 'utf8' })
    .map((name) => name.replaceAll('\\', '/'))
    .filter((name) => name.endsWith('.js') && !name.startsWith('editor/assets/') && name !== 'markdown/render.js')
    .filter((name) => /\brenderMarkdown\(/.test(readFileSync(new URL(name, sourceDirectory), 'utf8').replace(/^\s*(?:\/\*\*|\*|\/\/).*$/gm, '')));
  assert.deepEqual(callers.sort(), ['core/text-media.js', 'editor/deck.js']);
});

test('a direct render, an unlisted surface and a surface that cannot be read are found', () => {
  assert.match(surfaceUses("import { renderMarkdown } from './markdown/render.js';").problems.join(), /renderMarkdown is used directly/);
  assert.match(surfaceUses("import * as markdown from './markdown/render.js';").problems.join(), /namespace/);
  const used = surfaceUses("const surface = a ? 'guide' : 'sidebar'; media.mediaFor(surface, {}); renderText('footer', text);");
  assert.deepEqual(used.problems, []);
  assert.deepEqual(unlisted(used.surfaces, SURFACES), ['footer', 'sidebar']);
  assert.match(surfaceUses('const f = (id) => renderText(id, text);').problems.join(), /"id" cannot be read/);
  assert.match(surfaceUses('const render = renderText;').problems.join(), /other than by calling it/);
});

test('every listed surface has a matrix row and a place in the made-up site', () => {
  for (const surface of SURFACES) {
    assert.ok(Object.hasOwn(EXPECTATIONS, surface), `the surface "${surface}" has no matrix row`);
    assert.doesNotThrow(() => placeOf({ surface, format: 'png' }), surface);
  }
});

// ---------------------------------------------------------------------------
// The tests of the fixtures and of the check of an animation.

test('the GIF fixture has every frame, delay and the loop count', async () => {
  const bytes = gifBytes(ANIMATION);
  const metadata = await sharp(bytes, { animated: true }).metadata();
  assert.deepEqual(
    [metadata.format, metadata.width, metadata.pageHeight, metadata.pages, metadata.loop],
    ['gif', WIDTH, HEIGHT, ANIMATION.frames.length, ANIMATION.plays],
  );
  // The delays are read from the graphic control extensions: a decoder may lengthen the short ones.
  const delays = [...bytes.toString('latin1').matchAll(/\x21\xf9\x04\x09([\s\S]{2})/g)].map((match) => Buffer.from(match[1] ?? '', 'latin1').readUInt16LE() * 10);
  assert.deepEqual(delays, ANIMATION.delays);
  await assertFrames(bytes, ANIMATION.frames, true);
});

test('the APNG fixture has a control chunk for every frame and a readable default image', async () => {
  const bytes = apngBytes(ANIMATION);
  const chunks = pngChunks(bytes);
  assert.deepEqual(
    chunks.map((chunk) => chunk.type),
    ['IHDR', 'acTL', 'fcTL', 'IDAT', ...ANIMATION.frames.slice(1).flatMap(() => ['fcTL', 'fdAT']), 'IEND'],
  );
  const control = chunks.find((chunk) => chunk.type === 'acTL')?.data;
  assert.deepEqual([control?.readUInt32BE(0), control?.readUInt32BE(4)], [ANIMATION.frames.length, ANIMATION.plays]);
  const frames = chunks.filter((chunk) => chunk.type === 'fcTL');
  assert.deepEqual(frames.map((chunk) => (1000 * chunk.data.readUInt16BE(20)) / chunk.data.readUInt16BE(22)), ANIMATION.delays);
  const sequence = chunks.filter((chunk) => chunk.type === 'fcTL' || chunk.type === 'fdAT').map((chunk) => chunk.data.readUInt32BE(0));
  assert.deepEqual(sequence, sequence.map((_, index) => index));
  await assertFrames(bytes, ANIMATION.frames.slice(0, 1), true);
});

test('the animated WebP fixture passes the check of a published animation', async () => {
  await assertAnimation(await animatedWebpBytes(ANIMATION));
});

test('the check of a published animation rejects a still and a re-encoding that merges frames', async () => {
  const original = await animatedWebpBytes(ANIMATION);
  const still = await sharp(original).webp({ lossless: true }).toBuffer();
  await assert.rejects(assertAnimation(still), assert.AssertionError);
  const merged = await sharp(original, { animated: true }).webp({ lossless: true }).toBuffer();
  await assert.rejects(assertAnimation(merged), assert.AssertionError);
});

test('the MP4 fixture is a box tree whose sample offset points into the media data', () => {
  const bytes = mp4Bytes('one');
  const boxes = mp4Boxes(bytes);
  assert.deepEqual(boxes.filter((entry) => !entry.path.includes('/')).map((entry) => entry.path), ['ftyp', 'moov', 'mdat']);
  const table = 'moov/trak/mdia/minf/stbl';
  const offset = boxes.find((entry) => entry.path === `${table}/stco`)?.data.readUInt32BE(8) ?? 0;
  const size = boxes.find((entry) => entry.path === `${table}/stsz`)?.data.readUInt32BE(12) ?? 0;
  const media = boxes.find((entry) => entry.path === 'mdat')?.data;
  assert.ok(media && bytes.subarray(offset, offset + size).equals(media));
  assert.ok(!mp4Bytes('two').equals(bytes));
  assert.throws(() => mp4Boxes(bytes.subarray(0, bytes.length - 1)), /wrong size/);
});

test('the WebM fixture is an element tree with a header, a segment, a track and a cluster', () => {
  const bytes = webmBytes('one');
  const paths = ebmlElements(bytes).map((entry) => entry.path);
  for (const path of ['1a45dfa3/4282', '18538067/1549a966/2ad7b1', '18538067/1549a966/4489', '18538067/1654ae6b/ae/86', '18538067/1f43b675/a3']) {
    assert.ok(paths.includes(path), path);
  }
  assert.ok(!webmBytes('two').equals(bytes));
  assert.throws(() => ebmlElements(bytes.subarray(0, bytes.length - 1)), /wrong size/);
});

// ---------------------------------------------------------------------------
// The matrix.

// One cell at a time: builds in one process share the search indexer, which one of them closes.
describe('media matrix', () => {
  test('the cells that work build together', async () => {
    await buildWorking();
  });

  for (const cell of CELLS) {
    const id = idOf(cell);
    test(id, async () => {
      const check = CHECKS[EXPECTATIONS[cell.surface]?.[cell.format] ?? ''];
      assert.ok(check, `no expectation for ${id}`);
      // When the common build fails, each of its cells is built alone, so that one broken cell does not hide the others.
      const refused = EXPECTATIONS[cell.surface]?.[cell.format] === 'refused-photo';
      const shared = refused || ALONE.includes(cell.surface) ? null : await buildWorking().catch(() => null);
      // A refusal builds the cell itself; every other check reads the build of its cell.
      await check(shared ?? (refused ? /** @type {Built} */ (/** @type {unknown} */ (null)) : await buildCells([cell])), cell);
    });
  }
});
