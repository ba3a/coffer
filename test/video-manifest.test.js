import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { MANIFEST_FILE_NAME, buildSites } from '../src/build.js';
import { checkOutput } from '../src/check/index.js';
import { loadConfig } from '../src/config.js';
import { solidImage } from './helpers/images.js';
import { mp4Bytes, webmBytes } from './helpers/media.js';

// The manifest lists the videos and the video files of every page, and the
// feeds hold absolute addresses for them (specs/media-parity.md, section 5).

const BASE = 'https://demo.example';
const MP4 = mp4Bytes('manifest-clip');
const WEBM = webmBytes('manifest-clip');
const POSTER = await solidImage(800, 450, 'jpeg');
const CARD = await solidImage(400, 300, 'png');

/** @type {Record<string, string | Uint8Array>} */
const FILES = {
  'coffer.yaml': [
    'sites:',
    '  - id: demo',
    `    baseUrl: ${BASE}`,
    '    typography: { enabled: false }',
    '    lang: en',
    '    title: Demo',
    '    description: A demo site.',
    '    blogs:',
    '      - { id: journal, dir: content/journal, prefix: journal, title: Journal, index: full }',
    '    projects: { dir: content/projects }',
    '',
  ].join('\n'),
  'content/home.md': '---\ntitle: Demo\n---\n\n::video[Home clip]{src="home.mp4"}\n',
  'content/home.mp4': MP4,
  'content/journal/glue/index.md':
    '---\ntitle: Glue\ndate: 2026-02-10\ntags: [wood]\nseries: boxes\n---\n\n::video[Glue clip]{src="glue.webm" poster="poster.jpg"}\n',
  'content/journal/glue/glue.webm': WEBM,
  'content/journal/glue/poster.jpg': POSTER,
  'content/projects/tumble/project.yaml': [
    'name: Tumble',
    'pitch: Falling joints.',
    'kind: game',
    'status: in-development',
    'card: card.png',
    'trailer: trailer.mp4',
    'tag: wood',
    'pressKit:',
    '  shortDescription: |',
    '    ::video[Short]{src="short.mp4"}',
    '',
  ].join('\n'),
  'content/projects/tumble/index.md': '::video[Page]{src="page.mp4"}\n',
  'content/projects/tumble/card.png': CARD,
  'content/projects/tumble/trailer.mp4': mp4Bytes('trailer'),
  'content/projects/tumble/page.mp4': mp4Bytes('page'),
  'content/projects/tumble/short.mp4': mp4Bytes('short'),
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
  'content/projects/lathe/card.png': CARD,
  'tool/site/landing.md': '::video[Landing]{src="landing.mp4"}\n\n::readme{section="Media"}\n',
  'tool/site/landing.mp4': mp4Bytes('landing'),
  'tool/docs/start.md': '# Start\n\n::video[Guide]{src="guide.mp4"}\n',
  'tool/docs/guide.mp4': mp4Bytes('guide'),
  'tool/README.md': '# Lathe\n\n## Media\n\n::video[Readme]{src="readme.mp4"}\n',
  'tool/readme.mp4': mp4Bytes('readme'),
};

/** @type {string[]} */
const directories = [];

/**
 * Builds the site, with `change` applied to its files, and runs `body`.
 *
 * @param {(root: string, result: import('../src/build.js').SiteResult) => Promise<void>} body
 */
