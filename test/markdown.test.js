import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  MarkdownError,
  removeHtmlComments,
  renderMarkdown,
  DEFAULT_TOC_MIN_HEADINGS,
  DEFAULT_WORDS_PER_MINUTE,
} from '../src/markdown/render.js';
import * as engine from '../src/index.js';

/**
 * @param {number} count
 * @param {string} [word]
 * @returns {string}
 */
function words(count, word = 'word') {
  return Array.from({ length: count }, () => word).join(' ');
}

test('the engine entry point exports the Markdown renderer', () => {
  assert.equal(engine.renderMarkdown, renderMarkdown);
  assert.equal(engine.MarkdownError, MarkdownError);
});

test('defaults are four headings and two hundred words per minute', () => {
  assert.equal(DEFAULT_TOC_MIN_HEADINGS, 4);
  assert.equal(DEFAULT_WORDS_PER_MINUTE, 200);
});

test('renders paragraphs, emphasis and links', async () => {
  const result = await renderMarkdown('Hello *there*, see [the docs](https://example.org/docs).');
  assert.match(
    result.html,
    /<p>Hello <em>there<\/em>, see <a href="https:\/\/example\.org\/docs">the docs<\/a>\.<\/p>/,
  );
});

test('renders GFM tables', async () => {
  const { html } = await renderMarkdown('| a | b |\n| - | - |\n| 1 | 2 |\n');
  assert.match(html, /<table>/);
  assert.match(html, /<th>a<\/th>/);
  assert.match(html, /<td>2<\/td>/);
});

test('renders block quotes', async () => {
  const { html } = await renderMarkdown('> A quoted line.\n>\n> Second paragraph.\n');
  assert.match(html, /<blockquote>/);
  assert.match(html, /<p>A quoted line\.<\/p>/);
  assert.match(html, /<p>Second paragraph\.<\/p>/);
});

test('gives headings stable ids, including for Cyrillic text and repeats', async () => {
  const source = '## Getting started\n\n### Привет, мир\n\n## Getting started\n';
  const first = await renderMarkdown(source);
  const second = await renderMarkdown(source);
  assert.equal(first.html, second.html);
  assert.match(first.html, /<h2 id="getting-started">Getting started<\/h2>/);
  assert.match(first.html, /<h3 id="привет-мир">Привет, мир<\/h3>/);
  assert.match(first.html, /<h2 id="getting-started-1">Getting started<\/h2>/);
});

