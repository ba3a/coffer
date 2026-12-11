import { test } from 'node:test';
import assert from 'node:assert/strict';

import { needsVideoScript } from '../src/build.js';
import { createFeedEntry, simplifyPictures } from '../src/feeds.js';
import { renderMarkdown } from '../src/markdown/render.js';

/**
 * A resolver that makes every image an animation converted to video, except
 * the ones it is told are not convertible, which stay pictures.
 *
 * @param {{ loop?: (src: string) => boolean }} [options]
 */
function videoResolver({ loop = () => true } = {}) {
  /** @type {import('../src/markdown/render.js').ImageRequest[]} */
  const asked = [];
  /** @param {import('../src/markdown/render.js').ImageRequest} request */
  const resolve = async (request) => {
    asked.push(request);
    const name = request.src.replace(/\.\w+$/, '');
    /** @type {import('../src/markdown/render.js').ResponsiveImage} */
    const picture = {
      src: `/img/k/${name}-774.webp`,
      width: 774,
      height: 570,
      srcset: [{ url: `/img/k/${name}-774.webp`, width: 774 }],
      still: `/img/k/${name}-still.webp`,
      viewer: { src: `/img/k/${name}-full.webp`, width: 774, height: 570 },
    };
    return request.convertible
      ? { ...picture, video: { src: `/img/k/${name}.webm`, loop: loop(request.src) }, viewer: { src: `/img/k/${name}.webm`, width: 774, height: 570 } }
      : picture;
  };
  return { resolve, asked };
}

/** @param {string} html @returns {string[]} */
const videoTags = (html) => [...html.matchAll(/<video\b[^>]*>/g)].map((match) => match[0]);

test('a converted animation is a silent video with controls, its still as poster, its alt text as name and its size, and no autoplay', async () => {
  const { resolve } = videoResolver();
  const result = await renderMarkdown('![Roto & "co"](roto.webp "The *wheel*")', { images: { resolve, sizes: '100vw' } });
  assert.equal(
    result.html,
    '<figure><video class="animated-video" muted playsinline controls loop preload="metadata" poster="/img/k/roto-still.webp" width="774" height="570" aria-label="Roto &#x26; &#x22;co&#x22;" data-video-animation="">' +
      '<source src="/img/k/roto.webm" type="video/webm"><a href="/img/k/roto.webm">Download the video</a></video>' +
      '<a href="/img/k/roto.webm" class="viewer-open" data-viewer="0">Open in the viewer</a>' +
      '<figcaption>The <em>wheel</em></figcaption></figure>',
  );
  assert.ok(!/autoplay/.test(result.html), 'no autoplay attribute');
  assert.ok(!result.html.includes('<picture'), 'no picture');
  assert.equal(result.animationVideos, 1);
  assert.deepEqual(result.viewerImages, [
    { type: 'video', src: '/img/k/roto.webm', width: 774, height: 570, poster: '/img/k/roto-still.webp', loop: true, alt: 'Roto & "co"', caption: 'The wheel' },
  ]);
});

test('the video of an animation is a video slide of the viewer, opened from a link below it', async () => {
  const { resolve } = videoResolver({ loop: (src) => src !== 'once.gif' });
  const source = '![Still](still.jpg)\n\n![Spin](once.gif "Once")\n\n![Other](other.jpg)';
  /** @type {import('../src/markdown/render.js').ImageOptions['resolve']} */
  const mixed = async (request) => {
    const made = await resolve(request);
    if (!made || request.src.endsWith('.gif')) return made;
    return { ...made, video: undefined, viewer: { src: `/img/k/${request.src}-full.jpg`, width: 774, height: 570 } };
  };
  const result = await renderMarkdown(source, { images: { resolve: mixed, sizes: '100vw', viewerOpen: 'Открыть в просмотрщике' } });
  assert.deepEqual(
    result.viewerImages.map((image) => [image.type ?? 'image', image.src, image.loop]),
    [
      ['image', '/img/k/still.jpg-full.jpg', undefined],
      ['video', '/img/k/once.webm', false],
      ['image', '/img/k/other.jpg-full.jpg', undefined],
    ],
    'the video takes its place in document order',
  );
  const links = [...result.html.matchAll(/<a href="([^"]*)" class="(viewer-link|viewer-open)" data-viewer="(\d+)"/g)].map((match) => [match[3], match[2], match[1]]);
  assert.deepEqual(links, [
    ['0', 'viewer-link', '/img/k/still.jpg-full.jpg'],
    ['1', 'viewer-open', '/img/k/once.webm'],
    ['2', 'viewer-link', '/img/k/other.jpg-full.jpg'],
  ]);
  assert.ok(result.html.includes('</video><a href="/img/k/once.webm" class="viewer-open" data-viewer="1">Открыть в просмотрщике</a><figcaption>Once</figcaption>'), result.html);
});

test('a video without a viewer file, as in a README section, gets no link to the viewer', async () => {
  const { resolve } = videoResolver();
  const result = await renderMarkdown('![Spin](a.webp)', { images: { resolve: async (request) => ({ ...(await resolve(request)), viewer: undefined }), sizes: '100vw' } });
  assert.equal(result.animationVideos, 1);
  assert.deepEqual(result.viewerImages, []);
  assert.ok(!result.html.includes('data-viewer'), result.html);
});

