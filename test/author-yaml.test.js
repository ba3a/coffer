import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { parseAuthorYaml } from '../src/core/author-yaml.js';
import { parseCvSource } from '../src/plugins/cv/cv.js';
import { parseSeriesMeta } from '../src/plugins/blogs/series.js';
import { parseTagMeta } from '../src/plugins/blogs/tags.js';

const errorsOf = (/** @type {string} */ source, /** @type {Parameters<typeof parseAuthorYaml>[1]} */ options = {}) => parseAuthorYaml(source, options).errors.map((error) => error.message);

test('a text that a flow list splits inside parentheses is an error with its position', () => {
  const [first, second, ...rest] = errorsOf('a: 1\nkeywords: [Tools (saws, planes), Wood]\n');
  assert.match(first, /^"Tools \(saws" has an unbalanced parenthesis: .*in quotes at line 2, column 12$/);
  assert.match(second, /^"planes\)" has an unbalanced parenthesis/);
  assert.deepEqual(rest, []);
  assert.equal(errorsOf('a: {b: Tools (saws, planes)}').length, 2);
  assert.equal(errorsOf('a: [[b (c, d)]]').length, 2);
  assert.doesNotMatch(errorsOf('a: [b (c, d)]', { prettyErrors: false })[0], /at line/);
});

test('quoted texts, balanced parentheses and block texts are accepted', () => {
  assert.deepEqual(errorsOf('a: ["Tools (saws, planes)", \'x (\', Java (17), 5]\n'), []);
  assert.deepEqual(errorsOf('a:\n  - 1) first\n  - :(\nb: Tools (saws, planes\n'), []);
});

test('the CV, series and tag files refuse a split text', () => {
  const cv = 'basics:\n  name: A\nskills:\n  - name: B\n    keywords: [Tools (saws, planes)]\n';
  assert.throws(() => parseCvSource('cv.yaml', cv, '.'), /cv\.yaml: "Tools \(saws" has an unbalanced parenthesis.*line 5/);
  assert.throws(() => parseSeriesMeta('series.yaml', 'a: {name: Tools (saws, planes)}\n'), /unbalanced parenthesis.*\(line 1\)/);
  assert.throws(() => parseTagMeta('tags.yaml', 'a: {name: Tools (saws, planes)}\n'), /unbalanced parenthesis.*\(line 1\)/);
});

test('every reader of an author file parses it with parseAuthorYaml', () => {
  const sources = ['../src/plugins/'].flatMap((folder) => {
    const root = new URL(folder, import.meta.url);
    return readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.js') && !/^projects[\\/]docs[\\/]/.test(name)).map((name) => new URL(name.replaceAll('\\', '/'), root));
  });
  const files = [...sources, new URL('../src/config.js', import.meta.url)];
  for (const file of files) assert.doesNotMatch(readFileSync(file, 'utf8'), /\bparse(Document|Yaml)?\b[^\n]*from 'yaml'|\bparseDocument\(/, file.pathname);
});
