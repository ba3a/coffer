import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';

import { Report, ReportError } from '../../src/report.js';
import { PluginError, definePlugin } from '../../src/plugins/api.js';
import { PHASES, createHost } from '../../src/plugins/host.js';

/** @typedef {import('../../src/plugins/api.js').Plugin} Plugin */
/** @typedef {import('../../src/plugins/context.js').ContextSources} ContextSources */

/** @param {string} name @param {Record<string, unknown>} [fields] */
const plugin = (name, fields = {}) =>
  definePlugin(/** @type {any} */ ({ name, apiVersion: 1, instances: 'one', trigger: 'always', ...fields }));

/** @param {string} name @param {Record<string, unknown>} [fields] */
const many = (name, fields = {}) => plugin(name, { instances: 'many', keys: [name], trigger: 'key', ...fields });

/** @param {Plugin[]} plugins @param {ContextSources} [context] @param {Record<string, unknown>} [site] */
const host = (plugins, context, site = {}) => createHost(plugins, site, { path: 'sites[0]', context });

/** @param {ReturnType<typeof host>} built */
const runAll = async (built) => {
  for (const phase of PHASES) await built.runPhase(phase);
};

/** @param {string} message */
const pluginError = (message) => (/** @type {unknown} */ error) => {
  assert.ok(error instanceof PluginError);
  assert.equal(error.message, message);
  return true;
};

/** @param {() => unknown} run @param {string} message */
const fails = (run, message) => assert.throws(run, pluginError(message));

/** A provider of `posts`, one service per instance. */
const blogs = (/** @type {Record<string, unknown>} */ fields = {}) =>
  many('blogs', {
    provides: ['posts'],
    prepare: /** @param {any} ctx */ (ctx) => ctx.services.provide('posts', { id: ctx.instance.id }),
    ...fields,
  });

const twoBlogs = { blogs: [{ id: 'journal' }, { id: 'notes' }] };

/** @param {boolean} optional @param {Record<string, unknown>} fields */
const user = (optional, fields) => plugin('home', { uses: [{ name: 'posts', optional }], ...fields });

