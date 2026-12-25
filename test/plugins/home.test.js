/**
 * The plugin `home` (specs/plugins.md, section 14.4): the page at "/", which a
 * blog with an empty prefix replaces.
 */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';

import { buildSites } from '../../src/build.js';
import { loadConfig } from '../../src/config.js';
import { publishesRoot } from '../../src/core/urls.js';
import { definePlugin } from '../../src/plugins/api.js';
import { BUILT_IN_PLUGINS } from '../../src/plugins/builtin.js';
import { HomeError } from '../../src/plugins/home/home.js';
import { pngBytes } from '../helpers/media.js';

const root = mkdtempSync(join(tmpdir(), 'coffer-home-'));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

const NOW = new Date('2026-06-01T12:00:00Z');

/** @param {string} site More keys of the site. @param {Record<string, string | Buffer>} [files] @param {ReturnType<typeof definePlugin>[]} [plugins] */
async function build(site, files = {}, plugins = []) {
  const dir = mkdtempSync(join(root, 'site-'));
  const all = {
    'coffer.yaml': `sites:\n  - id: main\n    baseUrl: https://example.org\n    title: Main\n    description: A site.\n${site}`,
    'content/notes/one.md': '---\ntitle: One\ndate: 2025-01-01\nsummary: First.\n---\n\nText.\n',
    'content/notes/two.md': '---\ntitle: Two\ndate: 2025-02-01\n---\n\nText.\n',
    'content/home.md': '---\ntitle: Start\n---\n\nWelcome home.\n',
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  const [result] = await buildSites(loadConfig({ configPath: join(dir, 'coffer.yaml'), plugins }), { out: join(dir, 'dist'), now: NOW });
  const out = join(dir, 'dist', 'main');
  return {
    dir,
    result: /** @type {NonNullable<typeof result>} */ (result),
    exists: (/** @type {string} */ file) => existsSync(join(out, ...file.split('/'))),
    read: (/** @type {string} */ file) => readFileSync(join(out, ...file.split('/')), 'utf8'),
  };
}

const BLOGS = '    blogs: [{ id: notes, dir: content/notes }]\n';
const PROJECTS = '    projects: { dir: content/projects }\n';
const BOX = {
  'content/projects/box/project.yaml': 'name: Box\npitch: A box.\nkind: game\nstatus: idea\ncard: card.png\nfeatured: true\n',
  'content/projects/box/index.md': 'About the box.\n',
  'content/projects/box/card.png': pngBytes(Buffer.alloc(16 * 16 * 4, 128), 16, 16),
};
const CV = { 'content/cv.yaml': 'basics:\n  name: Tove Marlowe\n  label: Joiner\n' };

describe('the plugin home', () => {
  it('runs on every site, uses the posts, the projects and the person if they are there, and has one surface', () => {
    const home = BUILT_IN_PLUGINS.find((plugin) => plugin.name === 'home');
    assert.ok(home);
    assert.equal(home.trigger, 'always');
    assert.equal(home.instances, 'one');
    assert.deepEqual(home.uses, [
      { name: 'posts', optional: true },
      { name: 'projects', optional: true },
      { name: 'person', optional: true },
    ]);
    assert.deepEqual(Object.keys(home.surfaces), ['home-page']);
  });

  it('writes the page at "/" and a navigation entry that comes first', async () => {
    const { result, read } = await build(BLOGS + PROJECTS, BOX);
    const pages = result.manifest.pages.filter((page) => page.url === '/');
    assert.deepEqual(pages.map((page) => [page.type, page.title]), [['home', 'Start']]);
    assert.match(read('index.html'), /Welcome home\./);
    assert.match(read('index.html'), /<nav[^>]*>\s*<ul>\s*<li><a href="\/">Home<\/a><\/li>\s*<li><a href="\/made\/">/);
    assert.deepEqual(result.warnings, []);
  });

  it('shows the latest posts of the first blog, the featured projects and the person when they exist', async () => {
    const { read } = await build(BLOGS + PROJECTS, { ...BOX, ...CV });
    const html = read('index.html');
    assert.match(html, /<section class="latest-posts">[\s\S]*Two[\s\S]*One[\s\S]*<\/section>/);
    assert.match(html, /<section class="showcase">[\s\S]*Box[\s\S]*<a href="\/made\/">/);
    assert.match(html, /Tove Marlowe/);
    assert.match(html, /"@type":"Person"/);
  });

  it('shows none of them without blogs, projects and a CV', async () => {
    const { read } = await build('    disable: [blogs]\n');
    const html = read('index.html');
    assert.match(html, /Welcome home\./);
    assert.doesNotMatch(html, /latest-posts|showcase|Tove|"@type":"Person"/);
  });

  it('uses the title of the site when there is no home.md', async () => {
    const dir = mkdtempSync(join(root, 'none-'));
    writeFileSync(join(dir, 'coffer.yaml'), 'sites:\n  - id: main\n    baseUrl: https://example.org\n    title: The site\n');
    const [result] = await buildSites(loadConfig({ configPath: join(dir, 'coffer.yaml') }), { out: join(dir, 'dist') });
    assert.deepEqual(result?.manifest.pages.filter((page) => page.url === '/').map((page) => page.title), ['The site']);
  });

  it('gives a link to home.md the address "/"', async () => {
    const { read } = await build(BLOGS, { 'content/notes/one.md': '---\ntitle: One\ndate: 2025-01-01\n---\n\n[Home](../home.md)\n' });
    assert.match(read('notes/one/index.html'), /<a href="\/">Home<\/a>/);
  });
});

describe('a blog with an empty prefix', () => {
  const ROOT = '    blogs: [{ id: notes, dir: content/notes, prefix: "" }]\n';

  it('keeps "/", and the build names home.md and the blog once', async () => {
    const { dir, result, read } = await build(ROOT);
    assert.deepEqual(result.manifest.pages.filter((page) => page.url === '/').map((page) => page.type), ['blog-index']);
    assert.doesNotMatch(read('index.html'), /Welcome home\./);
    assert.deepEqual(result.warnings, [
      `${join(dir, 'content', 'home.md')}: not used, because the plugin "blogs" (instance "notes") writes the home page of the site, "/"`,
    ]);
    assert.match(read('index.html'), /<a href="\/">Home<\/a>/);
  });

  it('names another plugin that has "/"', async () => {
    const shelf = definePlugin({
      name: 'shelf',
      apiVersion: 1,
      instances: 'many',
      discover: (ctx) => ctx.urls.claim('/', { source: 'coffer.yaml', type: 'shelf' }),
      pages: (ctx) => ctx.output.page({ url: '/', type: 'shelf', template: '404.njk', meta: { title: 'Shelf' } }),
    });
    const { dir, result } = await build('    shelf: [{ id: books }]\n', {}, [shelf]);
    assert.deepEqual(result.warnings, [
      `${join(dir, 'content', 'home.md')}: not used, because the plugin "shelf" (instance "books") writes the home page of the site, "/"`,
    ]);
  });

  it('gives no warning without a home.md', async () => {
    const dir = mkdtempSync(join(root, 'nohome-'));
    mkdirSync(join(dir, 'content', 'notes'), { recursive: true });
    writeFileSync(join(dir, 'content', 'notes', 'one.md'), '---\ntitle: One\ndate: 2025-01-01\n---\n\nText.\n');
    writeFileSync(join(dir, 'coffer.yaml'), `sites:\n  - id: main\n    baseUrl: https://example.org\n    title: Main\n${ROOT}`);
    const [result] = await buildSites(loadConfig({ configPath: join(dir, 'coffer.yaml') }), { out: join(dir, 'dist') });
    assert.deepEqual(result?.warnings, []);
  });

  it('does not make home.md the page of a link: it has none', async () => {
    await assert.rejects(
      build(ROOT, { 'content/notes/one.md': '---\ntitle: One\ndate: 2025-01-01\n---\n\n[Home](../home.md)\n' }),
      (error) => /one\.md/.test(String(/** @type {Error} */ (error).message)) && /home\.md/.test(String(/** @type {Error} */ (error).message)),
    );
  });

  it('still fails for a home.md that is not valid', async () => {
    await assert.rejects(build(ROOT, { 'content/home.md': '---\nlatestPosts: many\n---\n\nAbout.\n' }), HomeError);
  });
});

describe('the address "/"', () => {
  const CASES = [
    { site: '', published: true },
    { site: '    disable: [home]\n', published: false },
    { site: '    disable: [home]\n    blogs: [{ id: notes, dir: content/notes, prefix: "" }]\n', published: true },
    { site: '    blogs: [{ id: notes, dir: content/notes, prefix: "" }]\n', published: true },
    { site: '    disable: [home, blogs]\n' + BLOGS, published: false },
  ];

  for (const { site, published } of CASES) {
    it(`is ${published ? '' : 'not '}published for ${JSON.stringify(site)}`, async () => {
      const { dir, result, exists } = await build(site);
      const warned = result.warnings.includes('sites[0]: nothing is published at /');
      assert.equal(warned, !published);
      assert.equal(exists('index.html'), published);
      assert.equal(result.manifest.pages.some((page) => page.url === '/'), published);
      // `coffer deploy` decides it from the configuration alone.
      const [loaded] = loadConfig({ configPath: join(dir, 'coffer.yaml') }).sites;
      assert.equal(publishesRoot(/** @type {any} */ (loaded)), published);
    });
  }

  it('gives the warning after those of the configuration', async () => {
    const { result } = await build('    disable: [home, blogs]\n' + BLOGS);
    assert.deepEqual(result.warnings, [
      'sites[0].blogs: not used, because the plugin "blogs" is disabled',
      'sites[0]: nothing is published at /',
    ]);
  });
});
