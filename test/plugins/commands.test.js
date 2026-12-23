/**
 * The commands and dev routes of the plugins (specs/plugins.md, section 12), with a test plugin.
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';

import { run, USAGE } from '../../src/cli.js';
import { ConfigError, loadConfig } from '../../src/config.js';
import { startDev } from '../../src/dev.js';
import { definePlugin, ListedError } from '../../src/plugins/api.js';
import { commandHelp } from '../../src/plugins/commands.js';
import { watchedByPlugins } from '../../src/plugins/watch.js';

const SITE = `    baseUrl: https://pro.example
    typography: { enabled: false }
    lang: en
    timezone: UTC
    title: Pro
    contentDir: content
`;

/** @type {string} */
let dir;
/** @type {string} */
let config;

/** @param {string} path @param {string} text */
function write(path, text) {
  const file = join(dir, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'coffer-commands-'));
  config = join(dir, 'coffer.yaml');
  write('coffer.yaml', `sites:\n  - id: a\n${SITE}    shelf: { name: first }\n  - id: b\n${SITE}`);
  write('content/.keep', '');
});

after(() => rmSync(dir, { recursive: true, force: true }));

/** @param {Record<string, any>} [more] */
const shelf = (more = {}) =>
  definePlugin({
    name: 'shelf',
    apiVersion: 1,
    instances: 'one',
    ...more,
  });

const importCommand = {
  usage: '<file>\nImport a list of books',
  parse: (/** @type {string[]} */ args) => (args.length === 0 ? { error: 'import needs a file' } : { file: args[0], configPath: config }),
  run: (/** @type {any} */ options, /** @type {any} */ io, /** @type {any} */ ctx) => {
    if (options.file === 'bad') throw new ListedError(['bad: not a list']);
    const found = ctx.instances.map((/** @type {any} */ i) => `${i.site}/${i.id}/${i.options.name}`);
    io.out(`${options.file}: ${found.join(' ')} of ${ctx.sites.map((/** @type {any} */ s) => s.id).join(',')}\n`);
    return options.file === 'three' ? 3 : undefined;
  },
};

/** @param {string[]} argv @param {import('../../src/plugins/api.js').Plugin[]} plugins */
async function cli(argv, plugins) {
  let out = '';
  let err = '';
  const code = await run(argv, { out: (text) => { out += text; }, err: (text) => { err += text; } }, { plugins });
  return { code, out, err };
}

describe('a command of an external plugin', () => {
  const plugins = [shelf({ commands: { import: importCommand } })];

  it('is named after the plugin and gets its instances on each site', async () => {
    assert.deepEqual(await cli(['shelf', 'import', 'one'], plugins), { code: 0, out: 'one: a/shelf/first of a,b\n', err: '' });
    assert.equal((await cli(['shelf', 'import', 'three'], plugins)).code, 3);
  });

  it('reports a usage error and a listed error with exit code 1', async () => {
    assert.deepEqual(await cli(['shelf', 'import'], plugins), { code: 1, out: '', err: 'coffer: import needs a file\n' });
    assert.deepEqual(await cli(['shelf', 'import', 'bad'], plugins), { code: 1, out: '', err: 'bad: not a list\n' });
  });

  it('names its subcommands', async () => {
    assert.equal((await cli(['shelf'], plugins)).err, 'coffer: shelf needs a subcommand (known: import)\n');
    assert.equal((await cli(['shelf', 'x'], plugins)).err, 'coffer: unknown shelf subcommand "x" (known: import)\n');
  });

  it('is listed by help, before "config"', async () => {
    const { out } = await cli(['help'], plugins);
    assert.ok(out.includes('  shelf import <file>\n                  Import a list of books\n  config          Check'), out);
    assert.ok(!USAGE.includes('shelf'));
  });
});