describe('services', () => {
  it('all gives the service of every instance in order, get the one of an instance', async () => {
    /** @type {any} */
    const seen = {};
    const home = user(false, {
      prepare: /** @param {any} ctx */ (ctx) => {
        seen.all = ctx.services.all('posts');
        seen.notes = ctx.services.get('posts', 'notes');
        seen.none = ctx.services.get('posts', 'absent');
      },
    });
    await runAll(host([home, blogs()], {}, twoBlogs));
    assert.deepEqual(seen.all, [{ id: 'journal' }, { id: 'notes' }]);
    assert.equal(seen.notes, seen.all[1]);
    assert.equal(seen.none, undefined);
    assert.ok(Object.isFrozen(seen.all));
  });

  it('are frozen after prepare, not before', async () => {
    /** @type {boolean[]} */
    const frozen = [];
    const look = /** @param {any} ctx */ (ctx) => frozen.push(Object.isFrozen(ctx.services.get('posts', 'journal')));
    await runAll(host([blogs(), user(true, { prepare: look, pages: look })], {}, twoBlogs));
    assert.deepEqual(frozen, [false, true]);
  });

  it('cannot be provided once frozen', async () => {
    /** @type {any} */
    let kept;
    const built = host([plugin('a', { provides: ['x'], prepare: /** @param {any} ctx */ (ctx) => (kept = ctx) })]);
    await built.runPhase('discover');
    await built.runPhase('prepare');
    fails(() => kept.services.provide('x', {}), 'plugin "a" provides the service "x" after the services were frozen');
  });

  it('a missing optional one is no error', async () => {
    /** @type {unknown[]} */
    const seen = [];
    const home = user(true, {
      prepare: /** @param {any} ctx */ (ctx) => seen.push(ctx.services.all('posts'), ctx.services.get('posts', 'journal')),
    });
    await runAll(host([home]));
    assert.deepEqual(seen, [[], undefined]);
  });

  const message = 'plugin "home" uses the service "posts", which no enabled plugin provides';

  it('a missing required one fails before any hook', () => {
    fails(() => host([user(false, {})]), message);
    // A provider that the site does not enable, or that has no instance.
    fails(() => host([user(false, {}), blogs()]), message);
    fails(() => host([user(false, {}), blogs()], {}, { blogs: [] }), message);
  });

  it('a required one that the provider does not give fails before the hook of the user', async () => {
    /** @type {string[]} */
    const log = [];
    const built = host([blogs({ prepare: () => {} }), user(false, { prepare: () => log.push('home') })], {}, twoBlogs);
    await built.runPhase('discover');
    await assert.rejects(built.runPhase('prepare'), pluginError(message));
    assert.deepEqual(log, []);
  });

  it('a required one that a plugin should give itself fails after prepare', async () => {
    const built = host([plugin('home', { provides: ['posts'], uses: [{ name: 'posts' }] })]);
    await built.runPhase('discover');
    await assert.rejects(built.runPhase('prepare'), pluginError(message));
  });

  it('fail on a wrong provide, all, get', async () => {
    /** @type {[Record<string, unknown>, (ctx: any) => void, string][]} */
    const cases = [
      [{}, (ctx) => ctx.services.provide('posts', {}), 'provides the service "posts", which is not in its "provides"'],
      [{ provides: ['posts'] }, (ctx) => ctx.services.provide('posts', () => {}), 'provides the service "posts", which is not a plain object'],
      [{ provides: ['posts'] }, (ctx) => ctx.services.provide('posts', new Map()), 'provides the service "posts", which is not a plain object'],
      [
        { provides: ['posts'] },
        (ctx) => {
          ctx.services.provide('posts', {});
          ctx.services.provide('posts', {});
        },
        'provides the service "posts" twice for the instance "a"',
      ],
      [{}, (ctx) => ctx.services.all('posts'), 'reads the service "posts", which is not in its "uses"'],
      [{}, (ctx) => ctx.services.get('posts', 'a'), 'reads the service "posts", which is not in its "uses"'],
      [{ provides: ['posts'] }, (ctx) => ctx.services.get('posts'), 'asks for the service "posts" without the id of an instance'],
    ];
    for (const [fields, prepare, problem] of cases) {
      const built = host([plugin('a', { ...fields, prepare })]);
      await built.runPhase('discover');
      await assert.rejects(built.runPhase('prepare'), pluginError(`plugin "a" ${problem}`));
    }
  });

  it('get fails when two plugins give a service under one id', async () => {
    const provide = /** @param {any} ctx */ (ctx) => ctx.services.provide('posts', {});
    const built = host(
      [
        many('blogs', { provides: ['posts'], prepare: provide }),
        many('notes', { provides: ['posts'], prepare: provide }),
        user(true, { prepare: /** @param {any} ctx */ (ctx) => ctx.services.get('posts', 'a') }),
      ],
      {},
      { blogs: [{ id: 'a' }], notes: [{ id: 'a' }] },
    );
    await built.runPhase('discover');
    await assert.rejects(
      built.runPhase('prepare'),
      pluginError('plugin "home" asks for the service "posts" of "a", which several plugins provide; read them with ctx.services.all'),
    );
  });
});

