import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';

import { PluginError, definePlugin } from '../../src/plugins/api.js';
import { PHASES, createHost } from '../../src/plugins/host.js';

/** @typedef {import('../../src/plugins/api.js').Plugin} Plugin */

/** @param {string} name @param {Record<string, unknown>} [fields] */
const plugin = (name, fields = {}) =>
  definePlugin(/** @type {any} */ ({ name, apiVersion: 1, instances: 'one', trigger: 'always', ...fields }));

/** @param {string} name @param {Record<string, unknown>} [fields] */
const many = (name, fields = {}) => plugin(name, { instances: 'many', keys: [name], trigger: 'key', ...fields });

/** @param {string[]} provides @param {string[]} [uses] */
const services = (provides, uses = []) => ({ provides, uses: uses.map((name) => ({ name, optional: true })) });

/** @param {Plugin[]} plugins @param {Record<string, unknown>} [site] */
const host = (plugins, site = {}) => createHost(plugins, site, { path: 'sites[0]' });

/** @param {Plugin[]} plugins @param {Record<string, unknown>} [site] */
const ids = (plugins, site) => host(plugins, site).instances.map((instance) => `${instance.plugin}/${instance.id}`);

/** @param {() => unknown} run @param {string} message */
const fails = (run, message) =>
  assert.throws(run, (error) => {
    assert.ok(error instanceof PluginError);
    assert.equal(error.message, message);
    return true;
  });

/**
 * Plugins that log every hook as `{phase} {plugin}/{id}`.
 *
 * @param {string[]} log
 */
const logging = (log) => {
  const hooks = Object.fromEntries(
    PHASES.map((phase) => [
      phase,
      /** @param {any} ctx */
      async (ctx) => {
        await nextTurn();
        log.push(`${phase} ${ctx.instance.plugin}/${ctx.instance.id}`);
      },
    ]),
  );
  return {
    /** @param {string} name @param {Record<string, unknown>} [fields] */
    one: (name, fields) => plugin(name, { ...hooks, ...fields }),
    /** @param {string} name @param {Record<string, unknown>} [fields] */
    many: (name, fields) => many(name, { ...hooks, ...fields }),
  };
};

/** @param {ReturnType<typeof host>} built */
const runAll = async (built) => {
  for (const phase of PHASES) await built.runPhase(phase);
};

describe('triggers', () => {
  it("'key' needs the site key, which is the name for an external plugin", () => {
    const external = plugin('bookshelf', { trigger: 'key' });
    assert.deepEqual(ids([external]), []);
    assert.deepEqual(ids([external], { bookshelf: {} }), ['bookshelf/bookshelf']);
    assert.deepEqual(ids([plugin('constructor', { trigger: 'key' })]), []);
  });

  it("'always' runs without a key, and a built-in without keys does not read one", () => {
    const built = host([plugin('home')], { home: 'not a key of the plugin' });
    assert.deepEqual(built.instances, [{ plugin: 'home', id: 'home', options: undefined }]);
  });

  it('a function gets the site and decides', () => {
    const cv = plugin('cv', { trigger: /** @param {any} site */ (site) => site.hasCv === true });
    assert.deepEqual(ids([cv], { hasCv: true }), ['cv/cv']);
    assert.deepEqual(ids([cv], {}), []);
  });

  it('a function that does not return a boolean fails', () => {
    for (const trigger of [async () => false, () => 'yes', () => undefined]) {
      fails(() => host([plugin('cv', { trigger })]), 'plugin "cv": "trigger" must return true or false');
    }
  });
});

