import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import exifr from 'exifr';
import sharp from 'sharp';

import { MANIFEST_FILE_NAME, buildSites } from '../src/build.js';
import { loadConfig } from '../src/config.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const exampleConfig = join(root, 'example', 'coffer.yaml');
const bin = join(root, 'bin', 'coffer.js');

/** A moment after the first post and well before the future-dated one. */
const NOW = new Date('2026-06-01T12:00:00Z');

/**
 * Builds the example site into `out`. The example must build without any
 * network request, so the build gets a `fetch` that records every call and
 * fails if there was one.
 *
 * @param {string} out
 * @param {string} cacheDir
 * @param {{ drafts?: boolean }} options
 */
async function buildExample(out, cacheDir, options) {
  /** @type {string[]} */
  const requests = [];
  /** @type {typeof globalThis.fetch} */
  const noNetwork = async (input) => {
    requests.push(input instanceof Request ? input.url : String(input));
    throw new Error('the example build must not use the network');
  };
  const config = loadConfig({ configPath: exampleConfig });
  const [result] = await buildSites(config, {
    out,
    now: NOW,
    cacheDir,
    videoFetch: { fetch: noNetwork },
    ...options,
  });
  assert.deepEqual(requests, [], 'the example build made no request');
  return result;
}

/** The directory of the shared builds. @type {string} */
let sharedDir;
/** @type {import('../src/build.js').SiteResult} */
let normalBuild;
/** @type {import('../src/build.js').SiteResult} */
let previewBuild;

// The tests that only read the output share these builds. Do not write into them.
before(async () => {
  sharedDir = mkdtempSync(join(tmpdir(), 'coffer-example-'));
  // One cache for both: the preview build does not process the same images again.
  const cacheDir = join(sharedDir, 'cache');
  normalBuild = await buildExample(join(sharedDir, 'normal'), cacheDir, {});
  previewBuild = await buildExample(join(sharedDir, 'preview'), cacheDir, { drafts: true });
});

after(() => rmSync(sharedDir, { recursive: true, force: true }));

/**
 * Passes the output directory and the manifest of a shared build to `body`.
 *
 * @param {{ drafts?: boolean }} options `drafts` selects the preview build.
 * @param {(site: string, manifest: import('../src/build.js').Manifest) => void | Promise<void>} body
 */
async function withExample(options, body) {
  const { outDir, manifest } = options.drafts ? previewBuild : normalBuild;
  await body(outDir, manifest);
}

/**
 * @param {string} site
 * @param {string} url
 * @returns {string}
 */
function page(site, url) {
  return readFileSync(join(site, ...url.split('/').filter(Boolean), 'index.html'), 'utf8');
}

/**
 * The attributes of an HTML start tag, with their values decoded.
 *
 * @param {string} source The text between the tag name and ">".
 * @returns {Record<string, string>}
 */
function attributesOf(source) {
  /** @type {Record<string, string>} */
  const attributes = {};
  for (const [, name, value] of source.matchAll(/([a-z-]+)="([^"]*)"/g)) {
    attributes[name] = value
      .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_, decimal) => String.fromCodePoint(Number(decimal)))
      .replaceAll('&quot;', '"')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&amp;', '&');
  }
  return attributes;
}

test('the example site builds the blog index, the published post and the assets', async () => {
  await withExample({}, (site) => {
    assert.ok(existsSync(join(site, 'journal', 'index.html')));
    assert.ok(existsSync(join(site, 'journal', 'first-dovetail', 'index.html')));
    assert.ok(existsSync(join(site, 'assets', 'coffer.css')));
    assert.match(page(site, '/journal/'), /<a href="\/journal\/first-dovetail\/">My first hand-cut dovetail<\/a>/);
  });
});

test('the draft and the future-dated post are absent from a normal build', async () => {
  await withExample({}, (site, manifest) => {
    assert.equal(existsSync(join(site, 'journal', 'planer-notes')), false);
    assert.equal(existsSync(join(site, 'journal', 'spring-open-house')), false);
    assert.deepEqual(
      manifest.posts.map((post) => post.slug),
      ['first-dovetail', 'mountain-weekend', 'photo-notes', 'ridge-walk', 'stanok-dlya-rubanka', 'walnut-box'],
    );
    const index = page(site, '/journal/');
    assert.doesNotMatch(index, /planer-notes|Spring open house/);
  });
});

