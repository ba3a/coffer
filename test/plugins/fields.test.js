/**
 * Field specs (specs/plugins.md, section 10.3): the checks of a spec and of a
 * value, and the front matter of a post in a real build.
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';

import { buildSites } from '../../src/build.js';
import { loadConfig } from '../../src/config.js';
import { FIELD_TYPES, checkFieldSpec, definePlugin, validateFieldValue, validateFields } from '../../src/plugins/api.js';
import { POST_KEYS } from '../../src/plugins/blogs/fields.js';
import { ReportError } from '../../src/report.js';

/**
 * A spec, values that are right and values that are wrong with their messages.
 *
 * @type {Record<typeof FIELD_TYPES[number], { spec?: object, good: unknown[], bad: [unknown, ...string[]][] }>}
 */
const TYPES = {
  string: { good: ['a', ''], bad: [[1, 'must be a string'], [['a'], 'must be a string']] },
  text: { good: ['a\nb'], bad: [[true, 'must be a string']] },
  markdown: { good: ['**a**'], bad: [[{}, 'must be a string']] },
  date: {
    good: ['2024-05-01'],
    bad: [
      ['May', 'must be a date (YYYY-MM-DD)'],
      [2024, 'must be a date (YYYY-MM-DD)'],
      ['2024-02-30', '"2024-02-30" is not a real date or time'],
      ['2024-05-01 10:00', 'must be a date (YYYY-MM-DD), without a time'],
    ],
  },
  datetime: { good: ['2024-05-01', '2024-05-01T10:00+03:00'], bad: [['soon', 'must be a date (YYYY-MM-DD) or a date and time (YYYY-MM-DDTHH:MM)']] },
  number: { good: [0, -1.5], bad: [['1', 'must be a number'], [Number.NaN, 'must be a number'], [Infinity, 'must be a number']] },
  boolean: { good: [true, false], bad: [['yes', 'must be true or false']] },
  url: {
    good: ['https://example.org/a', '/about/', 'mailto:a@example.org'],
    bad: [['example.org', 'must be an address that starts with "https://", "http://", "mailto:" or "/"']],
  },
  image: { good: ['a.jpg', '../shared/a.jpg'], bad: [['/a.jpg', 'must be a relative path of a file'], ['https://example.org/a.jpg', 'must be a relative path of a file']] },
  file: { good: ['files/a.pdf'], bad: [['', 'must be a relative path of a file'], ['C:\\a.pdf', 'must be a relative path of a file'], [3, 'must be a relative path of a file']] },
  enum: { spec: { values: ['a', 'b'] }, good: ['a'], bad: [['c', 'must be one of "a", "b"']] },
  list: { spec: { of: 'number' }, good: [[], [1, 2]], bad: [['a', 'must be a list'], [[1, 'b', 'c'], '[1]: must be a number', '[2]: must be a number']] },
  amounts: {
    good: [{}, { Lid: 3, Engraving: null }, { 'Box: 2': 0.5 }],
    bad: [
      [[1], 'must be a map of names to numbers, such as { Lid: 3 }'],
      ['Lid: 3', 'must be a map of names to numbers, such as { Lid: 3 }'],
      [{ '': 3, ' ': 1 }, 'a name must not be empty', 'a name must not be empty'],
      [{ 12: 3, 7: null, Lid: 1 }, 'the name "7" must have a character that is not a digit', 'the name "12" must have a character that is not a digit'],
      [{ Lid: 'three', Leg: Infinity }, 'the value of "Lid" must be a number or empty', 'the value of "Leg" must be a number or empty'],
    ],
  },
};

describe('a value of each type', () => {
  it('covers every type', () => assert.deepEqual(Object.keys(TYPES), [...FIELD_TYPES]));

  for (const type of FIELD_TYPES) {
    const { spec, good, bad } = TYPES[type];
    const field = { key: 'a', type, ...spec };
    it(`checks a ${type}`, () => {
      assert.equal(checkFieldSpec(field), undefined);
      for (const value of good) assert.deepEqual(validateFieldValue(field, value), [], String(value));
      for (const [value, ...messages] of bad) assert.deepEqual(validateFieldValue(field, value), messages, String(value));
    });
  }
});