describe('instances', () => {
  it('are new objects in each host, also from one configured list', () => {
    const configured = [{ plugin: 'shelf', id: 'a', options: { dir: 'a' } }];
    const made = () => createHost([many('shelf')], {}, { path: 'sites[0]', instances: configured }).instances[0];
    const [first, second] = [made(), made()];
    assert.deepEqual(first, configured[0]);
    assert.ok(first !== second && first !== configured[0] && Object.isFrozen(first));
  });

  it('of one plugin have the plugin name and the value of the key as options', () => {
    const built = host([plugin('bookshelf', { keys: ['shelf'], trigger: 'key' })], { shelf: { file: 'books.yaml' } });
    assert.deepEqual(built.instances, [{ plugin: 'bookshelf', id: 'bookshelf', options: { file: 'books.yaml' } }]);
  });

  it('of a many plugin are its entries, in config order', () => {
    const built = host([many('blogs')], { blogs: [{ id: 'zeta' }, { id: 'alpha' }, { id: 'Mid.1_a-b' }] });
    assert.deepEqual(built.instances, [
      { plugin: 'blogs', id: 'zeta', options: { id: 'zeta' } },
      { plugin: 'blogs', id: 'alpha', options: { id: 'alpha' } },
      { plugin: 'blogs', id: 'Mid.1_a-b', options: { id: 'Mid.1_a-b' } },
    ]);
  });

  it('of a short form is one, named after the plugin', () => {
    const projects = many('projects', { shortForm: true });
    assert.deepEqual(host([projects], { projects: { dir: 'p' } }).instances, [
      { plugin: 'projects', id: 'projects', options: { dir: 'p' } },
    ]);
    assert.deepEqual(ids([projects], { projects: [{ id: 'made' }, { id: 'games' }] }), ['projects/made', 'projects/games']);
  });

  it('are none for an empty list', () => {
    assert.deepEqual(ids([many('collections')], { collections: [] }), []);
  });

  // `blogs:` with no value parses to null, which `src/config.js` reads as absent.
  it('are none for a key with no value', () => {
    for (const listed of [many('blogs'), many('projects', { shortForm: true })]) {
      assert.deepEqual(ids([listed], { [listed.name]: null }), []);
    }
    assert.deepEqual(ids([plugin('shelf', { trigger: 'key' })], { shelf: null }), []);
  });

  it('of a plugin that always runs have no options for a key with no value', () => {
    const built = host([plugin('shelf', { keys: ['shelf'] })], { shelf: null });
    assert.deepEqual(built.instances, [{ plugin: 'shelf', id: 'shelf', options: undefined }]);
  });

  it('fail when the value of the key has the wrong form', () => {
    for (const value of ['text', ['a'], 3]) {
      fails(() => host([plugin('shelf', { trigger: 'key' })], { shelf: value }), 'sites[0].shelf: must be a mapping');
    }
    for (const value of [{ id: 'a' }, 'text']) {
      fails(() => host([many('blogs')], { blogs: value }), 'sites[0].blogs: must be a list');
    }
    fails(() => host([many('projects', { shortForm: true })], { projects: 'text' }), 'sites[0].projects: must be a mapping or a list');
    fails(() => host([many('blogs')], { blogs: [{ id: 'a' }, 'b'] }), 'sites[0].blogs[1]: must be a mapping');
  });

  it('fail on a missing, bad or repeated id', () => {
    /** @param {unknown[]} entries @param {string} message */
    const bad = (entries, message) => fails(() => host([many('collections')], { collections: entries }), message);
    bad([{}], 'sites[0].collections[0].id: is required');
    bad([{ id: null }], 'sites[0].collections[0].id: is required');
    bad([{ id: 7 }], 'sites[0].collections[0].id: must be a non-empty string');
    bad([{ id: ' ' }], 'sites[0].collections[0].id: must be a non-empty string');
    bad([{ id: 'a/b' }], 'sites[0].collections[0].id: must be made of letters, digits, ".", "_" and "-"');
    bad([{ id: '..' }], 'sites[0].collections[0].id: must be made of letters, digits, ".", "_" and "-"');
    bad([{ id: 'a' }, { id: 'a' }], 'sites[0].collections[1].id: duplicates sites[0].collections[0].id');
  });

  it('may share an id between plugins', () => {
    assert.deepEqual(ids([many('blogs'), many('collections')], { blogs: [{ id: 'a' }], collections: [{ id: 'a' }] }), [
      'blogs/a',
      'collections/a',
    ]);
  });

  it('cannot come from a plugin that owns several keys', () => {
    fails(
      () => host([plugin('shelf', { keys: ['books', 'films'] })], { films: {} }),
      'plugin "shelf": "keys" may hold one key only, the key of its instances',
    );
  });

  it('cannot come from two plugins of one name or one key', () => {
    fails(() => host([plugin('a'), plugin('a')]), 'two plugins are named "a"');
    fails(
      () => host([many('blogs'), plugin('a', { keys: ['blogs'] })]),
      'the plugins "blogs" and "a" both own the site key "blogs"',
    );
  });
});

