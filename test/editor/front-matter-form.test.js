import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fieldsOfPage } from '../helpers/form-fields.js';
import { startDev } from '../../src/dev.js';
import { createFrontMatterForm, groupProblems, smallestChange } from '../../src/editor/assets/front-matter.js';
import { fieldProblems, mergeFrontMatter, readFrontMatter } from '../helpers/post-fields.js';
import { versionOf } from '../../src/editor/save.js';
import { problemsOf } from '../helpers/post-save.js';

const CONFIG = `sites:
  - id: pro
    baseUrl: https://pro.example
    typography: { enabled: false }
    lang: en
    timezone: UTC
    title: Pro
    contentDir: content
    blogs:
      - { id: devlog, dir: content/devlog, prefix: devlog }
`;

const TEXT = '---\n# keep me\nzeta: 1\ntitle: A post\ndate: 2026-01-10\nalpha: 2\n---\n\nBody.\n';

describe_controller();

function describe_controller() {
  /** A fake clock and a server that is the real merge code. */
  function setup(initial = TEXT, failing = false) {
    let text = initial;
    /** @type {any[]} */
    const renders = [];
    /** @type {{ at: number, fn: () => void }[]} */
    let timers = [];
    let time = 0;
    const source = { file: '/x/index.md', slug: 'x', kind: /** @type {'folder'} */ ('folder'), dir: '/x' };
    /** @type {Error[]} */
    const errors = [];
    const form = createFrontMatterForm({
      onError: (error) => errors.push(error),
      call: async (request) => {
        if (failing) throw new Error('the server answered 500');
        const merged = request.form === undefined ? request.text : mergeFrontMatter(request.text, request.form, request.more ?? '');
        return { text: merged, ...readFrontMatter(merged), problems: fieldProblems(problemsOf(source, merged, 'UTC')) };
      },
      getText: () => text,
      replaceText: (next) => {
        text = next;
        form.docChanged();
      },
      render: (state, from) => renders.push({ state, from }),
      setTimer: (fn, ms) => {
        timers.push({ at: time + ms, fn });
        return timers.length;
      },
      clearTimer: (id) => {
        timers[id - 1] = { at: Infinity, fn: () => {} };
      },
    });
    const advance = async (/** @type {number} */ ms) => {
      time += ms;
      const due = timers.filter((timer) => timer.at <= time);
      timers = timers.filter((timer) => timer.at > time);
      for (const timer of due) timer.fn();
      await new Promise((resolve) => setImmediate(resolve));
    };
    return { form, renders, errors, advance, getText: () => text, setText: (/** @type {string} */ value) => (text = value) };
  }

  test('a failed request is reported, flush resolves and the text is untouched', async () => {
    const { form, errors, getText } = setup(TEXT, true);
    await form.load();
    assert.equal(errors.length, 1);
    form.edit({ title: 'New' });
    await form.flush();
    assert.equal(errors.length, 2);
    assert.equal(getText(), TEXT);
  });

  test('load fills the form from the text', async () => {
    const { form, renders } = setup();
    await form.load();
    assert.equal(renders.at(-1).from, 'text');
    assert.equal(form.state.form.title, 'A post');
    assert.equal(form.state.more, '# keep me\nzeta: 1\nalpha: 2\n');
    assert.deepEqual(form.state.problems, []);
  });

  test('a form edit rewrites the text and keeps comments, key order and the body', async () => {
    const { form, advance, getText } = setup();
    await form.load();
    form.edit({ title: 'New title', tags: 'a, b/c' });
    await advance(400);
    assert.equal(
      getText(),
      '---\ntitle: New title\ndate: 2026-01-10\ntags: [a, b/c]\n# keep me\nzeta: 1\nalpha: 2\n---\n\nBody.\n',
    );
  });

  test('an edit of the YAML text is written as typed', async () => {
    const { form, advance, getText } = setup();
    await form.load();
    form.edit({ more: '# mine\nalpha: 2 # two\nzeta: 1\n' });
    await advance(400);
    assert.ok(getText().includes('# mine\nalpha: 2 # two\nzeta: 1\n---\n'));
  });

  test('errors are kept for the fields and the text is still written', async () => {
    const { form, advance, getText } = setup();
    await form.load();
    form.edit({ title: '', date: 'soon' });
    await advance(400);
    const { all, byField } = groupProblems(form.state.problems);
    assert.ok(byField.title?.length > 0);
    assert.ok(byField.date?.length > 0);
    assert.ok(all.length >= 2);
    assert.ok(!getText().includes('title:'));
    assert.ok(getText().includes('date: soon\n'));
  });

  test('a change of the body while the server works is not lost', async () => {
    const { form, advance, getText, setText } = setup();
    await form.load();
    form.edit({ title: 'X' });
    const pending = advance(400);
    setText(`${getText()}More.\n`);
    await pending;
    await advance(400);
    assert.ok(getText().endsWith('Body.\nMore.\n'));
    assert.ok(getText().startsWith('---\ntitle: X\n'));
  });

  test('typing in the pane reads the form again, without rewriting the text', async () => {
    const { form, advance, getText, setText, renders } = setup();
    await form.load();
    const before = renders.length;
    setText(TEXT.replace('A post', 'Typed'));
    form.docChanged();
    await advance(400);
    assert.equal(form.state.form.title, 'Typed');
    assert.equal(renders.length, before + 1);
    assert.equal(getText(), TEXT.replace('A post', 'Typed'));
  });

  test('the write of the form does not read the form back over what is typed', async () => {
    const { form, advance, renders } = setup();
    await form.load();
    form.edit({ tags: 'a,  b' });
    await advance(400);
    await advance(400);
    assert.equal(form.state.form.tags, 'a,  b');
    assert.ok(renders.every((entry, index) => index === 0 || entry.from === 'form'));
  });

  test('flush writes at once', async () => {
    const { form, getText } = setup();
    await form.load();
    form.edit({ draft: true });
    await form.flush();
    assert.ok(getText().includes('draft: true\n'));
  });

  test('smallestChange finds the one changed span', () => {
    assert.deepEqual(smallestChange('abcdef', 'abXYef'), { from: 2, to: 4, insert: 'XY' });
    assert.deepEqual(smallestChange('abc', 'abc'), { from: 3, to: 3, insert: '' });
    assert.deepEqual(smallestChange('aa', 'aaa'), { from: 2, to: 2, insert: 'a' });
  });
}

