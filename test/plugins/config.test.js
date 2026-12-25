/**
 * The configuration of plugins (specs/plugins.md, section 4): triggers,
 * instances, `config` and `configAll`, and the site key `disable`.
 */

import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

import { ConfigError, normalizeConfig } from '../../src/config.js';
import * as api from '../../src/plugins/api.js';

const { PluginConfigError, definePlugin } = api;

/** @param {string} name @param {Record<string, unknown>} [fields] */
const plugin = (name, fields = {}) =>
  definePlugin(/** @type {any} */ ({ name, apiVersion: 1, instances: 'one', keys: [name], ...fields }));

/** @param {string} name @param {Record<string, unknown>} [fields] */
const many = (name, fields = {}) => plugin(name, { instances: 'many', ...fields });

const BASE = { id: 'main', baseUrl: 'https://example.org', title: 'Main' };

/** @param {Record<string, unknown>} site @param {import('../../src/plugins/api.js').Plugin[]} [plugins] */
const load = (site, plugins) => {
  const loaded = /** @type {any} */ (normalizeConfig({ sites: [{ ...BASE, ...site }] }, { file: resolve('coffer.yaml'), plugins }).sites[0]);
  // The plugin "home" always runs; these tests are about the plugins they give.
  const instances = loaded.instances?.filter((/** @type {{ plugin: string }} */ instance) => instance.plugin !== 'home');
  return { ...loaded, instances: instances?.length ? instances : undefined };
};

/** @param {() => unknown} run @param {string[]} errors */
const fails = (run, errors) =>
  assert.throws(run, (error) => {
    assert.ok(error instanceof ConfigError, String(error));
    assert.deepEqual(error.errors, errors.map((line) => `coffer.yaml: ${line}`));
    return true;
  });

/** A plugin whose `config` records each call. @param {string} name @param {Record<string, unknown>} [fields] */
function recording(name, fields = {}) {
  /** @type {unknown[]} */
  const calls = [];
  const made = plugin(name, { config: (/** @type {unknown} */ raw) => (calls.push(raw), { raw }), ...fields });
  return { made, calls };
}

describe('triggers', () => {
  it('runs a plugin with the trigger "key" only when its key is present', () => {
    const { made, calls } = recording('shelf');
    assert.equal(load({}, [made]).instances, undefined);
    assert.equal(load({ shelf: null }, [made]).instances, undefined);
    assert.deepEqual(calls, []);
    assert.deepEqual(load({ shelf: { dir: 'books' } }, [made]).instances, [
      { plugin: 'shelf', id: 'shelf', options: { raw: { dir: 'books' } } },
    ]);
    assert.deepEqual(calls, [{ dir: 'books' }]);
  });

  it('runs a plugin with the trigger "always" without its key', () => {
    const { made, calls } = recording('shelf', { trigger: 'always' });
    assert.equal(load({}, [made]).instances.length, 1);
    assert.deepEqual(calls, [undefined]);
  });

  it('asks a trigger function, also of a plugin without a key', () => {
    const made = plugin('resume', {
      keys: [],
      trigger: (/** @type {any} */ site) => site.lang === 'ru',
      config: () => {
        throw new PluginConfigError('', 'is wrong');
      },
    });
    assert.equal(load({}, [made]).instances, undefined);
    fails(() => load({ lang: 'ru' }, [made]), ['sites[0].resume: is wrong']);
  });

  it('gives the value as the options of a plugin without config', () => {
    assert.deepEqual(load({ shelf: { a: 1 } }, [plugin('shelf')]).instances[0].options, { a: 1 });
  });
});

