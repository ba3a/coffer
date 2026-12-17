/**
 * Surfaces, slots and the folders of plugins (specs/plugins.md, sections 8 and 9).
 */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';

import { pluginFolders } from '../../src/core/plugin-folders.js';
import { copyPluginAssets } from '../../src/core/site-files.js';
import { SURFACES, createSurfaceRegistry } from '../../src/core/surfaces.js';
import { PluginError, definePlugin } from '../../src/plugins/api.js';
import { pluginProblems } from '../../src/plugins/configure.js';
import { PHASES, createHost } from '../../src/plugins/host.js';
import { I18nError, Translator, loadPluginStrings } from '../../src/render/i18n.js';
import { createTemplates } from '../../src/render/templates.js';
import { createTextMedia } from '../../src/core/text-media.js';

const root = mkdtempSync(join(tmpdir(), 'coffer-plugin-folders-'));
after(() => rmSync(root, { recursive: true, force: true }));

let count = 0;
/**
 * A new folder with the given files.
 *
 * @param {Record<string, string>} files
 */
function folder(files) {
  const dir = join(root, String((count += 1)));
  mkdirSync(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

/** @param {string} name @param {Record<string, unknown>} [fields] */
const plugin = (name, fields = {}) =>
  definePlugin(/** @type {any} */ ({ name, apiVersion: 1, instances: 'one', trigger: 'always', ...fields }));

/** @param {ReturnType<typeof plugin>[]} plugins @param {Record<string, string>} files The files of each module folder. */
const foldersOf = (plugins, files) => pluginFolders(plugins, new Map(plugins.map(({ name }) => [name, folder(files)])));

/** @param {Function} type @param {RegExp | string} message */
const errorOf = (type, message) => (/** @type {unknown} */ error) => {
  assert.ok(error instanceof type, String(error));
  const text = /** @type {Error} */ (error).message;
  if (typeof message === 'string') assert.equal(text, message);
  else assert.match(text, message);
  return true;
};

describe('surface registry', () => {
  it('holds the features, then what plugins declare; external ids have the name', () => {
    const registry = createSurfaceRegistry([plugin('bookshelf', { surfaces: { book: { viewer: false }, cover: { text: false } } })]);
    assert.deepEqual(Object.keys(registry), [...Object.keys(SURFACES), 'bookshelf:book', 'bookshelf:cover']);
    assert.deepEqual(registry['bookshelf:book'], { ...SURFACES['post-body'], viewer: false });
    assert.deepEqual(registry['bookshelf:cover'], { text: false });
  });

  it('a plugin replaces the surfaces of the feature of its name', () => {
    const registry = createSurfaceRegistry([plugin('blogs', { surfaces: { 'post-body': {} } })]);
    assert.ok('post-body' in registry);
    assert.ok(!('post-cover' in registry));
  });

  it('refuses one id from two plugins, also when the plugins are loaded', () => {
    const message = 'the plugins "collections" and "cv" both declare the surface "item"';
    const plugins = [plugin('collections', { surfaces: { item: {} } }), plugin('cv', { surfaces: { item: {} } })];
    assert.throws(() => createSurfaceRegistry(plugins), errorOf(PluginError, message));
    assert.deepEqual(pluginProblems(plugins, []), [message]);
    assert.throws(
      () => createSurfaceRegistry([plugin('collections', { surfaces: { 'post-body': {} } })]),
      errorOf(PluginError, 'the plugins "blogs" and "collections" both declare the surface "post-body"'),
    );
  });

  it('refuses an id with ":"', () => {
    assert.throws(() => plugin('a', { surfaces: { 'b:c': {} } }), errorOf(PluginError, /"surfaces\.b:c" is not a surface id/));
  });

  it('ctx.media takes the declared surfaces only, and gives the core their ids', async () => {
    /** @type {unknown[]} */
    const calls = [];
    /** @type {string[]} */
    const errors = [];
    const members = () => ({
      media: {
        forText: (/** @type {unknown[]} */ ...args) => calls.push(args),
        renderText: (/** @type {unknown[]} */ ...args) => calls.push(args),
      },
    });
    const bookshelf = plugin('bookshelf', {
      surfaces: { book: {} },
      prepare: (/** @type {any} */ ctx) => {
        ctx.media.forText('book', 'options');
        ctx.media.renderText('book', 'source');
        for (const use of [() => ctx.media.forText('post-body', {}), () => ctx.media.renderText('toString', ''), () => ctx.media.forText()]) {
          assert.throws(use, (error) => errors.push(/** @type {Error} */ (error).message) > 0);
        }
      },
    });
    const host = createHost([bookshelf], {}, { path: 'sites[0]', context: { members } });
    for (const phase of PHASES) await host.runPhase(phase);
    assert.deepEqual(calls, [['bookshelf:book', 'options'], ['bookshelf:book', 'source']]);
    assert.deepEqual(errors, [
      'plugin "bookshelf" renders the surface "post-body", which it did not declare',
      'plugin "bookshelf" renders the surface "toString", which it did not declare',
      'plugin "bookshelf" renders the surface "undefined", which it did not declare',
    ]);
  });

  it('is what the text media resolver reads', () => {
    const textMedia = createTextMedia({
      site: /** @type {any} */ ({ id: 'demo', contentDir: root, images: { sizes: '100vw', carouselSizes: '50vw' }, video: { load: 'click', rules: [], peertubeHosts: [] } }),
      configDir: root,
      outDir: root,
      report: { addError: () => {} },
      warnings: [],
      images: /** @type {any} */ ({}),
      publishImage: /** @type {any} */ (() => {}),
      videoPreviews: /** @type {any} */ ({}),
      untitledVideo: 'Video',
      fail: (message) => {
        throw new Error(message);
      },
      surfaces: createSurfaceRegistry([plugin('bookshelf', { surfaces: { book: {} } })]),
    });
    const options = /** @type {any} */ ({ lookup: textMedia.contentLookup(join(root, 'a.md')), pageUrl: '/a/', page: {} });
    assert.equal(textMedia.mediaFor('bookshelf:book', options).surface, 'bookshelf:book');
  });

  it('ctx.media leaves what the caller gives as it is, also when instances share it', async () => {
    /** @type {string[]} */
    const ids = [];
    const shared = Object.freeze({ media: Object.freeze({ forText: (/** @type {string} */ id) => ids.push(id) }) });
    const prepare = (/** @type {any} */ ctx) => ctx.media.forText('book');
    const plugins = [
      plugin('bookshelf', { instances: 'many', trigger: 'key', surfaces: { book: {} }, prepare }),
      plugin('films', { surfaces: { book: {} }, prepare }),
    ];
    const site = Object.freeze({ bookshelf: Object.freeze([Object.freeze({ id: 'a' }), Object.freeze({ id: 'b' })]) });
    const host = createHost(plugins, site, { path: 'sites[0]', context: Object.freeze({ members: () => shared }) });
    for (const phase of PHASES) await host.runPhase(phase);
    assert.deepEqual(ids, ['bookshelf:book', 'bookshelf:book', 'films:book']);
  });
});

describe('slots', () => {
  /** @param {string} name @param {Record<string, unknown>} [fields] */
  const filler = (name, fields = {}) =>
    plugin(name, {
      slots: { 'post.after-body': (/** @type {any} */ data, /** @type {any} */ ctx) => `<p>${ctx.instance.id} ${data.title}</p>` },
      ...fields,
    });
  const blogs = filler('blogs', { instances: 'many', keys: ['blogs'], trigger: 'key' });
  const site = { blogs: [{ id: 'journal' }, { id: 'notes' }] };
  /** @param {ReturnType<typeof plugin>[]} plugins @param {Record<string, unknown>} [mapping] */
  const templates = (plugins, mapping = site) => {
    const host = createHost(plugins, mapping, { path: 'sites[0]' });
    return createTemplates({ lang: 'en', slot: host.slot });
  };
  const source = '<a>\n  {% slot "post.after-body", { title: "T<" } %}\n</a>';

  it('are filled in the order of the instances', () => {
    // `home` comes after `blogs` by default, and the external one after it.
    const html = templates([filler('zeta'), filler('home'), blogs]).renderString(source);
    assert.equal(html, '<a>\n<p>journal T<</p><p>notes T<</p><p>home T<</p><p>zeta T<</p></a>');
  });

  it('render nothing, and change no whitespace, without a filler', () => {
    assert.equal(templates([]).renderString(source), '<a>\n</a>');
    assert.equal(createTemplates({ lang: 'en' }).renderString(source), '<a>\n</a>');
  });

  it('leave out a disabled plugin', () => {
    const html = templates([blogs, filler('home')], { ...site, disable: ['blogs'] }).renderString(source);
    assert.equal(html, '<a>\n<p>home T<</p></a>');
    assert.throws(() => templates([], { disable: 'home' }), errorOf(PluginError, 'sites[0].disable: must be a list of names of plugins'));
  });

  it('are in base.njk for head, footer and body-end', () => {
    const names = ['head', 'footer', 'body-end'];
    const marks = plugin('marks', { slots: Object.fromEntries(names.map((name) => [name, () => `<!--${name}-->`])) });
    const page = { site: { title: 'S' }, page: {} };
    const filled = templates([marks]).render('base.njk', page);
    // In the head, with the structured data of the page.
    assert.ok(filled.indexOf('<!--head-->') > filled.indexOf('<head>') && filled.indexOf('<!--head-->') < filled.indexOf('</head>'));
    assert.match(filled, /<!--footer--><\/footer>/);
    assert.match(filled, /<!--body-end--><\/body>/);
    assert.equal(filled.replace(/<!--(head|footer|body-end)-->/g, ''), createTemplates({ lang: 'en' }).render('base.njk', page));
  });

  it('refuse a bad filler result, name or argument', () => {
    for (const result of [undefined, 1, ['x'], Promise.reject(new Error('late'))]) {
      const bad = plugin('bad', { slots: { footer: () => result } });
      assert.throws(() => templates([bad]).renderString('{% slot "footer" %}'), /plugin "bad": the slot "footer" must give a string/);
    }
    assert.throws(() => plugin('bad', { slots: { fotter: () => '' } }), errorOf(PluginError, /"slots\.fotter" is not a slot name/));
    const engine = createTemplates({ lang: 'en' });
    assert.throws(() => engine.renderString('{% slot "fotter" %}'), /"fotter" is not a slot name/);
    assert.throws(() => engine.renderString('{% slot %}'), /is not a slot name/);
    assert.throws(() => engine.renderString('{% slot "head", missing %}'), /its data is undefined/);
    assert.throws(() => engine.renderString('{% slot "head", 1, 2 %}'), /takes a name and one value/);
    assert.throws(() => engine.renderString('{% slot "head", post=1 %}'), /takes a name and one value/);
  });
});

describe('templates of plugins', () => {
  const folders = [
    ...foldersOf([plugin('bookshelf', { templates: './templates' })], {
      'templates/book.njk': 'plugin book',
      'templates/list.njk': 'plugin list, {% include "bookshelf/book.njk" %}',
    }),
    ...foldersOf([plugin('collections', { templates: './templates' })], {
      'templates/collection.njk': 'own',
      'templates/page.njk': 'own page',
      'templates/x.njk': 'own x',
    }),
  ];
  const theme = folder({
    'templates/bookshelf/book.njk': 'theme over {% include "coffer:bookshelf/book.njk" %}',
    'templates/x.njk': 'theme x',
  });
  const templates = createTemplates({ lang: 'en', theme, pluginFolders: folders });

  it('are found in the theme, then in the plugin, then in the engine', () => {
    const books = templates.forPlugin('bookshelf');
    assert.equal(books.render('bookshelf/book.njk'), 'theme over plugin book');
    assert.equal(books.render('bookshelf/list.njk'), 'plugin list, theme over plugin book');
    const own = templates.forPlugin('collections');
    assert.equal(own.render('x.njk'), 'theme x');
    assert.equal(own.render('collection.njk'), 'own');
    // Before the engine's file of the same name.
    assert.equal(own.render('page.njk'), 'own page');
    assert.match(own.render('404.njk', { site: {}, page: {} }), /<!doctype html>/);
  });

  it('of a built-in plugin are not seen by another one', () => {
    assert.throws(() => templates.forPlugin('bookshelf').render('collection.njk'), /template not found/);
    assert.throws(() => templates.render('collection.njk'), /template not found/);
    assert.notEqual(templates.render('page.njk', { site: {}, page: {} }), 'own page');
  });

  it('must be in a folder that is there, and not in one of the engine', () => {
    for (const value of ['./absent', './file']) {
      assert.throws(
        () => foldersOf([plugin('a', { templates: value })], { file: '' }),
        errorOf(PluginError, /^plugin "a": "templates": there is no folder /),
      );
    }
    assert.throws(() => pluginFolders([plugin('a', { assets: './assets' })]), errorOf(PluginError, /which is not known/));
    assert.throws(
      () => foldersOf([plugin('partials', { templates: './t' })], { 't/a.njk': '' }),
      errorOf(PluginError, /the engine has templates in "partials\/"/),
    );
  });
});

describe('UI strings of plugins', () => {
  /** @param {string} name @param {Record<string, string>} files */
  const strings = (name, files) => foldersOf([plugin(name, { i18n: '.' })], files)[0];

  it('have the name of an external plugin, fall back to English and yield to the theme', () => {
    const books = strings('bookshelf', { 'en.yaml': 'title: Books\nshelf: Shelf\nread: Read', 'ru.yaml': 'title: Книги\nshelf: Полка' });
    const builtIn = strings('collections', { 'en.yaml': 'gallery.all: All' });
    const themeDir = folder({ 'i18n/ru.yaml': 'bookshelf.shelf: Моя полка' });
    const translator = new Translator({ lang: 'ru', themeDir, pluginStrings: loadPluginStrings([books, builtIn]) });
    assert.equal(translator.t('bookshelf.title'), 'Книги');
    assert.equal(translator.t('bookshelf.shelf'), 'Моя полка');
    assert.equal(translator.t('bookshelf.read'), 'Read');
    assert.equal(translator.t('gallery.all'), 'All');
    assert.deepEqual(translator.missing(), ['ru: missing string "bookshelf.read"; using English', 'ru: missing string "gallery.all"; using English']);
    const templates = createTemplates({ lang: 'en', pluginStrings: loadPluginStrings([books]) });
    assert.equal(templates.renderString('{{ "bookshelf.title" | t }}'), 'Books');
  });

  it('refuse a key that two plugins, or a plugin and the engine, define', () => {
    const first = strings('collections', { 'en.yaml': 'shared: 1' });
    const second = strings('home', { 'ru.yaml': 'shared: 2' });
    assert.throws(() => loadPluginStrings([first, second]), errorOf(I18nError, /"shared" is defined by both "collections" and "home"$/));
    assert.throws(
      () => loadPluginStrings([strings('nav', { 'en.yaml': 'home: x' })]),
      errorOf(I18nError, /"nav\.home" is defined by both "coffer" and "nav"$/),
    );
  });

  it('refuse a file that no language reads', () => {
    for (const name of ['en.yml', 'pt-br.yaml', 'en_US.yaml', 'notes.txt']) {
      assert.throws(() => loadPluginStrings([strings('a', { [name]: 'x: 1' })]), errorOf(I18nError, /must be a language tag/));
    }
  });
});

describe('assets of plugins', () => {
  it('are copied to assets/{name}/, and replace nothing', () => {
    const folders = foldersOf([plugin('bookshelf', { assets: './assets' })], { 'assets/a/b.css': 'css' });
    const out = folder({ 'assets/coffer.css': '' });
    copyPluginAssets(folders, out);
    assert.equal(readFileSync(join(out, 'assets', 'bookshelf', 'a', 'b.css'), 'utf8'), 'css');
    assert.throws(() => copyPluginAssets(folders, out), /plugin "bookshelf": "assets": assets\/bookshelf is already in the output/);
    const none = folder({});
    copyPluginAssets(foldersOf([plugin('a')], {}), none);
    assert.ok(!existsSync(join(none, 'assets')));
  });
});