describe('checkFieldSpec', () => {
  /** @type {[unknown, string, string][]} */
  const wrong = [
    [null, '', 'the field must be an object'],
    [{ key: 'a', type: 'string', hint: 1 }, 'hint', 'unknown field "hint"'],
    [{ key: '1a', type: 'string' }, 'key', '"key" must match [a-zA-Z][a-zA-Z0-9_]*'],
    [{ key: 'a', type: 'money' }, 'type', `"type" of "a" must be one of ${FIELD_TYPES.join(', ')}`],
    [{ key: 'a', type: 'string', of: 'string' }, 'of', '"of" of "a" is for a list, and names a type that is not list, markdown, image or amounts'],
    [{ key: 'a', type: 'list', of: 'image' }, 'of', '"of" of "a" is for a list, and names a type that is not list, markdown, image or amounts'],
    [{ key: 'a', type: 'list', of: 'amounts' }, 'of', '"of" of "a" is for a list, and names a type that is not list, markdown, image or amounts'],
    [{ key: 'a', type: 'string', name: ' ' }, 'name', '"name" of "a" must be a non-empty string'],
    [{ key: 'a', type: 'enum', values: [] }, 'values', '"values" of "a" must be a list of non-empty strings'],
    [{ key: 'a', type: 'list', of: 'enum' }, 'values', '"values" of "a" must be a list of non-empty strings'],
    [{ key: 'a', type: 'string', values: ['x'] }, 'values', '"values" of "a" is for an enum only'],
    [{ key: 'a', type: 'string', required: 1 }, 'required', '"required" of "a" must be true or false'],
    [{ key: 'a', type: 'string', label: '' }, 'label', '"label" of "a" must be a non-empty string'],
    [{ key: 'a', type: 'number', default: 'x' }, 'default', '"default" of "a" is not a value of the field: must be a number'],
  ];
  for (const [spec, member, message] of wrong) {
    it(`refuses ${JSON.stringify(spec)}`, () => assert.deepEqual(checkFieldSpec(spec), { member, message }));
  }
});

describe('validateFields', () => {
  /** @type {import('../../src/plugins/api.js').FieldSpec[]} */
  const fields = [
    { key: 'title', type: 'string', required: true },
    { key: 'place', type: 'string', default: 'here' },
    { key: 'marks', type: 'list', required: true },
    { key: 'count', type: 'number' },
  ];

  it('gives the values with the defaults', () => {
    assert.deepEqual(validateFields(fields, { title: 'T', marks: ['a'], count: null, slug: 's', draft: true }), {
      values: { title: 'T', marks: ['a'], place: 'here', draft: true },
      problems: [],
      unknown: [],
    });
  });

  it('names the key of a missing and of a wrong value, and lists unknown keys', () => {
    const { problems, unknown } = validateFields(fields, { title: ' ', marks: [], count: 'x', draft: 'no', colour: 1 });
    assert.deepEqual(problems.map(({ message }) => message), [
      'title: is required',
      'marks: is required',
      'count: must be a number',
      'draft: must be true or false',
    ]);
    assert.deepEqual(unknown, ['colour']);
  });

  it('takes an empty map of amounts as no value of a required field, and keeps the order of the names', () => {
    /** @type {import('../../src/plugins/api.js').FieldSpec} */
    const extras = { key: 'extras', type: 'amounts', required: true };
    assert.deepEqual(validateFields([extras], { extras: {} }).problems, [{ key: 'extras', message: 'extras: is required' }]);
    assert.deepEqual(validateFields([{ ...extras, required: false }], { extras: {} }).problems, []);
    const { values, problems } = validateFields([extras], { extras: { Wax: 2, Box: null, Lid: 3 } });
    assert.deepEqual(problems, []);
    assert.deepEqual(Object.entries(/** @type {object} */ (values.extras)), [['Wax', 2], ['Box', null], ['Lid', 3]]);
  });

  it('reads a date in the time zone', () => {
    assert.deepEqual(validateFields([{ key: 'd', type: 'date' }], { d: '2024-05-01' }, { timezone: 'Asia/Yerevan' }).problems, []);
  });
});

const root = mkdtempSync(join(tmpdir(), 'coffer-fields-'));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

/**
 * @param {Record<string, string>} files
 * @param {ReturnType<typeof definePlugin>[]} [plugins]
 */
