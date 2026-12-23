import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { PLUGIN_API_VERSIONS, PluginConfigError, PluginError, definePlugin } from '../../src/plugins/api.js';

const minimal = { name: 'bookshelf', apiVersion: 1, instances: 'one' };

const hook = () => {};

/** @param {unknown} definition */
const define = (definition) => definePlugin(/** @type {any} */ (definition));

/** @param {unknown} definition @param {string} message */
const fails = (definition, message) =>
  assert.throws(
    () => define(definition),
    (error) => {
      assert.ok(error instanceof PluginError);
      assert.equal(error.message, message);
      return true;
    },
  );

const complete = {
  ...minimal,
  instances: 'many',
  shortForm: true,
  keys: ['bookshelf'],
  urlKeys: ['books'],
  trigger: 'always',
  postKeys: ['rating'],
  provides: ['books'],
  uses: [{ name: 'posts', optional: true }, { name: 'person' }],
  extensions: { books: hook },
  extendedBy: ['projects'],
  surfaces: { note: { viewer: false, followsPageImage: true, plain: true, notConvertible: 'it is a cover' }, cover: { text: false } },
  templates: './templates',
  i18n: './i18n',
  assets: './assets',
  slots: { 'post.after-body': hook },
  config: hook,
  configAll: hook,
  discover: hook,
  prepare: async () => {},
  pages: hook,
  finish: hook,
  commands: { import: { usage: 'import <file>', parse: hook, run: hook } },
  dev: { routes: hook },
  editor: {
    kinds: {
      book: { label: 'bookshelf.kind.book', list: hook, locate: hook, fields: hook, create: hook, convert: hook, policy: hook, publishChecks: hook, cover: { field: 'picture' } },
    },
    redirect: hook,
  },
};

