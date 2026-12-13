import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';

import { run, USAGE } from '../src/cli.js';
import { loadConfig } from '../src/config.js';
import { cloudflarePages } from '../src/deploy/cloudflare-pages.js';
import { terminalPrompt } from '../src/deploy/prompt.js';
import { STRATEGIES } from '../src/deploy/registry.js';
import { parseSetupArgs } from '../src/deploy/setup.js';

/** @typedef {import('../src/deploy/strategy.js').DeployStrategy} DeployStrategy */

const SITE = `# My site. This comment stays.
sites:
  - id: blog # the only site
    baseUrl: "https://example.org" # the address
    title: Blog
    location: { default: strip, camera: strip }
    blogs:
      - { id: notes, dir: content/notes }
`;

const BLOCK = `    deploy:
      strategy: cloudflare-pages
      project: my-blog
`;

const READY = `${SITE.replace('https://example.org', 'https://blog.example.net')}${BLOCK}`;

const ADDRESS = 'https://blog.example.net';
/** The answers of a first run in a folder with a repository and a remote; the last one is for the workflows. */
const FIRST_RUN = [ADDRESS, true, 'my-blog', '', true, true];
const CREATE = 'gh repo create --private --source . --remote origin';

/** What git and gh answer for a repository with nothing to publish, on a repository whose secrets are stored. */
const PUBLISHED = new Map([
  ['gh secret list --json name', '[{"name":"CLOUDFLARE_API_TOKEN"},{"name":"CLOUDFLARE_ACCOUNT_ID"},{"name":"PAGES_TOKEN"}]'],
  ['git rev-parse --verify --quiet HEAD', '0000000\n'],
]);

/**
 * Stands in for git and gh.
 *
 * @param {{ git?: boolean, gh?: boolean, signedIn?: boolean, branch?: string, repository?: boolean, prefix?: string, remotes?: Record<string, string> }} [state]
 */
function fakeRunner(state = {}) {
  const world = {
    git: true,
    gh: true,
    signedIn: true,
    branch: 'main',
    repository: true,
    prefix: '',
    remotes: /** @type {Record<string, string>} */ ({ origin: 'git@github.com:octo-org/blog.git' }),
    ...state,
  };
  /** @type {string[]} */
  const calls = [];
  /** @param {number} code @param {string} [stdout] @param {string} [stderr] */
  const answer = (code, stdout = '', stderr = '') => ({ code, stdout, stderr });
  /** @type {import('../src/deploy/strategy.js').CommandRunner} */
  const runner = async (command, args) => {
    const line = [command, ...args].join(' ');
    calls.push(line);
    if ((command === 'git' && !world.git) || (command === 'gh' && !world.gh)) {
      return { ...answer(-1), error: `${command} was not found on the PATH` };
    }
    if (line === 'git --version') return answer(0, 'git version 2.50.0\n');
    if (line === 'gh auth status') return world.signedIn ? answer(0) : answer(1, '', 'You are not logged into any GitHub hosts.\n');
    if (line === 'git rev-parse --show-prefix') {
      return world.repository ? answer(0, `${world.prefix}\n`) : answer(128, '', 'fatal: not a git repository\n');
    }
    if (line === 'git remote -v') {
      return answer(0, Object.entries(world.remotes).map(([name, url]) => `${name}\t${url} (fetch)\n${name}\t${url} (push)\n`).join(''));
    }
    if (line.startsWith('git init')) {
      world.repository = true;
      world.remotes = {};
      return answer(0);
    }
    if (line === CREATE) {
      world.remotes.origin = 'https://github.com/octo-org/blog.git';
      return answer(0, 'https://github.com/octo-org/blog\n');
    }
    if (line === 'git symbolic-ref --short -q HEAD') return answer(0, `${world.branch}\n`);
    if (line === `git rev-list --count refs/remotes/origin/${world.branch}..HEAD`) return answer(0, '0\n');
    const published = PUBLISHED.get(line);
    if (published !== undefined) return answer(0, published);
    if (line.startsWith('git status ')) return answer(0);
    throw new Error(`unexpected command: ${line}`);
  };
  /** @returns {string[]} The commands that change something. */
  const changes = () => calls.filter((line) => /^(git init|gh repo)/.test(line));
  return { calls, changes, runner };
}

/**
 * Answers in order: a string for a question, a boolean for a confirmation,
 * undefined for a closed input.
 *
 * @param {(string | boolean | undefined)[]} answers
 */