describe('the unknown site key', () => {
  it('names the loaded plugins', () => {
    fails(() => load({ titel: 'x' }), [
      'sites[0]: unknown key "titel" (no loaded plugin owns it; loaded plugins: blogs, collections, catalogs, projects, cv, home)',
    ]);
    fails(() => load({ titel: 'x' }, [plugin('zoo'), many('albums'), plugin('ant')]), [
      'sites[0]: unknown key "titel" (no loaded plugin owns it; loaded plugins: blogs, collections, catalogs, projects, cv, home, zoo, albums, ant)',
    ]);
  });

  it('is also the message for the key of a plugin that is not loaded', () => {
    fails(() => load({ shelf: {} }), [
      'sites[0]: unknown key "shelf" (no loaded plugin owns it; loaded plugins: blogs, collections, catalogs, projects, cv, home)',
    ]);
  });

  it('refuses a plugin that takes a key of the core', () => {
    for (const key of ['title', 'disable', 'urls']) {
      fails(() => load({}, [plugin('shelf', { keys: [key] })]), [`plugin "shelf": the site key "${key}" is a key of the core`]);
    }
    // "blogs" and "projects" are the keys of built-in plugins.
    fails(() => load({}, [plugin('shelf', { keys: ['blogs'] })]), ['the plugins "blogs" and "shelf" both own the site key "blogs"']);
    fails(() => load({}, [plugin('shelf', { keys: ['projects'] })]), ['the plugins "projects" and "shelf" both own the site key "projects"']);
  });

  it('takes a plugin named like a member of every object', () => {
    assert.equal(load({ constructor: {} }, [plugin('constructor')]).instances.length, 1);
  });

  it('refuses two plugins with one name or key', () => {
    fails(() => load({}, [plugin('shelf'), plugin('shelf')]), ['two plugins are named "shelf"']);
    fails(() => load({}, [plugin('shelf'), plugin('books', { keys: ['shelf'] })]), [
      'the plugins "shelf" and "books" both own the site key "shelf"',
    ]);
  });
});

describe('many instances', () => {
  const shelves = many('shelves', {
    shortForm: true,
    config(/** @type {any} */ raw, /** @type {any} */ ctx) {
      api.rejectUnknownKeys(raw, ['id', 'dir', 'size'], '', ctx.problems);
      const dir = api.readString(raw, 'dir', '', ctx.problems, { required: true });
      if (raw.size === 0) throw new PluginConfigError('size', 'must not be 0');
      return { dir };
    },
  });

  it('gives each entry its key path and collects every problem', () => {
    fails(() => load({ shelves: [{ id: 'a', dir: 'a' }, { id: 'b', dirr: 'b', size: 0 }, 7, {}, { id: 'a', dir: 'c' }, { id: '?', dir: 'd' }] }, [shelves]), [
      'sites[0].shelves[1].dirr: unknown key (expected one of: id, dir, size)',
      'sites[0].shelves[1].dir: is required',
      'sites[0].shelves[1].size: must not be 0',
      'sites[0].shelves[2]: must be a mapping',
      'sites[0].shelves[3].dir: is required',
      'sites[0].shelves[3].id: is required',
      'sites[0].shelves[4].id: duplicates sites[0].shelves[0].id',
      'sites[0].shelves[5].id: must be made of letters, digits, ".", "_" and "-"',
    ]);
  });

  it('keeps the path of the mapping in the short form', () => {
    fails(() => load({ shelves: {} }, [shelves]), ['sites[0].shelves.dir: is required']);
    assert.deepEqual(load({ shelves: { dir: 'books' } }, [shelves]).instances, [
      { plugin: 'shelves', id: 'shelves', options: { dir: 'books' } },
    ]);
  });

  it('refuses a value that is neither', () => {
    fails(() => load({ shelves: 'x' }, [shelves]), ['sites[0].shelves: must be a mapping or a list']);
    fails(() => load({ boxes: {} }, [many('boxes')]), ['sites[0].boxes: must be a list']);
  });

  it('reports the problems of the plugin next to those of the core', () => {
    fails(() => load({ lang: '??', shelves: {} }, [shelves]), [
      'sites[0].lang: must be a valid language tag such as "en" or "ru"',
      'sites[0].shelves.dir: is required',
    ]);
  });
});