describe('definePlugin', () => {
  it('returns every field of a complete definition', () => {
    const plugin = define(complete);
    assert.deepEqual(plugin, { ...complete, uses: [{ name: 'posts', optional: true }, { name: 'person', optional: false }] });
  });

  it('fills the defaults of the optional fields and adds no hook', () => {
    assert.deepEqual(define(minimal), {
      ...minimal,
      shortForm: false,
      keys: [],
      urlKeys: [],
      trigger: 'key',
      postKeys: [],
      provides: [],
      uses: [],
      extensions: {},
      extendedBy: [],
      surfaces: {},
      slots: {},
      commands: {},
      dev: {},
      editor: {},
    });
  });

  it("accepts a function as the trigger and '*' as extendedBy", () => {
    const plugin = define({ ...minimal, trigger: hook, extendedBy: '*' });
    assert.equal(plugin.trigger, hook);
    assert.equal(plugin.extendedBy, '*');
  });

  it('returns a frozen copy that a later change of the definition does not reach', () => {
    const definition = structuredClone({ ...minimal, keys: ['bookshelf'], surfaces: { note: { viewer: false } } });
    const plugin = define(definition);
    for (const value of [plugin, plugin.keys, plugin.uses, plugin.surfaces, plugin.surfaces.note, plugin.slots, plugin.editor]) {
      assert.ok(Object.isFrozen(value));
    }
    definition.keys.push('other');
    definition.surfaces.note.viewer = true;
    assert.deepEqual(plugin.keys, ['bookshelf']);
    assert.deepEqual(plugin.surfaces.note, { viewer: false });
    assert.ok(!Object.isFrozen(definition));
  });

  it('rejects a definition that is not an object', () => {
    for (const definition of [undefined, null, 'bookshelf', []]) fails(definition, 'definePlugin: the definition must be an object');
  });

  it('rejects an object whose members it would not all read, and names the field', () => {
    class Commands {
      import() {}
    }
    /** @type {[Record<string, unknown>, string][]} */
    const cases = [
      [{ slots: new Map([['head', hook]]) }, '"slots" must be an object'],
      [{ surfaces: new Map([['note', {}]]) }, '"surfaces" must be an object'],
      [{ dev: new Map([['routes', hook]]) }, '"dev" must be an object'],
      [{ commands: new Commands() }, '"commands" must be an object'],
      [{ editor: { kinds: new Map() } }, '"editor.kinds" must be an object'],
      [{ slots: Object.create({ head: hook }) }, '"slots" must be an object'],
      [{ slots: { [Symbol('head')]: hook } }, '"slots" must be an object'],
      [{ slots: Object.defineProperty({}, 'head', { value: hook }) }, '"slots" must be an object'],
    ];
    for (const [change, message] of cases) fails({ ...minimal, ...change }, `plugin "bookshelf": ${message}`);
    fails(Object.assign(new Commands(), minimal), 'definePlugin: the definition must be an object');
  });

  it('accepts an object without a prototype', () => {
    const slots = Object.assign(Object.create(null), { head: hook });
    assert.deepEqual(define({ ...minimal, slots }).slots, { head: hook });
  });

  it('rejects a list with a hole', () => {
    // eslint-disable-next-line no-sparse-arrays
    const holes = [, 'books'];
    fails({ ...minimal, keys: holes }, 'plugin "bookshelf": "keys" must be a list of names');
    fails({ ...minimal, extendedBy: holes }, `plugin "bookshelf": "extendedBy" must be '*' or a list of names`);
    fails({ ...minimal, uses: new Array(1) }, 'plugin "bookshelf": "uses[0]" must be an object');
  });

  it('rejects a bad name', () => {
    for (const name of [undefined, 7, '', 'Book', '1book', '-book', 'book_shelf']) {
      fails({ ...minimal, name }, 'definePlugin: "name" must match [a-z][a-z0-9-]*');
    }
  });

  /** @type {[Record<string, unknown>, string][]} */
  const bad = [
    [{ apiVersion: undefined }, '"apiVersion" must be a whole number'],
    [{ apiVersion: '1' }, '"apiVersion" must be a whole number'],
    [{ apiVersion: 1.5 }, '"apiVersion" must be a whole number'],
    [{ discovr: hook }, '"discovr" is not a field of a plugin'],
    [{ instances: undefined }, `"instances" must be 'one' or 'many'`],
    [{ instances: 'two' }, `"instances" must be 'one' or 'many'`],
    [{ shortForm: 'yes' }, '"shortForm" must be a boolean'],
    [{ shortForm: true }, `"shortForm" needs "instances" to be 'many'`],
    [{ keys: 'bookshelf' }, '"keys" must be a list of names'],
    [{ keys: [''] }, '"keys" must be a list of names'],
    [{ urlKeys: [1] }, '"urlKeys" must be a list of names'],
    [{ trigger: 'never' }, `"trigger" must be 'key', 'always' or a function`],
    [{ provides: {} }, '"provides" must be a list of names'],
    [{ uses: {} }, '"uses" must be a list'],
    [{ uses: ['posts'] }, '"uses[0]" must be an object'],
    [{ uses: [{}] }, '"uses[0].name" must be a non-empty string'],
    [{ uses: [{ name: 'posts', optional: 1 }] }, '"uses[0].optional" must be a boolean'],
    [{ uses: [{ name: 'posts', required: true }] }, '"uses[0].required" is not a field of a plugin'],
    [{ extendedBy: 'projects' }, `"extendedBy" must be '*' or a list of names`],
    [{ extensions: { books: 'add' } }, '"extensions.books" must be a function'],
    [{ extensions: { books: hook } }, '"extensions.books" is not a service in "provides"'],
    [{ surfaces: [] }, '"surfaces" must be an object'],
    [{ surfaces: { note: true } }, '"surfaces.note" must be an object'],
    [{ surfaces: { note: { viewer: 'no' } } }, '"surfaces.note.viewer" must be a boolean'],
    [{ surfaces: { note: { followsPageImage: 1 } } }, '"surfaces.note.followsPageImage" must be a boolean'],
    [{ surfaces: { note: { plain: null } } }, '"surfaces.note.plain" must be a boolean'],
    [{ surfaces: { note: { notConvertible: false } } }, '"surfaces.note.notConvertible" must be a non-empty string or null'],
    [{ surfaces: { note: { text: true } } }, '"surfaces.note.text" must be false'],
    [{ surfaces: { note: { text: false, viewer: false } } }, '"surfaces.note.viewer" is not a field of a plugin'],
    [{ surfaces: { note: { images: false } } }, '"surfaces.note.images" is not a field of a plugin'],
    [{ templates: true }, '"templates" must be a non-empty string'],
    [{ i18n: '' }, '"i18n" must be a non-empty string'],
    [{ assets: ['./assets'] }, '"assets" must be a non-empty string'],
    [{ slots: [] }, '"slots" must be an object'],
    [{ slots: { head: '<p>' } }, '"slots.head" must be a function'],
    [{ config: {} }, '"config" must be a function'],
    [{ configAll: 1 }, '"configAll" must be a function'],
    [{ discover: 'x' }, '"discover" must be a function'],
    [{ prepare: null }, '"prepare" must be a function'],
    [{ pages: [] }, '"pages" must be a function'],
    [{ finish: true }, '"finish" must be a function'],
    [{ commands: [] }, '"commands" must be an object'],
    [{ commands: { new: hook } }, '"commands.new" must be an object'],
    [{ commands: { new: { parse: hook, run: hook } } }, '"commands.new.usage" must be a non-empty string'],
    [{ commands: { new: { usage: 'new', run: hook } } }, '"commands.new.parse" must be a function'],
    [{ commands: { new: { usage: 'new', parse: hook } } }, '"commands.new.run" must be a function'],
    [{ commands: { new: { usage: 'new', parse: hook, run: hook, help: '' } } }, '"commands.new.help" is not a field of a plugin'],
    [{ dev: hook }, '"dev" must be an object'],
    [{ dev: { routes: {} } }, '"dev.routes" must be a function'],
    [{ dev: { watch: hook } }, '"dev.watch" is not a field of a plugin'],
    [{ editor: [] }, '"editor" must be an object'],
    [{ editor: { kind: {} } }, '"editor.kind" is not a field of a plugin'],
    [{ editor: { kinds: [] } }, '"editor.kinds" must be an object'],
    [{ editor: { redirect: 'x' } }, '"editor.redirect" must be a function'],
    [{ editor: { kinds: { book: hook } } }, '"editor.kinds.book" must be an object'],
  ];

  for (const [change, message] of bad) {
    it(`rejects ${Object.keys(change)[0]}: ${message}`, () => {
      fails({ ...minimal, ...change }, `plugin "bookshelf": ${message}`);
    });
  }

  it('names the field of a bad editor kind', () => {
    const kind = { label: 'bookshelf.kind.book', list: hook, locate: hook, fields: hook };
    /** @type {[Record<string, unknown>, string][]} */
    const cases = [
      [{ label: undefined }, '"editor.kinds.book.label" must be a non-empty string'],
      [{ list: undefined }, '"editor.kinds.book.list" must be a function'],
      [{ locate: 1 }, '"editor.kinds.book.locate" must be a function'],
      [{ fields: undefined }, '"editor.kinds.book.fields" must be a function'],
      [{ create: true }, '"editor.kinds.book.create" must be a function'],
      [{ convert: true }, '"editor.kinds.book.convert" must be a function'],
      [{ publishChecks: [] }, '"editor.kinds.book.publishChecks" must be a function'],
      [{ cover: 'picture' }, '"editor.kinds.book.cover" must be an object'],
      [{ cover: {} }, '"editor.kinds.book.cover.field" must be a non-empty string'],
      [{ cover: { field: 'a b' } }, '"editor.kinds.book.cover.field" must match [a-zA-Z][a-zA-Z0-9_]*'],
      [{ remove: hook }, '"editor.kinds.book.remove" is not a field of a plugin'],
    ];
    for (const [change, message] of cases) {
      fails({ ...minimal, editor: { kinds: { book: { ...kind, ...change } } } }, `plugin "bookshelf": ${message}`);
    }
  });
});

describe('plugin API versions', () => {
  it('supports version 1', () => {
    assert.deepEqual(PLUGIN_API_VERSIONS, [1]);
    assert.ok(Object.isFrozen(PLUGIN_API_VERSIONS));
  });

  it("fails an unsupported version with the spec's message", () => {
    fails({ ...minimal, apiVersion: 2 }, 'plugin "bookshelf" is written for plugin API 2; this coffer supports 1');
  });

  it('reports the version before fields that only that version may know', () => {
    fails({ ...minimal, apiVersion: 2, later: true }, 'plugin "bookshelf" is written for plugin API 2; this coffer supports 1');
  });
});

describe('plugin errors', () => {
  it('have their names', () => {
    assert.equal(new PluginError('broken').name, 'PluginError');
    assert.equal(new PluginError('broken').message, 'broken');
  });

  it('keep the key path of a config error apart from its message', () => {
    const error = new PluginConfigError('dir', 'must be a string');
    assert.ok(error instanceof PluginError);
    assert.equal(error.name, 'PluginConfigError');
    assert.equal(error.path, 'dir');
    assert.equal(error.message, 'must be a string');
  });
});
