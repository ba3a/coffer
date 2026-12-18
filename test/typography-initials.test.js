import { test } from 'node:test';
import assert from 'node:assert/strict';

import { renderMarkdown } from '../src/markdown/render.js';
import { withoutTypographySpans } from '../src/feeds.js';
import { resolveTypography } from '../src/typography/settings.js';

const on = resolveTypography({ lang: 'en', typography: { initials: true } });

/**
 * @param {string} source
 * @param {import('../src/markdown/render.js').RenderOptions} [options]
 */
const html = async (source, options = {}) => (await renderMarkdown(source, { typography: on, initial: true, ...options })).html;

const initial = (/** @type {string} */ letter) => `<p class="has-initial"><span class="initial">${letter}</span>`;
const marked = (/** @type {string} */ mark, /** @type {string} */ letter) => initial(`<span class="initial-mark">${mark}</span>${letter}`);

test('the first letter of the first paragraph is the initial, and no other', async () => {
  const out = await html('Wood moves.\n\nIt always does.');
  assert.ok(out.includes(`${initial('W')}ood`), out);
  assert.equal(out.split('class="initial"').length, 2);
});

test('initials are off by default, and only for a text that may have one', async () => {
  assert.ok(!(await html('Wood.', { typography: resolveTypography({ lang: 'en' }) })).includes('initial'));
  assert.ok(!(await html('Wood.', { initial: false })).includes('initial'));
});

test('typography that is off for the text or the paragraph gives no initial', async () => {
  const off = resolveTypography({ lang: 'en', typography: { initials: true, enabled: false } });
  assert.ok(!(await html('Wood.', { typography: off })).includes('initial'));
  assert.ok(!(await html(':::verbatim\nWood.\n:::\n\nGlue.')).includes('initial'));
});

test('opening marks go into the initial and do not hang', async () => {
  const quoted = await html('"Wood" moves.');
  assert.ok(quoted.includes(marked('“', 'W')), quoted);
  assert.ok(!quoted.includes('class="hang"'), quoted);
  assert.ok((await html('(Or so) it seems.')).includes(marked('(', 'O')));
  const russian = await html('"Дерево" живое.', { typography: resolveTypography({ lang: 'ru', typography: { initials: true } }) });
  assert.ok(russian.includes(marked('«', 'Д')), russian);
  const unhung = resolveTypography({ lang: 'en', typography: { initials: true, hanging: false } });
  assert.ok((await html('"Wood" moves.', { typography: unhung })).includes(marked('“', 'W')));
});

test('a letter inside emphasis or a link is found, also after a quote', async () => {
  assert.match(await html('*Wood* moves.'), /<em><span class="initial">W<\/span>ood<\/em>/);
  assert.match(await html('[Wood](/a) moves.'), /<span class="initial">W<\/span>ood<\/a>/);
  const out = await html('"*Wood*" moves.');
  assert.match(out, /<em><span class="initial"><span class="initial-mark">“<\/span>W<\/span>ood<\/em>/);
});

test('a letter keeps its combining mark', async () => {
  assert.ok((await html('E\u0301bauche.')).includes(initial('E\u0301')));
});

test('headings and pictures before the first paragraph are passed over', async () => {
  assert.ok((await html('## Day one\n\nWood.')).includes(initial('W')));
  assert.ok((await html('![A board](board.png)\n\nWood.')).includes(initial('W')));
});

test('a paragraph that does not start with a letter, or follows a block of text, has none', async () => {
  for (const source of [
    '3 boards.',
    '— Wood, he said.',
    '"3" boards.',
    '`code` first.',
    'https://example.org is the address.',
    '![A board](board.png) Wood.',
    '- a list\n\nWood.',
    '> a quote\n\nWood.',
  ]) {
    const out = await html(source);
    assert.ok(!out.includes('initial'), `${source} => ${out}`);
  }
  assert.ok((await html('— Wood, he said.')).includes('class="hang"'), 'the dash still hangs');
});

test('feeds get the text without the initial spans', async () => {
  const out = withoutTypographySpans(await html('"Wood" moves.'));
  assert.ok(out.includes('“Wood” moves.'), out);
  assert.ok(!out.includes('<span'), out);
});