describe('a command name that is taken', () => {
  /** @param {string} name @param {string} key */
  const named = (name, key) => definePlugin({ name, apiVersion: 1, instances: 'one', commands: { [key]: importCommand } });

  for (const [plugins, message] of /** @type {const} */ ([
    [[named('deploy', 'now')], 'plugin "deploy": the command "deploy now" clashes with the command "deploy" of coffer'],
    [[named('docs', 'fetch')], 'plugin "docs": the command "docs fetch" clashes with the command "docs fetch" of the plugin "projects"'],
    [[named('new', 'thing')], 'plugin "new": the command "new thing" clashes with the command "new" of the plugin "blogs"'],
  ])) {
    it(`fails at load: ${message}`, async () => {
      assert.throws(
        () => loadConfig({ configPath: config, plugins }),
        (error) => error instanceof ConfigError && error.errors.some((line) => line.endsWith(message)),
      );
      assert.deepEqual(await cli(['help'], [...plugins]), { code: 1, out: '', err: `${message}\n` });
    });
  }

  it('is refused by definePlugin when it is not words', () => {
    assert.throws(() => named('shelf', 'Import '), /"commands\.Import " is not a command name/);
  });
});

describe('coffer help', () => {
  it('shows the commands of the built-in plugins at their places', () => {
    assert.ok(USAGE.includes(`                  in the browser)
  new <blog> "Title"
                  Create {blogDir}/{slug}/index.md as a draft, with the front
                  matter filled in and a slug made from the title
                  (--date <date>, --tags <a,b/c>, --slug <slug>,
                  --config <path>; <blog> may be written site/blog)
  check           Check`), USAGE);
    assert.ok(USAGE.includes(`                  docs/deploy.md)
  docs fetch      Fetch the documentation sources of the tool projects
                  (git repositories into the cache, folders in place) and
                  print the commit of each; exits 1 if any cannot be fetched
                  (--config <path>, --project <slug> for one project)
  media           Keep`), USAGE);
  });

  it('puts a short name beside its description', () => {
    assert.equal(commandHelp('go', '\nOne\nTwo'), '  go              One\n                  Two\n');
  });
});

describe('the dev routes of a plugin', () => {
  /** @type {import('../../src/dev.js').RunningDev | undefined} */
  let dev;
  afterEach(async () => {
    await dev?.close();
    dev = undefined;
  });

  /** @param {(router: any, ctx: any) => void} routes @param {string[]} [errors] */
  const start = async (routes, errors = []) => {
    dev = await startDev({
      configPath: config,
      port: 0,
      watch: false,
      out: join(dir, 'preview'),
      plugins: [shelf({ dev: { routes } })],
      io: { out: () => {}, err: (text) => errors.push(text) },
    });
    return dev.sites.map((site) => `${site.url}/__coffer/shelf`);
  };

  it('are served below the name of the plugin, on the sites that have it', async () => {
    const errors = /** @type {string[]} */ ([]);
    const [a, b] = await start((router, ctx) => {
      router.get('/status', (/** @type {any} */ _request, /** @type {any} */ response) => {
        response.end(`${ctx.site.id} ${ctx.instances[0].options.name}`);
      });
      router.post('/items/*', (/** @type {any} */ _request, /** @type {any} */ response, /** @type {URL} */ url) => response.end(url.pathname));
      router.get('/fail', () => {
        throw new Error('no books');
      });
    }, errors);
    assert.equal(await (await fetch(`${a}/status`)).text(), 'a first');
    assert.equal((await fetch(`${a}/status`, { method: 'HEAD' })).status, 200);
    const write = { method: 'POST', headers: { 'X-Coffer-Editor': '1', Origin: new URL(a).origin } };
    assert.equal(await (await fetch(`${a}/items/1`, write)).text(), '/__coffer/shelf/items/1');
    assert.equal((await fetch(`${a}/items/1`)).status, 404);
    assert.equal((await fetch(`${a}/status`, { method: 'POST' })).status, 405);
    assert.equal((await fetch(`${b}/status`)).status, 404);
    assert.equal((await fetch(`${a}/fail`)).status, 500);
    assert.deepEqual(errors, ['error: a: /__coffer/shelf/fail: no books\n']);
  });

  it('takes a write only from a page of this server, and answers no other name of this computer', async () => {
    let written = 0;
    const [a] = await start((router) => {
      for (const method of ['get', 'post', 'put', 'delete']) {
        router[method]('/x', (/** @type {any} */ _request, /** @type {any} */ response) => {
          if (method !== 'get') written += 1;
          response.end('ok');
        });
      }
    });
    const { origin, port } = new URL(a);
    /** A request with a `Host` of its own, which `fetch` does not allow. */
    const status = (/** @type {string} */ method, /** @type {Record<string, string>} */ headers) =>
      new Promise((done, failed) => {
        request(`${a}/x`, { method, headers }, (response) => {
          response.resume();
          done(response.statusCode);
        }).on('error', failed).end();
      });
    for (const method of ['POST', 'PUT', 'DELETE']) {
      assert.equal(await status(method, {}), 403);
      assert.equal(await status(method, { Origin: origin }), 403);
      assert.equal(await status(method, { 'X-Coffer-Editor': '1', Origin: 'https://evil.example' }), 403);
      // DNS rebinding: the page and the `Host` are another name for this computer.
      assert.equal(await status(method, { 'X-Coffer-Editor': '1', Host: `evil.example:${port}`, Origin: `http://evil.example:${port}` }), 403);
    }
    assert.equal(written, 0);
    assert.equal(await status('GET', { Host: `evil.example:${port}` }), 403);
    assert.equal(await status('GET', {}), 200);
    assert.equal(await status('PUT', { 'X-Coffer-Editor': '1', Origin: origin }), 200);
    assert.equal(written, 1);
  });

  it('fail the build when a route is added twice', async () => {
    await start((router) => {
      router.get('/x', () => {});
      router.get('/x', () => {});
    });
    assert.equal(dev?.lastError(), 'plugin "shelf": dev.routes: the route "get /x" is added twice');
  });

  it('cannot be those of a plugin named "edit"', () => {
    assert.throws(() => definePlugin({ name: 'edit', apiVersion: 1, instances: 'one', dev: { routes: () => {} } }), /"dev\.routes" needs another plugin name/);
  });
});