describe('order', () => {
  it('is blogs, collections, catalogs, projects, cv, home, then externals in the order given', () => {
    const names = ['zoo', 'home', 'cv', 'apple', 'projects', 'catalogs', 'collections', 'blogs'];
    assert.deepEqual(
      ids(names.map((name) => plugin(name))),
      ['blogs', 'collections', 'catalogs', 'projects', 'cv', 'home', 'zoo', 'apple'].map((name) => `${name}/${name}`),
    );
  });

  it('puts providers first and keeps the instances of a plugin adjacent', () => {
    const plugins = [
      many('blogs', services(['posts'], ['books'])),
      plugin('home', services([], ['posts'])),
      plugin('shelf', services(['books'])),
    ];
    assert.deepEqual(ids(plugins, { blogs: [{ id: 'one' }, { id: 'two' }] }), ['shelf/shelf', 'blogs/one', 'blogs/two', 'home/home']);
  });

  it('runs every provider of a service first, and ignores a service without provider', () => {
    const plugins = [plugin('home', services([], ['books', 'films'])), plugin('a', services(['books'])), plugin('b', services(['books']))];
    assert.deepEqual(ids(plugins), ['a/a', 'b/b', 'home/home']);
  });

  it('allows a plugin to use its own service', () => {
    assert.deepEqual(ids([plugin('a', services(['books'], ['books']))]), ['a/a']);
  });

  it('ignores the relations of a plugin that does not run', () => {
    const plugins = [plugin('a', { ...services(['x'], ['y']), trigger: 'key' }), plugin('b', services(['y'], ['x']))];
    assert.deepEqual(ids(plugins), ['b/b']);
  });

  it('fails on a cycle and names only the plugins in it', () => {
    const plugins = [
      plugin('home', services([], ['x'])),
      plugin('a', services(['x'], ['z'])),
      plugin('b', services(['y'], ['x'])),
      plugin('c', services(['z'], ['y'])),
    ];
    fails(() => host(plugins), 'plugins in a cycle, so none of them can run first: a -> b -> c -> a');
  });
});

describe('extendedBy', () => {
  /**
   * The order of discover and of prepare.
   *
   * @param {(make: ReturnType<typeof logging>) => Plugin[]} plugins
   */
  const orders = async (plugins) => {
    /** @type {string[]} */
    const log = [];
    await runAll(host(plugins(logging(log))));
    /** @param {string} phase */
    const of = (phase) => log.filter((line) => line.startsWith(`${phase} `)).map((line) => line.slice(line.indexOf('/') + 1));
    for (const phase of ['pages', 'finish']) assert.deepEqual(of(phase), of('prepare'));
    return { discover: of('discover'), prepare: of('prepare') };
  };

  it('runs the discover of the named plugins first, and no other phase', async () => {
    const result = await orders((make) => [
      make.one('blogs', { ...services(['posts']), extendedBy: ['projects', 'absent'] }),
      make.one('projects', services([], ['posts'])),
      make.one('home', services([], ['posts'])),
    ]);
    assert.deepEqual(result, { discover: ['projects', 'blogs', 'home'], prepare: ['blogs', 'projects', 'home'] });
  });

  it('runs a named plugin first also when it uses no service', async () => {
    const result = await orders((make) => [make.one('blogs', { extendedBy: ['tail'] }), make.one('tail')]);
    assert.deepEqual(result, { discover: ['tail', 'blogs'], prepare: ['blogs', 'tail'] });
  });

  it("'*' is every plugin that uses its service, and no other", async () => {
    const result = await orders((make) => [
      make.one('blogs', { ...services(['posts']), extendedBy: '*' }),
      make.one('cv'),
      make.one('projects', services(['projects'], ['posts'])),
      make.one('home', services([], ['posts', 'projects'])),
      make.one('other'),
    ]);
    assert.deepEqual(result, {
      discover: ['projects', 'cv', 'home', 'blogs', 'other'],
      prepare: ['blogs', 'projects', 'cv', 'home', 'other'],
    });
  });

  it('fails when two providers extend each other', () => {
    for (const extension of [{}, services(['x'])]) {
      fails(
        () => host([plugin('a', { ...extension, extendedBy: ['b'] }), plugin('b', { extendedBy: ['a'] })]),
        'plugins in a cycle in "discover" (see "extendedBy"), so none of them can run first: a -> b -> a',
      );
    }
  });

  it('fails when the discover order has a cycle', () => {
    const plugins = [
      plugin('a', { ...services(['x']), extendedBy: ['c'] }),
      plugin('b', services(['y'], ['x'])),
      plugin('c', services([], ['y'])),
    ];
    fails(() => host(plugins), 'plugins in a cycle in "discover" (see "extendedBy"), so none of them can run first: a -> b -> c -> a');
    fails(
      () => host([plugin('a', { extendedBy: ['a'] })]),
      'plugins in a cycle in "discover" (see "extendedBy"), so none of them can run first: a -> a',
    );
  });
});