async function build(files, plugins = []) {
  const dir = mkdtempSync(join(root, 'site-'));
  const all = { 'coffer.yaml': 'sites:\n  - id: main\n    baseUrl: https://example.org\n    title: Main\n    blogs: [{ id: notes, dir: content/notes, prefix: notes }]\n', ...files };
  for (const [name, content] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  /** @type {any} */
  let report;
  const config = loadConfig({ configPath: join(dir, 'coffer.yaml'), plugins });
  const error = await buildSites(config, { out: join(dir, 'dist'), onReport: (data) => (report = data) }).then(() => undefined, (failure) => failure);
  return { error, report };
}

const post = (/** @type {string} */ more) => `---\ntitle: T\ndate: 2025-01-01\n${more}---\n\nText.\n`;

describe('the front matter of a post', () => {
  it('gives no warning for any key that the blogs read, nor for "projects" and "slug"', async () => {
    const lines = [
      'tags: [a]', 'summary: S', 'cover: https://example.org/a.jpg', 'index: full', 'series: s', 'seriesPosition: 1', 'lang: en',
      'draft: false', 'aliases: [old]', 'location: strip', 'camera: strip', 'map: false', 'images: {}', 'tracks: []', 'typography: false', 'projects: []', 'slug: one',
    ];
    const written = ['title', 'date', ...lines.map((line) => line.split(':')[0])];
    assert.deepEqual(POST_KEYS.filter((key) => !written.includes(key)), []);
    const { error, report } = await build({ 'content/notes/one.md': post(`${lines.join('\n')}\n`) });
    assert.equal(error, undefined);
    assert.deepEqual(report.warnings, []);
  });

  it('declares every key that posts.js reads', () => {
    const source = readFileSync(new URL('../../src/plugins/blogs/posts.js', import.meta.url), 'utf8');
    const read = [...source.matchAll(/\bfm\.(\w+)|optional(?:String|Boolean|StringList)\('(\w+)'\)/g)].map((match) => match[1] ?? match[2]);
    assert.ok(read.length > 10);
    assert.deepEqual(read.filter((key) => !POST_KEYS.includes(key)), []);
  });

  it('warns about an unknown key with the file and the key, in a draft too', async () => {
    const { error, report } = await build({
      'content/notes/one.md': post('mood: calm\n'),
      'content/notes/two.md': post('draft: true\nsumary: S\n'),
    });
    assert.equal(error, undefined);
    assert.deepEqual(report.warnings.map((/** @type {any} */ { file, message }) => `${file}: ${message}`).sort(), [
      'content/notes/one.md: mood: unknown front-matter key; it is ignored',
      'content/notes/two.md: sumary: unknown front-matter key; it is ignored',
    ]);
  });

  /** A plugin that adds fields to every blog. @param {object[]} fields @param {any[]} [seen] */
  const adding = (fields, seen = []) =>
    definePlugin({
      name: 'adding',
      apiVersion: 1,
      instances: 'one',
      trigger: 'always',
      uses: [{ name: 'posts' }],
      postKeys: fields.map((/** @type {any} */ field) => field.key),
      discover: (ctx) => ctx.services.extend('posts').forEach((/** @type {any} */ posts) => fields.forEach((field) => posts.frontMatter.add(field))),
      prepare: (ctx) => ctx.services.all('posts').forEach((/** @type {any} */ posts) => seen.push(...posts.all().map((/** @type {any} */ view) => view.extra))),
    });

  it('checks the type and "required" of an added key, and knows it', async () => {
    const plugin = adding([{ key: 'rating', type: 'number' }, { key: 'place', type: 'string', required: true }]);
    const { error, report } = await build({ 'content/notes/one.md': post('rating: high\n') }, [plugin]);
    assert.ok(error instanceof ReportError);
    assert.deepEqual(report.errors.map((/** @type {any} */ { file, message }) => `${file}: ${message}`), [
      'content/notes/one.md: rating: must be a number',
      'content/notes/one.md: place: is required',
    ]);
    assert.deepEqual(report.warnings, []);
  });

  it('gives the default of an added key in "extra"', async () => {
    /** @type {any[]} */
    const seen = [];
    const { error } = await build({ 'content/notes/one.md': post('') }, [adding([{ key: 'mood', type: 'enum', values: ['calm'], required: true, default: 'calm' }], seen)]);
    assert.equal(error, undefined);
    assert.deepEqual(seen, [{ mood: 'calm' }]);
  });
});
