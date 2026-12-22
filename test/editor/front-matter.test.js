import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parsePostSource } from '../../src/plugins/blogs/posts.js';
import { formatDate, splitTags } from '../../src/editor/front-matter.js';
import { fieldProblems, mergeFrontMatter, readFrontMatter } from '../helpers/post-fields.js';
import { problemsOf } from '../helpers/post-save.js';

const SOURCE = { file: '/site/blog/dovetails/index.md', slug: 'dovetails', kind: /** @type {'folder'} */ ('folder'), dir: '/site/blog/dovetails' };

const POST = `---
# Why this post exists
series: alps   # the trip
title: Dovetails, sixth attempt
seriesPosition: 2
date: 2026-06-01T14:30
tags:
  - Woodworking/Boxes
  - joinery
# a note on the summary
summary: Cut by hand.
lang: en
draft: true
aliases: [dovetails-6]
---

The body stays.

- one
`;

/** @param {string} text */
function parses(text) {
  return parsePostSource({ ...SOURCE, text }, { timezone: 'UTC' });
}

test('read takes the form keys out and keeps the rest as typed', () => {
  const read = readFrontMatter(POST);
  assert.equal(read.parsed, true);
  assert.deepEqual(read.form, {
    title: 'Dovetails, sixth attempt',
    date: '2026-06-01 14:30',
    tags: 'Woodworking/Boxes, joinery',
    summary: 'Cut by hand.',
    draft: true,
  });
  assert.equal(
    read.more,
    ['# Why this post exists', 'series: alps   # the trip', 'seriesPosition: 2', '# a note on the summary', 'lang: en', 'aliases: [dovetails-6]', ''].join('\n'),
  );
});

test('merge puts the form keys first, in the order of docs/posts.md, and the YAML as typed', () => {
  const { form, more } = readFrontMatter(POST);
  const text = mergeFrontMatter(POST, form, more);
  assert.equal(
    text,
    `---
title: Dovetails, sixth attempt
date: 2026-06-01 14:30
tags: [Woodworking/Boxes, joinery]
summary: Cut by hand.
draft: true
# Why this post exists
series: alps   # the trip
seriesPosition: 2
# a note on the summary
lang: en
aliases: [dovetails-6]
---

The body stays.

- one
`,
  );
});

test('a form edit keeps comments and key order of the YAML block', () => {
  const { form, more } = readFrontMatter(POST);
  const text = mergeFrontMatter(POST, { ...form, title: 'Dovetails: the seventh', tags: 'a, b/c', draft: false }, more);
  assert.ok(text.includes('title: "Dovetails: the seventh"\n'));
  assert.ok(text.includes('tags: [a, b/c]\n'));
  assert.ok(!text.includes('draft:'));
  const rest = text.slice(text.indexOf('# Why this post exists'));
  assert.ok(rest.startsWith(more));
  assert.ok(text.endsWith('---\n\nThe body stays.\n\n- one\n'));
  const post = parses(text);
  assert.equal(post.title, 'Dovetails: the seventh');
  assert.deepEqual(post.tags, ['a', 'b/c']);
  assert.equal(post.draft, false);
  assert.equal(post.series, 'alps');
  assert.equal(post.seriesPosition, 2);
});

test('an edit of the YAML text is written as typed', () => {
  const { form } = readFrontMatter(POST);
  const more = '# mine\nlang: ru   # russian\nseries: alps\n';
  const text = mergeFrontMatter(POST, form, more);
  assert.ok(text.includes('draft: true\n# mine\nlang: ru   # russian\nseries: alps\n---\n'));
  assert.equal(parses(text).lang, 'ru');
});