function script(answers) {
  const left = [...answers];
  /** @type {{ kind: 'ask' | 'confirm' | 'secret', question: string, fallback?: string }[]} */
  const asked = [];
  const next = (/** @type {string} */ question) => {
    assert.ok(left.length > 0, `no scripted answer for: ${question}`);
    return left.shift();
  };
  /** @type {import('../src/deploy/prompt.js').Prompt} */
  const prompt = {
    async ask(question, fallback) {
      asked.push({ kind: 'ask', question, fallback });
      return /** @type {string | undefined} */ (next(question));
    },
    async confirm(question) {
      asked.push({ kind: 'confirm', question });
      return next(question) === true;
    },
    async askSecret(question) {
      asked.push({ kind: 'secret', question });
      return /** @type {string | undefined} */ (next(question));
    },
  };
  return { asked, left, prompt };
}

/** @param {(dir: string) => Promise<void>} body @param {string} [config] */
async function inSite(body, config = SITE) {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-setup-test-'));
  try {
    writeFileSync(join(dir, 'coffer.yaml'), config);
    writeFileSync(join(dir, 'package.json'), '{}\n');
    writeFileSync(join(dir, 'package-lock.json'), '{}\n');
    await body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** @param {string} dir */
const read = (dir) => readFileSync(join(dir, 'coffer.yaml'), 'utf8');

/** @param {string} dir The content and the time of the last change of every file. */
const snapshot = (dir) =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => !/^\.git(?:[\\/]|$)/.test(name) && statSync(join(dir, name)).isFile())
    .sort()
    .map((name) => [name, statSync(join(dir, name)).mtimeMs, readFileSync(join(dir, name), 'utf8')]);

/**
 * @param {string} dir
 * @param {NonNullable<import('../src/cli.js').Services['deploy']>} services
 * @param {string[]} [args]
 * @param {import('../src/cli.js').Services['stdin']} [stdin]
 */
async function setup(dir, services, args = [], stdin = undefined) {
  let out = '';
  let err = '';
  const code = await run(
    ['deploy', 'setup', '--config', join(dir, 'coffer.yaml'), ...args],
    { out: (text) => void (out += text), err: (text) => void (err += text) },
    { deploy: { env: {}, ...services }, stdin },
  );
  return { code, out, err };
}

test('setup writes the address and the block, shows each change and keeps the comments', () =>
  inSite(async (dir) => {
    const { runner, changes } = fakeRunner();
    const { prompt, asked, left } = script(FIRST_RUN);
    const result = await setup(dir, { runner, prompt });
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(left, []);
    assert.equal(read(dir), READY);
    assert.deepEqual(loadConfig({ configPath: join(dir, 'coffer.yaml') }).sites[0]?.deploy, {
      strategy: 'cloudflare-pages',
      project: 'my-blog',
      branch: 'main',
      apiTokenEnv: 'CLOUDFLARE_API_TOKEN',
      accountIdEnv: 'CLOUDFLARE_ACCOUNT_ID',
    });
    assert.match(result.out, /https:\/\/example\.org -> https:\/\/blog\.example\.net/);
    assert.match(result.out, /strategy: cloudflare-pages\n\s+project: my-blog\n/);
    assert.deepEqual(asked.map((entry) => entry.kind), ['ask', 'confirm', 'ask', 'ask', 'confirm', 'confirm']);
    assert.equal(asked[0]?.fallback, undefined, 'the placeholder is no default');
    assert.equal(asked[3]?.fallback, 'main');
    assert.deepEqual(changes(), []);
  }));

test('a setting that is not the default is written', () =>
  inSite(async (dir) => {
    const { prompt } = script([ADDRESS, true, 'my-blog', 'live', true, true]);
    const result = await setup(dir, { runner: fakeRunner({ branch: 'live' }).runner, prompt });
    assert.equal(result.code, 0, result.err);
    assert.match(read(dir), /project: my-blog\n {6}branch: live\n/);
  }));

test('an address that is already there is offered as the default', () =>
  inSite(
    async (dir) => {
      const { prompt, asked } = script(['', 'my-blog', '', true, true]);
      const result = await setup(dir, { runner: fakeRunner().runner, prompt });
      assert.equal(result.code, 0, result.err);
      assert.equal(asked[0]?.fallback, ADDRESS);
      assert.equal(read(dir), READY);
    },
    SITE.replace('https://example.org', ADDRESS),
  ));

test('a second run with everything in place asks nothing and writes no file', () =>
  inSite(async (dir) => {
    const world = fakeRunner();
    assert.equal((await setup(dir, { runner: world.runner, prompt: script(FIRST_RUN).prompt })).code, 0);
    const before = snapshot(dir);
    const { prompt, asked } = script([]);
    const result = await setup(dir, { runner: world.runner, prompt });
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(asked, []);
    assert.deepEqual(snapshot(dir), before);
    assert.deepEqual(world.changes(), []);
  }));

for (const [name, state, message] of /** @type {const} */ ([
  ['missing git', { git: false }, /git is needed.*https:\/\/git-scm\.com/s],
  ['missing gh', { gh: false }, /gh.*is needed.*https:\/\/cli\.github\.com/s],
  ['gh not signed in', { signedIn: false }, /gh auth login/],
  ['a site below the root of a repository', { prefix: 'sites/blog/' }, /root of its repository/],
  ['a remote elsewhere', { remotes: { origin: 'https://git.example.net/blog.git' } }, /not on GitHub/],
])) {
  test(`${name} stops the setup before any question or change`, () =>
    inSite(async (dir) => {
      const world = fakeRunner(state);
      const { prompt, asked } = script([]);
      const result = await setup(dir, { runner: world.runner, prompt });
      assert.equal(result.code, 1);
      assert.match(result.err, message);
      assert.deepEqual(asked, []);
      assert.deepEqual(world.changes(), []);
      assert.equal(read(dir), SITE);
    }));
}

test('without a repository, git init and a private repository are offered', () =>
  inSite(async (dir) => {
    const world = fakeRunner({ repository: false });
    const { prompt, asked, left } = script([ADDRESS, true, 'my-blog', '', true, true, true, true]);
    const result = await setup(dir, { runner: world.runner, prompt });
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(left, []);
    assert.deepEqual(world.changes(), ['git init --initial-branch=main', CREATE]);
    assert.match(asked.at(-2)?.question ?? '', /private/);
    assert.ok(!world.calls.some((line) => line.includes('--public')));
  }));

test('without a remote only the private repository is offered', () =>
  inSite(async (dir) => {
    const world = fakeRunner({ remotes: {} });
    const result = await setup(dir, { runner: world.runner, prompt: script([true, true]).prompt });
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(world.changes(), [CREATE]);
  }, READY));

test('a declined git init changes nothing further', () =>
  inSite(async (dir) => {
    const world = fakeRunner({ repository: false });
    const { prompt, left } = script([false]);
    const result = await setup(dir, { runner: world.runner, prompt });
    assert.equal(result.code, 1);
    assert.deepEqual(left, []);
    assert.deepEqual(world.changes(), []);
    assert.match(result.err, /Nothing further was changed/);
  }, READY));

test('a declined repository leaves it uncreated', () =>
  inSite(async (dir) => {
    const world = fakeRunner({ remotes: {} });
    const result = await setup(dir, { runner: world.runner, prompt: script([false]).prompt });
    assert.equal(result.code, 1);
    assert.deepEqual(world.changes(), []);
  }, READY));

test('a declined address changes nothing', () =>
  inSite(async (dir) => {
    const world = fakeRunner({ repository: false });
    const { prompt, left } = script([ADDRESS, false]);
    const result = await setup(dir, { runner: world.runner, prompt });
    assert.equal(result.code, 1);
    assert.deepEqual(left, []);
    assert.equal(read(dir), SITE);
    assert.deepEqual(world.changes(), []);
  }));

test('a declined block keeps the confirmed address and does nothing after it', () =>
  inSite(async (dir) => {
    const world = fakeRunner({ repository: false });
    const result = await setup(dir, { runner: world.runner, prompt: script([ADDRESS, true, 'my-blog', '', false]).prompt });
    assert.equal(result.code, 1);
    assert.equal(read(dir), SITE.replace('https://example.org', ADDRESS));
    assert.deepEqual(world.changes(), []);
  }));

test('the placeholder address and a bad address are refused and asked again', () =>
  inSite(async (dir) => {
    const { prompt, left } = script(['https://example.org', 'HTTPS://Example.org/', '', 'http://x.example.net', undefined]);
    const refused = await setup(dir, { runner: fakeRunner().runner, prompt });
    assert.equal(refused.code, 1);
    assert.match(refused.err, /https:\/\/example\.org is a placeholder/);
    assert.equal(read(dir), SITE);
    assert.equal(left.length, 2, 'three refusals end the setup');

    const second = script(['https://example.org', ADDRESS, true, 'my-blog', '', true, true]);
    const result = await setup(dir, { runner: fakeRunner().runner, prompt: second.prompt });
    assert.equal(result.code, 0, result.err);
    assert.match(result.err, /https:\/\/example\.org is a placeholder/);
    assert.equal(read(dir), READY);
  }));

test('a setting that the strategy refuses is asked again', () =>
  inSite(async (dir) => {
    const { prompt, left } = script([ADDRESS, true, '', 'My Blog', 'my-blog', '', true, true]);
    const result = await setup(dir, { runner: fakeRunner().runner, prompt });
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(left, []);
    assert.match(result.err, /project is required/);
    assert.equal(read(dir), READY);
  }));

test('a closed input stops the setup', () =>
  inSite(async (dir) => {
    const result = await setup(dir, { runner: fakeRunner().runner, prompt: script([ADDRESS, true, undefined]).prompt });
    assert.equal(result.code, 1);
    assert.ok(!read(dir).includes('deploy:'));
  }));

test('only a bad setting of an existing block is asked, and other keys and comments stay', () =>
  inSite(
    async (dir) => {
      const { prompt, asked } = script(['my-blog', true, true]);
      const result = await setup(dir, { runner: fakeRunner().runner, prompt });
      assert.equal(result.code, 0, result.err);
      assert.equal(asked.length, 3);
      assert.match(read(dir), /project: my-blog # the name\n {6}apiTokenEnv: PAGES_TOKEN # renamed\n/);
    },
    `${SITE.replace('https://example.org', ADDRESS)}    deploy:
      strategy: cloudflare-pages
      project: My Blog # the name
      apiTokenEnv: PAGES_TOKEN # renamed
`,
  ));

test('a problem that no question can repair is reported', () =>
  inSite(
    async (dir) => {
      const result = await setup(dir, { runner: fakeRunner().runner, prompt: script([]).prompt });
      assert.equal(result.code, 1);
      assert.match(result.err, /sites\[0\]\.deploy\.apiToken/);
    },
    `${READY}      apiToken: abc\n`,
  ));

test('another problem of the configuration is reported before any command', () =>
  inSite(
    async (dir) => {
      const world = fakeRunner();
      const result = await setup(dir, { runner: world.runner, prompt: script([]).prompt });
      assert.equal(result.code, 1);
      assert.match(result.err, /sites\[0\]: unknown key "colour"/);
      assert.deepEqual(world.calls, []);
    },
    `${SITE}    colour: red\n`,
  ));

test('CR LF line endings and sequences without indentation stay', () => {
  const config = 'sites:\r\n- id: blog\r\n  baseUrl: https://blog.example.net\r\n  title: Blog\r\n';
  return inSite(async (dir) => {
    const result = await setup(dir, { runner: fakeRunner().runner, prompt: script(['', 'my-blog', '', true, true]).prompt });
    assert.equal(result.code, 0, result.err);
    assert.equal(read(dir), `${config}  deploy:\r\n    strategy: cloudflare-pages\r\n    project: my-blog\r\n`);
  }, config);
});

for (const [name, written, more] of /** @type {const} */ ([
  ['a list', '[a]', ''],
  ['a mapping', '{ a: b }', ''],
  ['an alias', '*t', ''],
])) {
  test(`${name} in place of a setting is replaced`, () => {
    const config = `${SITE.replace('https://example.org', ADDRESS).replace('title: Blog', 'title: &t The Blog')}${more}${BLOCK.replace('my-blog', `${written} # the name`)}`;
    return inSite(async (dir) => {
      const result = await setup(dir, { runner: fakeRunner().runner, prompt: script(['my-blog', true, true]).prompt });
      assert.equal(result.code, 0, result.err);
      assert.equal(read(dir), config.replace(`${written} # the name`, 'my-blog # the name'));
      assert.equal(loadConfig({ configPath: join(dir, 'coffer.yaml') }).sites[0]?.deploy?.project, 'my-blog');
    }, config);
  });
}

test('an alias that gives a good setting stays when another setting is repaired', () => {
  const config = `${SITE.replace('https://example.org', ADDRESS).replace('title: Blog', 'title: &t blog')}    deploy:
      strategy: cloudflare-pages
      project: *t
      branch: [a]
`;
  return inSite(async (dir) => {
    const result = await setup(dir, { runner: fakeRunner({ branch: 'live' }).runner, prompt: script(['live', true, true]).prompt });
    assert.equal(result.code, 0, result.err);
    assert.equal(read(dir), config.replace('branch: [a]', 'branch: live'));
  }, config);
});

for (const [name, empty, expected] of /** @type {const} */ ([
  ['on the line of an empty deploy key', '    deploy: # later\n', '    deploy: # later\n      strategy: cloudflare-pages\n      project: my-blog\n'],
  ['below an empty deploy key', '    # before\n    deploy:\n      # later\n', '    # before\n    deploy:\n      # later\n      strategy: cloudflare-pages\n      project: my-blog\n'],
  ['beside a null deploy value', '    deploy: ~ # later\n', '    deploy: # later\n      strategy: cloudflare-pages\n      project: my-blog\n'],
])) {
  test(`a comment ${name} stays`, () => {
    const start = SITE.replace('https://example.org', ADDRESS);
    return inSite(async (dir) => {
      const result = await setup(dir, { runner: fakeRunner().runner, prompt: script(['', 'my-blog', '', true, true]).prompt });
      assert.equal(result.code, 0, result.err);
      assert.equal(read(dir), `${start}${expected}`);
    }, `${start}${empty}`);
  });
}

for (const [name, config] of /** @type {const} */ ([
  [
    'four spaces and brackets without padding',
    `sites:
    - id: blog
      baseUrl: https://example.org
      title: Blog
      location: {default: strip, camera: strip}
      links: [{label: a, url: /a}]
      blogs:
          - {id: notes, dir: content/notes}
`,
  ],
  [
    'two spaces, lists in the column of their key and padded brackets',
    `sites:
- id: blog
  baseUrl: https://example.org
  title: Blog
  location: { default: strip, camera: strip }
  blogs:
  - { id: notes, dir: content/notes }
`,
  ],
  ['a byte order mark and three spaces', '\uFEFFsites:\n   - id: blog\n     baseUrl: https://example.org\n     title: Blog\n     location:\n        default: strip\n'],
])) {
  test(`the style of the file stays: ${name}`, () =>
    inSite(async (dir) => {
      const result = await setup(dir, { runner: fakeRunner().runner, prompt: script(FIRST_RUN).prompt });
      assert.equal(result.code, 0, result.err);
      const changed = config.replace('https://example.org', ADDRESS);
      const text = read(dir);
      assert.ok(text.startsWith(changed), text);
      assert.match(text.slice(changed.length), /^( +)deploy:\n\1( {2}| {3}| {4})strategy: cloudflare-pages\n\1\2project: my-blog\n$/);
    }, config));
}

/** @param {Partial<DeployStrategy>} [more] */
function madeUp(more = {}) {
  return /** @type {DeployStrategy} */ ({
    name: 'made-up',
    settings: [{ key: 'bucket', question: 'Name of the bucket' }],
    validate: (settings) => ({
      problems: typeof settings.bucket === 'string' ? [] : [{ key: 'bucket', message: 'is required' }],
      value: { ...settings },
    }),
    requirements: () => [],
    prepare: async () => {},
    deploy: async () => 'https://made.example.net',
    ...more,
  });
}

test('setup of the strategy runs last, with the settings, the environment and the runner', () =>
  inSite(async (dir) => {
    /** @type {import('../src/deploy/strategy.js').DeployContext[]} */
    const seen = [];
    const strategy = madeUp({
      setup: async (context) => {
        assert.match(read(dir), /bucket: pail/);
        seen.push(context);
      },
    });
    const { runner } = fakeRunner();
    const env = { A: 'b' };
    const result = await setup(dir, { registry: { 'made-up': strategy }, runner, env, prompt: script([ADDRESS, true, 'pail', true]).prompt });
    assert.equal(result.code, 0, result.err);
    assert.equal(seen.length, 1);
    assert.deepEqual(seen[0]?.settings, { strategy: 'made-up', bucket: 'pail' });
    assert.equal(seen[0]?.env, env);
    assert.equal(seen[0]?.runner, runner);
    assert.equal(/** @type {import('../src/deploy/strategy.js').SetupContext} */ (seen[0]).dir, dir);
  }));

test('a failing setup of the strategy exits 1', () =>
  inSite(async (dir) => {
    const strategy = madeUp({
      setup: async () => {
        throw new Error('the bucket cannot be made');
      },
    });
    const result = await setup(dir, { registry: { 'made-up': strategy }, runner: fakeRunner().runner, prompt: script([ADDRESS, true, 'pail', true]).prompt });
    assert.equal(result.code, 1);
    assert.match(result.err, /the bucket cannot be made/);
  }));

test('the strategy is the option, else the block, else the first of the registry', () =>
  inSite(async (dir) => {
    const registry = { ...STRATEGIES, 'made-up': madeUp() };
    const switched = await setup(
      dir,
      { registry, runner: fakeRunner().runner, prompt: script(['pail', true]).prompt },
      ['--strategy', 'made-up'],
    );
    assert.equal(switched.code, 0, switched.err);
    assert.deepEqual(loadConfig({ configPath: join(dir, 'coffer.yaml'), registry }).sites[0]?.deploy, { strategy: 'made-up', bucket: 'pail' });
    assert.ok(!read(dir).includes('project:'));

    const kept = await setup(dir, { registry, runner: fakeRunner().runner, prompt: script([]).prompt });
    assert.equal(kept.code, 0, kept.err);
    assert.equal(Object.keys(STRATEGIES)[0], cloudflarePages.name);
  }, READY));

test('--site chooses among several sites', () => {
  const config = `${SITE}  - id: shop
    baseUrl: https://shop.example.net
    title: Shop
`;
  return inSite(async (dir) => {
    const open = await setup(dir, { runner: fakeRunner().runner, prompt: script([]).prompt });
    assert.equal(open.code, 2);
    assert.match(open.err, /--site.*blog, shop/);
    const unknown = await setup(dir, { runner: fakeRunner().runner, prompt: script([]).prompt }, ['--site', 'nope']);
    assert.equal(unknown.code, 2);
    const result = await setup(dir, { runner: fakeRunner().runner, prompt: script(['', 'my-shop', '', true, true]).prompt }, ['--site=shop']);
    assert.equal(result.code, 0, result.err);
    const sites = loadConfig({ configPath: join(dir, 'coffer.yaml') }).sites;
    assert.equal(sites[0]?.deploy, undefined);
    assert.equal(sites[1]?.deploy?.project, 'my-shop');
  }, config);
});

test('usage errors exit 2', () =>
  inSite(async (dir) => {
    const services = { runner: fakeRunner().runner, prompt: script([]).prompt };
    for (const args of [['--out', 'x'], ['--dry-run'], ['--site'], ['--strategy', '--site'], ['--strategy', 'nope'], ['extra']]) {
      assert.equal((await setup(dir, services, args)).code, 2, args.join(' '));
    }
    assert.equal(read(dir), SITE);
    assert.deepEqual(parseSetupArgs(['--strategy=x', '--site', 'y', '--config', 'z']), { strategy: 'x', site: 'y', configPath: 'z' });
  }));

test('without a terminal and without a prompt service, setup exits 1 and runs nothing', () =>
  inSite(async (dir) => {
    const world = fakeRunner();
    const result = await setup(dir, { runner: world.runner }, [], Object.assign(new PassThrough(), { isTTY: false }));
    assert.equal(result.code, 1);
    assert.match(result.err, /terminal/);
    assert.deepEqual(world.calls, []);
    assert.equal(read(dir), SITE);
  }));

test('the terminal prompt reads a line, accepts only yes and reports a closed input', async () => {
  /** @param {string | null} line */
  const prompt = (line) => {
    const input = new PassThrough();
    const output = new PassThrough();
    let shown = '';
    output.setEncoding('utf8').on('data', (chunk) => (shown += chunk));
    setImmediate(() => (line === null ? input.end() : input.write(`${line}\n`)));
    return { prompt: terminalPrompt(input, output), shown: () => shown };
  };
  const asked = prompt('value');
  assert.equal(await asked.prompt.ask('Name', 'main'), 'value');
  assert.match(asked.shown(), /Name \[main\]: /);
  assert.equal(await prompt('Y').prompt.confirm('Go?'), true);
  assert.equal(await prompt('yes').prompt.confirm('Go?'), true);
  assert.equal(await prompt('').prompt.confirm('Go?'), false);
  assert.equal(await prompt(null).prompt.confirm('Go?'), false);
  assert.equal(await prompt(null).prompt.ask('Name'), undefined);
});

test('help lists deploy setup', () => {
  assert.match(USAGE, /deploy setup/);
});
