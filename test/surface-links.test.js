import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { buildSites } from '../src/build.js';
import { loadConfig } from '../src/config.js';
import { SURFACES } from '../src/text-media.js';
import { TINY_PNG } from './helpers/images.js';

// Specs/media-parity.md, section 6: every check of the link check, and the check
// of relative addresses in raw HTML, apply to every surface. The tests are
// generated from the list of surfaces of the engine.

const TEXT_SURFACES = Object.entries(SURFACES).flatMap(([id, surface]) => (surface.text ? [id] : []));

/** Where each text of a surface is, and how a finding names the file. */
const FILES = /** @type {Record<string, string>} */ ({
  'post-body': 'index.md',
  'home-page': 'home.md',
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
 * @returns {Record<string, string | Buffer>}
 */
function siteOf(texts) {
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
      '',
    ].join('\n'),
    'content/home.md': `---\ntitle: Demo\n---\n\n${textOf('home-page')}\n`,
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
  };
}

/**
 * Builds a site and returns what the build reports: the error lines, or an empty list.
 *
 * @param {Record<string, string>} texts
 * @returns {Promise<string[]>}
 */
async function errorsOf(texts) {
  const root = mkdtempSync(join(tmpdir(), 'coffer-surface-links-'));
  directories.push(root);
  for (const [name, content] of Object.entries(siteOf(texts))) {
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
const reported = (errors, surface, what) => errors.some((line) => line.includes(/** @type {string} */ (FILES[surface])) && what.test(line));

test('the test covers every Markdown text of SURFACES', () => {
  assert.deepEqual(TEXT_SURFACES.filter((surface) => FILES[surface] === undefined), [], 'a surface without a file in this test');
});

describe('a relative address in raw HTML', () => {
  for (const surface of TEXT_SURFACES) {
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
    const errors = await errorsOf(Object.fromEntries(TEXT_SURFACES.map((surface) => [surface, repositories.has(surface) ? html : `${html}

${data}`])));
    assert.deepEqual(errors, []);
  });
});

describe('the checks of the link check', () => {
  /** What every text gets, and what the finding must say. */
  const DEFECTS = [
    ['a broken link', '[Gone](missing.md)', /broken link 'missing\.md'/],
    ['a missing anchor', '[Up](#nowhere)', /broken link '#nowhere'/],
    ['a missing image', '![Gone](nope.png)', /missing image '[^']*nope\.png'/],
    ['a missing root-relative target', '[Gone](/no-such-page/)', /broken link '\/no-such-page\/'/],
    ['an unknown project', '[P](project:nobody)', /unknown project 'nobody'/],
  ];

  /** @type {string[] | undefined} */
  let errors;
  const built = async () => (errors ??= await errorsOf(Object.fromEntries(TEXT_SURFACES.map((surface) => [surface, DEFECTS.map((defect) => defect[1]).join('\n\n')]))));

  for (const surface of TEXT_SURFACES) {
    for (const [name, , expected] of DEFECTS) {
      test(`${name} fails the build in ${surface}`, async () => {
        const found = await built();
        assert.ok(reported(found, surface, /** @type {RegExp} */ (expected)), `${surface}: ${found.join(' | ')}`);
      });
    }
  }

  test('a link to a project and to the home page of the site is fine on every surface', async () => {
    const text = '[P](project:tumble)\n\n[Home](/)\n\n[Top](#top)';
    assert.deepEqual(await errorsOf(Object.fromEntries(TEXT_SURFACES.map((surface) => [surface, text]))), []);
  });
});
