import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { buildSites } from '../src/build.js';
import { loadConfig } from '../src/config.js';
import { SURFACES } from '../src/core/surfaces.js';
import { TINY_PNG } from './helpers/images.js';
import { mp4Bytes } from './helpers/media.js';

// Specs/media-parity.md, section 6: every check of the link check, and the check
// of relative addresses in raw HTML, apply to every surface. The tests are
// generated from the list of surfaces of the engine.

const ALL_TEXT_SURFACES = Object.entries(SURFACES).flatMap(([id, surface]) => (surface.text ? [id] : []));
const TEXT_SURFACES = ALL_TEXT_SURFACES;

/** The texts whose loader accepts plain Markdown only. It refuses raw HTML, images and videos with an error of its own. */
const PLAIN = new Set(TEXT_SURFACES.filter((surface) => /** @type {Record<string, { plain?: boolean }>} */ (SURFACES)[surface]?.plain));
const RICH_SURFACES = TEXT_SURFACES.filter((surface) => !PLAIN.has(surface));

/** Where each text of a surface is, and how a finding names the file. */
const FILES = /** @type {Record<string, string>} */ ({
  'post-body': 'index.md',
  'collection-item': 'gallery/one/index.md',
  'catalog-item': 'pieces/one/index.md',
  'home-page': 'home.md',
  'cv-page': 'cv.yaml',
  'project-page': 'index.md',
  'landing-file': 'landing.md',
  guide: 'start.md',
  'readme-section': 'README.md',
  'press-kit-short': 'project.yaml',
  'press-kit-long': 'project.yaml',
});

/** @type {string[]} */
const directories = [];
after(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
});

/** @type {string | undefined} */
let cacheDir;

/**
 * @param {Record<string, string>} texts The Markdown of each text surface.
 * @param {Record<string, string | Buffer>} [extra] More files of the site.
 * @returns {Record<string, string | Buffer>}
 */
function siteOf(texts, extra = {}) {
  /** @param {string} surface */
  const textOf = (surface) => ['Words.', texts[surface] ?? ''].join('\n\n');
  /** @param {string} text */
  const indented = (text) => text.replace(/^(?=.)/gm, '    ');
  return {
    'coffer.yaml': [
      'sites:',
      '  - id: demo',
      '    baseUrl: https://demo.example',
      '    typography: { enabled: false }',
      '    lang: en',
      '    title: Demo',
      '    description: A demo site.',
      '    blogs:',
      '      - { id: journal, dir: content/journal, prefix: journal, title: Journal }',
      '    projects: { dir: content/projects }',
      '    collections:',
      '      - { id: gallery, item: { fields: [{ key: title, type: string }] } }',
      '    catalogs:',
      '      - { id: pieces, currency: EUR }',
      '',
    ].join('\n'),
    'content/home.md': `---\ntitle: Demo\n---\n\n${textOf('home-page')}\n`,
    'content/cv.yaml': `basics:\n  name: Demo Person\n  summary: |\n${indented(textOf('cv-page'))}\n`,
    'content/gallery/one/index.md': `---\ntitle: One\n---\n\n${textOf('collection-item')}\n`,
    'content/gallery/one/shared.png': TINY_PNG,
    'content/pieces/one/index.md': `---\ntitle: One\n---\n\n${textOf('catalog-item')}\n`,
    'content/pieces/one/shared.png': TINY_PNG,
    'content/journal/first/index.md': `---\ntitle: First\ndate: 2026-01-10\n---\n\n${textOf('post-body')}\n`,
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
    'tool/site/landing.md': `${textOf('landing-file')}\n\n::readme{section="Links"}\n`,
    'tool/docs/start.md': `# Start\n\n${textOf('guide')}\n`,
    'tool/README.md': `# Lathe\n\n## Links\n\n${textOf('readme-section')}\n`,
    // A file that a Markdown image of each text can name.
    'content/shared.png': TINY_PNG,
    'content/journal/first/shared.png': TINY_PNG,
    'content/projects/tumble/shared.png': TINY_PNG,
    'tool/shared.png': TINY_PNG,
    'tool/site/shared.png': TINY_PNG,
    'tool/docs/shared.png': TINY_PNG,
    ...extra,
  };
}