test('preview mode builds the draft and the future-dated post and says so', async () => {
  await withExample({ drafts: true }, (site, manifest) => {
    assert.ok(existsSync(join(site, 'journal', 'planer-notes', 'index.html')));
    assert.ok(existsSync(join(site, 'journal', 'spring-open-house', 'index.html')));
    assert.equal(manifest.drafts, true);
    const bySlug = Object.fromEntries(manifest.posts.map((post) => [post.slug, post]));
    assert.equal(bySlug['planer-notes'].draft, true);
    assert.equal(bySlug['planer-notes'].published, false);
    assert.equal(bySlug['spring-open-house'].published, false);
    assert.equal(bySlug['first-dovetail'].published, true);
    assert.match(page(site, '/journal/planer-notes/'), /preview-banner-draft" role="note">Draft<\/p>/);
    assert.doesNotMatch(page(site, '/journal/first-dovetail/'), /preview-note/);
  });
});

test('post URLs are /journal/{slug}/ whatever the date and the tags', async () => {
  await withExample({ drafts: true }, (_site, manifest) => {
    for (const post of manifest.posts) {
      assert.equal(post.url, `/journal/${post.slug}/`);
      assert.equal(post.file, `journal/${post.slug}/index.html`);
    }
  });
});

test('the post page shows title, date, reading time, the table of contents and the body', async () => {
  await withExample({}, (site) => {
    const html = page(site, '/journal/first-dovetail/');
    assert.match(html, /<h1>My First Hand-Cut\s+Dovetail<\/h1>/);
    assert.match(html, /<time datetime="2025-03-14">Published Mar 14, 2025<\/time>/);
    assert.match(html, /\d+ minutes?/);
    const toc = html.indexOf('<details class="toc">');
    const body = html.indexOf('<div class="post-body"');
    assert.ok(toc !== -1 && body !== -1 && toc < body, 'the TOC comes before the body');
    assert.match(html, /<a href="#marking-out">Marking Out<\/a>/);
    assert.match(html, /<h2 id="marking-out">/);
    assert.match(html, /<link rel="stylesheet" href="\/assets\/coffer\.css">/);
  });
});

test('the manifest is written and lists the pages and the posts', async () => {
  await withExample({}, (site, manifest) => {
    assert.equal(MANIFEST_FILE_NAME, '.coffer-manifest.json');
    const onDisk = JSON.parse(readFileSync(join(site, MANIFEST_FILE_NAME), 'utf8'));
    assert.deepEqual(onDisk, manifest);
    assert.deepEqual(
      manifest.pages.map((entry) => entry.url),
      [
        '/',
        '/404.html',
        '/cv/',
        '/journal/',
        '/journal/first-dovetail/',
        '/journal/mountain-weekend/',
        '/journal/photo-notes/',
        '/journal/ridge-walk/',
        '/journal/search/',
        '/journal/series/boxes-by-hand/',
        '/journal/stanok-dlya-rubanka/',
        '/journal/tags/',
        '/journal/tags/projects/',
        '/journal/tags/projects/kerfcalc/',
        '/journal/tags/projects/tenon-tumble/',
        '/journal/tags/trips/',
        '/journal/tags/trips/mountains/',
        '/journal/tags/workshop/',
        '/journal/tags/workshop/boxes/',
        '/journal/tags/workshop/boxes/dovetails/',
        '/journal/walnut-box/',
        '/made/',
        '/made/kerfcalc/',
        '/made/kerfcalc/docs/',
        '/made/kerfcalc/docs/getting-started/',
        '/made/kerfcalc/docs/internals/',
        '/made/kerfcalc/docs/usage/',
        '/made/tenon-tumble/',
        '/photos/',
        '/photos/crooked-spoon/',
        '/photos/three-legged-stool/',
        '/photos/walnut-box-lid/',
        '/shop/',
        '/shop/basket/',
        '/shop/boxes/',
        '/shop/candle-holder/',
        '/shop/care-kit/',
        '/shop/care/',
        '/shop/cloth/',
        '/shop/keepsake-box/',
        '/shop/oil/',
        '/shop/pencil-box/',
        '/shop/spoon/',
        '/shop/wax/',
      ],
    );
    assert.deepEqual(
      manifest.feeds.map((feed) => feed.url),
      [
        '/journal/feed.xml',
        '/journal/series/boxes-by-hand/feed.xml',
        '/journal/tags/projects/feed.xml',
        '/journal/tags/projects/kerfcalc/feed.xml',
        '/journal/tags/projects/tenon-tumble/feed.xml',
        '/journal/tags/trips/feed.xml',
        '/journal/tags/trips/mountains/feed.xml',
        '/journal/tags/workshop/boxes/dovetails/feed.xml',
        '/journal/tags/workshop/boxes/feed.xml',
        '/journal/tags/workshop/feed.xml',
        '/made/kerfcalc/feed.xml',
        '/made/tenon-tumble/feed.xml',
        '/photos/feed.xml',
      ],
    );
    assert.deepEqual(
      manifest.images.map((image) => [image.source, image.post, image.use]),
      [
        ['content/journal/first-dovetail/dovetail-joint.jpg', '/journal/first-dovetail/', 'body'],
        ['content/journal/first-dovetail/dry-fit.jpg', '/journal/first-dovetail/', 'body'],
        ['content/journal/first-dovetail/marking-gauge.jpg', '/journal/first-dovetail/', 'body'],
        ['content/journal/photos/ridge.jpg', '/journal/mountain-weekend/', 'body'],
        ['content/journal/first-dovetail/dovetail-joint.jpg', '/journal/photo-notes/', 'body'],
        ['content/journal/first-dovetail/marking-gauge.jpg', '/journal/photo-notes/', 'body'],
        ['content/journal/photos/ridge.jpg', '/journal/photo-notes/', 'body'],
        ['content/journal/photos/ridge.jpg', '/journal/ridge-walk/', 'body'],
        ['content/journal/lid-click.webp', '/journal/walnut-box/', 'body'],
        ['content/projects/kerfcalc/card.jpg', '/made/kerfcalc/', 'card'],
        ['sample-tool/docs/board.png', '/made/kerfcalc/docs/getting-started/', 'body'],
        ['content/projects/tenon-tumble/card.jpg', '/made/tenon-tumble/', 'card'],
        ['content/projects/tenon-tumble/press-kit/logo.png', '/made/tenon-tumble/', 'press-kit'],
        ['content/projects/tenon-tumble/press-kit/on-the-bench.jpg', '/made/tenon-tumble/', 'press-kit'],
        ['content/projects/tenon-tumble/screenshot-1.jpg', '/made/tenon-tumble/', 'body'],
        ['content/projects/tenon-tumble/screenshot-1.jpg', '/made/tenon-tumble/', 'press-kit'],
        ['content/projects/tenon-tumble/screenshot-2.jpg', '/made/tenon-tumble/', 'body'],
        ['content/projects/tenon-tumble/screenshot-2.jpg', '/made/tenon-tumble/', 'press-kit'],
        ['content/gallery/crooked-spoon/spoon.jpg', '/photos/', 'card'],
        ['content/gallery/three-legged-stool/stool.jpg', '/photos/', 'card'],
        ['content/gallery/walnut-box-lid/lid.jpg', '/photos/', 'card'],
        ['content/gallery/crooked-spoon/spoon.jpg', '/photos/crooked-spoon/', 'body'],
        ['content/gallery/three-legged-stool/stool.jpg', '/photos/three-legged-stool/', 'body'],
        ['content/gallery/walnut-box-lid/lid.jpg', '/photos/walnut-box-lid/', 'body'],
        // The cards of the shop show the photos of their own item, else the first one of each entry.
        ['content/shop/candle-holder/candles.jpg', '/shop/', 'card'],
        ['content/shop/care-kit/kit.jpg', '/shop/', 'card'],
        ['content/shop/keepsake-box/closed.jpg', '/shop/', 'card'],
        ['content/shop/oil/bottle.jpg', '/shop/', 'card'],
        ['content/shop/pencil-box/pencils.jpg', '/shop/', 'card'],
        ['content/shop/spoon/pair.jpg', '/shop/', 'card'],
        ['content/shop/spoon/spoon.jpg', '/shop/', 'card'],
        ['content/shop/wax/tin.jpg', '/shop/', 'card'],
        ['content/shop/candle-holder/candles.jpg', '/shop/candle-holder/', 'body'],
        ['content/shop/care-kit/kit.jpg', '/shop/care-kit/', 'body'],
        ['content/shop/keepsake-box/closed.jpg', '/shop/keepsake-box/', 'body'],
        ['content/shop/keepsake-box/open.jpg', '/shop/keepsake-box/', 'body'],
        ['content/shop/oil/bottle.jpg', '/shop/oil/', 'body'],
        ['content/shop/pencil-box/pencils.jpg', '/shop/pencil-box/', 'body'],
        ['content/shop/spoon/pair.jpg', '/shop/spoon/', 'body'],
        ['content/shop/spoon/spoon.jpg', '/shop/spoon/', 'body'],
        ['content/shop/wax/tin.jpg', '/shop/wax/', 'body'],
      ],
    );
    assert.equal(manifest.site.id, 'workshop');
    assert.equal(manifest.now, NOW.toISOString());
    assert.equal(manifest.posts[0].source, 'content/journal/first-dovetail/index.md');
    for (const entry of manifest.pages) {
      assert.ok(existsSync(join(site, ...entry.file.split('/'))), `${entry.file} exists`);
    }
  });
});

test('the build is written under {out}/{siteId} only', async () => {
  const out = mkdtempSync(join(tmpdir(), 'coffer-example-'));
  try {
    await buildSites(loadConfig({ configPath: exampleConfig }), { out, now: NOW });
    assert.deepEqual(readdirSync(out), ['workshop']);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('coffer build with --out, --now and --drafts builds the example from the command line', () => {
  const out = mkdtempSync(join(tmpdir(), 'coffer-example-'));
  try {
    const result = spawnSync(
      process.execPath,
      [bin, 'build', '--config', exampleConfig, '--out', out, '--now', '2026-06-01'],
      { encoding: 'utf8', cwd: tmpdir() },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /workshop: 6 post\(s\), 44 page\(s\)/);
    assert.equal(existsSync(join(out, 'workshop', 'journal', 'spring-open-house')), false);

    const preview = spawnSync(
      process.execPath,
      [bin, 'build', '--config', exampleConfig, '--out', out, '--drafts', '--now', '2026-06-01'],
      { encoding: 'utf8', cwd: tmpdir() },
    );
    assert.equal(preview.status, 0, preview.stderr);
    assert.match(preview.stdout, /workshop: 8 post\(s\), 48 page\(s\)/);
    assert.ok(existsSync(join(out, 'workshop', 'journal', 'spring-open-house', 'index.html')));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('the example script builds the example site with one command', () => {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.equal(
    manifest.scripts.example,
    'node bin/coffer.js build --config example/coffer.yaml --out example/dist',
  );
  const out = mkdtempSync(join(tmpdir(), 'coffer-example-'));
  try {
    const result = spawnSync(
      process.execPath,
      [bin, 'build', '--config', 'example/coffer.yaml', '--out', out],
      { encoding: 'utf8', cwd: root },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.ok(existsSync(join(out, 'workshop', 'journal', 'first-dovetail', 'index.html')));
    // The example's video has a poster, so the build fetches no preview.
    assert.doesNotMatch(result.stdout + result.stderr, /preview not fetched/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('the example home shows the about text, the links and the latest posts from content and config', async () => {
  await withExample({}, (site, manifest) => {
    const html = readFileSync(join(site, 'index.html'), 'utf8');
    // The heading is the name in content/cv.yaml.
    assert.match(html, /<h1 class="profile-name">Tove Marlowe<\/h1>/);
    // The about text is the body of content/home.md, rendered from Markdown.
    assert.match(html, /<div class="about">\s*<p>I am Tove, a woodworker/);
    // The links come from the site's `links` in coffer.yaml.
    assert.match(html, /<a href="https:\/\/www\.linkedin\.example\/in\/tove-marlowe">LinkedIn<\/a>/);
    assert.match(html, /<a href="https:\/\/github\.example\/tove-marlowe">GitHub<\/a>/);
    assert.match(html, /<a href="mailto:tove@tove-marlowe\.example">Email<\/a>/);
    // The latest posts of the first blog, linked to their pages.
    assert.match(html, /<h2>Latest posts<\/h2>/);
    assert.match(html, /<a href="\/journal\/first-dovetail\/">My first hand-cut dovetail<\/a>/);
    assert.match(html, /<a href="\/journal\/">All posts: Workshop journal<\/a>/);
    // Posts that are not published are not listed.
    assert.doesNotMatch(html, /planer-notes|Spring open house/);
    // The secondary link comes from the front matter and is marked as secondary.
    assert.match(
      html,
      /<nav class="secondary-links"[^>]*>\s*<ul>\s*<li><a href="https:\/\/sketchbook\.example\/tove">/,
    );
    const home = manifest.pages.find((entry) => entry.url === '/');
    assert.deepEqual(home, { url: '/', file: 'index.html', type: 'home', title: 'Tove Marlowe' });
  });
});

test('preview mode lists unpublished posts on the home page and marks them', async () => {
  await withExample({ drafts: true }, (site) => {
    const html = readFileSync(join(site, 'index.html'), 'utf8');
    assert.match(html, /<a href="\/journal\/planer-notes\/">/);
    assert.match(html, /preview-banner-scheduled" role="note">Scheduled for May 1, 2099<\/p>/);
  });
});

test('404.html is written with the layout of the site, a noindex hint and a link home', async () => {
  await withExample({}, (site, manifest) => {
    const html = readFileSync(join(site, '404.html'), 'utf8');
    assert.match(html, /<html lang="en">/);
    assert.match(html, /<link rel="stylesheet" href="\/assets\/coffer\.css">/);
    assert.match(html, /<a class="site-title" href="\/">Tove Marlowe<\/a>/);
    assert.match(html, /<h1>Page not found<\/h1>/);
    assert.match(html, /<a href="\/">Back to the home page<\/a>/);
    assert.match(html, /<meta name="robots" content="noindex">/);
    assert.deepEqual(
      manifest.pages.find((entry) => entry.type === 'not-found'),
      { url: '/404.html', file: '404.html', type: 'not-found', title: 'Page not found' },
    );
  });
});

test('the footer of every page shows the content license from the configuration', async () => {
  await withExample({}, (site, manifest) => {
    for (const entry of manifest.pages) {
      const html = readFileSync(join(site, ...entry.file.split('/')), 'utf8');
      assert.match(
        html,
        /<footer class="site-footer">[\s\S]*<p class="license">Content: CC BY 4\.0<\/p>/,
        entry.file,
      );
    }
  });
});

test('the example home shows its featured projects in the declared order, with picture, pitch and kind', async () => {
  await withExample({}, (site, manifest) => {
    const html = readFileSync(join(site, 'index.html'), 'utf8');
    const showcase = /<section class="showcase">[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
    // The game declares order 1 and the tool order 2, so the game comes first although "Kerfcalc" sorts before "Tenon".
    const names = [...showcase.matchAll(/<h3 class="project-card-title"><a href="([^"]+)">([^<]+)<\/a>/g)].map((m) => [m[2], m[1]]);
    assert.deepEqual(names, [
      ['Tenon Tumble', '/made/tenon-tumble/'],
      ['Kerfcalc', '/made/kerfcalc/'],
    ]);
    assert.match(showcase, /<span class="project-kind">Game<\/span>/);
    assert.match(showcase, /<span class="project-kind">Tool<\/span>/);
    assert.match(showcase, /<p class="project-pitch">A small command-line calculator for saw kerf/);
    assert.equal(showcase.split('<picture>').length - 1, 2);
    assert.deepEqual(
      manifest.projects.map((project) => [project.slug, project.kind, project.featured, project.order, project.tag]),
      [
        ['tenon-tumble', 'game', true, 1, 'projects/tenon-tumble'],
        ['kerfcalc', 'tool', true, 2, 'projects/kerfcalc'],
      ],
    );
  });
});

test('the example projects page lists both projects and the project pages resolve their links', async () => {
  await withExample({}, (site) => {
    assert.deepEqual(
      [...page(site, '/made/').matchAll(/<h2 class="project-card-title"><a href="([^"]+)">/g)].map((m) => m[1]),
      ['/made/tenon-tumble/', '/made/kerfcalc/'],
    );
    const tool = page(site, '/made/kerfcalc/');
    assert.match(tool, /<h1>Kerfcalc<\/h1>/);
    assert.match(tool, /<a href="\/made\/tenon-tumble\/">Tenon\sTumble<\/a>/);
    assert.match(tool, /<a href="\/journal\/walnut-box\/">walnut keepsake box<\/a>/);
    assert.match(tool, /<dt>License<\/dt>\s*<dd>MIT<\/dd>/);
    assert.match(tool, /<p class="project-pitch">A small command-line calculator for saw kerf/);
    assert.match(tool, /<a href="https:\/\/github\.example\/tove-marlowe\/kerfcalc" rel="noopener">github\.example\/tove-marlowe\/kerfcalc<\/a>/);
    assert.match(tool, /<div class="project-body">\s*<p>Kerfcalc answers the questions/);
    // The example tool configures docs (read in place from the sample-tool fixture) and its guide pages are built, so the facts box links the documentation.
    assert.match(tool, /<dt>Documentation<\/dt>\s*<dd><a href="\/made\/kerfcalc\/docs\/">Read the documentation<\/a><\/dd>/);
    // The example game has no store link, so it asks readers to follow the devlog (its project feed); it has no repository link.
    const game = page(site, '/made/tenon-tumble/');
    assert.match(game, /<h1>Tenon Tumble<\/h1>/);
    assert.match(game, /<div class="game-page" style="--project-accent:#dd6b4d;--project-on-accent:#000;--project-font:&quot;Fraunces&quot;, var\(--coffer-font-heading\)">/);
    assert.match(game, /<a class="game-button game-follow-link" href="\/made\/tenon-tumble\/feed\.xml">Follow the devlog<\/a>/);
    assert.doesNotMatch(game, /game-store|project-fact-repo|Source code/);
    assert.match(game, /<section class="carousel" aria-label="Screenshots"/);
    assert.match(game, /<dt>Platforms<\/dt>\s*<dd>Linux, Windows, Web<\/dd>/);
  });
});

test('example posts about the tool and the game end with project blocks, and the project pages list them', async () => {
  await withExample({}, (site, manifest) => {
    const blocks = (/** @type {string} */ url) =>
      [...page(site, url).matchAll(/<section class="project-block" aria-labelledby="project-block-([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(blocks('/journal/walnut-box/'), ['kerfcalc']);
    assert.deepEqual(blocks('/journal/first-dovetail/'), ['tenon-tumble']);
    // One post carries both project tags, so it has both blocks (the game first, as on the projects page).
    assert.deepEqual(blocks('/journal/photo-notes/'), ['tenon-tumble', 'kerfcalc']);
    assert.deepEqual(blocks('/journal/ridge-walk/'), []);
    assert.match(page(site, '/journal/walnut-box/'), /<a class="project-badge" href="\/made\/kerfcalc\/">Kerfcalc<\/a>/);

    const latest = (/** @type {string} */ url) =>
      [...(/<section class="project-latest"[\s\S]*?<\/section>/.exec(page(site, url))?.[0] ?? '').matchAll(/<a href="([^"]+)">/g)].map((match) => match[1]);
    assert.deepEqual(latest('/made/kerfcalc/'), ['/journal/walnut-box/', '/journal/photo-notes/']);
    assert.deepEqual(latest('/made/tenon-tumble/'), ['/journal/first-dovetail/', '/journal/photo-notes/']);
    for (const url of ['/made/kerfcalc/', '/made/tenon-tumble/']) {
      assert.match(page(site, url), new RegExp(`<p class="feed-link"><a rel="alternate" type="application/atom\\+xml" href="${url}feed\\.xml">`));
    }
    assert.deepEqual(
      manifest.projects.map((project) => [project.slug, project.feed, project.posts]),
      [
        ['tenon-tumble', '/made/tenon-tumble/feed.xml', ['/journal/first-dovetail/', '/journal/photo-notes/']],
        ['kerfcalc', '/made/kerfcalc/feed.xml', ['/journal/walnut-box/', '/journal/photo-notes/']],
      ],
    );
  });
});

test('the example game has a press kit whose downloads are full resolution and carry no location', async () => {
  await withExample({}, async (site, manifest) => {
    const game = page(site, '/made/tenon-tumble/');
    const section = /<section class="press-kit"[\s\S]*?<\/section>/.exec(game)?.[0] ?? '';
    assert.match(section, /id="press-kit"/);
    assert.match(section, /<dt>Developer<\/dt>\s*<dd>Tove Marlowe<\/dd>/);
    assert.match(section, /<dt>Release status<\/dt>\s*<dd>In development, no release date yet<\/dd>/);
    assert.match(section, /<dt>Platforms<\/dt>\s*<dd>Linux, Windows, Web<\/dd>/);
    assert.match(section, /<dt>Price<\/dt>\s*<dd>Free<\/dd>/);
    assert.match(section, /<h3>Short description<\/h3>\s*<p>A relaxed puzzle game/);
    assert.match(section, /<h3>Description<\/h3>[\s\S]*<li>Short rounds that fit the minutes between\sjobs\.<\/li>/);
    assert.equal((section.match(/<a class="press-download" /g) ?? []).length, 5);

    assert.deepEqual(
      manifest.projects.find((project) => project.slug === 'tenon-tumble')?.downloads.map((entry) => [entry.fileName, entry.type, entry.width, entry.height]),
      [
        ['tenon-tumble-logo-01.png', 'image/png', 512, 512],
        ['tenon-tumble-logo-02.svg', 'image/svg+xml', 512, 512],
        ['tenon-tumble-screenshot-01.jpg', 'image/jpeg', 1280, 720],
        ['tenon-tumble-screenshot-02.jpg', 'image/jpeg', 1280, 720],
        ['tenon-tumble-screenshot-03.jpg', 'image/jpeg', 1200, 800],
      ],
    );

    // The photograph has a made-up position and camera; the published download has neither.
    const original = readFileSync(join(root, 'example', 'content', 'projects', 'tenon-tumble', 'press-kit', 'on-the-bench.jpg'));
    const before = await exifr.parse(original, { gps: true, mergeOutput: true });
    assert.ok(before.latitude > 52 && before.Make === 'Examplecam', 'the original is geotagged');
    const published = readFileSync(join(site, 'made', 'tenon-tumble', 'press-kit', 'tenon-tumble-screenshot-03.jpg'));
    const after = await exifr.parse(published, { gps: true, mergeOutput: true });
    assert.equal(after?.latitude, undefined);
    assert.equal(after?.Make, undefined);
    assert.deepEqual(
      [(await sharp(published).metadata()).width, (await sharp(published).metadata()).height],
      [1200, 800],
    );
    const logo = await sharp(join(site, 'made', 'tenon-tumble', 'press-kit', 'tenon-tumble-logo-01.png')).metadata();
    assert.deepEqual([logo.format, logo.hasAlpha, logo.width], ['png', true, 512]);
  });
});

test('the example post shows a video with a poster, chapters and a seek link, without fetching a preview', async () => {
  await withExample({}, (site, manifest) => {
    const html = page(site, '/journal/first-dovetail/');
    const figure = /<figure class="video"[\s\S]*?<\/figure>/.exec(html)?.[0] ?? '';
    const lines = figure.split('\n');
    assert.equal(
      lines[0],
      '<figure class="video" id="video-sixth" data-video="youtube" data-video-load="click" data-video-play="https://www.youtube-nocookie.com/embed/Dovetail-01?autoplay=1" data-video-title="Cutting the sixth dovetail">',
    );
    // The poster beside the post is the preview, published by the image pipeline.
    const entry = manifest.posts.find((post) => post.slug === 'first-dovetail');
    const poster = entry?.videos[0].preview;
    assert.ok(typeof poster === 'string' && poster.startsWith('/img/'), String(poster));
    assert.ok(existsSync(join(site, ...poster.split('/').filter(Boolean))), 'the poster is published');
    assert.match(
      lines[1],
      /^<a class="video-preview" href="https:\/\/www\.youtube\.com\/watch\?v=Dovetail-01"><img src="\/img\/[^"]+" srcset="[^"]+" sizes="[^"]+" width="\d+" height="\d+" alt="" loading="lazy" decoding="async"><span class="video-play">Play: Cutting the sixth dovetail<\/span><\/a>$/,
    );
    assert.ok(lines[1].includes(`src="${poster}"`), 'the preview image is the poster');
    assert.equal(
      lines[2],
      '<figcaption><span class="video-title">Cutting the sixth dovetail</span> <a class="video-source" href="https://www.youtube.com/watch?v=Dovetail-01">Watch on YouTube</a></figcaption>',
    );
    assert.equal(
      lines[3],
      '<ol class="video-chapters" aria-label="Chapters">'
        + '<li><a href="https://www.youtube.com/watch?v=Dovetail-01" data-video-seek="0" data-video-target="video-sixth" data-video-play="https://www.youtube-nocookie.com/embed/Dovetail-01?autoplay=1"><time datetime="PT0S">0:00</time></a> Sawing the tails</li>'
        + '<li><a href="https://www.youtube.com/watch?v=Dovetail-01&amp;t=100s" data-video-seek="100" data-video-target="video-sixth" data-video-play="https://www.youtube-nocookie.com/embed/Dovetail-01?start=100&amp;autoplay=1"><time datetime="PT1M40S">1:40</time></a> Chopping the waste</li>'
        + '<li><a href="https://www.youtube.com/watch?v=Dovetail-01&amp;t=195s" data-video-seek="195" data-video-target="video-sixth" data-video-play="https://www.youtube-nocookie.com/embed/Dovetail-01?start=195&amp;autoplay=1"><time datetime="PT3M15S">3:15</time></a> Marking the pins from the tails</li>'
        + '<li><a href="https://www.youtube.com/watch?v=Dovetail-01&amp;t=302s" data-video-seek="302" data-video-target="video-sixth" data-video-play="https://www.youtube-nocookie.com/embed/Dovetail-01?start=302&amp;autoplay=1"><time datetime="PT5M2S">5:02</time></a> The dry fit</li>'
        + '</ol>',
    );
    assert.equal(lines[4], '</figure>');

    // The seek link in the text after the video jumps to the knock of the dry fit.
    // Seek links are compared as parsed HTML: the stringifier may write "&" as "&#x26;".
    const seeks = [...html.matchAll(/<a ([^>]*class="video-seek"[^>]*)>([\s\S]*?)<\/a>/g)];
    assert.equal(seeks.length, 1);
    const [, attributes, content] = seeks[0];
    assert.deepEqual(attributesOf(attributes), {
      class: 'video-seek',
      href: 'https://www.youtube.com/watch?v=Dovetail-01&t=310s',
      'data-video-seek': '310',
      'data-video-target': 'video-sixth',
      'data-video-play': 'https://www.youtube-nocookie.com/embed/Dovetail-01?start=310&autoplay=1',
    });
    assert.equal(content, '<time datetime="PT5M10S">5:10</time>');

    assert.equal(html.match(/<script src="\/assets\/video\.js" defer><\/script>/g)?.length, 1);
    assert.ok(existsSync(join(site, 'assets', 'video.js')));
    // Pages without a video do not load the script.
    assert.ok(!page(site, '/journal/walnut-box/').includes('video.js'));

    assert.deepEqual(entry?.videos, [
      {
        index: 0,
        id: 'sixth',
        provider: 'youtube',
        src: 'https://youtu.be/Dovetail-01',
        title: 'Cutting the sixth dovetail',
        start: null,
        end: null,
        load: 'click',
        preview: poster,
        file: null,
        chapters: [0, 100, 195, 302],
      },
    ]);
    // The other posts have no video.
    for (const other of manifest.posts.filter((post) => post.slug !== 'first-dovetail')) {
      assert.deepEqual(other.videos, [], other.slug);
    }
  });
});

test('the example site is typeset: curly apostrophes in post bodies', async () => {
  await withExample({}, (site) => {
    const html = page(site, '/journal/walnut-box/');
    assert.match(html, /grandmother’s buttons/);
    assert.doesNotMatch(html, /grandmother's buttons/);
  });
});

test('the Russian example post is typeset with Russian rules', async () => {
  await withExample({}, (site) => {
    const html = page(site, '/journal/stanok-dlya-rubanka/');
    assert.match(html, /<article class="post" lang="ru">/);
    assert.match(html, /«/);
    assert.match(html, /»/);
    assert.match(html, /— так/);
    assert.match(html, /…/);
  });
});

test('the example gallery has an index, item pages, a feed, search entries and a nav entry', async () => {
  await withExample({}, async (site, manifest) => {
    // Newest first, each card with its picture.
    const index = page(site, '/photos/');
    assert.match(index, /<h1>Photographs<\/h1>/);
    const slugs = ['walnut-box-lid', 'crooked-spoon', 'three-legged-stool'];
    assert.deepEqual([...new Set([...index.matchAll(/href="\/photos\/([a-z-]+)\/"/g)].map((match) => match[1]))], slugs);
    assert.equal(index.match(/<picture>/g)?.length, 3);
    assert.deepEqual(
      manifest.collections?.map((collection) => [collection.id, collection.url, collection.items.map((item) => item.slug)]),
      [['gallery', '/photos/', slugs]],
    );

    const item = page(site, '/photos/walnut-box-lid/');
    assert.match(item, /<h1>The Lid of the Walnut\s+Box<\/h1>/);
    assert.match(item, /The shed/);
    assert.match(item, /<picture>/);
    assert.match(item, /data-pagefind-filter="collection:gallery"/);
    assert.ok(existsSync(join(site, 'pagefind')));

    const feed = readFileSync(join(site, 'photos', 'feed.xml'), 'utf8');
    assert.equal(feed.match(/<entry>/g)?.length, 3);

    for (const url of ['/', '/journal/', '/made/']) {
      assert.match(page(site, url), /<a href="\/photos\/"[^>]*>Photographs<\/a>/, url);
    }

    // The pictures are generated: neither the originals nor the published files have metadata.
    for (const [slug, file] of [['walnut-box-lid', 'lid'], ['crooked-spoon', 'spoon'], ['three-legged-stool', 'stool']]) {
      const source = `content/gallery/${slug}/${file}.jpg`;
      const published = manifest.images.filter((image) => image.source === source).flatMap((image) => image.outputs);
      assert.ok(published.length > 0, source);
      for (const path of [join(root, 'example', source), ...published.map((output) => join(site, output.file))]) {
        const { exif, xmp, iptc, icc } = await sharp(path).metadata();
        assert.deepEqual([exif, xmp, iptc, icc], [undefined, undefined, undefined, undefined], path);
      }
    }
  });
});

test('the example shop has cards with entries, a kit, an extra, a seasonal item, posts and a basket', async () => {
  await withExample({}, (site, manifest) => {
    const [shop, ...others] = /** @type {any[]} */ (/** @type {any} */ (manifest).catalogs);
    assert.deepEqual(others, []);
    assert.deepEqual([shop.id, shop.url, shop.basket], ['shop', '/shop/', '/shop/basket/']);
    const items = Object.fromEntries(shop.items.map((/** @type {any} */ item) => [item.slug, item]));
    assert.deepEqual(
      Object.fromEntries(Object.entries(items).map(([slug, item]) => [slug, [item.in, item.priceForm]])),
      {
        boxes: [null, null],
        'keepsake-box': ['boxes', 'range'],
        'pencil-box': ['boxes', 'size'],
        care: [null, null],
        oil: ['care', 'fixed'],
        wax: ['care', 'fixed'],
        cloth: ['care', 'fixed'],
        'care-kit': ['care', 'fixed'],
        spoon: [null, 'fixed'],
        'candle-holder': [null, 'fixed'],
      },
    );
    assert.deepEqual(items['care-kit'].kit, { components: [{ slug: 'oil', count: 1 }, { slug: 'wax', count: 1 }], optional: ['cloth'] });
    assert.deepEqual(items['candle-holder'].orders, { state: 'early', opens: '2099-09-30T22:00:00.000Z', closes: '2099-12-10T23:00:00.000Z', notice: 5 });

    // The index: the cards in their order, with the prices of their entries.
    const index = page(site, '/shop/');
    assert.match(index, /<h1>From the\s+Workshop<\/h1>/);
    assert.deepEqual([...index.matchAll(/<h2><a href="([^"]+)">/g)].map((match) => match[1]), ['/shop/boxes/', '/shop/care/', '/shop/spoon/', '/shop/candle-holder/']);
    assert.match(index, /<a href="\/shop\/pencil-box\/">Pencil box<\/a>\s*<span class="catalog-price catalog-price-size">from €28<\/span>/);
    assert.match(page(site, '/'), /<a href="\/shop\/"[^>]*>Shop<\/a>/);

    // The kit has a saving, and an optional component for less than its usual price.
    const kit = page(site, '/shop/care-kit/');
    assert.match(kit, /You save<\/th><td class="catalog-kit-price">€4<\/td>/);
    assert.match(kit, /Polishing cloth<\/a>: €3 \(usually €4\)/);
    assert.match(page(site, '/shop/oil/'), /<a href="\/shop\/care-kit\/">Oil and wax<\/a>/);

    // The extras; one has no price.
    const spoon = page(site, '/shop/spoon/');
    assert.match(spoon, /<li>Engraved initials: €6<\/li>\s*<li>A shape of your own: by agreement<\/li>/);
    assert.match(spoon, /data-offer="spoon"/);

    // The seasonal item cannot be ordered yet.
    const seasonal = page(site, '/shop/candle-holder/');
    assert.match(seasonal, /Orders from Oct 1, 2099/);
    assert.match(seasonal, /Order by Dec 10, 2099/);
    assert.doesNotMatch(seasonal, /data-offer=/);

    // The posts below the tag of the item, newest first.
    const posts = /<section class="catalog-posts"[\s\S]*?<\/section>/.exec(page(site, '/shop/keepsake-box/'))?.[0] ?? '';
    assert.deepEqual([...posts.matchAll(/<a href="([^"]+)">/g)].map((match) => match[1]), ['/journal/walnut-box/', '/journal/first-dovetail/', '/journal/tags/workshop/boxes/']);

    const basket = page(site, '/shop/basket/');
    assert.deepEqual([...basket.matchAll(/data-send="([^"]+)"/g)].map((match) => match[1]), ['telegram', 'whatsapp', 'email']);
    assert.match(basket, /<option value="By post">/);
    assert.match(basket, /name="allergens"/);
    assert.match(basket, /href="https:\/\/wa\.me\/12025550100\?text=/);
  });
});
