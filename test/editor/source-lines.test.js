import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildSites } from '../../src/build.js';
import { loadConfig } from '../../src/config.js';
import { renderMarkdown } from '../../src/markdown/render.js';
import { DEFAULT_VIDEO_LABELS, renderVideoHtml } from '../../src/video/html.js';
import { DEFAULT_VIDEO_RULES, matchVideoUrl } from '../../src/video/rules.js';
import { embedUrl, watchUrl } from '../../src/video/urls.js';

const typography = { enabled: true, locale: /** @type {string} */ ('en'), dashStyle: /** @type {'locale'} */ ('locale') };
const NOW = new Date('2026-06-01T12:00:00Z');
const VIDEO = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

const SOURCE = ['# Title', '', 'First "paragraph".', '', '- one', '- two', '', '```js', 'let a = 1;', '```', '', '## Next', ''].join('\n');

test('without the option no attribute is written', async () => {
  const { html } = await renderMarkdown(SOURCE);
  assert.ok(!html.includes('data-source-line'));
});

test('with the option each top-level block carries its first line', async () => {
  const { html } = await renderMarkdown(SOURCE, { sourceLines: true });
  assert.match(html, /<h1 data-source-line="1" id="title">/);
  assert.match(html, /<p data-source-line="3">/);
  assert.match(html, /<ul data-source-line="5">/);
  assert.match(html, /<pre[^>]* data-source-line="8"/);
  assert.match(html, /<h2 data-source-line="12" id="next">/);
  assert.ok(!/<li[^>]*data-source-line/.test(html));
});

test('lines count from startLine', async () => {
  const { html } = await renderMarkdown('Text.\n', { sourceLines: true, startLine: 6 });
  assert.match(html, /<p data-source-line="6">/);
});

test('typography leaves the attribute alone', async () => {
  const { html } = await renderMarkdown(SOURCE, { sourceLines: true, typography });
  assert.match(html, /<p data-source-line="3">First “paragraph”\./);
  assert.match(html, /<h1 data-source-line="1" id="title">/);
  assert.match(html, /<h2 data-source-line="12" id="next">/);
});

test('a lone image keeps the mark on its figure', async () => {
  const { html } = await renderMarkdown('Text.\n\n![A box](box.jpg)\n', {
    sourceLines: true,
    images: {
      sizes: '100vw',
      resolve: async () => ({ src: '/b.webp', width: 10, height: 10, srcset: [{ url: '/b.webp', width: 10 }] }),
    },
  });
  assert.match(html, /<figure data-source-line="3">/);
});

/**
 * @param {string} src
 * @returns {import('../../src/video/html.js').VideoRenderInput}
 */
function input(src) {
  const match = matchVideoUrl(src, DEFAULT_VIDEO_RULES);
  if (!match) throw new Error('no rule');
  const video = /** @type {any} */ ({
    index: 0, source: 'link', id: null, htmlId: 'video-1', src, provider: match.provider, providerName: match.providerName,
    match, file: null, title: null, poster: null, loop: false, load: 'click', chapters: [], line: 1, column: 1,
    start: null, end: null,
    embedUrl: embedUrl(match, { start: null, end: null, autoplay: false }),
    playUrl: embedUrl(match, { start: null, end: null, autoplay: true }),
    watchUrl: watchUrl(match, null),
  });
  return { video, title: 'T', titleShown: false, preview: null, sizes: '100vw', labels: DEFAULT_VIDEO_LABELS, feed: false };
}

test('a video figure carries the given source line, and nothing without it', () => {
  const plain = renderVideoHtml(input(VIDEO));
  assert.ok(!plain.includes('data-source-line'));
  const marked = renderVideoHtml({ ...input(VIDEO), sourceLine: 7 });
  assert.ok(marked.split('\n')[0]?.endsWith(' data-source-line="7">'));
  assert.equal(marked.replace(' data-source-line="7"', ''), plain);
  assert.ok(!renderVideoHtml({ ...input(VIDEO), sourceLine: 7, feed: true }).includes('data-source-line'));
});

/**
 * @param {boolean | undefined} sourceLines
 * @param {boolean} [full] A blog index with the full text of the posts.
 * @param {string} [file] The output file to return.
 * @returns {Promise<string>} The text of the file (default the post page).
 */
async function buildPost(sourceLines, full = false, file = join('log', 'glue', 'index.html')) {
  const root = mkdtempSync(join(tmpdir(), 'coffer-source-lines-'));
  try {
    writeFileSync(
      join(root, 'coffer.yaml'),
      ['sites:', '  - id: demo', '    baseUrl: https://demo.example', '    lang: en', '    title: Demo',
        '    contentLicense: Some rights reserved', '    contentDir: notes', '    blogs:',
        `      - { id: notes, dir: notes, prefix: log, title: Notes${full ? ', index: { type: full }' : ''} }`, ''].join('\n'),
    );
    mkdirSync(join(root, 'notes'), { recursive: true });
    writeFileSync(join(root, 'notes', 'glue.md'), `---\ntitle: Glue-up\ndate: 2026-05-01\n---\n\nIntro "text".\n\n${VIDEO}\n\nAfter.\n`);
    const offline = async () => new Response('', { status: 404 });
    const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
      out: join(root, 'out'),
      now: NOW,
      videoFetch: { fetch: offline },
      ...(sourceLines === undefined ? {} : { sourceLines }),
    });
    if (!result) throw new Error('no result');
    return readFileSync(join(result.outDir, file), 'utf8');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('a build marks blocks and the video figure only when asked', async () => {
  const normal = await buildPost(undefined);
  const off = await buildPost(false);
  const marked = await buildPost(true);
  assert.ok(!normal.includes('data-source-line'));
  assert.equal(off, normal);
  assert.match(marked, /<p data-source-line="6">Intro “text”\./);
  assert.match(marked, /<figure class="video" id="video-1" data-video="youtube"[^>]* data-source-line="8">/);
  assert.match(marked, /<p data-source-line="10">After\./);
  assert.ok(!marked.includes('data-coffer-video'));
});

test('the marks stay out of feeds, also with a full-text index', async () => {
  for (const full of [false, true]) {
    const feed = await buildPost(true, full, join('log', 'feed.xml'));
    assert.ok(feed.includes('Intro'), 'the feed has the text');
    assert.ok(!feed.includes('data-source-line'));
    const page = await buildPost(true, full);
    assert.ok(page.includes('data-source-line'));
  }
});