/**
 * Builds a site and returns what the build reports: the error lines, or an empty list.
 *
 * @param {Record<string, string>} texts
 * @returns {Promise<string[]>}
 */
async function errorsOf(texts, extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'coffer-surface-links-'));
  directories.push(root);
  for (const [name, content] of Object.entries(siteOf(texts, extra))) {
    const target = join(root, ...name.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  try {
    await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
      out: join(root, 'out'),
      cacheDir: (cacheDir ??= mkdtempSync(join(tmpdir(), 'coffer-surface-links-cache-'))),
      now: new Date('2026-06-01T12:00:00Z'),
      videoFetch: { fetch: async () => assert.fail('no network') },
    });
    return [];
  } catch (error) {
    if (error instanceof assert.AssertionError) throw error;
    const message = /** @type {Error} */ (error).message;
    return message.split('\n');
  }
}

/**
 * @param {string[]} errors
 * @param {string} surface
 * @param {RegExp} what
 * @returns {boolean} Whether a finding about the file of the surface matches.
 */
const reported = (errors, surface, what) =>
  // An error of the renderer names the file with the separators of the system.
  errors.some((line) => line.replaceAll('\\', '/').includes(/** @type {string} */ (FILES[surface])) && what.test(line));

test('the test covers every Markdown text of SURFACES', () => {
  assert.deepEqual(ALL_TEXT_SURFACES.filter((surface) => FILES[surface] === undefined), [], 'a surface without a file in this test');
});

describe('a text of plain Markdown', () => {
  for (const surface of PLAIN) {
    for (const [what, text] of /** @type {[string, string][]} */ ([
      ['raw HTML', '<img src="raw.png" alt="Raw">'],
      ['an image', '![Gone](shared.png)'],
      ['a video that does not exist', '::video[Clip]{src="clip.mp4"}'],
    ])) {
      test(`refuses ${what} in ${surface}, and the finding names the file`, async () => {
        const errors = await errorsOf({ [surface]: text });
        assert.ok(reported(errors, surface, /is not supported|local video "clip.mp4" does not exist/), `${surface}: ${errors.join(' | ')}`);
      });
    }
    test(`refuses a video that exists in ${surface}, and the finding names the file and the field`, async () => {
      const errors = await errorsOf({ [surface]: '::video[Clip]{src="clip.mp4"}' }, { 'content/clip.mp4': mp4Bytes('cv') });
      assert.ok(reported(errors, surface, /a video is not allowed in a CV text/), `${surface}: ${errors.join(' | ')}`);
    });
  }
});