test('date is written as YYYY-MM-DD HH:mm, a date alone stays a date', () => {
  assert.equal(formatDate('2026-06-01T14:30'), '2026-06-01 14:30');
  assert.equal(formatDate('2026-06-01 14:30:00'), '2026-06-01 14:30');
  assert.equal(formatDate(' 2026-06-01 '), '2026-06-01');
  assert.equal(formatDate('2026-06-01T14:30+03:00'), '2026-06-01T14:30+03:00');
  assert.equal(formatDate('soon'), 'soon');
  const text = mergeFrontMatter(POST, { title: 'T', date: '2026-06-01T09:05' }, '');
  assert.ok(text.includes('date: 2026-06-01 09:05\n'));
  assert.equal(parses(text).date.toISOString(), '2026-06-01T09:05:00.000Z');
});

test('tags are written as a flow list', () => {
  assert.deepEqual(splitTags(' a ,b/c,, '), ['a', 'b/c']);
  const text = mergeFrontMatter(POST, { title: 'T', date: '2026-06-01', tags: 'a, b/c' }, '');
  assert.ok(text.includes('tags: [a, b/c]\n'));
  assert.ok(!mergeFrontMatter(POST, { title: 'T', date: '2026-06-01', tags: ' ' }, '').includes('tags'));
});

test('a title or summary that YAML would misread is quoted', () => {
  const form = { title: '2024', summary: 'yes: no # maybe', date: '2026-06-01' };
  const text = mergeFrontMatter(POST, form, '');
  const post = parses(text);
  assert.equal(post.title, '2024');
  assert.equal(post.summary, 'yes: no # maybe');
});

test('the result of a merge always has the body of the text', () => {
  const crlfFree = mergeFrontMatter('no front matter here\n', { title: 'T', date: '2026-06-01' }, '');
  assert.equal(crlfFree, '---\ntitle: T\ndate: 2026-06-01\n---\nno front matter here\n');
  assert.equal(parses(crlfFree).body, 'no front matter here\n');
});

test('read and merge without changes keep every key, comment and the body', () => {
  const { form, more } = readFrontMatter(POST);
  const again = readFrontMatter(mergeFrontMatter(POST, form, more));
  assert.deepEqual(again.form, form);
  assert.equal(again.more, more);
});

test('block text and empty values of form keys are cut whole', () => {
  const text = '---\nsummary: |\n  Long\n  text\ndraft:\ntitle: T\ndate: 2026-06-01\nzeta: 1\n---\nBody\n';
  const read = readFrontMatter(text);
  assert.equal(read.form.summary, 'Long\ntext\n');
  assert.equal(read.form.draft, false);
  assert.equal(read.more, 'zeta: 1\n');
});

test('YAML that cannot be read leaves the form empty and the YAML intact', () => {
  const text = '---\ntitle: [unclosed\nzeta: 1\n---\nBody\n';
  const read = readFrontMatter(text);
  assert.equal(read.parsed, false);
  assert.equal(read.more, 'title: [unclosed\nzeta: 1\n');
  assert.equal(readFrontMatter('Body only\n').parsed, false);
});

test('errors are sorted under their field', () => {
  const text = mergeFrontMatter(POST, { title: '', date: 'soon', tags: 'a//b' }, 'seriesPosition: x\n');
  const problems = fieldProblems(problemsOf(SOURCE, text, 'UTC'));
  const fields = problems.map((problem) => problem.field);
  assert.ok(fields.includes('title'));
  assert.ok(fields.includes('date'));
  assert.ok(fields.includes('tags'));
  assert.ok(fields.includes('more'));
  for (const problem of problems) assert.ok(problem.message.length > 0);
  assert.deepEqual(fieldProblems(['front matter: missing; the file must start']).map((p) => p.field), [null]);
  assert.deepEqual(fieldProblems(['front matter: Flow sequence in block collection (line 2)']).map((p) => p.field), ['more']);
});

test('a merged text with errors is still a text: the result is returned and fails the build rules', () => {
  const text = mergeFrontMatter(POST, { title: '', date: '' }, 'lang: en\n');
  assert.ok(text.startsWith('---\nlang: en\n---\n'));
  assert.throws(() => parses(text));
});
