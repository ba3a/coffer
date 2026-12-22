import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fieldsOfPage } from '../helpers/form-fields.js';
import { buildSites } from '../../src/build.js';
import { loadConfig } from '../../src/config.js';
import { startDev } from '../../src/dev.js';
import { typesetLine } from '../../src/editor/assets/front-matter.js';
import { versionOf } from '../../src/editor/save.js';

const CONFIG = `sites:
  - id: demo
    baseUrl: https://demo.example
    lang: en
    title: Demo
    timezone: UTC
    contentDir: content
    blogs:
      - { id: notes, dir: content/notes, prefix: notes }
`;

const EN_TITLE = 'Tom\'s "Quoted" Dovetail -- Done...';
const RU_TITLE = 'Заметки о "рубанке" - и ножах';
const EN = `---\ntitle: ${JSON.stringify(EN_TITLE)}\ndate: 2026-01-10\n---\n\nBody.\n`;
const RU = `---\ntitle: ${JSON.stringify(RU_TITLE)}\ndate: 2026-01-11\nlang: ru\n---\n\nТекст.\n`;

/** @type {string} */
let dir;
/** @type {import('../../src/dev.js').RunningDev | undefined} */
let dev;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-title-'));
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  mkdirSync(join(dir, 'content/notes/en-post'), { recursive: true });
  mkdirSync(join(dir, 'content/notes/ru-post'), { recursive: true });
  writeFileSync(join(dir, 'content/notes/en-post/index.md'), EN);
  writeFileSync(join(dir, 'content/notes/ru-post/index.md'), RU);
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
  const headers = { Cookie: cookie, 'X-Coffer-Editor': '1', Origin: new URL(url).origin, 'Content-Type': 'application/json' };
  return { base: `${url}/__coffer/edit/api/blogs/notes/post`, headers };
}

/**
 * @param {string} base
 * @param {Record<string, string>} headers
 * @param {string} slug
 * @param {string} text
 * @returns {Promise<any>}
 */
async function ask(base, headers, slug, text) {
  const response = await fetch(`${base}/${slug}/front-matter`, { method: 'POST', headers, body: JSON.stringify({ text, fields: fieldsOfPage(await (await fetch(`${base.replace('/api/', '/')}/${slug}`, { headers })).text()) }) });
  return response.json();
}

/**
 * @param {string} html
 * @param {string} tag
 * @returns {string}
 */
function inner(html, tag) {
  const match = new RegExp(`<${tag}[^>]*>([^]*?)</${tag}>`).exec(html);
  return (match?.[1] ?? '').replace(/<[^>]+>/g, '');
}

test('the line matches the built page for an en and a ru post', async () => {
  const offline = async () => new Response('', { status: 404 });
  const [result] = await buildSites(loadConfig({ configPath: join(dir, 'coffer.yaml') }), {
    out: join(dir, 'out'),
    now: new Date('2026-06-01T12:00:00Z'),
    videoFetch: { fetch: offline },
  });
  assert.ok(result);
  const { base, headers } = await start();
  for (const [slug, text] of [['en-post', EN], ['ru-post', RU]]) {
    const page = readFileSync(join(result.outDir, 'notes', slug, 'index.html'), 'utf8');
    const answer = await ask(base, headers, slug, text);
    // The page heading is the typeset title; the plain `<title>` differs only in no-break spaces.
    assert.equal(answer.typesetTitle, inner(page, 'h1').trim());
    assert.equal(answer.typesetTitle.replace(/[  ]/g, ' '), inner(page, 'title').replace(/ \| Demo$/, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'"));
  }
  const en = (await ask(base, headers, 'en-post', EN)).typesetTitle;
  assert.ok(en.includes('“Quoted”') && en.includes('…'));
  const ru = (await ask(base, headers, 'ru-post', RU)).typesetTitle;
  assert.ok(ru.includes('«рубанке»'));
});

test('post and blog settings reach the title', async () => {
  const { base, headers } = await start();
  const off = EN.replace('date:', 'typography: false\ndate:');
  assert.equal((await ask(base, headers, 'en-post', off)).typesetTitle, EN_TITLE);
  // A text with another error still gets its title.
  const bad = EN.replace('2026-01-10', 'soon');
  assert.ok((await ask(base, headers, 'en-post', bad)).typesetTitle.includes('“Quoted”'));
  assert.equal((await ask(base, headers, 'en-post', '---\ndate: 2026-01-10\n---\n')).typesetTitle, '');
});

test('the line is hidden when it equals the typed title', () => {
  const state = (/** @type {string} */ title, /** @type {string} */ typesetTitle) => /** @type {any} */ ({ form: { title }, typesetTitle });
  assert.equal(typesetLine(state('Plain title', 'Plain title')), '');
  assert.equal(typesetLine(state('  Plain title ', 'Plain title')), '');
  assert.equal(typesetLine(state('Say "hi"', 'Say “hi”')), 'Say “hi”');
  assert.equal(typesetLine(state('', '')), '');
});

test('the source is never typeset on save', async () => {
  const { base, headers } = await start();
  const file = join(dir, 'content/notes/en-post/index.md');
  const answer = await ask(base, headers, 'en-post', EN);
  assert.notEqual(answer.typesetTitle, EN_TITLE);
  assert.equal(readFileSync(file, 'utf8'), EN);
  const saved = await fetch(`${base}/en-post/document`, { method: 'PUT', headers, body: JSON.stringify({ text: EN, baseVersion: versionOf(readFileSync(file)) }) });
  assert.equal(saved.status, 200);
  assert.equal(readFileSync(file, 'utf8'), EN);
  assert.deepEqual(readdirSync(join(dir, 'content/notes/en-post')), ['index.md']);
});