describe('extension points', () => {
  /** A provider whose extension point collects what is added, per instance. */
  const provider = (/** @type {Record<string, unknown>} */ fields = {}) => {
    /** @type {Map<string, string[]>} */
    const added = new Map();
    /** @type {string[]} */
    const read = [];
    const definition = blogs({
      extendedBy: '*',
      extensions: {
        posts: /** @param {any} ctx */ (ctx) => {
          const list = /** @type {string[]} */ ([]);
          added.set(ctx.instance.id, list);
          return { frontMatter: { add: /** @param {string} key */ (key) => list.push(key) } };
        },
      },
      discover: /** @param {any} ctx */ (ctx) => read.push(`${ctx.instance.id}: ${added.get(ctx.instance.id)?.join()}`),
      ...fields,
    });
    return { definition, read };
  };

  it('are one per instance of the provider, filled before it reads them', async () => {
    const { definition, read } = provider();
    const projects = plugin('projects', {
      uses: [{ name: 'posts', optional: true }],
      discover: /** @param {any} ctx */ (ctx) => {
        for (const [index, posts] of ctx.services.extend('posts').entries()) posts.frontMatter.add(`projects${index}`);
      },
    });
    await runAll(host([definition, projects], {}, twoBlogs));
    assert.deepEqual(read, ['journal: projects0', 'notes: projects1']);
  });

  it('are none without a provider', async () => {
    /** @type {unknown[]} */
    const seen = [];
    await runAll(host([user(true, { discover: /** @param {any} ctx */ (ctx) => seen.push(ctx.services.extend('posts')) })]));
    assert.deepEqual(seen, [[]]);
  });

  it('are reached only in discover, also when kept', async () => {
    for (const [phase, keep] of /** @type {const} */ ([
      ['prepare', false],
      ['prepare', true],
      ['pages', false],
    ])) {
      /** @type {any} */
      let kept;
      const home = user(true, {
        discover: /** @param {any} ctx */ (ctx) => {
          kept = ctx.services.extend('posts')[0].frontMatter;
        },
        [phase]: /** @param {any} ctx */ (ctx) => (keep ? kept.add('late') : ctx.services.extend('posts')),
      });
      const called = 'services.extend' + (keep ? '.frontMatter.add' : '');
      await assert.rejects(
        runAll(host([provider().definition, home], {}, twoBlogs)),
        pluginError(`plugin "home": ctx.${called} is not available in the phase "${phase}"`),
      );
    }
  });

  it('fail when added after the provider has read them', async () => {
    /** @type {any} */
    let kept;
    const home = user(true, {
      discover: /** @param {any} ctx */ (ctx) => {
        kept = ctx.services.extend('posts')[0];
      },
    });
    const late = provider({ discover: () => kept.frontMatter.add('late') });
    await assert.rejects(
      host([late.definition, home], {}, twoBlogs).runPhase('discover'),
      pluginError('plugin "home" extends the service "posts" after the plugin "blogs" has read its extensions'),
    );
  });

  it('fail on a use that the provider cannot read', async () => {
    const extend = /** @param {any} ctx */ (ctx) => ctx.services.extend('posts');
    /** @type {[Plugin, Plugin, string][]} */
    const cases = [
      [provider().definition, plugin('home', { discover: extend }), 'extends the service "posts", which is not in its "uses"'],
      [
        blogs({ extendedBy: '*' }),
        user(true, { discover: extend }),
        'extends the service "posts", for which the plugin "blogs" has no extension point',
      ],
      [
        provider({ extendedBy: ['projects'] }).definition,
        user(true, { discover: extend }),
        'extends the service "posts" of the plugin "blogs", which does not name it in "extendedBy"',
      ],
    ];
    for (const [first, second, problem] of cases) {
      await assert.rejects(host([first, second], {}, twoBlogs).runPhase('discover'), pluginError(`plugin "home" ${problem}`));
    }
  });

  it('must be a plain object', async () => {
    const built = host([blogs({ extensions: { posts: async () => ({}) } })], {}, twoBlogs);
    await assert.rejects(built.runPhase('discover'), pluginError('plugin "blogs": the extension point of "posts" must be a plain object'));
  });

  it('of an async factory that rejects fail once, with no unhandled rejection', async () => {
    const reject = async () => {
      throw new Error('late');
    };
    const built = host([blogs({ extensions: { posts: reject } })], {}, twoBlogs);
    await assert.rejects(built.runPhase('discover'), pluginError('plugin "blogs": the extension point of "posts" must be a plain object'));
    fails(() => host([plugin('a', { trigger: reject })]), 'plugin "a": "trigger" must return true or false');
    // An unhandled rejection is raised after the microtasks, and fails this test.
    await new Promise((done) => setImmediate(done));
  });
});

