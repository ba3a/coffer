import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { EOL, tmpdir } from 'node:os';
import { join } from 'node:path';

import { startDev } from '../src/dev.js';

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

/** @type {string} */
let dir;
/** @type {import('../src/dev.js').RunningDev | undefined} */
let dev;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-routes-'));
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  mkdirSync(join(dir, 'content/devlog/live'), { recursive: true });
  writeFileSync(join(dir, 'content/devlog/live/index.md'), '---\ntitle: A post\ndate: 2026-01-10\n---\n\nText.\n');
  mkdirSync(join(dir, 'content/devlog/wip'), { recursive: true });
  writeFileSync(
    join(dir, 'content/devlog/wip/index.md'),
    '---\ntitle: Work <b>in</b> progress\ndate: 2026-03-01\ntags: [Wood/Boxes, joinery]\ndraft: true\n---\n\nText.\n',
  );
  writeFileSync(join(dir, 'content/devlog/later.md'), '---\ntitle: Later\ndate: 2999-05-01\n---\n\nText.\n');
});

afterEach(async () => {
  await dev?.close();
  dev = undefined;
  rmSync(dir, { recursive: true, force: true });
});

/**
 * @param {boolean} edit
 * @returns {Promise<{ url: string, token: string }>}
 */
async function start(edit) {
  /** @type {string[]} */
  const lines = [];
  dev = await startDev({
    configPath: join(dir, 'coffer.yaml'),
    port: 0,
    watch: false,
    edit,
    io: { out: (text) => lines.push(text), err: () => {} },
  });
  const link = lines.join('').match(/editor: (\S+)/)?.[1] ?? '';
  return { url: dev.sites[0].url, token: new URL(link || 'http://x/?token=').searchParams.get('token') ?? '' };
}

/** Gets the cookie by opening the link with the token. */
async function login(/** @type {string} */ url, /** @type {string} */ token) {
  const response = await fetch(`${url}/__coffer/edit/?token=${token}`, { redirect: 'manual' });
  return { response, cookie: (response.headers.get('set-cookie') ?? '').split(';')[0] };
}

test('without a cookie every editor route answers 403', async () => {
  const { url } = await start(true);
  for (const path of ['/__coffer/edit/', '/__coffer/edit', '/__coffer/edit/api/documents', '/__coffer/edit/assets/x.js', '/__coffer/edit/nope']) {
    for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
      const response = await fetch(`${url}${path}`, { method });
      assert.equal(response.status, 403, `${method} ${path}`);
    }
  }
});

test('a wrong token or a wrong cookie answers 403', async () => {
  const { url } = await start(true);
  const bad = await fetch(`${url}/__coffer/edit/?token=nope`, { redirect: 'manual' });
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.get('set-cookie'), null);
  const forged = await fetch(`${url}/__coffer/edit/`, { headers: { Cookie: 'coffer_editor=nope' } });
  assert.equal(forged.status, 403);
});

test('the token sets an HttpOnly SameSite=Strict cookie and redirects without the token', async () => {
  const { url, token } = await start(true);
  const { response } = await login(url, token);
  assert.equal(response.status, 303);
  const cookie = response.headers.get('set-cookie') ?? '';
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  const location = response.headers.get('location') ?? '';
  assert.equal(location, '/__coffer/edit/');
  assert.ok(!location.includes(token));
  const deep = await fetch(`${url}/__coffer/edit/a/b?x=1&token=${token}`, { redirect: 'manual' });
  assert.equal(deep.headers.get('location'), '/__coffer/edit/a/b?x=1');
  assert.ok(!(deep.headers.get('location') ?? '').includes(token));
});

test('with the cookie, GET of the root returns the post list page', async () => {
  const { url, token } = await start(true);
  const { cookie } = await login(url, token);
  const response = await fetch(`${url}/__coffer/edit/`, { headers: { Cookie: cookie } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /text\/html/);
  assert.match(await response.text(), /A post/);
  const unknown = await fetch(`${url}/__coffer/edit/nope`, { headers: { Cookie: cookie } });
  assert.equal(unknown.status, 404);
});

test('writes need the header and the same origin', async () => {
  const { url, token } = await start(true);
  const { cookie } = await login(url, token);
  const origin = new URL(url).origin;
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const target = `${url}/__coffer/edit/api/documents`;
    const base = { method, headers: { Cookie: cookie } };
    assert.equal((await fetch(target, base)).status, 403, `${method} bare`);
    assert.equal((await fetch(target, { method, headers: { Cookie: cookie, Origin: origin } })).status, 403, `${method} no header`);
    assert.equal((await fetch(target, { method, headers: { Cookie: cookie, 'X-Coffer-Editor': '1' } })).status, 403, `${method} no origin`);
    assert.equal(
      (await fetch(target, { method, headers: { Cookie: cookie, 'X-Coffer-Editor': '1', Origin: 'http://evil.example' } })).status,
      403,
      `${method} wrong origin`,
    );
    const ok = await fetch(target, { method, headers: { Cookie: cookie, 'X-Coffer-Editor': '1', Origin: origin } });
    // POST `api/documents` is the create route: it passes the guard and then refuses the empty body.
    assert.equal(ok.status, method === 'POST' ? 400 : 404, `${method} passes the guard`);
  }
});

