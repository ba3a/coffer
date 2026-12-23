/**
 * A build with features turned off by `disable` (specs/plugins.md, section 4.2).
 */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';

import { buildSites } from '../../src/build.js';
import { checkSite } from '../../src/check/index.js';
import { loadConfig } from '../../src/config.js';
import { pngBytes } from '../helpers/media.js';

const root = mkdtempSync(join(tmpdir(), 'coffer-disable-'));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

/** A site with a source of every feature. @param {string} site More keys of the site. @param {Record<string, string | Buffer>} [files] */
async function build(site, files = {}) {
  const dir = mkdtempSync(join(root, 'site-'));
  const all = {
    'coffer.yaml': `sites:\n  - id: main\n    baseUrl: https://example.org\n    title: Main\n${site}`,
    'content/notes/one.md': '---\ntitle: One\ndate: 2025-01-01\n---\n\nText.\n',
    'content/home.md': '---\ntitle: Start\n---\n\nWelcome home.\n',
    'content/cv.yaml': 'basics:\n  name: Tove Marlowe\n',
    'content/projects/box/project.yaml': 'name: Box\npitch: A box.\nkind: game\nstatus: idea\ncard: card.png\n',
    'content/projects/box/index.md': 'About the box.\n',
    'content/projects/box/card.png': pngBytes(Buffer.alloc(16 * 16 * 4, 128), 16, 16),
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  const [result] = await buildSites(loadConfig({ configPath: join(dir, 'coffer.yaml') }), { out: join(dir, 'dist') });
  const out = join(dir, 'dist', 'main');
  return {
    result: /** @type {NonNullable<typeof result>} */ (result),
    out,
    /** What `coffer check` and `coffer deploy` report as failures. */
    failures: async () => (await checkSite(out, 'main', { rootDir: dir })).failures,
    read: (/** @type {string} */ file) => readFileSync(join(out, ...file.split('/')), 'utf8'),
  };
}

const FEATURES = `    blogs: [{ id: notes, dir: content/notes }]
    projects: { dir: content/projects }
`;

test('a site with everything disabled builds the files of the core and warns', async () => {
  // Sources that no plugin reads may be broken.
  const { result, out, read, failures } = await build(`    disable: [blogs, home, projects, cv]\n${FEATURES}`, {
    'content/notes/one.md': 'no front matter',
    'content/home.md': '---\nnope: [\n',
    'content/cv.yaml': 'nope: [',
  });
  for (const file of ['404.html', 'robots.txt', 'sitemap.xml', 'assets/coffer.css', '.coffer-manifest.json', 'build-info.json']) {
    assert.ok(existsSync(join(out, ...file.split('/'))), file);
  }
  for (const file of ['index.html', 'notes', 'made', 'cv']) assert.equal(existsSync(join(out, file)), false, file);
  assert.deepEqual(result.manifest.pages.map((page) => page.url), ['/404.html']);
  assert.deepEqual(result.manifest.posts, []);
  assert.equal(result.manifest.cv, null);
  assert.doesNotMatch(read('404.html'), />(Home|CV|Projects)<\/a><\/li>|href="\/(notes|made|cv)\//);
  assert.deepEqual(result.warnings, [
    'sites[0].blogs: not used, because the plugin "blogs" is disabled',
    'sites[0].projects: not used, because the plugin "projects" is disabled',
    'sites[0]: nothing is published at /',
  ]);
  assert.deepEqual(await failures(), []);
});

test('without the home page, the other features stay and the navigation has no home entry', async () => {
  const { result, out, read, failures } = await build(`    disable: [home]\n${FEATURES}`);
  assert.equal(existsSync(join(out, 'index.html')), false);
  for (const file of ['notes/one/index.html', 'made/box/index.html', 'cv/index.html']) assert.ok(existsSync(join(out, ...file.split('/'))), file);
  assert.deepEqual(result.warnings, ['sites[0]: nothing is published at /']);
  assert.doesNotMatch(read('404.html'), /<a href="\/">Home<\/a>/);
  assert.match(read('404.html'), /<a href="\/cv\/">CV<\/a>/);
  // Nothing links to "/": no page is there.
  assert.deepEqual(await failures(), []);
  for (const file of ['404.html', 'notes/one/index.html', 'made/box/index.html', 'cv/index.html']) {
    assert.match(read(file), /<span class="site-title">Main<\/span>/, file);
    assert.doesNotMatch(read(file), /href="\/"/, file);
  }
  assert.match(read('cv/index.html'), /"url":"https:\/\/example\.org\/cv\/"/);
});

test('a blog at the root publishes "/" without the home page', async () => {
  const { result, read, failures } = await build('    disable: [home]\n    blogs: [{ id: notes, dir: content/notes, prefix: "" }]\n');
  assert.ok(!result.warnings.some((warning) => warning.includes('nothing is published')));
  assert.match(read('404.html'), /<a href="\/">Home<\/a>/);
  assert.match(read('404.html'), /<a class="site-title" href="\/">Main<\/a>/);
  assert.match(read('404.html'), /<p><a href="\/">[^<]+<\/a><\/p>/);
  assert.deepEqual(await failures(), []);
});

test('without blogs and cv, the home page stays and names neither', async () => {
  const { result, read } = await build(`    disable: [blogs, cv]\n${FEATURES}`);
  const home = read('index.html');
  assert.match(home, /Welcome home\./);
  assert.doesNotMatch(home, /Tove Marlowe|href="\/(notes|cv)\//);
  assert.deepEqual(result.warnings, ['sites[0].blogs: not used, because the plugin "blogs" is disabled']);
});