describe('configAll', () => {
  /** @type {unknown[]} */
  const calls = [];
  const shelves = many('shelves', {
    config: (/** @type {any} */ raw, /** @type {any} */ ctx) => {
      if (raw.prefix === undefined) ctx.problems.add('prefix', 'is required');
      return { prefix: raw.prefix };
    },
    configAll(/** @type {any[]} */ entries, /** @type {any} */ ctx) {
      calls.push(entries);
      for (const [index, entry] of entries.entries()) {
        const first = entries.slice(0, index).find((other) => other.options.prefix === entry.options.prefix);
        if (first) ctx.problems.add(`${entry.path}.prefix`, `duplicates ${ctx.path}${first.path}.prefix`);
      }
    },
  });

  it('gets every instance in config order, and its problems have the path of the key', () => {
    calls.length = 0;
    fails(() => load({ shelves: [{ id: 'a', prefix: 'x' }, { id: 'b', prefix: 'x' }, { id: 'c', prefix: 'x' }] }, [shelves]), [
      'sites[0].shelves[1].prefix: duplicates sites[0].shelves[0].prefix',
      'sites[0].shelves[2].prefix: duplicates sites[0].shelves[0].prefix',
    ]);
    assert.deepEqual(calls[0], [
      { id: 'a', path: '[0]', options: { prefix: 'x' } },
      { id: 'b', path: '[1]', options: { prefix: 'x' } },
      { id: 'c', path: '[2]', options: { prefix: 'x' } },
    ]);
  });

  it('does not run when an entry has a problem', () => {
    calls.length = 0;
    fails(() => load({ shelves: [{ id: 'a', prefix: 'x' }, { id: 'b' }] }, [shelves]), ['sites[0].shelves[1].prefix: is required']);
    assert.deepEqual(calls, []);
  });

  it('takes a thrown PluginConfigError', () => {
    const strict = many('shelves', {
      configAll: () => {
        throw new PluginConfigError('[1].prefix', 'is taken');
      },
    });
    fails(() => load({ shelves: [{ id: 'a' }, { id: 'b' }] }, [strict]), ['sites[0].shelves[1].prefix: is taken']);
  });
});

describe('config', () => {
  it('takes a path below urls that the plugin owns', () => {
    const shelf = plugin('shelf', {
      urlKeys: ['projects'],
      config: () => {
        throw new PluginConfigError('urls.projects', 'is taken');
      },
    });
    fails(() => load({ shelf: {} }, [shelf]), ['sites[0].urls.projects: is taken']);
    // A plugin that owns no such address means a key of its own.
    const other = plugin('shelf', {
      config: () => {
        throw new PluginConfigError('urls.projects', 'is wrong');
      },
    });
    fails(() => load({ shelf: {} }, [other]), ['sites[0].shelf.urls.projects: is wrong']);
  });

  it('may not be async', () => {
    for (const hook of ['config', 'configAll']) {
      const made = plugin('shelf', { [hook]: async () => Promise.reject(new Error('later')) });
      fails(() => load({ shelf: {} }, [made]), [`sites[0].shelf: plugin "shelf": "${hook}" must not be async, because the configuration loads synchronously`]);
    }
  });

  it('does not hide an error that is not about the configuration', () => {
    const made = plugin('shelf', {
      config: () => {
        throw new TypeError('a bug');
      },
    });
    assert.throws(() => load({ shelf: {} }, [made]), TypeError);
  });

  it('gets the core settings, read-only, and the helpers', () => {
    let seen = false;
    const made = plugin('shelf', {
      config(/** @type {any} */ _raw, /** @type {any} */ ctx) {
        assert.equal(ctx.site.title, 'Main');
        assert.equal(ctx.site.urls.cv, 'cv');
        assert.throws(() => {
          ctx.site.urls.cv = 'x';
        }, TypeError);
        assert.equal(ctx.path, 'sites[0].shelf');
        assert.equal(ctx.paths.configDir, resolve('.'));
        assert.equal(ctx.paths.contentDir, resolve('content'));
        assert.equal(ctx.isInsideContent('content/books'), true);
        assert.equal(ctx.isInsideContent('content'), false);
        assert.equal(ctx.isInsideContent('books'), false);
        assert.equal(ctx.isValidLinkUrl('/a'), true);
        assert.equal(ctx.isValidLinkUrl('a'), false);
        assert.equal(ctx.checkUrlPath('/a', false), 'must not start or end with a slash');
        assert.equal(ctx.canonicalLang('EN-gb'), 'en-GB');
        assert.throws(() => ctx.output, { message: 'plugin "shelf": ctx.output is not available in the phase "config"' });
        assert.throws(() => ctx.instance, { message: 'plugin "shelf": ctx.instance is not available in the phase "config"' });
        seen = true;
        return {};
      },
    });
    assert.equal(load({ shelf: {} }, [made]).urls.cv, 'cv');
    assert.equal(seen, true);
  });

  it('keeps what the plugin reports', () => {
    const made = plugin('shelf', {
      config(/** @type {any} */ _raw, /** @type {any} */ ctx) {
        ctx.report.warning('shelf.txt', 'is old');
        return {};
      },
    });
    assert.deepEqual(load({ shelf: {} }, [made]).configWarnings, ['shelf.txt: is old']);
    const wrong = plugin('shelf', { config: (/** @type {any} */ _raw, /** @type {any} */ ctx) => ctx.report.error('shelf.txt', 'is broken') });
    fails(() => load({ shelf: {} }, [wrong]), ['shelf.txt: is broken']);
  });

  it('has its helpers in the API', () => {
    /** @type {string[]} */
    const problems = [];
    const sink = { add: (/** @type {string} */ path, /** @type {string} */ message) => problems.push(`${path}: ${message}`) };
    assert.equal(api.readMapping({ a: 1 }, 'a', '', sink), undefined);
    assert.deepEqual(api.readList({ a: 1 }, 'a', '', sink), []);
    assert.equal(api.readFlag({ a: 1 }, 'a', 'x', sink), false);
    assert.equal(api.readText({ a: 1 }, 'a', '', sink), '');
    assert.equal(api.readPath({ a: 'b' }, 'a', '', resolve('.'), sink), resolve('b'));
    assert.deepEqual(problems, ['a: must be a mapping', 'a: must be a list', 'x.a: must be true or false', 'a: must be a string']);
    assert.equal(api.isMapping([]), false);
    assert.equal(api.isInsideDir(resolve('a'), resolve('a', 'b')), true);
    assert.equal(api.isInsideDir(resolve('a'), resolve('b')), false);
  });
});

