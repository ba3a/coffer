import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse } from 'yaml';

const root = fileURLToPath(new URL('..', import.meta.url));

const KNOWN_MARKERS = [
  'hero',
  'problem',
  'audience',
  'how-it-works',
  'timeline',
  'spec-example',
  'features',
  'under-the-hood',
  'compare',
  'dogfood',
  'quick-start',
  'faq',
  'final-cta',
];

/**
 * Problems of a landing text, as a list of messages; empty when it is fine.
 * @param {string | null} text the file's content, or null when it is missing
 * @returns {string[]}
 */
function problems(text) {
  if (text === null) return ['site/landing.md does not exist'];
  const found = [];
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!front) return ['no front matter'];
  try {
    const data = parse(/** @type {string} */ (front[1]));
    if (data === null || typeof data !== 'object') found.push('front matter is not a mapping');
  } catch (error) {
    found.push(`front matter is not YAML: ${/** @type {Error} */ (error).message}`);
  }
  const seen = new Set();
  for (const match of text.slice(front[0].length).matchAll(/<div class="section-marker" id="([^"]*)"><\/div>/g)) {
    const id = /** @type {string} */ (match[1]);
    if (!KNOWN_MARKERS.includes(id)) found.push(`unknown marker "${id}"`);
    if (seen.has(id)) found.push(`duplicate marker "${id}"`);
    seen.add(id);
  }
  return found;
}

const marker = (/** @type {string} */ id) => `<div class="section-marker" id="${id}"></div>`;

test('the check reports a missing file, bad front matter, unknown and duplicate markers', () => {
  assert.deepEqual(problems(null), ['site/landing.md does not exist']);
  assert.deepEqual(problems(`# no front matter\n${marker('hero')}\n`), ['no front matter']);
  assert.match(String(problems('---\na: [unclosed\n---\n')[0]), /not YAML/);
  assert.deepEqual(problems(`---\na: 1\n---\n${marker('hero')}\n${marker('nope')}\n`), ['unknown marker "nope"']);
  assert.deepEqual(problems(`---\na: 1\n---\n${marker('hero')}\n${marker('faq')}\n${marker('hero')}\n`), ['duplicate marker "hero"']);
  assert.deepEqual(problems(`---\na: 1\n---\n${marker('hero')}\n${marker('faq')}\n`), []);
});

test('site/landing.md exists, parses and uses only known, unrepeated markers', () => {
  const file = join(root, 'site', 'landing.md');
  assert.deepEqual(problems(existsSync(file) ? readFileSync(file, 'utf8') : null), []);
});

/** Code fences are not links: blank them out, keeping the line count. */
function withoutCode(/** @type {string} */ body) {
  return body.replace(/^```[\s\S]*?^```$/gm, (block) => block.replace(/[^\n]/g, ' '));
}

test('every relative link and image target of site/landing.md exists', () => {
  const landingFile = join(root, 'site', 'landing.md');
  const text = readFileSync(landingFile, 'utf8');
  const targets = [...withoutCode(text).matchAll(/!?\[[^\]]*\]\(([^)\s]+)\)/g)].map((m) => /** @type {string} */ (m[1]));
  assert.ok(targets.length > 0);
  for (const target of targets) {
    if (/^(https?:|mailto:|ref:|#)/.test(target)) continue;
    assert.ok(!target.startsWith('/'), `${target} is a site address, not a path in the repository`);
    const path = resolve(dirname(landingFile), decodeURIComponent(target.replace(/[?#].*$/, '')));
    assert.ok(existsSync(path), `${target} does not exist`);
  }
});

/**
 * Versions on the page that a release does not match, and instructions that mix
 * the release with `main`. A clone gives `main`, whose `example/` can use keys
 * that the release refuses.
 *
 * @param {string} text the page
 * @param {string} version the version in package.json
 * @returns {string[]}
 */
function releaseProblems(text, version) {
  // "releases after X" says what is not in X; `engineVersion` is in a dated sample.
  const current = text.replace(/releases after \d+\.\d+\.\d+|"engineVersion": "[^"]*"/g, '');
  const found = [...current.matchAll(/(?<![\d.])\d+\.\d+\.\d+(?!\.?\d)/g)]
    .filter(([named]) => named !== version)
    .map(([named]) => `names version ${named}, not ${version}`);
  for (const paragraph of text.split('\n\n')) {
    if (/\bcopy\b[^\n]*`example\//i.test(paragraph) && !paragraph.includes(`git checkout v${version}`)) {
      found.push(`says to copy example/ without "git checkout v${version}": ${paragraph}`);
    }
  }
  return found;
}

test('the release check reports another version and a copy of example/ from main', () => {
  assert.deepEqual(releaseProblems('It is 1.2.3. In releases after 1.0.0, more. "engineVersion": "0.9.0", --host 0.0.0.0', '1.2.3'), []);
  assert.deepEqual(releaseProblems('#v1.2.2', '1.2.3'), ['names version 1.2.2, not 1.2.3']);
  assert.equal(releaseProblems('With 1.2.3, copy `example/content`.', '1.2.3').length, 1);
  assert.deepEqual(releaseProblems('Run `git checkout v1.2.3`. Then copy `example/content`.', '1.2.3'), []);
});

test('site/landing.md names the release and takes copied files from its tag', () => {
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const text = readFileSync(join(root, 'site', 'landing.md'), 'utf8').replaceAll('\r\n', '\n');
  assert.deepEqual(releaseProblems(text, version), []);
});

test('the brand folder and the share card exist', () => {
  assert.ok(existsSync(join(root, 'site', 'brand')), 'site/brand exists');
  assert.ok(existsSync(join(root, 'site', 'card.png')), 'site/card.png exists');
});

test('site/landing.md tells of collections and plugins, and of the plugin API in the technical half', () => {
  const text = readFileSync(join(root, 'site', 'landing.md'), 'utf8').replaceAll('\r\n', '\n');
  const section = (/** @type {string} */ id) => text.split(marker(id))[1]?.split('<div class="section-marker"')[0] ?? '';
  const features = section('features');
  assert.match(features, /your own kinds of pages/);
  assert.match(features, /plugin/);
  assert.match(section('under-the-hood'), /plugin API/i);
  assert.match(text, /collections/);
});