test('an animation that plays once does not loop, and one without alt text is named by its caption', async () => {
  const { resolve } = videoResolver({ loop: (src) => src !== 'once.gif' });
  const { html } = await renderMarkdown('![](once.gif "Spin once")', { images: { resolve, sizes: '100vw' } });
  const [tag] = videoTags(html);
  assert.ok(tag, html);
  assert.ok(!/\sloop[\s>]/.test(tag), tag);
  assert.ok(/\smuted[\s>]/.test(tag) && /\splaysinline[\s>]/.test(tag) && /\scontrols[\s>]/.test(tag), tag);
  assert.ok(tag.includes('aria-label="Spin once"'), tag);
});

test('the link inside the video takes the label of the site', async () => {
  const { resolve } = videoResolver();
  const { html } = await renderMarkdown('![A](a.webp)', { images: { resolve, sizes: '100vw', videoDownload: 'Скачать видео' } });
  assert.ok(html.includes('<a href="/img/k/a.webm">Скачать видео</a></video>'), html);
});

test('inline images, carousel slides and full-text list renders become videos too', async () => {
  const { resolve } = videoResolver();
  const text = '## Part\n\nText ![Inline](a.webp "Tip") more.\n\n:::carousel\n![One](b.webp "First")\n![Two](c.webp)\n:::\n';
  for (const options of [{}, { headingShift: 1, idPrefix: 'post-' }]) {
    const { html, animationVideos } = await renderMarkdown(text, { ...options, images: { resolve, sizes: '100vw', carouselSizes: '50vw' } });
    assert.equal(animationVideos, 3);
    assert.ok(/<p>Text <video [^>]*aria-label="Inline" title="Tip"[^>]*>.*?<\/video> <a href="\/img\/k\/a\.webm" class="viewer-open" data-viewer="0">Open in the viewer<\/a> more\.<\/p>/.test(html), html);
    assert.ok(
      /<li class="carousel-slide"><figure><video [^>]*aria-label="One"[^>]*><source src="\/img\/k\/b\.webm" type="video\/webm">.*?<\/video><a href="\/img\/k\/b\.webm" class="viewer-open" data-viewer="1">Open in the viewer<\/a><figcaption>First<\/figcaption><\/figure><\/li>/.test(html),
      html,
    );
    assert.ok(/<li class="carousel-slide"><figure><video [^>]*aria-label="Two"/.test(html), html);
  }
});

test('an image inside a link is asked for as not convertible and stays a picture in its link', async () => {
  const { resolve, asked } = videoResolver();
  const { html, animationVideos } = await renderMarkdown('[![Linked](a.webp)](https://example.com/)\n\n![Free](b.webp)', {
    images: { resolve, sizes: '100vw' },
  });
  assert.deepEqual(
    asked.map(({ src, convertible }) => [src, convertible]).sort(),
    [
      ['a.webp', false],
      ['b.webp', true],
    ],
  );
  assert.equal(animationVideos, 1);
  assert.ok(html.includes('<a href="https://example.com/"><picture>'), html);
  assert.equal(videoTags(html).length, 1);
});

test('a resolver that gives a video for a linked image, or a video without a still, is a mistake of the caller', async () => {
  const video = { src: '/a-1.webp', width: 1, height: 1, srcset: [], still: '/a-still.webp', video: { src: '/a.webm', loop: true } };
  await assert.rejects(
    renderMarkdown('[![A](a.webp)](/x/)', { images: { resolve: async () => video, sizes: '100vw' } }),
    /inside a link/,
  );
  await assert.rejects(
    renderMarkdown('![A](a.webp)', { images: { resolve: async () => ({ ...video, still: undefined }), sizes: '100vw' } }),
    /no still/,
  );
});

test('a feed shows the poster as an image linked to the video, with absolute addresses', async () => {
  const { resolve } = videoResolver();
  const { html } = await renderMarkdown('![Roto & co](roto.webp "Wheel")\n\nText ![](once.gif "Inline") here.', { images: { resolve, sizes: '100vw' } });
  assert.equal(
    simplifyPictures(html),
    '<figure><a href="/img/k/roto.webm"><img src="/img/k/roto-still.webp" alt="Roto &#x26; co" width="774" height="570"></a><figcaption>Wheel</figcaption></figure>\n' +
      '<p>Text <a href="/img/k/once.webm"><img src="/img/k/once-still.webp" alt="Inline" width="774" height="570"></a> here.</p>',
  );
  const entry = createFeedEntry({
    baseUrl: 'https://example.com',
    url: '/journal/roto/',
    title: 'Roto',
    date: new Date('2026-01-01T00:00:00Z'),
    summary: null,
    html,
    tags: [],
    tagsIndexUrl: '/tags/',
  });
  assert.ok(
    entry.html.includes('<a href="https://example.com/img/k/roto.webm"><img src="https://example.com/img/k/roto-still.webp" alt="Roto &#x26; co" width="774" height="570"></a>'),
    entry.html,
  );
  assert.ok(!entry.html.includes('<video'), entry.html);
});

test('a page with the video of an animation loads the video script, even without ::video', () => {
  assert.equal(needsVideoScript([{ videos: [], animationVideos: 0 }]), false);
  assert.equal(needsVideoScript([{ videos: [], animationVideos: 1 }]), true);
  assert.equal(needsVideoScript([{ videos: [], animationVideos: 0 }, { videos: [], animationVideos: 2 }]), true);
  assert.equal(needsVideoScript([{ videos: [{}], animationVideos: 0 }]), true);
});
