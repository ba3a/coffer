/**
 * The external plugins of a configuration (specs/plugins.md, section 13), loaded
 * from temporary sites that have a link to this coffer in `node_modules`.
 */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildSites } from '../../src/build.js';
import { run } from '../../src/cli.js';
import { ConfigError, loadConfig } from '../../src/config.js';
import { BUILT_INS } from '../../src/core/ids.js';
import { startDev } from '../../src/dev.js';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));

/** @type {string[]} */
const made = [];
/** @type {string[]} */
const links = [];

after(() => {
  // The link goes first, and alone: a recursive removal must never reach this repository.
  for (const link of links) unlinkSync(link);
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
  assert.ok(existsSync(join(ENGINE, 'package.json')));
});

const site = (/** @type {string} */ more = '') => `sites:
  - id: a
    baseUrl: https://pro.example
    typography: { enabled: false }
    lang: en
    timezone: UTC
    title: Pro
    contentDir: content
${more}`;

/**
 * A plugin module.
 *
 * @param {string} name
 * @param {string} [more] Further fields of the definition.
 * @param {string} [before] Code before the definition.
 */
const plugin = (name, more = '', before = '') => `import { definePlugin } from 'coffer/plugin';
${before}
export default definePlugin({ name: '${name}', apiVersion: 1, instances: 'one', ${more} });
`;