test('a token in a write request does not set a cookie', async () => {
  const { url, token } = await start(true);
  const response = await fetch(`${url}/__coffer/edit/?token=${token}`, { method: 'POST', redirect: 'manual' });
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('set-cookie'), null);
});

test('without --edit the editor paths are plain 404s', async () => {
  const { url } = await start(false);
  for (const path of ['/__coffer/edit/', '/__coffer/edit/api/documents', '/__coffer/edit/?token=abc']) {
    const response = await fetch(`${url}${path}`, { redirect: 'manual' });
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get('set-cookie'), null);
  }
  const post = await fetch(`${url}/__coffer/edit/api/documents`, { method: 'POST' });
  assert.equal(post.status, 405);
});

/** @param {string} url @param {string} cookie */
async function listing(url, cookie) {
  const response = await fetch(`${url}/__coffer/edit/api/documents`, { headers: { Cookie: cookie } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /application\/json/);
  const { groups } = /** @type {{ groups: { instance: string, entries: any[] }[] }} */ (await response.json());
  return groups.flatMap(({ instance, entries }) => entries.map(({ id, updated, ...entry }) => ({ blog: instance, slug: id, date: updated, ...entry })));
}

test('the post list has drafts and scheduled posts with badges, newest first', async () => {
  const { url, token } = await start(true);
  const { cookie } = await login(url, token);
  const posts = await listing(url, cookie);
  const good = posts.filter((post) => post.error === undefined);
  assert.deepEqual(good.map((post) => post.slug), ['later', 'wip', 'live']);
  const [later, wip, live] = good;
  assert.match(later.badge, /^Scheduled for .*2999/);
  assert.equal(wip.badge, 'Draft');
  assert.equal(live.badge, null);
  assert.deepEqual(wip.tags, ['wood/boxes', 'joinery']);
  assert.equal(wip.blog, 'devlog');
  assert.equal(wip.title, 'Work <b>in</b> progress');
  assert.equal(wip.file, 'content/devlog/wip/index.md');
  assert.match(wip.date, /^2026-03-01/);
});

test('a post with broken front matter is listed with its file and error', async () => {
  const { url, token } = await start(true);
  mkdirSync(join(dir, 'content/devlog/broken'), { recursive: true });
  writeFileSync(join(dir, 'content/devlog/broken/index.md'), ['---', 'title: [oops', '---', '', 'Text.', ''].join(EOL));
  const { cookie } = await login(url, token);
  const posts = await listing(url, cookie);
  const broken = posts.filter((post) => post.error !== undefined);
  assert.equal(broken.length, 1);
  assert.equal(broken[0].file, 'content/devlog/broken/index.md');
  assert.equal(broken[0].slug, 'broken');
  assert.match(broken[0].error, /front matter/);
  assert.ok(!broken[0].error.includes(dir));
  assert.equal(posts.at(-1), broken[0]);
  const page = await (await fetch(`${url}/__coffer/edit/`, { headers: { Cookie: cookie } })).text();
  assert.match(page, /content\/devlog\/broken\/index\.md/);
  assert.match(page, /document-error/);
});

test('the list page has a filter box, rows with title and tags to filter, and escapes titles', async () => {
  const { url, token } = await start(true);
  const { cookie } = await login(url, token);
  const page = await (await fetch(`${url}/__coffer/edit/`, { headers: { Cookie: cookie } })).text();
  assert.match(page, /id="filter"/);
  assert.ok(page.includes('/__coffer/edit/assets/list.js'));
  assert.ok(page.includes('/__coffer/edit/assets/editor.css'));
  assert.ok(page.includes('data-filter="work &lt;b&gt;in&lt;/b&gt; progress wood/boxes joinery"'));
  assert.ok(!page.includes('<b>in</b>'));
  assert.ok(page.includes('<span class="badge">Draft</span>'));
});

test('the filter script narrows rows by title and tags', async () => {
  const { url, token } = await start(true);
  const { cookie } = await login(url, token);
  const script = await (await fetch(`${url}/__coffer/edit/assets/list.js`, { headers: { Cookie: cookie } })).text();
  /** @type {Record<string, any>} */
  const rows = [
    { dataset: { filter: 'work in progress wood/boxes joinery' }, hidden: false },
    { dataset: { filter: 'a post' }, hidden: false },
  ];
  /** @type {Record<string, () => void>} */
  const handlers = {};
  const box = { value: '', addEventListener: (/** @type {string} */ name, /** @type {() => void} */ fn) => (handlers[name] = fn) };
  const fake = { getElementById: () => box, querySelectorAll: () => rows };
  new Function('document', script)(fake);
  box.value = 'joinery';
  handlers.input();
  assert.deepEqual(rows.map((/** @type {{ hidden: boolean }} */ row) => row.hidden), [false, true]);
  box.value = 'POST';
  handlers.input();
  assert.deepEqual(rows.map((/** @type {{ hidden: boolean }} */ row) => row.hidden), [true, false]);
  box.value = 'wood nothing';
  handlers.input();
  assert.deepEqual(rows.map((/** @type {{ hidden: boolean }} */ row) => row.hidden), [true, true]);
  box.value = '';
  handlers.input();
  assert.deepEqual(rows.map((/** @type {{ hidden: boolean }} */ row) => row.hidden), [false, false]);
});

test('assets are served only with the cookie, and only plain names', async () => {
  const { url, token } = await start(true);
  const without = await fetch(`${url}/__coffer/edit/assets/editor.css`);
  assert.equal(without.status, 403);
  const { cookie } = await login(url, token);
  const css = await fetch(`${url}/__coffer/edit/assets/editor.css`, { headers: { Cookie: cookie } });
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type') ?? '', /text\/css/);
  const js = await fetch(`${url}/__coffer/edit/assets/list.js`, { headers: { Cookie: cookie } });
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type') ?? '', /javascript/);
  for (const path of ['nope.js', '..%2Froutes.js', '%2e%2e/routes.js', '.hidden', '%00']) {
    const response = await fetch(`${url}/__coffer/edit/assets/${path}`, { headers: { Cookie: cookie } });
    assert.equal(response.status, 404, path);
  }
});

test('the editor page of a post has the header, the source pane and both conflict choices', async () => {
  const { url, token } = await start(true);
  const { cookie } = await login(url, token);
  const response = await fetch(`${url}/__coffer/edit/devlog/wip`, { headers: { Cookie: cookie } });
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<div id="source" class="source"><[/]div>/);
  assert.match(html, /href="\/__coffer\/edit\/" class="back">.* Posts/);
  assert.match(html, /Work &lt;b&gt;in&lt;\/b&gt; progress/);
  assert.match(html, /class="badge">Draft/);
  assert.match(html, /<button type="button" id="publish" disabled>Publish<\/button>/);
  assert.match(html, /The file changed on disk\./);
  assert.match(html, /Load the version on disk/);
  assert.match(html, /Overwrite it with mine/);
  assert.match(html, /data-api="\/__coffer\/edit\/api\/blogs\/devlog\/post\/wip"/);
  for (const asset of ['editor.js', 'autosave.js']) {
    const script = await fetch(`${url}/__coffer/edit/assets/${asset}`, { headers: { Cookie: cookie } });
    assert.equal(script.status, 200, asset);
  }
});