describe('disable', () => {
  const blogs = [{ id: 'notes' }];

  it('empties the features, keeps their keys and warns once for each', () => {
    const site = load({
      disable: ['blogs', 'projects', 'cv', 'home'],
      blogs,
      projects: { dir: 'content/projects' },
      urls: { tags: 'topics', series: null, projects: 'made', docs: 'manual', cv: 'resume' },
    });
    assert.deepEqual(site.blogs, []);
    assert.equal(site.projects, null);
    assert.deepEqual(site.disable, ['blogs', 'projects', 'cv', 'home']);
    const unused = (/** @type {string} */ key, /** @type {string} */ name) => `sites[0].${key}: not used, because the plugin "${name}" is disabled`;
    assert.deepEqual(site.configWarnings, [
      unused('blogs', 'blogs'),
      unused('urls.tags', 'blogs'),
      unused('projects', 'projects'),
      unused('urls.projects', 'projects'),
      unused('urls.docs', 'projects'),
      unused('urls.cv', 'cv'),
    ]);
  });

  it('adds nothing to a site without it', () => {
    for (const site of [load({ blogs }), load({ blogs, disable: null }), load({ blogs, disable: [] })]) {
      assert.equal('disable' in site, false);
      assert.equal('configWarnings' in site, false);
      assert.equal(site.blogs.length, 1);
    }
  });

  it('still validates the config of a feature', () => {
    fails(() => load({ disable: ['blogs'], blogs: [{}] }), ['sites[0].blogs[0].id: is required']);
  });

  it('finds no collision with a feature that is disabled', () => {
    const colliding = { blogs: [{ id: 'made' }] };
    fails(() => load(colliding), ['sites[0].urls.projects: collides with the prefix of blog "made"']);
    load({ ...colliding, disable: ['projects'] });
    load({ ...colliding, disable: ['blogs'] });
  });

  it('does not run a disabled plugin', () => {
    const { made, calls } = recording('shelf', { trigger: 'always' });
    const site = load({ disable: ['shelf'], shelf: 'anything' }, [made]);
    assert.deepEqual(calls, []);
    assert.equal(site.instances, undefined);
    assert.deepEqual(site.configWarnings, ['sites[0].shelf: not used, because the plugin "shelf" is disabled']);
    assert.equal(load({ disable: ['shelf'] }, [made]).configWarnings, undefined);
  });

  it('refuses a name that no loaded plugin has', () => {
    fails(() => load({ disable: ['home', 'gallery', 'shelf'] }), [
      'sites[0].disable[1]: no loaded plugin is named "gallery"',
      'sites[0].disable[2]: no loaded plugin is named "shelf"',
    ]);
  });

  it('refuses what is not a list of names', () => {
    fails(() => load({ disable: 'home' }), ['sites[0].disable: must be a list']);
    fails(() => load({ disable: [{ home: true }, '', null] }), [
      'sites[0].disable[0]: must be the name of a plugin',
      'sites[0].disable[1]: must be the name of a plugin',
      'sites[0].disable[2]: must be the name of a plugin',
    ]);
    fails(() => load({ disable: ['home', 'home'] }), ['sites[0].disable[1]: duplicates sites[0].disable[0]']);
  });
});