/** @param {Record<string, string>} files */
function siteWith(files) {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-load-'));
  made.push(dir);
  for (const [path, text] of Object.entries({ 'content/.keep': '', ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  mkdirSync(join(dir, 'node_modules'), { recursive: true });
  const link = join(dir, 'node_modules', 'coffer');
  // A junction needs no privilege on Windows; elsewhere the type is ignored.
  symlinkSync(ENGINE, link, 'junction');
  links.push(link);
  return dir;
}

/** @param {string} dir */
const load = (dir) => loadConfig({ cwd: dir });

/** @param {string} dir */
function errorsOf(dir) {
  try {
    load(dir);
  } catch (error) {
    assert.ok(error instanceof ConfigError, String(error));
    return error.errors;
  }
  return assert.fail('the configuration loaded');
}

/** @param {string} dir @param {string[]} argv */
async function coffer(dir, argv) {
  let out = '';
  let err = '';
  const code = await run([...argv, '--config', join(dir, 'coffer.yaml')], { out: (text) => (out += text), err: (text) => (err += text) });
  return { code, out, err };
}

const names = (/** @type {import('../../src/config.js').CofferConfig} */ config) =>
  (config.plugins ?? []).map(({ name }) => name).slice(BUILT_INS.length);

describe('loading', () => {
  it('loads a folder, a file and a package, in the order of "plugins"', () => {
    const dir = siteWith({
      'coffer.yaml': `plugins:\n  - ./plugins/folder\n  - ./plugins/file.js\n  - coffer-plugin-pack\n  - ./plugins/common\n${site()}`,
      'plugins/folder/index.js': plugin('folder'),
      'plugins/file.js': plugin('file'),
      'plugins/common/index.js': "const { definePlugin } = require('coffer/plugin');\nmodule.exports = definePlugin({ name: 'common', apiVersion: 1, instances: 'one' });\n",
      'plugins/common/package.json': '{ "type": "commonjs" }',
      'node_modules/coffer-plugin-pack/package.json': '{ "name": "coffer-plugin-pack", "type": "module", "exports": "./main.js" }',
      'node_modules/coffer-plugin-pack/main.js': plugin('pack'),
    });
    const config = load(dir);
    assert.deepEqual(names(config), ['folder', 'file', 'pack', 'common']);
    assert.equal(config.pluginDirs?.get('pack')?.endsWith('coffer-plugin-pack'), true);
  });

  it('loads no module that "plugins" does not name', () => {
    const dir = siteWith({
      'coffer.yaml': site(),
      'plugins/index.js': "throw new Error('loaded');\n",
      'node_modules/coffer-plugin-other/index.js': "throw new Error('loaded');\n",
    });
    assert.deepEqual(names(load(dir)), []);
  });

  it('names each entry that cannot be found', () => {
    const dir = siteWith({
      'coffer.yaml': `plugins: [./plugins/none, ./plugins/empty, ./plugins/notes.txt, coffer-plugin-none]\n${site()}`,
      'plugins/empty/other.js': '',
      'plugins/notes.txt': '',
    });
    assert.deepEqual(errorsOf(dir), ['./plugins/none', './plugins/empty', './plugins/notes.txt', 'coffer-plugin-none'].map(
      (entry, i) => `coffer.yaml: plugins[${i}]: cannot find "${entry}" from ${dir}`,
    ));
  });

  it('refuses a module that does not export a plugin, a value that is no entry and no list', () => {
    const dir = siteWith({
      'coffer.yaml': `plugins: [./a.js, ./b.js, node:fs, 3, /c.js]\n${site()}`,
      'a.js': 'export default { name: "a", apiVersion: 1, instances: "one" };\n',
      'b.js': 'export const x = 1;\n',
    });
    const no = (/** @type {number} */ i, /** @type {string} */ entry) => `coffer.yaml: plugins[${i}]: "${entry}" does not export a plugin made with definePlugin`;
    assert.deepEqual(errorsOf(dir), [
      no(0, './a.js'),
      no(1, './b.js'),
      no(2, 'node:fs'),
      'coffer.yaml: plugins[3]: must be a path or a package name',
      'coffer.yaml: plugins[4]: "/c.js" is not a package name, and a path must start with "./" or "../"',
    ]);
    assert.deepEqual(errorsOf(siteWith({ 'coffer.yaml': `plugins: ./a.js\n${site()}` })), ['coffer.yaml: plugins: must be a list']);
  });

  it('refuses two plugins of one name, the built-in ones included', () => {
    const dir = siteWith({
      'coffer.yaml': `plugins: [./a.js, ./b.js, ./blogs.js, ./a.js]\n${site()}`,
      'a.js': plugin('twin'),
      'b.js': plugin('twin'),
      'blogs.js': plugin('blogs'),
    });
    assert.deepEqual(errorsOf(dir), [
      'coffer.yaml: plugins[1]: two plugins are named "twin"',
      'coffer.yaml: plugins[2]: two plugins are named "blogs"',
      'coffer.yaml: plugins[3]: two plugins are named "twin"',
    ]);
  });

  it('refuses an apiVersion that this coffer does not support', () => {
    const dir = siteWith({ 'coffer.yaml': `plugins: [./a.js]\n${site()}`, 'a.js': plugin('next').replace('apiVersion: 1', 'apiVersion: 2') });
    assert.deepEqual(errorsOf(dir), ['coffer.yaml: plugins[0]: plugin "next" is written for plugin API 2; this coffer supports 1']);
  });

  it('says why a module cannot be loaded', () => {
    const dir = siteWith({
      'coffer.yaml': `plugins: [./wait.js, ./dependency.js, only-import, ./other.js]\n${site()}`,
      'wait.js': plugin('wait', '', 'await null;'),
      'dependency.js': "import 'no-such-package';\n",
      'node_modules/only-import/package.json': '{ "name": "only-import", "type": "module", "exports": { "import": "./index.js" } }',
      'node_modules/only-import/index.js': plugin('only'),
      // What `definePlugin` of another copy of coffer marks.
      'other.js': "export default { [Symbol.for('coffer.plugin')]: 'file:///elsewhere/api.js', name: 'other' };\n",
    });
    const errors = errorsOf(dir);
    assert.equal(errors.length, 4);
    assert.match(errors[0], /plugins\[0\]: "\.\/wait\.js" uses a top-level "await"/);
    assert.match(errors[1], /plugins\[1\]: "\.\/dependency\.js" cannot be loaded: .*no-such-package/);
    assert.match(errors[2], /plugins\[2\]: "only-import" has no export for require\(\)/);
    assert.match(errors[3], /plugins\[3\]: "\.\/other\.js" uses another copy of coffer \(file:\/\/\/elsewhere\/api\.js\)/);
  });

  it('refuses what only a built-in plugin may declare', () => {
    const dir = siteWith({
      'coffer.yaml': `plugins: [./a.js, ./b.js, ./c.js]\n${site()}`,
      'a.js': plugin('a', "keys: ['books']"),
      'b.js': plugin('b', "urlKeys: ['b']"),
      'c.js': plugin('c', 'trigger: () => true'),
    });
    assert.deepEqual(errorsOf(dir), [
      'coffer.yaml: plugins[0]: plugin "a": "keys" may hold the name of the plugin only, its one site key',
      'coffer.yaml: plugins[1]: plugin "b": "urlKeys" is for built-in plugins',
      `coffer.yaml: plugins[2]: plugin "c": "trigger" must be 'key' or 'always'; a function is for built-in plugins`,
    ]);
  });

  it('checks site keys, commands, folders and UI strings at load time', () => {
    const command = "commands: { x: { usage: 'x', parse: () => ({}), run: () => 0 } }";
    const clash = siteWith({ 'coffer.yaml': `plugins: [./a.js, ./b.js]\n${site()}`, 'a.js': plugin('title'), 'b.js': plugin('build', command) });
    assert.deepEqual(errorsOf(clash), [
      'coffer.yaml: plugin "title": the site key "title" is a key of the core',
      'coffer.yaml: plugin "build": the command "build x" clashes with the command "build" of coffer',
    ]);
    const strings = siteWith({ 'coffer.yaml': `plugins: [./p]\n${site()}`, 'p/index.js': plugin('nav', "i18n: './i18n'"), 'p/i18n/en.yaml': 'home: Mine\n' });
    assert.match(errorsOf(strings)[0], /the UI string "nav\.home" is defined by both "coffer" and "nav"/);
    const folder = siteWith({ 'coffer.yaml': `plugins: [./a.js]\n${site()}`, 'a.js': plugin('a', "templates: './none'") });
    assert.match(errorsOf(folder)[0], /plugin "a": "templates": there is no folder/);
  });

  it('names the loaded plugins, external ones too, for an unknown key', () => {
    const dir = siteWith({ 'coffer.yaml': `plugins: [./a.js]\n${site('    books: {}\n')}`, 'a.js': plugin('shelf') });
    assert.deepEqual(errorsOf(dir), ['coffer.yaml: sites[0]: unknown key "books" (no loaded plugin owns it; loaded plugins: blogs, collections, catalogs, projects, cv, home, shelf)']);
  });

  it('names the plugin whose "config" throws', () => {
    const dir = siteWith({ 'coffer.yaml': `plugins: [./a.js]\n${site('    a: {}\n')}`, 'a.js': plugin('a', "config: () => { throw new TypeError('boom'); }") });
    assert.throws(() => load(dir), { name: 'TypeError', message: 'plugin "a": "config" failed: boom' });
  });
});

/** A plugin that writes a page, has a post key, a command and strings, and notes that it ran. */
const SHELF = `import { writeFileSync } from 'node:fs';
import { definePlugin } from 'coffer/plugin';
export default definePlugin({
  name: 'shelf',
  apiVersion: 1,
  instances: 'one',
  trigger: 'always',
  postKeys: ['rating'],
  uses: [{ name: 'posts', optional: true }],
  templates: './templates',
  i18n: './i18n',
  discover(ctx) {
    ctx.services.extend('posts').forEach((posts) => posts.frontMatter.add({ key: 'rating', type: 'number' }));
    ctx.urls.claim('/shelf/', { source: 'coffer.yaml', type: 'list' });
  },
  pages(ctx) {
    ctx.output.page({ url: '/shelf/', type: 'list', template: 'shelf/list.njk', data: {}, meta: { title: 'Shelf', description: 'Books' } });
  },
  commands: {
    count: {
      usage: '\\nCount the books',
      parse: (args) => ({ configPath: args.includes('--config') ? args[args.indexOf('--config') + 1] : undefined }),
      run: (options, io, ctx) => {
        io.out(ctx.sites.map((site) => site.id).join(','));
      },
    },
  },
});
`;

const shelfSite = (/** @type {string} */ more = '') =>
  siteWith({
    'coffer.yaml': `plugins: [./shelf]\n${site(`    blogs: [{ id: notes, dir: content/notes, prefix: notes, title: Notes }]\n${more}`)}`,
    'content/notes/one/index.md': '---\ntitle: One\ndate: 2020-01-01\nrating: 5\n---\nText.\n',
    'shelf/index.js': SHELF,
    'shelf/templates/list.njk': '{% extends "base.njk" %}{% block main %}<p>{{ "shelf.books" | t }}</p>{% endblock %}',
    'shelf/i18n/en.yaml': 'books: Books on the shelf\n',
  });

/** @param {string} dir */
async function build(dir) {
  const [result] = await buildSites(load(dir), { cwd: dir, out: join(dir, 'dist') });
  return { result, manifest: JSON.parse(readFileSync(join(dir, 'dist', 'a', '.coffer-manifest.json'), 'utf8')) };
}

describe('a loaded plugin', () => {
  it('runs: its page has the type {name}:{type}, its template and its strings', async () => {
    const dir = shelfSite();
    const { result, manifest } = await build(dir);
    assert.deepEqual(result.warnings, []);
    assert.match(readFileSync(join(dir, 'dist', 'a', 'shelf', 'index.html'), 'utf8'), /Books on the shelf/);
    assert.equal(manifest.pages.find((/** @type {any} */ page) => page.url === '/shelf/').type, 'shelf:list');
  });

  it('can be disabled: it does not run, its key stays and its post keys give no warning', async () => {
    const dir = shelfSite('    disable: [shelf]\n    shelf: { any: thing }\n');
    const { result, manifest } = await build(dir);
    assert.deepEqual(result.warnings, ['sites[0].shelf: not used, because the plugin "shelf" is disabled']);
    assert.equal(manifest.pages.some((/** @type {any} */ page) => page.url === '/shelf/'), false);
  });

  it('must name in "postKeys" each key that it adds to posts', async () => {
    const dir = shelfSite();
    writeFileSync(join(dir, 'shelf', 'index.js'), SHELF.replace("postKeys: ['rating'],", '').replace("name: 'shelf'", "name: 'shelf2'").replaceAll('shelf/', 'shelf2/'));
    writeFileSync(join(dir, 'coffer.yaml'), readFileSync(join(dir, 'coffer.yaml'), 'utf8').replace('./shelf', './shelf/index.js'));
    await assert.rejects(build(dir), /plugin "shelf2" adds the post key "rating", which is not in its "postKeys"/);
  });

  it('gives its command to the CLI and to "coffer help"', async () => {
    const dir = shelfSite();
    const help = await coffer(dir, ['help']);
    assert.equal(help.code, 0);
    assert.match(help.out, /shelf count +Count the books/);
    assert.deepEqual(await coffer(dir, ['shelf', 'count']), { code: 0, out: 'a', err: '' });
    const bare = await coffer(dir, ['shelf']);
    assert.match(bare.err, /shelf subcommand "--config" \(known: count\)/);
  });

  it('serves its dev routes in "coffer dev"', async () => {
    const dir = siteWith({
      'coffer.yaml': `plugins: [./a.js]\n${site('    a: {}\n')}`,
      'a.js': plugin('a', "dev: { routes: (router) => router.get('/hello', (request, response) => response.end('hello')) }"),
    });
    const dev = await startDev({ cwd: dir, port: 0, watch: false, out: join(dir, 'preview') });
    try {
      assert.equal(await (await fetch(`${dev.sites[0].url}/__coffer/a/hello`)).text(), 'hello');
    } finally {
      await dev.close();
    }
  });

  it('that fails to load fails "coffer help", a command of it and a build, and names itself', async () => {
    const dir = siteWith({ 'coffer.yaml': `plugins: [./gone]\n${site()}` });
    for (const argv of [['help'], ['shelf', 'count'], ['build']]) {
      const { code, err } = await coffer(dir, argv);
      assert.equal(code, 1, argv.join(' '));
      assert.match(err, /plugins\[0\]: cannot find "\.\/gone"/);
    }
  });
});