describe('a relative address in raw HTML', () => {
  for (const surface of RICH_SURFACES) {
    for (const [attribute, html] of /** @type {[string, string][]} */ ([
      ['src', '<img src="raw.png" alt="Raw">'],
      ['srcset', '<img src="https://demo.example/a.png" srcset="https://demo.example/a.png 1x, raw.png 2x" alt="Raw">'],
      ['poster', '<video poster="raw.png" src="https://demo.example/a.mp4"></video>'],
    ])) {
      test(`fails the build in ${surface}: ${attribute}`, async () => {
        const errors = await errorsOf({ [surface]: html });
        assert.ok(reported(errors, surface, /raw\.png.*not published|not published.*raw\.png/), `${surface}: ${errors.join(' | ')}`);
        assert.ok(reported(errors, surface, /:\d+/), 'the finding has a line');
      });
    }

    test(`fails the build in ${surface} when a Markdown image names the same file`, async () => {
      const errors = await errorsOf({ [surface]: '![A](shared.png)\n\n<img src="shared.png" alt="Raw">' });
      assert.ok(reported(errors, surface, /shared\.png.*not published/), `${surface}: ${errors.join(' | ')}`);
      assert.equal(errors.filter((line) => line.includes('missing image')).length, 0, errors.join(' | '));
    });
  }

  test('is reported at the line of the raw tag, not at an earlier mention of the address', async () => {
    // index.md: front matter on lines 1-4, a blank line, "Words." on line 6, the text from line 8.
    const errors = await errorsOf({ 'post-body': '`raw.png` is a name.\n\n<img src="raw.png" alt="Raw">' });
    assert.ok(errors.some((line) => line.includes('index.md:10:')), errors.join(' | '));
  });

  test('is reported once for a text that is rendered more than once', async () => {
    const errors = await errorsOf({ 'post-body': '<img src="raw.png" alt="Raw">' });
    assert.equal(errors.filter((line) => line.includes('raw.png')).length, 1, errors.join(' | '));
  });

  test('is fine as an absolute, root-relative, data or external address, on every surface', async () => {
    const html = [
      '<img src="https://example.com/a.png" alt="A">',
      '<img src="//example.com/a.png" alt="A">',
      '<img src="/a.png" alt="A">',
      '<a href="relative.html">a link is not an address of a file</a>',
    ].join('\n\n');
    // A text of a repository has never been allowed a data address; the other texts are.
    const data = '<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="A">';
    const repositories = new Set(['landing-file', 'guide', 'readme-section']);
    const errors = await errorsOf({
      ...Object.fromEntries(RICH_SURFACES.map((surface) => [surface, repositories.has(surface) ? html : `${html}

${data}`])),
      // A plain text has no raw HTML; an address of a link is its own check.
      ...Object.fromEntries([...PLAIN].map((surface) => [surface, '[Site](https://example.com/a)\n\n[Home](/)'])),
    });
    assert.deepEqual(errors, []);
  });
});

describe('the checks of the link check', () => {
  /** What every text gets, and what the finding must say. */
  const DEFECTS = /** @type {[string, string, RegExp, RegExp][]} */ ([
    // The fourth is what a plain text says: its loader refuses what it cannot show before the link check runs.
    ['a broken link', '[Gone](missing.md)', /broken link 'missing\.md'/, /the link "missing\.md" must be/],
    ['a missing anchor', '[Up](#nowhere)', /broken link '#nowhere'/, /the link "#nowhere" must be/],
    ['a missing image', '![Gone](nope.png)', /missing image '[^']*nope\.png'/, /image is not supported/],
    ['a missing root-relative target', '[Gone](/no-such-page/)', /broken link '\/no-such-page\/'/, /broken link '\/no-such-page\/'/],
    ['an unknown project', '[P](project:nobody)', /unknown project 'nobody'/, /the link "project:nobody" must be/],
  ]);

  /** @type {string[] | undefined} */
  let errors;
  const built = async () => (errors ??= await errorsOf(Object.fromEntries(RICH_SURFACES.map((surface) => [surface, DEFECTS.map((defect) => defect[1]).join('\n\n')]))));

  for (const surface of TEXT_SURFACES) {
    for (const [name, text, expected, plainExpected] of DEFECTS) {
      test(`${name} fails the build in ${surface}`, async () => {
        // A plain text stops at its first problem, so each defect gets a build of its own.
        const found = PLAIN.has(surface) ? await errorsOf({ [surface]: text }) : await built();
        assert.ok(reported(found, surface, PLAIN.has(surface) ? plainExpected : expected), `${surface}: ${found.join(' | ')}`);
      });
    }
  }

  test('a link to a project and to the home page of the site is fine on every surface', async () => {
    const text = '[P](project:tumble)\n\n[Home](/)\n\n[Top](#top)';
    assert.deepEqual(
      await errorsOf({
        ...Object.fromEntries(RICH_SURFACES.map((surface) => [surface, text])),
        ...Object.fromEntries([...PLAIN].map((surface) => [surface, '[Home](/)\n\n[Projects](#projects)'])),
      }),
      [],
    );
  });
});