test('highlights fenced code with both a light and a dark colour', async () => {
  const { html } = await renderMarkdown('```js\nconst answer = 42;\n```\n');
  assert.match(html, /<pre class="shiki/);
  assert.match(html, /--shiki-light:#[0-9a-fA-F]{3,8}/);
  assert.match(html, /--shiki-dark:#[0-9a-fA-F]{3,8}/);
  assert.match(html, /answer/);
});

test('highlighting does not depend on how fast the machine is', async (t) => {
  const source = '```js\nconst s = "a" -- \'b\'...;\n```\n';
  const fast = await renderMarkdown(source);
  let clock = 0;
  t.mock.method(Date, 'now', () => (clock += 60_000));
  const slow = await renderMarkdown(source);
  assert.equal(slow.html, fast.html);
});

test('code without a language and with an unknown language still renders', async () => {
  const plain = await renderMarkdown('```\n<b>not html</b>\n```\n');
  assert.match(plain.html, /&#x3C;b>|&lt;b>/);
  const unknown = await renderMarkdown('```not-a-language\nsome text\n```\n');
  assert.match(unknown.html, /some text/);
  assert.match(unknown.html, /<pre class="shiki/);
});

test('inline code is left alone', async () => {
  const { html } = await renderMarkdown('Use `npm test` here.');
  assert.match(html, /<code>npm test<\/code>/);
});

test('a post with four headings gets a table of contents', async () => {
  const source = '## One\n\ntext\n\n### Two\n\n## Three\n\n### Four\n\n#### Not listed\n';
  const { toc } = await renderMarkdown(source);
  assert.deepEqual(toc, [
    { id: 'one', text: 'One', depth: 2 },
    { id: 'two', text: 'Two', depth: 3 },
    { id: 'three', text: 'Three', depth: 2 },
    { id: 'four', text: 'Four', depth: 3 },
  ]);
});

test('a short post gets no table of contents', async () => {
  const { toc, html } = await renderMarkdown('## One\n\n## Two\n\n### Three\n');
  assert.deepEqual(toc, []);
  assert.match(html, /<h2 id="one">/);
});

test('the heading threshold is configurable', async () => {
  const source = '## One\n\n## Two\n';
  assert.equal((await renderMarkdown(source, { tocMinHeadings: 2 })).toc.length, 2);
  assert.equal((await renderMarkdown(source, { tocMinHeadings: 3 })).toc.length, 0);
});

test('headings inside code blocks and h1/h4 do not count', async () => {
  const source = '# Title\n\n```md\n## Fake\n```\n\n#### Deep\n\n## Real\n';
  const { toc } = await renderMarkdown(source, { tocMinHeadings: 1 });
  assert.deepEqual(toc, [{ id: 'real', text: 'Real', depth: 2 }]);
});

test('toc text is plain text without markup', async () => {
  const { toc } = await renderMarkdown('## A *bold* `move`\n', { tocMinHeadings: 1 });
  assert.equal(toc[0]?.text, 'A bold move');
});

test('reading time for English text', async () => {
  assert.equal((await renderMarkdown(words(100))).readingMinutes, 1);
  assert.equal((await renderMarkdown(words(200))).readingMinutes, 1);
  assert.equal((await renderMarkdown(words(201))).readingMinutes, 2);
  assert.equal((await renderMarkdown(words(1000))).readingMinutes, 5);
});

test('reading time for Russian text', async () => {
  const result = await renderMarkdown(words(450, 'слово'));
  assert.equal(result.words, 450);
  assert.equal(result.readingMinutes, 3);
});

test('word counting skips punctuation and counts numbers', async () => {
  const { words: count } = await renderMarkdown('Вторник — день, когда мы пошли в кафе (well known!) 42 ...');
  assert.equal(count, 10);
});

test('reading time follows the configured speed and is at least one minute', async () => {
  assert.equal((await renderMarkdown(words(300), { wordsPerMinute: 100 })).readingMinutes, 3);
  assert.equal((await renderMarkdown('')).readingMinutes, 1);
});

test('words of adjacent blocks do not run together', async () => {
  const { words: count } = await renderMarkdown('# One\n\ntwo\n\n- three\n- four\n');
  assert.equal(count, 4);
});

test('code blocks do not add to the reading time', async () => {
  const source = `${words(10)}\n\n\`\`\`\n${words(5000)}\n\`\`\`\n`;
  const result = await renderMarkdown(source);
  assert.equal(result.words, 10);
  assert.equal(result.readingMinutes, 1);
});

test('invalid options are rejected', async () => {
  await assert.rejects(renderMarkdown('x', { wordsPerMinute: 0 }), /wordsPerMinute/);
  await assert.rejects(renderMarkdown('x', { tocMinHeadings: 1.5 }), /tocMinHeadings/);
});

test('finds the first image', async () => {
  const source = 'Intro\n\n![A hill](hill.jpg)\n\n![Second](two.png)\n';
  const { firstImage } = await renderMarkdown(source);
  assert.deepEqual(firstImage, { src: 'hill.jpg', alt: 'A hill' });
});

test('firstImage is null when there are no images', async () => {
  assert.equal((await renderMarkdown('No pictures.')).firstImage, null);
});

test('collects links and images with their lines', async () => {
  const source = 'See [one](https://a.example/).\n\n![pic](p.png)\n\n[ref][r]\n\n[r]: ../other/\n';
  const { links } = await renderMarkdown(source, { startLine: 10 });
  assert.deepEqual(links, [
    { url: 'https://a.example/', kind: 'link', line: 10, column: 5 },
    { url: 'p.png', kind: 'image', line: 12, column: 1 },
    { url: '../other/', kind: 'link', line: 14, column: 1 },
  ]);
});

test('raw HTML passes through, so a video can be embedded with an iframe', async () => {
  const source = [
    '<div class="embed">',
    '<iframe src="https://www.youtube-nocookie.com/embed/abc" title="Clip" allowfullscreen></iframe>',
    '</div>',
    '',
    'After.',
  ].join('\n');
  const { html } = await renderMarkdown(source);
  assert.match(
    html,
    /<div class="embed">\n<iframe src="https:\/\/www\.youtube-nocookie\.com\/embed\/abc" title="Clip" allowfullscreen><\/iframe>\n<\/div>/,
  );
  assert.match(html, /<p>After\.<\/p>/);
});

test('HTML comments stay in the source and are left out of the page', async () => {
  const source = [
    '<!-- TODO: rewrite -->',
    '',
    'Kept <!-- inline note --> text.',
    '',
    '<div class="embed">',
    '<!-- note inside a block -->',
    '<b>bold</b>',
    '</div>',
    '',
    '<script>const a = "<!-- not a note -->";</script>',
    '',
    'Code stays: `<!-- in code -->`',
    '',
    '```html',
    '<!-- in a fence -->',
    '```',
  ].join('\n');
  const { html } = await renderMarkdown(source);
  assert.doesNotMatch(html, /TODO: rewrite/);
  assert.doesNotMatch(html, /inline note/);
  assert.doesNotMatch(html, /note inside a block/);
  assert.match(html, /<p>Kept {2}text\.<\/p>/);
  assert.match(html, /<b>bold<\/b>/);
  assert.match(html, /<script>const a = "<!-- not a note -->";<\/script>/);
  assert.match(html, /in code/);
  assert.match(html, /in a fence/);
});

test('<!--> and <!---> are complete empty comments, so the text after them is kept', async () => {
  const abrupt = await renderMarkdown('<div>\n<!-->\nkeep me\n</div>\n<!-- real -->');
  assert.match(abrupt.html, /keep me/);
  assert.match(abrupt.html, /<\/div>/);
  assert.doesNotMatch(abrupt.html, /real/);

  const dashed = await renderMarkdown('<div>\n<!--->\nkeep me too\n</div>\n<!-- real -->');
  assert.match(dashed.html, /keep me too/);
  assert.match(dashed.html, /<\/div>/);
  assert.doesNotMatch(dashed.html, /real/);
  assert.doesNotMatch(dashed.html, /<!--/);
});

test('removeHtmlComments follows the HTML comment syntax', () => {
  assert.equal(removeHtmlComments('a<!-- x -->b<!-- y -->c'), 'abc');
  assert.equal(removeHtmlComments('a<!---->b'), 'ab');
  assert.equal(removeHtmlComments('a<!-->b'), 'ab');
  assert.equal(removeHtmlComments('a<!--->b'), 'ab');
  assert.equal(removeHtmlComments('a<!-- x -- y -->b'), 'ab');
  assert.equal(removeHtmlComments('no comment here'), 'no comment here');
});

test('a comment that is never closed is kept as it is, with everything after it', async () => {
  assert.equal(removeHtmlComments('a<!-- x -->b<!-- open\nstill here'), 'ab<!-- open\nstill here');
  const { html } = await renderMarkdown('<div>\n<!-- never closed\nkeep me\n</div>');
  assert.match(html, /keep me/);
  assert.match(html, /<\/div>/);
});

test('removing comments takes time proportional to the text, even for comments that never close', async () => {
  const open = '<!--'.repeat(200_000);
  const started = performance.now();
  const { html } = await renderMarkdown(open);
  assert.ok(html.includes('<!--'));
  assert.ok(performance.now() - started < 3000, 'unterminated comments must not be rescanned');

  const lone = `<!--->${'<!-->'.repeat(100_000)}\n\nafter`;
  const result = await renderMarkdown(lone);
  assert.match(result.html, /after/);
  assert.doesNotMatch(result.html, /<!--/);
});

test('an unknown directive is an error with file and line', async () => {
  const source = 'Fine.\n\n::carousel\n';
  await assert.rejects(
    renderMarkdown(source, { file: 'blog/hike/index.md', startLine: 5 }),
    (error) => {
      assert.ok(error instanceof MarkdownError);
      assert.equal(error.file, 'blog/hike/index.md');
      assert.equal(error.line, 7);
      assert.match(error.message, /blog\/hike\/index\.md:7/);
      assert.match(error.message, /carousel/);
      return true;
    },
  );
});

test('text and container directives are errors too', async () => {
  await assert.rejects(renderMarkdown('A :tag here.'), MarkdownError);
  await assert.rejects(renderMarkdown(':::map\ncontent\n:::\n'), MarkdownError);
});

test('colons in ordinary prose and URLs are not directives', async () => {
  const { html } = await renderMarkdown('At 10:30 see https://example.org/a:b and note: this.');
  assert.match(html, /10:30/);
  assert.match(html, /note: this/);
  assert.match(html, /a:b/);
  assert.match((await renderMarkdown('Note:this is fine.')).html, /Note:this is fine/);
  const russian = await renderMarkdown('Встреча в 18:45, не позже.');
  assert.match(russian.html, /18:45/);
});

test('a backslash gives a plain colon before a letter', async () => {
  const { html } = await renderMarkdown(String.raw`Say \:smile\: please.`);
  assert.match(html, /Say :smile: please\./);
});

test('collects the ids a link can point at, from headings, elements and raw HTML', async () => {
  const source = '# Top\n\n## Second part\n\n<a id="manual"></a> <span name=\'named\'></span>\n\nNote[^1]\n\n[^1]: Text.\n';
  const { ids, links } = await renderMarkdown(source);
  for (const id of ['top', 'second-part', 'manual', 'named', 'user-content-fn-1']) {
    assert.ok(ids.includes(id), `${id} in ${ids.join(', ')}`);
  }
  // The footnote mark is a link at the place it is written; the back reference the renderer adds is not.
  assert.deepEqual(links.map((link) => link.url), ['#user-content-fn-1']);
});

const SHIFT_SOURCE = '# One\n\n## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n###### Six\n';

test('headingShift adds to each heading level and stops at h6', async () => {
  const { html } = await renderMarkdown(SHIFT_SOURCE, { headingShift: 1 });
  assert.match(html, /<h2 id="one">One<\/h2>/);
  assert.match(html, /<h3 id="two">Two<\/h3>/);
  assert.match(html, /<h4 id="three">Three<\/h4>/);
  assert.match(html, /<h5 id="four">Four<\/h5>/);
  assert.match(html, /<h6 id="five">Five<\/h6>/);
  assert.match(html, /<h6 id="six">Six<\/h6>/);
  assert.doesNotMatch(html, /<\/h1>/);
  const far = await renderMarkdown(SHIFT_SOURCE, { headingShift: 10 });
  assert.equal(far.html.match(/<h6 /g)?.length, 6);
});

test('headingShift leaves the table of contents and the ids as they are', async () => {
  const source = '## A\n\n### B\n\n## C\n\n### D\n';
  const plain = await renderMarkdown(source);
  const shifted = await renderMarkdown(source, { headingShift: 1 });
  assert.deepEqual(shifted.toc, plain.toc);
  assert.deepEqual(shifted.ids, plain.ids);
});

test('idPrefix prefixes the ids of headings', async () => {
  const { html } = await renderMarkdown('## Getting started\n\n### Details\n', { idPrefix: 'post-' });
  assert.match(html, /<h2 id="post-getting-started">/);
  assert.match(html, /<h3 id="post-details">/);
});

test('idPrefix keeps the table of contents and the ids of the result unprefixed', async () => {
  const source = '## A\n\n### B\n\n## C\n\n### D\n\nSee [a](#a).\n';
  const plain = await renderMarkdown(source);
  const prefixed = await renderMarkdown(source, { idPrefix: 'post-' });
  assert.equal(prefixed.toc.length, 4);
  assert.deepEqual(prefixed.toc, plain.toc);
  assert.deepEqual(prefixed.ids, plain.ids);
  assert.deepEqual(prefixed.links, plain.links);
});

test('idPrefix prefixes footnote ids, their references and the back references', async () => {
  const { html } = await renderMarkdown('Text[^1].\n\n[^1]: The note.\n', { idPrefix: 'p-' });
  assert.match(html, /<a href="#p-user-content-fn-1" id="p-user-content-fnref-1" data-footnote-ref aria-describedby="p-footnote-label">/);
  assert.match(html, /<h2 class="sr-only" id="p-footnote-label">/);
  assert.match(html, /<li id="p-user-content-fn-1">/);
  assert.match(html, /<a href="#p-user-content-fnref-1" data-footnote-backref/);
});

test('idPrefix rewrites links to an id of the same text and leaves other links alone', async () => {
  const source = [
    '## Setup',
    '',
    '## Ünïcode ключ',
    '',
    '<a id="manual"></a>',
    '',
    'See [setup](#setup), [key](#ünïcode-ключ), [manual](#manual), [missing](#nowhere),',
    '[other page](/other/#setup), [site](https://example.org/#setup) and [top](#).',
    '',
  ].join('\n');
  const { html } = await renderMarkdown(source, { idPrefix: 'p-' });
  assert.match(html, /<h2 id="p-setup">/);
  assert.match(html, /<a href="#p-setup">setup<\/a>/);
  assert.match(html, /<a href="#p-%C3%BCn%C3%AFcode-%D0%BA%D0%BB%D1%8E%D1%87">key<\/a>/);
  assert.match(html, /<a id="p-manual"><\/a>/);
  assert.match(html, /<a href="#p-manual">manual<\/a>/);
  assert.match(html, /<a href="#nowhere">missing<\/a>/);
  assert.match(html, /<a href="\/other\/#setup">other page<\/a>/);
  assert.match(html, /<a href="https:\/\/example\.org\/#setup">site<\/a>/);
  assert.match(html, /<a href="#">top<\/a>/);
});

test('idPrefix also prefixes ids, names and in-text links written in raw HTML', async () => {
  const source = '## Head\n\n<div id="box"><a name="spot" href="#head">x</a> <input name="email"></div>\n';
  const { html } = await renderMarkdown(source, { idPrefix: 'p-' });
  assert.match(html, /<div id="p-box">/);
  assert.match(html, /<a name="p-spot" href="#p-head">/);
  assert.match(html, /<input name="email">/);
});

test('two posts rendered with different prefixes have no id in common', async () => {
  const source = '## Intro\n\n### Details\n\nNote[^1] and [intro](#intro).\n\n[^1]: The note.\n';
  const first = await renderMarkdown(source, { idPrefix: 'one-' });
  const second = await renderMarkdown(source, { idPrefix: 'two-' });
  /** @param {string} html */
  const idsOf = (html) => [...html.matchAll(/\sid="([^"]*)"/g)].map((match) => match[1]);
  const a = idsOf(first.html);
  const b = idsOf(second.html);
  assert.ok(a.length >= 4);
  assert.equal(a.length, b.length);
  assert.deepEqual(a.filter((id) => b.includes(id)), []);
  assert.ok(a.every((id) => id.startsWith('one-')));
});

test('without options the output is the same as with the neutral values', async () => {
  const source = '# T\n\n## Intro\n\nNote[^1] and [intro](#intro) <a id="x"></a>.\n\n[^1]: The note.\n';
  const plain = await renderMarkdown(source);
  const neutral = await renderMarkdown(source, { headingShift: 0, idPrefix: '' });
  assert.deepEqual(neutral, plain);
  assert.match(plain.html, /<h1 id="t">T<\/h1>/);
  assert.match(plain.html, /<a href="#intro">intro<\/a>/);
  assert.match(plain.html, /<li id="user-content-fn-1">/);
});

test('headingShift and idPrefix work together and are validated', async () => {
  const { html } = await renderMarkdown('## Two\n', { headingShift: 1, idPrefix: 'p-' });
  assert.equal(html, '<h3 id="p-two">Two</h3>');
  await assert.rejects(renderMarkdown('x', { headingShift: 1.5 }), /headingShift/);
  await assert.rejects(renderMarkdown('x', { headingShift: /** @type {any} */ ('1') }), /headingShift/);
  await assert.rejects(renderMarkdown('x', { idPrefix: /** @type {any} */ (1) }), /idPrefix/);
  await assert.rejects(renderMarkdown('x', { idPrefix: 'a b' }), /idPrefix/);
});