async function withSite(body) {
  const root = mkdtempSync(join(tmpdir(), 'coffer-video-manifest-'));
  directories.push(root);
  try {
    for (const [name, content] of Object.entries(FILES)) {
      const target = join(root, ...name.split('/'));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
    const config = loadConfig({ configPath: join(root, 'coffer.yaml') });
    const [result] = await buildSites(config, {
      out: join(root, 'out'),
      now: new Date('2026-06-01T12:00:00Z'),
      videoFetch: { fetch: async () => assert.fail('no network') },
    });
    assert.ok(result);
    await body(root, result);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('the manifest lists the videos of the home page, projects, guides, README sections and press kits', async () => {
  await withSite(async (_root, { manifest }) => {
    const byPage = Object.fromEntries(manifest.videos.map((video) => [video.src, video.page]));
    assert.deepEqual(byPage, {
      'home.mp4': '/',
      'glue.webm': '/journal/glue/',
      'page.mp4': '/made/tumble/',
      'short.mp4': '/made/tumble/',
      'landing.mp4': '/made/lathe/',
      'guide.mp4': '/made/lathe/docs/start/',
      'readme.mp4': '/made/lathe/',
    });
    const home = manifest.videos.find((video) => video.page === '/');
    assert.deepEqual(home, { page: '/', index: 0, id: null, provider: 'file', src: 'home.mp4', title: 'Home clip', start: null, end: null, load: null, preview: null, file: '/home.mp4', chapters: [] });
    assert.deepEqual(manifest.posts.find((post) => post.url === '/journal/glue/')?.videos.map((video) => video.src), ['glue.webm']);
  });
});

test('the manifest lists every published video file with its hash, trailers included', async () => {
  await withSite(async (root, { manifest, outDir }) => {
    assert.deepEqual(
      manifest.videoFiles.map((entry) => [entry.page, entry.source, entry.url]),
      [
        ['/', 'content/home.mp4', '/home.mp4'],
        ['/journal/glue/', 'content/journal/glue/glue.webm', '/journal/glue/glue.webm'],
        ['/made/tumble/', 'content/projects/tumble/page.mp4', '/made/tumble/page.mp4'],
        ['/made/tumble/', 'content/projects/tumble/short.mp4', '/made/tumble/short.mp4'],
        ['/made/tumble/', 'content/projects/tumble/trailer.mp4', '/made/tumble/trailer.mp4'],
        ['/made/lathe/', 'tool/site/landing.mp4', '/made/lathe/landing.mp4'],
        ['/made/lathe/', 'tool/readme.mp4', '/made/lathe/readme.mp4'],
        ['/made/lathe/docs/start/', 'tool/docs/guide.mp4', '/made/lathe/docs/start/guide.mp4'],
      ].sort((a, b) => (a[2] < b[2] ? -1 : 1)),
    );
    for (const entry of manifest.videoFiles) {
      const bytes = readFileSync(join(outDir, ...entry.file.split('/')));
      assert.equal(entry.file, entry.url.slice(1));
      assert.equal(entry.bytes, bytes.length);
      assert.equal(entry.sha256, createHash('sha256').update(bytes).digest('hex'));
    }
    assert.equal(manifest.posts.length, 1, root);
  });
});

test('every feed that lists a post with a local video holds absolute addresses for the file and its poster', async () => {
  await withSite(async (_root, { manifest, outDir }) => {
    const feeds = manifest.feeds.filter((feed) => feed.file.endsWith('feed.xml'));
    let seen = 0;
    for (const feed of feeds) {
      const xml = readFileSync(join(outDir, ...feed.file.split('/')), 'utf8');
      if (!xml.includes(`<id>${BASE}/journal/glue/</id>`)) continue;
      seen += 1;
      const html = xml.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&');
      assert.match(html, new RegExp(`<source src="${BASE}/journal/glue/glue\\.webm" type="video/webm">`), feed.file);
      assert.match(html, new RegExp(`poster="${BASE}/img/[^"]+"`), feed.file);
      assert.doesNotMatch(html, /(?:src|poster|href)="(?!https?:)[^"#]*(?:glue\.webm|\/img\/)/, feed.file);
    }
    // The blog feed, the tag feed, the series feed and the feed of the project of the tag.
    assert.ok(seen >= 4, `${seen} feeds list the post`);
  });
});

test('the full-text list pages show the local video as the post does', async () => {
  await withSite(async (_root, { outDir }) => {
    for (const page of ['journal/index.html', 'journal/tags/wood/index.html', 'journal/series/boxes/index.html']) {
      const html = readFileSync(join(outDir, ...page.split('/')), 'utf8');
      assert.match(html, /<source src="\/journal\/glue\/glue\.webm" type="video\/webm">/, page);
    }
  });
});

test('coffer check passes on a build with videos, and fails when a listed video file is missing or replaced', async () => {
  await withSite(async (root, { outDir }) => {
    const config = loadConfig({ configPath: join(root, 'coffer.yaml') });
    const check = async () => (await checkOutput(config, { out: join(root, 'out') })).failures.map((failure) => `${failure.file}: ${failure.message}`);
    assert.deepEqual(await check(), []);

    const file = join(outDir, 'journal', 'glue', 'glue.webm');
    const original = readFileSync(file);
    writeFileSync(file, webmBytes('another'));
    assert.match((await check()).join('\n'), /journal\/glue\/glue\.webm: the video \/journal\/glue\/glue\.webm .*hash differs/);

    writeFileSync(file, Buffer.from('not a video at all, but with the right hash? no'));
    assert.match((await check()).join('\n'), /hash differs/);

    rmSync(file);
    assert.match((await check()).join('\n'), /journal\/glue\/glue\.webm: the manifest lists the video \/journal\/glue\/glue\.webm .*missing/);
    writeFileSync(file, original);
    assert.deepEqual(await check(), []);

    // A trailer is checked too.
    rmSync(join(outDir, 'made', 'tumble', 'trailer.mp4'));
    assert.match((await check()).join('\n'), /made\/tumble\/trailer\.mp4: .*missing/);
  });
});

test('coffer check fails a listed file whose hash is right but whose content is not a video', async () => {
  await withSite(async (root, { outDir }) => {
    const manifestFile = join(outDir, MANIFEST_FILE_NAME);
    const junk = Buffer.from('plain text, not a video');
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
    const entry = manifest.videoFiles.find((/** @type {{ url: string }} */ item) => item.url === '/home.mp4');
    entry.sha256 = createHash('sha256').update(junk).digest('hex');
    writeFileSync(manifestFile, JSON.stringify(manifest));
    writeFileSync(join(outDir, 'home.mp4'), junk);
    const config = loadConfig({ configPath: join(root, 'coffer.yaml') });
    const { failures } = await checkOutput(config, { out: join(root, 'out') });
    assert.match(failures.map((failure) => failure.message).join('\n'), /\/home\.mp4 .*does not start as an MP4 or WebM file/);
  });
});