describe('the context', () => {
  const now = new Date('2026-01-02T03:04:05Z');

  /** @param {Partial<ContextSources>} [extra] @returns {ContextSources} */
  const sources = (extra) => ({
    settings: { id: 'workshop', urls: { tags: 'tags' }, list: [{ a: 1 }] },
    paths: { configDir: resolve('site'), contentDir: resolve('site/content'), outDir: resolve('site/dist'), cacheDir: resolve('site/.cache') },
    mode: { drafts: true, now, dev: false, edit: false },
    report: new Report(),
    t: (key, values) => `${key} ${JSON.stringify(values)}`,
    watch: () => {},
    ...extra,
  });

  /** Runs `use` in one phase, for a plugin `a`. */
  const inPhase = async (
    /** @type {string} */ phase,
    /** @type {(ctx: any) => unknown} */ use,
    /** @type {ContextSources} */ context,
  ) => {
    const built = host([plugin('a', { [phase]: use })], context);
    for (const next of PHASES) {
      await built.runPhase(next);
      if (next === phase) return;
    }
  };

  /** Every guarded member, how to use it and the phases that allow it. */
  const members = /** @type {[string, (ctx: any) => unknown, string[]][]} */ ([
    ['media.forText', (ctx) => ctx.media.forText('body'), ['prepare', 'pages']],
    ['images.publish', (ctx) => ctx.images.publish(), ['prepare', 'pages']],
    ['templates.render', (ctx) => ctx.templates.render(), ['pages']],
    ['t', (ctx) => ctx.t('nav.cv'), ['prepare', 'pages']],
    ['urls.claim', (ctx) => ctx.urls.claim(), ['discover', 'prepare', 'pages', 'finish']],
    ['links.target', (ctx) => ctx.links.target(), ['discover', 'prepare']],
    ['services.provide', (ctx) => ctx.services.provide('x', {}), ['prepare']],
    ['services.all', (ctx) => ctx.services.all('x'), ['prepare', 'pages', 'finish']],
    ['services.get', (ctx) => ctx.services.get('x', 'a'), ['prepare', 'pages', 'finish']],
    ['services.extend', (ctx) => ctx.services.extend('x'), ['discover']],
    ['output.page', (ctx) => ctx.output.page(), ['pages']],
    ['manifest.set', (ctx) => ctx.manifest.set(), ['pages', 'finish']],
    ['buildInfo.rebuildAt', (ctx) => ctx.buildInfo.rebuildAt(), ['pages', 'finish']],
    ['dev.watch', (ctx) => ctx.dev.watch('x'), ['discover']],
  ]);

  const injected = () => ({
    media: { forText: () => 'ran' },
    images: { publish: () => 'ran' },
    templates: { render: () => 'ran' },
    urls: { claim: () => 'ran' },
    links: { target: () => 'ran' },
    output: { page: () => 'ran' },
    manifest: { set: () => 'ran' },
    buildInfo: { rebuildAt: () => 'ran' },
  });

  it('guards each member outside its phases with the exact message', async () => {
    for (const [member, use, allowed] of members) {
      for (const phase of PHASES) {
        // Only the provider of `x` may provide it; another plugin would be too late to extend itself.
        const provides = member === 'services.provide' ? ['x'] : [];
        const built = host(
          [plugin('a', { provides, uses: [{ name: 'x', optional: true }], surfaces: { body: {} }, [phase]: use })],
          sources({ members: injected }),
        );
        const run = runAll(built);
        if (allowed.includes(phase)) await run;
        else await assert.rejects(run, pluginError(`plugin "a": ctx.${member} is not available in the phase "${phase}"`));
      }
    }
  });

  it('guards a member that a plugin keeps', async () => {
    /** @type {any} */
    let kept;
    const built = host(
      [
        plugin('a', {
          surfaces: { body: {} },
          prepare: /** @param {any} ctx */ (ctx) => {
            kept = ctx.media.forText;
            assert.equal(kept('body'), 'ran');
          },
          finish: () => kept('body'),
        }),
      ],
      sources({ members: injected }),
    );
    await assert.rejects(runAll(built), pluginError('plugin "a": ctx.media.forText is not available in the phase "finish"'));
  });

  it('gives site, instance, paths and mode, read-only', async () => {
    const given = sources();
    /** @type {any[]} */
    const seen = [];
    const built = host([many('blogs', { discover: /** @param {any} ctx */ (ctx) => seen.push(ctx) })], given, {
      blogs: [{ id: 'a' }, { id: 'A' }, { id: 'a.' }],
    });
    await built.runPhase('discover');
    const [ctx] = seen;
    assert.deepEqual(ctx.site, given.settings);
    assert.ok(Object.isFrozen(ctx.site.urls) && Object.isFrozen(ctx.site.list[0]));
    assert.ok(!Object.isFrozen(given.settings));
    assert.deepEqual(ctx.mode, given.mode);
    assert.notEqual(ctx.mode.now, now);
    assert.equal(ctx.paths.contentDir, given.paths?.contentDir);
    const folders = seen.map((other) => other.paths.cacheDir);
    for (const folder of folders) assert.ok(folder.startsWith(join(resolve('site/.cache'), 'plugins', 'blogs~')));
    assert.equal(new Set(folders.map((folder) => folder.toLowerCase().replace(/\.+$/, ''))).size, 3);
    assert.ok(Object.isFrozen(ctx) && Object.isFrozen(ctx.paths) && Object.isFrozen(ctx.services));
  });

  it('gives the instances of two sites different cache folders', async () => {
    /** @param {string} id */
    const foldersOf = async (id) => {
      /** @type {string[]} */
      const folders = [];
      const discover = /** @param {any} ctx */ (ctx) => folders.push(ctx.paths.cacheDir);
      const built = host([many('blogs', { discover }), plugin('home', { discover })], sources({ settings: { id } }), {
        blogs: [{ id: 'journal' }],
      });
      await built.runPhase('discover');
      return folders;
    };
    const first = await foldersOf('workshop');
    const second = await foldersOf('atelier');
    assert.equal(first.length, 2);
    for (const [index, folder] of first.entries()) assert.notEqual(folder, second[index]);
    assert.deepEqual(await foldersOf('workshop'), first);
  });

  it('passes t and watch on, a relative path from the folder of the configuration', async () => {
    /** @type {string[]} */
    const watched = [];
    /** @type {string[]} */
    const texts = [];
    const built = host(
      [
        plugin('a', {
          discover: /** @param {any} ctx */ (ctx) => ctx.dev.watch('content/a'),
          prepare: /** @param {any} ctx */ (ctx) => texts.push(ctx.t('nav.cv', { count: 2 })),
        }),
      ],
      sources({ watch: (path) => watched.push(path) }),
    );
    await runAll(built);
    assert.deepEqual(watched, [resolve('site', 'content/a')]);
    assert.deepEqual(texts, ['nav.cv {"count":2}']);
  });

  it('reports findings with the site, and an error fails the build after the phase', async () => {
    const report = new Report();
    /** @type {string[]} */
    const log = [];
    const built = host(
      [
        many('blogs', {
          prepare: /** @param {any} ctx */ (ctx) => {
            ctx.report.warning(undefined, 'odd');
            ctx.report.error('content/a.md', `broken ${ctx.instance.id}`);
            log.push(ctx.instance.id);
          },
        }),
      ],
      sources({ report }),
      { blogs: [{ id: 'a' }, { id: 'b' }] },
    );
    await built.runPhase('discover');
    await assert.rejects(built.runPhase('prepare'), ReportError);
    assert.deepEqual(log, ['a', 'b']);
    assert.deepEqual(report.errors.map((issue) => issue.message), ['broken a', 'broken b']);
    assert.deepEqual(report.errors[0], { site: 'workshop', file: 'content/a.md', message: 'broken a' });
    assert.deepEqual(report.warnings[0], { site: 'workshop', message: 'odd' });
    await assert.rejects(built.runPhase('pages'), PluginError);
  });

  it('a reported error comes before the service that it leaves missing', async () => {
    const provider = blogs({ prepare: /** @param {any} ctx */ (ctx) => ctx.report.error(undefined, 'no posts') });
    const built = host([provider, user(false, {})], sources(), twoBlogs);
    await built.runPhase('discover');
    await assert.rejects(built.runPhase('prepare'), ReportError);
  });

  it('an error that was in the report before does not fail a phase', async () => {
    const report = new Report().addError('earlier');
    await runAll(host([plugin('a')], sources({ report })));
  });

  it('fails on a finding or a path that is not one', async () => {
    /** @type {[(ctx: any) => unknown, string][]} */
    const cases = [
      [(ctx) => ctx.report.error('a.md', ''), 'reports a finding without a message'],
      [(ctx) => ctx.report.warning('a.md'), 'reports a finding without a message'],
      [(ctx) => ctx.report.error(3, 'x'), 'reports a finding whose file is not a path; give undefined for none'],
      [(ctx) => ctx.dev.watch(''), 'watches a path that is not a non-empty string'],
      [(ctx) => ctx.dev.watch(), 'watches a path that is not a non-empty string'],
    ];
    for (const [use, problem] of cases) {
      await assert.rejects(inPhase('discover', use, sources()), pluginError(`plugin "a" ${problem}`));
    }
  });

  it('fails on a member that the host was not given', async () => {
    for (const [member, use] of /** @type {[string, (ctx: any) => unknown][]} */ ([
      ['site', (ctx) => ctx.site],
      ['output', (ctx) => ctx.output],
      ['dev.watch', (ctx) => ctx.dev.watch('x')],
    ])) {
      const phase = member === 'output' ? 'pages' : 'discover';
      await assert.rejects(inPhase(phase, use, {}), pluginError(`plugin "a": ctx.${member} is not provided by this host`));
    }
  });

  it('refuses sources and members that it does not know', () => {
    fails(() => host([plugin('a')], /** @type {any} */ ({ setting: {} })), 'createHost: "setting" is not a source of the context');
    fails(() => host([plugin('a')], { members: () => ({ outputs: {} }) }), 'createHost: ctx.outputs is not a member that the caller gives');
    fails(() => host([plugin('a')], { members: () => ({ output: new Map() }) }), 'createHost: ctx.output must be a function or a plain object');
  });
});
