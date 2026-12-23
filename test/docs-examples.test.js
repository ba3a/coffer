// Runs the examples of every docs page: a YAML example of site settings must load,
// and a Markdown example must render. The line before a fence can mark it:
// `<!-- example: skip -->` ignores it, `<!-- example: error -->` expects an error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse } from 'yaml';

import { normalizeConfig } from '../src/config.js';
import { renderMarkdown } from '../src/markdown/render.js';
import { BUILT_IN_PLUGINS } from '../src/plugins/builtin.js';
import { resolveVideoRules } from '../src/video/rules.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const docsDir = join(root, 'docs');

/** The keys of a site: those of the core, read from the list that `normalizeConfig` checks, and those of the built-in plugins. */
const SITE_KEYS = (() => {
  const source = readFileSync(join(root, 'src', 'config.js'), 'utf8');
  const list = /const SITE_KEYS = \[([\s\S]*?)\];/.exec(source);
  assert.ok(list, 'src/config.js has the SITE_KEYS list');
  const core = [.../** @type {string} */ (list[1]).matchAll(/'([^']+)'/g)].map((match) => /** @type {string} */ (match[1]));
  return [...core, ...BUILT_IN_PLUGINS.flatMap((plugin) => plugin.keys)];
})();

/**
 * The fenced code blocks of a Markdown text, with their language and marker.
 * A fence is three or more backticks and ends with a fence of at least as many.
 *
 * @param {string} text
 * @returns {{ language: string, body: string, marker: string | null, line: number }[]}
 */
function fencedBlocks(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const found = [];
  for (let i = 0; i < lines.length; i += 1) {
    const open = /^(`{3,})\s*(\S*)\s*$/.exec(/** @type {string} */ (lines[i]));
    if (!open) continue;
    const fence = /** @type {string} */ (open[1]);
    const body = [];
    let j = i + 1;
    const close = new RegExp(`^\`{${fence.length},}\\s*$`);
    while (j < lines.length && !close.test(/** @type {string} */ (lines[j]))) {
      body.push(lines[j]);
      j += 1;
    }
    const before = i > 0 ? /^<!--\s*example:\s*(\w+)\s*-->\s*$/.exec(/** @type {string} */ (lines[i - 1])) : null;
    found.push({ language: /** @type {string} */ (open[2]), body: `${body.join('\n')}\n`, marker: before ? /** @type {string} */ (before[1]) : null, line: i + 1 });
    i = j;
  }
  return found;
}

/** @param {string} block */
const startsWithSiteKey = (block) => {
  const first = block.split('\n').find((line) => line.trim() !== '' && !line.trimStart().startsWith('#'));
  const key = first ? /^([A-Za-z][\w-]*):/.exec(first) : null;
  return key !== null && SITE_KEYS.includes(/** @type {string} */ (key[1]));
};

/** @param {string} block */
const loadSite = (block) =>
  normalizeConfig(
    { sites: [{ id: 'main', baseUrl: 'https://example.org', title: 'Main', ...parse(block) }] },
    { file: resolve(root, 'coffer.yaml') },
  ).sites[0];

test('the block finder handles trailing spaces, CRLF and long fences', () => {
  const text = [
    'intro',
    '```yaml',
    'a: 1',
    '```  ',
    'prose',
    '<!-- example: skip -->',
    '````markdown',
    '```js',
    'inner',
    '```',
    '````',
    'end',
  ].join('\r\n');
  const found = fencedBlocks(text);
  assert.deepEqual(
    found.map(({ language, body, marker }) => ({ language, body, marker })),
    [
      { language: 'yaml', body: 'a: 1\n', marker: null },
      { language: 'markdown', body: '```js\ninner\n```\n', marker: 'skip' },
    ],
  );
});

for (const name of readdirSync(docsDir).filter((file) => file.endsWith('.md')).sort()) {
  const blocks = fencedBlocks(readFileSync(join(docsDir, name), 'utf8')).filter((block) => block.marker !== 'skip');
  const yamlBlocks = blocks.filter((block) => block.language === 'yaml' && startsWithSiteKey(block.body));
  const markdownBlocks = blocks.filter((block) => block.language === 'markdown');
  if (yamlBlocks.length + markdownBlocks.length === 0) continue;

  test(`docs/${name}: the examples run`, async (t) => {
    for (const block of yamlBlocks) {
      await t.test(`yaml example at line ${block.line}`, () => {
        assert.doesNotThrow(() => loadSite(block.body));
      });
    }
    const videoBlock = yamlBlocks.find((block) => /^video:/m.test(block.body));
    const video = videoBlock ? loadSite(videoBlock.body).video : null;
    const options = video
      ? {
          rules: resolveVideoRules(video),
          load: video.load,
          locateFile: (/** @type {string} */ src) => `/journal/walnut-box/${src.toLowerCase()}`,
        }
      : undefined;
    for (const block of markdownBlocks) {
      await t.test(`markdown example at line ${block.line}`, async () => {
        const render = () => renderMarkdown(block.body, { file: `docs/${name}`, ...(options ? { video: options } : {}) });
        if (block.marker === 'error') await assert.rejects(render());
        else await assert.doesNotReject(render());
      });
    }
  });
}