/** @type {string} */
let dir;
/** @type {import('../../src/dev.js').RunningDev | undefined} */
let dev;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-fm-'));
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  mkdirSync(join(dir, 'content/devlog/live'), { recursive: true });
  writeFileSync(join(dir, 'content/devlog/live/index.md'), TEXT);
});

afterEach(async () => {
  await dev?.close();
  dev = undefined;
  rmSync(dir, { recursive: true, force: true });
});

async function start() {
  /** @type {string[]} */
  const lines = [];
  dev = await startDev({ configPath: join(dir, 'coffer.yaml'), port: 0, watch: false, edit: true, io: { out: (t) => lines.push(t), err: () => {} } });
  const link = lines.join('').match(/editor: (\S+)/)?.[1] ?? '';
  const token = new URL(link).searchParams.get('token') ?? '';
  const url = dev.sites[0].url;
  const login = await fetch(`${url}/__coffer/edit/?token=${token}`, { redirect: 'manual' });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  const base = `${url}/__coffer/edit/api/blogs/devlog/post/live`;
  const headers = { Cookie: cookie, 'X-Coffer-Editor': '1', Origin: new URL(url).origin, 'Content-Type': 'application/json' };
  const fields = fieldsOfPage(await (await fetch(`${url}/__coffer/edit/blogs/devlog/post/live`, { headers })).text());
  return { base, headers, fields };
}

test('the front matter API reads, merges and reports problems by field', async () => {
  const { base, headers, fields } = await start();
  const read = /** @type {any} */ (await (await fetch(`${base}/front-matter`, { method: 'POST', headers, body: JSON.stringify({ fields, text: TEXT }) })).json());
  assert.equal(read.form.title, 'A post');
  assert.deepEqual(read.problems, []);

  const merged = /** @type {any} */ (await (
    await fetch(`${base}/front-matter`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ fields, text: TEXT, form: { ...read.form, title: '', date: 'soon' }, more: read.more }),
    })
  ).json());
  assert.ok(merged.text.includes('# keep me\nzeta: 1\n'));
  assert.deepEqual(merged.problems.map((/** @type {any} */ p) => p.field).sort(), ['date', 'title']);
  // The API writes nothing.
  assert.equal(readFileSync(join(dir, 'content/devlog/live/index.md'), 'utf8'), TEXT);

  const bad = await fetch(`${base}/front-matter`, { method: 'POST', headers, body: JSON.stringify({ fields, form: {} }) });
  assert.equal(bad.status, 400);
  const noHeader = await fetch(`${base}/front-matter`, { method: 'POST', headers: { ...headers, 'X-Coffer-Editor': '' }, body: '{}' });
  assert.equal(noHeader.status, 403);
});

test('a merged text with errors is saved', async () => {
  const { base, headers, fields } = await start();
  const file = join(dir, 'content/devlog/live/index.md');
  const merged = /** @type {any} */ (await (
    await fetch(`${base}/front-matter`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ fields, text: TEXT, form: { title: '', date: 'soon', tags: '', summary: '', draft: false }, more: '' }),
    })
  ).json());
  assert.ok(merged.problems.length >= 2);
  const saved = await fetch(`${base}/document`, { method: 'PUT', headers, body: JSON.stringify({ text: merged.text, baseVersion: versionOf(readFileSync(file)) }) });
  assert.equal(saved.status, 200);
  const body = /** @type {any} */ (await saved.json());
  assert.ok(body.problems.length >= 2);
  assert.equal(readFileSync(file, 'utf8'), merged.text);
});