describe('phases', () => {
  it('each finishes for every instance before the next starts', async () => {
    /** @type {string[]} */
    const log = [];
    const make = logging(log);
    const built = host([make.one('home'), make.many('blogs')], { blogs: [{ id: 'one' }, { id: 'two' }] });
    await runAll(built);
    assert.deepEqual(
      log,
      ['discover', 'prepare', 'pages', 'finish'].flatMap((phase) => ['blogs/one', 'blogs/two', 'home/home'].map((id) => `${phase} ${id}`)),
    );
  });

  it('give each hook its instance and the instances of its plugin', async () => {
    /** @type {any[]} */
    const seen = [];
    const built = host([many('blogs', { prepare: /** @param {any} ctx */ (ctx) => seen.push(ctx) }), plugin('home')], {
      blogs: [{ id: 'one' }, { id: 'two' }],
    });
    await runAll(built);
    assert.deepEqual(
      seen.map((ctx) => [ctx.instance.id, ctx.instances.map((/** @type {any} */ instance) => instance.id)]),
      [['one', ['one', 'two']], ['two', ['one', 'two']]],
    );
    assert.equal(seen[0].instance, built.instances[0]);
    assert.ok(Object.isFrozen(seen[0]) && Object.isFrozen(seen[0].instance) && Object.isFrozen(seen[0].instances));
  });

  it('run in order, once, and not at the same time', async () => {
    const built = host([plugin('a', { discover: () => nextTurn() })]);
    /** @param {string} phase @param {string} message */
    const rejects = (phase, message) => assert.rejects(built.runPhase(/** @type {any} */ (phase)), new PluginError(message));
    await rejects('prepare', 'the phase "prepare" cannot run now; the next phase is "discover"');
    await rejects('config', 'the phase "config" cannot run now; the next phase is "discover"');
    const running = built.runPhase('discover');
    await rejects('discover', 'the phase "discover" cannot run now; the phase "discover" has not finished');
    await running;
    await rejects('discover', 'the phase "discover" cannot run now; the next phase is "prepare"');
    for (const phase of PHASES.slice(1)) await built.runPhase(phase);
    await rejects('finish', 'the phase "finish" cannot run now; every phase has run');
  });

  it('can be run in parts, and end when every hook has run', async () => {
    /** @type {string[]} */
    const log = [];
    const make = logging(log);
    const built = host([make.one('a'), make.one('b')]);
    const open = built.beginPhase('discover');
    await open.run(['b']);
    assert.deepEqual(log, ['discover b/b']);
    assert.throws(() => open.end(), new PluginError('createHost: the phase "discover" ends before every hook has run'));
    await assert.rejects(built.runPhase('prepare'), new PluginError('the phase "prepare" cannot run now; the phase "discover" has not finished'));
    await open.run();
    open.end();
    assert.deepEqual(log, ['discover b/b', 'discover a/a']);
    await built.runPhase('prepare');
  });

  it('stop at a hook that fails', async () => {
    /** @type {string[]} */
    const log = [];
    const failure = new Error('broken');
    const built = host([plugin('a', { discover: async () => Promise.reject(failure) }), plugin('b', { discover: () => log.push('b') })]);
    await assert.rejects(built.runPhase('discover'), failure);
    assert.deepEqual(log, []);
    await assert.rejects(built.runPhase('prepare'), new PluginError('the phase "prepare" cannot run now; the phase "discover" has not finished'));
  });
});