describe('the watched paths', () => {
  it('include what a plugin adds, also when another instance fails', async () => {
    const watcher = shelf({ discover: (/** @type {any} */ ctx) => ctx.dev.watch('books') });
    write('broken/bad/index.md', '---\ntitle: [\n---\n');
    write('broken.yaml', `sites:\n  - id: a\n${SITE}    shelf: {}\n    blogs:\n      - { id: one, dir: broken }\n      - { id: two, dir: elsewhere }\n`);
    const loaded = loadConfig({ configPath: join(dir, 'broken.yaml'), plugins: [watcher] });
    const paths = await watchedByPlugins(loaded, loaded.sites[0]);
    for (const folder of ['books', 'broken', 'elsewhere']) assert.ok(paths.includes(resolve(dir, folder)), `${folder}: ${paths}`);
  });

  it('are watched after a first build that failed, also outside the content folder', async () => {
    write('first/bad/index.md', '---\ntitle: [\n---\n');
    write('outside/ok/index.md', '---\ntitle: Ok\ndate: 2026-01-10\n---\n');
    write('failing.yaml', `sites:\n  - id: a\n${SITE}    blogs:\n      - { id: one, dir: first }\n      - { id: two, dir: outside }\n`);
    let out = '';
    const running = await startDev({
      configPath: join(dir, 'failing.yaml'),
      port: 0,
      debounceMs: 20,
      out: join(dir, 'preview-failing'),
      io: { out: (text) => { out += text; }, err: () => {} },
    });
    try {
      assert.equal(running.phase(), 'error');
      // Both folders are outside the content folder: the fix of the first blog is seen there only.
      write('first/bad/index.md', '---\ntitle: Fixed\ndate: 2026-01-10\n---\n');
      for (let i = 0; i < 300 && running.phase() !== 'ready'; i += 1) await new Promise((done) => setTimeout(done, 20));
      assert.equal(running.phase(), 'ready', out);
    } finally {
      await running.close();
    }
  });
});