test('the editor page has a preview iframe of the real page of the post', async () => {
  const { url, token } = await start(true);
  const { cookie } = await login(url, token);
  const html = await (await fetch(`${url}/__coffer/edit/devlog/wip`, { headers: { Cookie: cookie } })).text();
  assert.match(html, /<iframe id="preview"[^>]* src="\/devlog\/wip\/"/);
  assert.match(html, /id="preview-pane"/);
  assert.match(html, /id="splitter"/);
  const preview = await fetch(`${url}/devlog/wip/`);
  assert.equal(preview.status, 200);
  const page = await preview.text();
  assert.match(page, /preview-banner-draft/);
  assert.match(page, /reload\.js/);
  const scheduled = await (await fetch(`${url}/__coffer/edit/devlog/later`, { headers: { Cookie: cookie } })).text();
  assert.match(scheduled, / src="\/devlog\/later\/"/);
  const script = await fetch(`${url}/__coffer/edit/assets/preview.js`, { headers: { Cookie: cookie } });
  assert.equal(script.status, 200);
});

test('the editor page embeds the engine config and serves the engine modules behind the guard', async () => {
  const { url, token } = await start(true);
  const { cookie } = await login(url, token);
  const page = await (await fetch(`${url}/__coffer/edit/devlog/wip`, { headers: { Cookie: cookie } })).text();
  const json = page.match(/<script type="application\/json" id="coffer-config">(.*?)<\/script>/s)?.[1] ?? '';
  const config = JSON.parse(json);
  for (const name of ['carousel', 'video', 'verbatim', 'map', 't']) assert.ok(config.directives.includes(name), name);
  assert.ok(Array.isArray(config.videoRules));
  for (const file of ['urls.js', 'rules.js']) {
    const target = `${url}/__coffer/edit/assets/engine/${file}`;
    assert.equal((await fetch(target)).status, 403, `${file} without cookie`);
    const response = await fetch(target, { headers: { Cookie: cookie } });
    assert.equal(response.status, 200, file);
    assert.match(response.headers.get('content-type') ?? '', /javascript/);
  }
  const unknown = await fetch(`${url}/__coffer/edit/assets/engine/unknown.js`, { headers: { Cookie: cookie } });
  assert.equal(unknown.status, 404);
});

