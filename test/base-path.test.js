import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { basePathOf, htmlWithBasePath, stripBasePath, withBasePath } from '../src/base-path.js';
import { buildSites } from '../src/build.js';
import { checkSite } from '../src/check/index.js';
import { checkLinkTarget, createOutputResolver } from '../src/check/output-links.js';
import { loadConfig } from '../src/config.js';
import { listHtmlUrls } from '../src/html-urls.js';
import { startServer } from '../src/serve.js';
import { mp4Bytes } from './helpers/media.js';
import { openSearch } from './helpers/pagefind.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const BASE = '/sub';
const BASE_URL = `https://tove-marlowe.example${BASE}`;

/** The directory with the copy of the example site. @type {string} */
let dir;
/** Output directory of the built site. @type {string} */
let outDir;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-base-path-'));
  cpSync(join(root, 'example'), dir, {
    recursive: true,
    filter: (source) => !/[\\/](dist|\.cache)$/.test(source),
  });
  const file = join(dir, 'coffer.yaml');
  const yaml = readFileSync(file, 'utf8');
  assert.match(yaml, /baseUrl: https:\/\/tove-marlowe\.example\r?$/m);
  writeFileSync(file, yaml.replace('baseUrl: https://tove-marlowe.example', `baseUrl: ${BASE_URL}`));
  // What the example does not have: a video file, a post shown in full on list pages and a link on the home page.
  const probe = join(dir, 'content', 'journal', 'path-probe');
  mkdirSync(probe);
  writeFileSync(join(probe, 'clip.mp4'), mp4Bytes('probe'));
  writeFileSync(
    join(probe, 'index.md'),
    ['---', 'title: A probe', 'date: 2025-04-01', 'index: full', '---', '', '[The first joint](/journal/first-dovetail/)', '', '::video[A clip]{src="clip.mp4"}', ''].join('\n'),
  );
  appendFileSync(join(dir, 'content', 'home.md'), `\n[All the notes](/journal/)\n`);
  const [result] = await buildSites(loadConfig({ configPath: file }), {
    out: join(dir, 'dist'),
    cacheDir: join(dir, 'cache'),
    now: new Date('2026-06-01T12:00:00Z'),
    videoFetch: { fetch: async () => assert.fail('the example build must not use the network') },
  });
  outDir = result.outDir;
});

after(() => rmSync(dir, { recursive: true, force: true }));

/** @returns {string[]} Every HTML file of the build, relative to it. */
function htmlFiles() {
  return readdirSync(outDir, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.html'))
    .map((name) => name.split(sep).join('/'));
}

const read = (/** @type {string} */ file) => readFileSync(join(outDir, ...file.split('/')), 'utf8');

test('the path of a site is the path of its baseUrl', () => {
  assert.equal(basePathOf('https://example.org'), '');
  assert.equal(basePathOf('https://example.org/'), '');
  assert.equal(basePathOf('https://example.org/a/b/'), '/a/b');
  assert.equal(basePathOf(undefined), '');
});

test('only site paths get the path of the site, and only paths below it lose it', () => {
  assert.equal(withBasePath('/journal/', BASE), '/sub/journal/');
  assert.equal(withBasePath('/sub/', BASE), '/sub/sub/', 'a page may have the name of the path');
  for (const url of ['https://example.org/a', '//host/a', '#top', 'a.jpg', 'mailto:a@example.org']) {
    assert.equal(withBasePath(url, BASE), url);
  }
  assert.equal(stripBasePath('/sub/journal/', BASE), '/journal/');
  assert.equal(stripBasePath('/journal/', BASE), null);
  assert.equal(stripBasePath('/subway/', BASE), null);
  assert.equal(stripBasePath('/journal/', ''), '/journal/');
  assert.equal(
    htmlWithBasePath('<img src="/a.jpg" srcset="/a.jpg 1x, /b.jpg 2x"><a href="c.html">c</a>', BASE),
    '<img src="/sub/a.jpg" srcset="/sub/a.jpg 1x, /sub/b.jpg 2x"><a href="c.html">c</a>',
  );
});

test('every link of every built page is below the path of the site', () => {
  /** @type {string[]} */
  const outside = [];
  for (const file of htmlFiles()) {
    const html = read(file);
    for (const { url } of listHtmlUrls(html)) {
      if (url.startsWith('/') && !url.startsWith('//') && !url.startsWith(`${BASE}/`)) outside.push(`${file}: ${url}`);
    }
    // Addresses that scripts and redirect pages read.
    for (const match of html.matchAll(/(?:"(?:src|geojson|bundle)":"|url=|url\(["']?)(\/(?!\/)[^"')\s]*)/g)) {
      const url = match[1] ?? '';
      if (!url.startsWith(`${BASE}/`)) outside.push(`${file}: ${url}`);
    }
    assert.ok(!html.includes(`${BASE}${BASE}/`), `${file} adds the path twice`);
  }
  assert.deepEqual(outside, []);
});

