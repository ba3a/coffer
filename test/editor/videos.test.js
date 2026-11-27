import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadPost, savePost } from '../../src/editor/save.js';

/** @type {string} */
let dir;
/** @type {string} */
let file;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-videos-'));
  mkdirSync(join(dir, 'post'));
  file = join(dir, 'post', 'index.md');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  assert.equal(existsSync(dir), false);
});

const POST = `---
title: Fitting the drawer
date: 2026-05-01
---

https://youtu.be/aBcD3fGh1_-

Intro, then a clip:

::video[Fitting the drawer]{src="https://youtu.be/aBcD3fGh1_-" start="1:23" end="4:00"}

:::video[Chapters]{src="https://youtu.be/aBcD3fGh1_-?t=12" id="drawer"}
- 0:12 Marking out
- 1:05 Sawing the *tails*
:::

The glue-up starts at :t[2:40].
See :t[the dry fit]{at="1:05" video="drawer"} first.

https://vimeo.com/123456789
`;

const source = () => ({ file, slug: 'post', kind: /** @type {'folder'} */ ('folder'), dir: join(dir, 'post') });

/** @type {[string, Buffer][]} */
const VARIANTS = [
  ['LF', Buffer.from(POST)],
  ['CRLF', Buffer.from(POST.replace(/\n/g, '\r\n'))],
  ['BOM and CRLF', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(POST.replace(/\n/g, '\r\n'))])],
];

for (const [name, bytes] of VARIANTS) {
  test(`a post with video paragraphs, chapters and :t links round-trips byte for byte (${name})`, () => {
    writeFileSync(file, bytes);
    const loaded = loadPost(source(), 'UTC');
    assert.ok(loaded.text.includes('::video[Fitting the drawer]'));
    assert.ok(loaded.text.includes(':t[the dry fit]{at="1:05" video="drawer"}'));
    const saved = savePost(source(), loaded.text, loaded.version);
    assert.ok(saved.ok);
    assert.ok(readFileSync(file).equals(bytes));
    assert.deepEqual(readdirSync(join(dir, 'post')), ['index.md']);
  });
}