test('a script end tag in the video config cannot close the config block', async () => {
  const rule = '{ pattern: "https://x.example/</script><!--(?<id>[a-z]+)", provider: youtube }';
  const text = CONFIG.replace('    lang: en', '    lang: en' + EOL + '    video:' + EOL + '      rules: [' + rule + ']');
  writeFileSync(join(dir, 'coffer.yaml'), text);
  const { url, token } = await start(true);
  const { cookie } = await login(url, token);
  const page = await (await fetch(`${url}/__coffer/edit/devlog/wip`, { headers: { Cookie: cookie } })).text();
  const block = page.match(/id="coffer-config">(.*?)<\/script>/s)?.[1] ?? '';
  assert.ok(block.length > 0);
  assert.ok(!block.includes('<'));
  assert.ok(!page.includes('</script><!--'));
  assert.ok(JSON.parse(block).videoRules.some((/** @type {{ pattern: string }} */ r) => r.pattern.includes('</script><!--')));
});

test('the editor page needs the cookie and answers 404 for an unknown post', async () => {
  const { url, token } = await start(true);
  assert.equal((await fetch(`${url}/__coffer/edit/devlog/wip`)).status, 403);
  const { cookie } = await login(url, token);
  assert.equal((await fetch(`${url}/__coffer/edit/devlog/nope`, { headers: { Cookie: cookie } })).status, 404);
  assert.equal((await fetch(`${url}/__coffer/edit/other/wip`, { headers: { Cookie: cookie } })).status, 404);
  assert.equal((await fetch(`${url}/__coffer/edit/devlog/..%2Fx`, { headers: { Cookie: cookie } })).status, 400);
});

test('the vendor route serves only allowlisted packages, with the cookie', async () => {
  const { url, token } = await start(true);
  const base = `${url}/__coffer/edit/assets/vendor`;
  assert.equal((await fetch(`${base}/@codemirror/state.js`)).status, 403);
  const { cookie } = await login(url, token);
  const headers = { Cookie: cookie };
  for (const name of ['@codemirror/state', '@codemirror/view', '@codemirror/lang-markdown', '@lezer/markdown', 'style-mod']) {
    const response = await fetch(`${base}/${name}.js`, { headers });
    assert.equal(response.status, 200, name);
    assert.match(response.headers.get('content-type') ?? '', /javascript/);
    assert.ok((await response.text()).length > 100, name);
  }
  for (const path of [
    'typescript.js',
    'yaml.js',
    '@codemirror/nope.js',
    '@codemirror/state/package.json',
    '@codemirror/state',
    '@codemirror/state.css',
    '../../../package.json',
    '%2e%2e/%2e%2e/package.json',
    '@codemirror%2fstate.js',
    '%40codemirror/state.js',
    '@codemirror/../typescript.js',
    '',
  ]) {
    const response = await fetch(`${base}/${path}`, { headers });
    assert.equal(response.status, 404, path);
  }
});

test('the editor page has an import map that points only at the dev server', async () => {
  const { url, token } = await start(true);
  const { cookie } = await login(url, token);
  const html = await (await fetch(`${url}/__coffer/edit/devlog/wip`, { headers: { Cookie: cookie } })).text();
  const map = JSON.parse(html.match(/<script type="importmap">([^<]*)<\/script>/)?.[1] ?? 'null');
  const entries = Object.entries(map.imports);
  assert.ok(entries.length > 10);
  assert.ok(map.imports['@codemirror/state']);
  assert.ok(html.indexOf('type="importmap"') < html.indexOf('type="module"'));
  for (const [, target] of entries) {
    assert.match(String(target), /^\/__coffer\/edit\/assets\/vendor\/[^:]+\.js$/);
    const response = await fetch(`${url}${target}`, { headers: { Cookie: cookie } });
    assert.equal(response.status, 200, String(target));
  }
});