test('videos, full posts on list pages and the home page carry the path too', () => {
  assert.match(read('journal/path-probe/index.html'), /<source src="\/sub\/[^"]+\.mp4"/);
  assert.match(read('journal/index.html'), /<source src="\/sub\/[^"]+\.mp4"/);
  assert.match(read('index.html'), /<p><a href="\/sub\/journal\/">All\s/);
});

test('feeds give each address the path once', () => {
  const feed = read('journal/feed.xml');
  assert.ok(feed.includes(`${BASE_URL}/img/`));
  assert.ok(!feed.includes(`${BASE}${BASE}/`));
});

test('a redirect rule matches a site path and sends the browser to a host path', () => {
  assert.match(read('_redirects'), /^\/journal\/dovetail-diary\/ \/sub\/journal\/first-dovetail\/ 301$/m);
});

test('the check accepts the build', async () => {
  const result = await checkSite(outDir, 'workshop', { rootDir: dir });
  assert.deepEqual(result.failures, []);
});

test('the check reports a link of the same host that misses the path', () => {
  const context = { baseUrl: BASE_URL, pageUrl: '/journal/', resolver: createOutputResolver(outDir, BASE) };
  assert.match(checkLinkTarget('/journal/first-dovetail/', context) ?? '', /outside \/sub/);
  assert.match(checkLinkTarget('https://tove-marlowe.example/', context) ?? '', /outside \/sub/);
  assert.equal(checkLinkTarget('/sub/journal/first-dovetail/', context), null);
  assert.equal(checkLinkTarget('first-dovetail/', context), null, 'a relative link starts at the page');
  assert.equal(checkLinkTarget('/sub/journal/dovetail-diary', context), null, 'a redirect is followed');
});

test('a search result has the path once', async () => {
  const search = await openSearch(outDir, BASE);
  const urls = (await search.search('dovetails', { blog: 'journal' })).map((hit) => hit.url);
  assert.ok(urls.includes('/sub/journal/first-dovetail/'), urls.join(' '));
});

test('the local server serves the site below its path', async () => {
  const running = await startServer({ dir: outDir, port: 0 });
  /** @param {string} path */
  const get = async (path) => {
    const response = await fetch(`${running.url}${path}`, { redirect: 'manual' });
    await response.arrayBuffer();
    return [response.status, response.headers.get('location')];
  };
  try {
    assert.deepEqual(await get('/sub/journal/'), [200, null]);
    assert.deepEqual(await get('/sub/assets/coffer.css'), [200, null]);
    assert.deepEqual(await get('/'), [302, '/sub/']);
    assert.deepEqual(await get('/sub'), [308, '/sub/']);
    assert.deepEqual(await get('/sub/journal'), [308, '/sub/journal/']);
    assert.deepEqual(await get('/sub/journal/dovetail-diary/'), [301, '/sub/journal/first-dovetail/']);
    assert.deepEqual(await get('/journal/'), [404, null]);
  } finally {
    await running.close();
  }
});
