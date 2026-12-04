// The end of `coffer deploy setup`: the Pages project, the secrets, the
// workflows, the push and the first run. git is real and pushes to a folder;
// gh, npx and npm are faked, so no test needs the network or an account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';

import { run } from '../src/cli.js';
import { WRANGLER_VERSION } from '../src/deploy/cloudflare-pages.js';
import { terminalPrompt } from '../src/deploy/prompt.js';
import { runCommand } from '../src/run-command.js';

/** @typedef {import('../src/run-command.js').RunResult} RunResult */
/** @typedef {import('../src/deploy/strategy.js').CommandOptions} CommandOptions */
/** @typedef {{ command: string, args: string[], options: CommandOptions }} Call */

const TOKEN = 'tok-3f9a1c77e2';
const ACCOUNT = 'acc-8d41b0c5aa';
const ENV = { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT };
const URL = 'https://github.com/octo-org/blog.git';

const CONFIG = `sites:
  - id: blog
    baseUrl: https://blog.example.net
    title: Blog
    deploy:
      strategy: cloudflare-pages
      project: my-blog
`;

const FILES = {
  'coffer.yaml': CONFIG,
  'package.json': '{ "private": true }\n',
  'package-lock.json': '{}\n',
  '.gitignore': 'node_modules/\n',
  '.nvmrc': '24\n',
  'write.sh': '#!/bin/sh\n',
  'bootstrap-deploy.sh': '#!/bin/sh\n',
  'content/home.md': '# Home\n',
  'node_modules/left-out.js': '\n',
};

/** The answers of a first run: the project, the secrets, the workflows, the push. */
const YES = [true, true, true, true];

/** @param {number} code @param {string} [stdout] @param {string} [stderr] @returns {RunResult} */
const answer = (code, stdout = '', stderr = '') => ({ code, stdout, stderr });

/** @param {string} cwd @param {...string} args */
async function git(cwd, ...args) {
  const result = await runCommand('git', args, { cwd, capture: true });
  assert.equal(result.code, 0, `git ${args.join(' ')}: ${result.stderr}${result.error ?? ''}`);
  return result.stdout;
}

/**
 * A site in a repository whose GitHub remote is a folder beside it.
 *
 * @param {(site: { dir: string, bare: string }) => Promise<void>} body
 * @param {Record<string, string>} [files]
 */
async function inRepository(body, files = FILES) {
  const root = mkdtempSync(join(tmpdir(), 'coffer-publish-test-'));
  const dir = join(root, 'site');
  const bare = join(root, 'remote.git');
  try {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(join(dir, name, '..'), { recursive: true });
      writeFileSync(join(dir, name), content);
    }
    await git(root, 'init', '--bare', '--initial-branch=main', bare);
    await git(dir, 'init', '--initial-branch=main');
    for (const [key, value] of [
      ['user.name', 'Writer'],
      ['user.email', 'writer@example.net'],
      ['commit.gpgsign', 'false'],
      ['core.autocrlf', 'false'],
      ['core.hooksPath', join(root, 'no-hooks')],
      [`url.${bare.replace(/\\/g, '/')}.pushInsteadOf`, URL],
    ]) {
      await git(dir, 'config', key, value);
    }
    await git(dir, 'remote', 'add', 'origin', URL);
    await body({ dir, bare });
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

/**
 * git runs; gh, npx and npm are made up.
 *
 * @param {object} [state]
 * @param {string[]} [state.secrets] Names stored on GitHub.
 * @param {string[]} [state.projects] Pages projects of the account.
 * @param {number} [state.late] How often GitHub does not know the run yet.
 * @param {(line: string, call: Call) => RunResult | undefined} [state.override]
 */
function world({ secrets = [], projects = [], late = 0, override } = {}) {
  const state = { secrets: [...secrets], projects: [...projects], late };
  /** @type {Call[]} */
  const calls = [];
  /** @type {import('../src/deploy/strategy.js').CommandRunner} */
  const runner = async (command, args, options) => {
    const call = { command, args, options };
    calls.push(call);
    const line = [command, ...args].join(' ');
    const replaced = override?.(line, call);
    if (replaced) return replaced;
    if (line === 'git --version' || command === 'git') {
      return runCommand('git', args, { ...options, capture: true });
    }
    if (line === 'gh auth status') return answer(0);
    if (line === 'gh secret list --json name') return answer(0, JSON.stringify(state.secrets.map((name) => ({ name }))));
    if (line.startsWith('gh secret set ')) {
      state.secrets.push(String(args[2]));
      return answer(0);
    }
    if (line.startsWith('gh run list ')) {
      if (state.late > 0) {
        state.late -= 1;
        return answer(0, '[]\n');
      }
      return answer(0, '[{"databaseId":4711}]\n');
    }
    if (line === 'gh run watch 4711 --exit-status') return answer(0);
    const wrangler = `npx --yes wrangler@${WRANGLER_VERSION} pages project `;
    if (line === `${wrangler}list --json`) {
      return answer(0, `[WARNING] a notice\n${JSON.stringify(state.projects.map((name) => ({ 'Project Name': name })), null, 2)}\n`);
    }
    if (line.startsWith(`${wrangler}create `)) {
      state.projects.push(String(args[5]));
      return answer(0);
    }
    if (line === 'npm install') {
      writeFileSync(join(options.cwd, 'package-lock.json'), '{}\n');
      return answer(0);
    }
    throw new Error(`unexpected command: ${line}`);
  };
  /** @param {RegExp} pattern @returns {string[]} */
  const lines = (pattern) => calls.map(({ command, args }) => [command, ...args].join(' ')).filter((line) => pattern.test(line));
  return { state, calls, lines, runner };
}

/** @param {(string | boolean | undefined)[]} answers */
function script(answers) {
  const left = [...answers];
  /** @type {{ kind: 'ask' | 'confirm' | 'secret', question: string }[]} */
  const asked = [];
  /** @param {'ask' | 'confirm' | 'secret'} kind @param {string} question */
  const next = (kind, question) => {
    asked.push({ kind, question });
    assert.ok(left.length > 0, `no scripted answer for: ${question}`);
    return left.shift();
  };
  /** @type {import('../src/deploy/prompt.js').Prompt} */
  const prompt = {
    ask: async (question) => /** @type {string | undefined} */ (next('ask', question)),
    confirm: async (question) => next('confirm', question) === true,
    askSecret: async (question) => /** @type {string | undefined} */ (next('secret', question)),
  };
  return { asked, left, prompt };
}

/**
 * @param {string} dir
 * @param {ReturnType<typeof world>} outside
 * @param {(string | boolean | undefined)[]} answers
 * @param {{ env?: Record<string, string>, args?: string[], status?: number }} [options]
 */
async function setup(dir, outside, answers, { env = ENV, args = [], status = 200 } = {}) {
  let out = '';
  let err = '';
  /** @type {string[]} */
  const requests = [];
  /** @type {number[]} */
  const pauses = [];
  const scripted = script(answers);
  const fetchFake = /** @type {typeof fetch} */ (async (input) => {
    requests.push(String(input));
    if (!String(input).endsWith('.json')) return new Response('<!doctype html>', { status });
    const info = { builtAt: '2026-01-02T03:04:05.000Z', engineVersion: '9.8.7', sources: {}, nextScheduledAt: null };
    return new Response(JSON.stringify(info), { headers: { 'cache-control': 'no-cache' } });
  });
  const code = await run(
    ['deploy', 'setup', '--config', join(dir, 'coffer.yaml'), ...args],
    { out: (text) => void (out += text), err: (text) => void (err += text) },
    { deploy: { env, runner: outside.runner, prompt: scripted.prompt, wait: async (ms) => void pauses.push(ms) }, http: { fetch: fetchFake } },
  );
  return { code, out, err, requests, pauses, asked: scripted.asked, left: scripted.left };
}

/** @param {string} dir The content of every file outside .git. */
const contents = (dir) =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => !/^\.git(?:[\\/]|$)/.test(name) && statSync(join(dir, name)).isFile())
    .sort()
    .map((name) => [name, readFileSync(join(dir, name), 'utf8')]);

/** @param {string} dir */
const hasRevision = async (dir) => (await runCommand('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], { cwd: dir, capture: true })).code === 0;

/** @param {string} dir @returns {Promise<Record<string, string>>} The mode of each file in the index. */
const modes = async (dir) =>
  Object.fromEntries((await git(dir, 'ls-files', '--stage')).trim().split('\n').filter(Boolean).map((line) => [line.split('\t')[1], line.slice(0, 6)]));

test('a first run makes the project, stores the secrets, writes the workflows, pushes, waits and verifies', () =>
  inRepository(async ({ dir, bare }) => {
    const outside = world({ late: 2 });
    const result = await setup(dir, outside, YES);
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(result.left, []);
    assert.deepEqual(outside.lines(/project create/), [
      `npx --yes wrangler@${WRANGLER_VERSION} pages project create my-blog --production-branch main --force`,
    ]);
    assert.deepEqual(outside.state.secrets, ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']);
    assert.ok(existsSync(join(dir, '.github/workflows/deploy.yml')));
    assert.ok(existsSync(join(dir, '.github/workflows/refresh.yml')));

    const recorded = await modes(dir);
    assert.deepEqual(Object.keys(recorded).sort(), [
      '.github/workflows/deploy.yml',
      '.github/workflows/refresh.yml',
      '.gitignore',
      '.nvmrc',
      'bootstrap-deploy.sh',
      'coffer.yaml',
      'content/home.md',
      'package-lock.json',
      'package.json',
      'write.sh',
    ]);
    assert.equal(recorded['write.sh'], '100755');
    assert.equal(recorded['bootstrap-deploy.sh'], '100755');
    assert.equal(recorded['coffer.yaml'], '100644');
    const head = (await git(dir, 'rev-parse', 'HEAD')).trim();
    assert.equal((await git(bare, 'rev-parse', 'main')).trim(), head);

    assert.deepEqual(outside.lines(/^gh run/), [
      ...Array(3).fill(`gh run list --workflow deploy.yml --commit ${head} --event push --limit 1 --json databaseId`),
      'gh run watch 4711 --exit-status',
    ]);
    assert.equal(result.pauses.length, 2);
    assert.deepEqual(result.requests.sort(), ['https://blog.example.net/', 'https://blog.example.net/build-info.json']);
    assert.match(result.out, /passed the verification/);
    assert.match(result.out, /setup is done/);
  }));

test('a second run changes nothing', () =>
  inRepository(async ({ dir }) => {
    const outside = world();
    assert.equal((await setup(dir, outside, YES)).code, 0);
    const before = { files: contents(dir), head: await git(dir, 'rev-parse', 'HEAD'), index: await git(dir, 'ls-files', '--stage') };
    const done = outside.calls.length;
    for (const env of [ENV, {}]) {
      const result = await setup(dir, outside, [], { env });
      assert.equal(result.code, 0, result.err);
      assert.deepEqual(result.asked, []);
      assert.deepEqual(result.requests, []);
    }
    const later = outside.calls.slice(done).map(({ command, args }) => [command, ...args].join(' '));
    assert.deepEqual(later.filter((line) => /secret set|project create|git (add|commit|push|update-index)|gh run|npm/.test(line)), []);
    assert.deepEqual({ files: contents(dir), head: await git(dir, 'rev-parse', 'HEAD'), index: await git(dir, 'ls-files', '--stage') }, before);
  }));

for (const source of /** @type {const} */ (['the environment', 'hidden input'])) {
  test(`credentials from ${source} reach only the input of gh secret set and the environment of wrangler`, () =>
    inRepository(async ({ dir }) => {
      const hidden = source === 'hidden input';
      const outside = world();
      const result = await setup(dir, outside, hidden ? [TOKEN, ` ${ACCOUNT} `, ...YES] : YES, { env: hidden ? {} : ENV });
      assert.equal(result.code, 0, result.err);
      assert.deepEqual(result.asked.filter((entry) => entry.kind === 'secret').length, hidden ? 2 : 0);
      if (hidden) assert.match(result.out, /"Account, Cloudflare Pages, Edit" and no other permission/);

      const visible = [result.out, result.err, ...result.asked.map((entry) => entry.question), JSON.stringify(contents(dir))];
      for (const secret of [TOKEN, ACCOUNT]) {
        assert.ok(visible.every((text) => !text.includes(secret)));
        assert.ok(outside.calls.every((call) => !call.args.join(' ').includes(secret)));
      }
      for (const { command, args, options } of outside.calls) {
        const line = [command, ...args].join(' ');
        if (command === 'npx') assert.deepEqual(options.env, ENV, line);
        else assert.ok(![TOKEN, ACCOUNT].some((secret) => JSON.stringify(options.env ?? {}).includes(secret)), line);
        if (!line.startsWith('gh secret set ')) assert.equal(options.input, undefined, line);
      }
      assert.deepEqual(
        outside.calls.filter((call) => call.options.input !== undefined).map((call) => [call.args[2], call.options.input]),
        [['CLOUDFLARE_API_TOKEN', TOKEN], ['CLOUDFLARE_ACCOUNT_ID', ACCOUNT]],
      );
    }));
}

for (const [name, pattern, thrown] of /** @type {const} */ ([
  ['wrangler', /project list/, false],
  ['gh secret set', /^gh secret set/, false],
  ['a runner that throws', /^gh secret set/, true],
])) {
  test(`a failure of ${name} that repeats a credential is printed without it`, () =>
    inRepository(async ({ dir }) => {
      const message = `refused ${TOKEN} of ${ACCOUNT}`;
      const outside = world({
        override: (line) => {
          if (!pattern.test(line)) return undefined;
          if (thrown) throw new Error(message);
          return answer(1, message, message);
        },
      });
      const result = await setup(dir, outside, YES);
      assert.equal(result.code, 1);
      assert.match(result.err, /refused \*\*\* of \*\*\*/);
      assert.ok(![result.out, result.err].some((text) => text.includes(TOKEN) || text.includes(ACCOUNT)));
      assert.equal(await hasRevision(dir), false);
    }));
}

test('an existing project is not made again', () =>
  inRepository(async ({ dir }) => {
    const outside = world({ projects: ['other', 'my-blog'] });
    const result = await setup(dir, outside, [true, true, true]);
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(outside.lines(/project create/), []);
  }));

test('a list of projects that cannot be read makes no project', () =>
  inRepository(async ({ dir }) => {
    const outside = world({ override: (line) => (line.includes('project list') ? answer(0, 'something else\n') : undefined) });
    const result = await setup(dir, outside, []);
    assert.equal(result.code, 1);
    assert.match(result.err, /no list of projects/);
    assert.deepEqual(outside.lines(/project create|secret set/), []);
  }));

test('stored secrets stay, and a missing project is repaired', () =>
  inRepository(async ({ dir }) => {
    const outside = world({ secrets: Object.keys(ENV) });
    const result = await setup(dir, outside, [true, true, true]);
    assert.equal(result.code, 0, result.err);
    assert.equal(outside.lines(/project create/).length, 1);
    assert.deepEqual(outside.lines(/secret set/), []);
  }));

test('only a missing secret is stored', () =>
  inRepository(async ({ dir }) => {
    const outside = world({ secrets: ['CLOUDFLARE_ACCOUNT_ID'], projects: ['my-blog'] });
    const result = await setup(dir, outside, [true, true, true]);
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(outside.lines(/secret set/), ['gh secret set CLOUDFLARE_API_TOKEN']);
  }));

test('--replace-secrets stores new values', () =>
  inRepository(async ({ dir }) => {
    const outside = world({ secrets: Object.keys(ENV), projects: ['my-blog'] });
    const result = await setup(dir, outside, [TOKEN, ACCOUNT, true, true, true], { env: {}, args: ['--replace-secrets'] });
    assert.equal(result.code, 0, result.err);
    assert.equal(outside.lines(/secret set/).length, 2);
  }));

for (const [name, answers, message] of /** @type {const} */ ([
  ['the project', [false], /pages project create my-blog/],
  ['the secrets', [true, false], /gh secret set CLOUDFLARE_API_TOKEN/],
  ['the workflows', [true, true, false], /without a yes/],
])) {
  test(`without a yes to ${name}, nothing further happens`, () =>
    inRepository(async ({ dir }) => {
      const outside = world();
      const result = await setup(dir, outside, [...answers]);
      assert.equal(result.code, 1);
      assert.deepEqual(result.left, []);
      assert.match(result.err, message);
      assert.equal(outside.lines(/project create/).length, answers.length > 1 ? 1 : 0);
      assert.equal(outside.lines(/secret set/).length, answers.length > 2 ? 2 : 0);
      assert.ok(!existsSync(join(dir, '.github')));
      assert.deepEqual(outside.lines(/git (add|commit|push)/), []);
    }));
}

for (const [name, answers] of /** @type {const} */ ([
  ['an empty answer three times', ['', 'a b', ' ']],
  ['a closed input', [undefined]],
])) {
  test(`${name} for a credential ends the setup`, () =>
    inRepository(async ({ dir }) => {
      const outside = world();
      const result = await setup(dir, outside, [...answers], { env: {} });
      assert.equal(result.code, 1);
      assert.deepEqual(result.left, []);
      assert.deepEqual(outside.lines(/^npx|secret set/), []);
    }));
}

test('without a yes nothing is recorded or pushed, and the commands are printed', () =>
  inRepository(async ({ dir, bare }) => {
    const outside = world();
    const result = await setup(dir, outside, [true, true, true, false]);
    assert.equal(result.code, 1);
    assert.equal(await hasRevision(dir), false);
    assert.equal(await git(dir, 'ls-files'), '');
    assert.equal(await git(bare, 'branch', '--list'), '');
    assert.deepEqual(outside.lines(/git (add|commit|push|update-index)|gh run/), []);
    assert.ok(existsSync(join(dir, '.github/workflows/deploy.yml')));
    for (const command of [
      'git add --all',
      'git update-index --chmod=+x -- write.sh bootstrap-deploy.sh',
      'git commit -m "chore: Set up deployment"',
      'git push -u origin main',
      'npx coffer deploy verify --site blog',
    ]) {
      assert.ok(result.out.includes(command), command);
    }
    assert.match(result.out, / {2}content\/home\.md\n/);

    // The next run offers it again.
    const again = await setup(dir, outside, [true]);
    assert.equal(again.code, 0, again.err);
    assert.equal(await hasRevision(dir), true);
  }));

/** @param {string} dir A repository with one revision that is pushed, without anything of the setup. */
async function withHistory(dir) {
  await git(dir, 'add', 'content/home.md', 'write.sh', '.gitignore');
  await git(dir, 'update-index', '--chmod=-x', 'write.sh');
  await git(dir, 'commit', '-m', 'first');
  await git(dir, 'push', '-u', 'origin', 'main');
}

test('in a repository with history only the files of the deployment are recorded', () =>
  inRepository(async ({ dir }) => {
    await withHistory(dir);
    writeFileSync(join(dir, 'content/home.md'), '# Changed\n');
    writeFileSync(join(dir, 'notes.txt'), 'mine\n');
    const result = await setup(dir, world(), YES);
    assert.equal(result.code, 0, result.err);
    assert.deepEqual((await git(dir, 'show', '--name-only', '--format=', 'HEAD')).trim().split('\n').sort(), [
      '.github/workflows/deploy.yml',
      '.github/workflows/refresh.yml',
      '.nvmrc',
      'bootstrap-deploy.sh',
      'coffer.yaml',
      'package-lock.json',
      'package.json',
      'write.sh',
    ]);
    assert.equal((await modes(dir))['write.sh'], '100755');
    assert.match(await git(dir, 'status', '--porcelain'), /content\/home\.md[\s\S]*notes\.txt/);
  }));

test('other staged changes stop the setup before it records anything', () =>
  inRepository(async ({ dir }) => {
    await withHistory(dir);
    writeFileSync(join(dir, 'content/home.md'), '# Changed\n');
    await git(dir, 'add', 'content/home.md');
    const head = await git(dir, 'rev-parse', 'HEAD');
    const result = await setup(dir, world(), [true, true, true]);
    assert.equal(result.code, 1);
    assert.match(result.err, /staged[\s\S]*content\/home\.md/);
    assert.equal(await git(dir, 'rev-parse', 'HEAD'), head);
  }));

test('a revision that is not pushed is pushed after a yes', () =>
  inRepository(async ({ dir, bare }) => {
    const outside = world();
    let refused = true;
    const failing = world({ override: (line) => (refused && line.startsWith('git push') ? answer(1) : undefined) });
    const first = await setup(dir, failing, YES);
    assert.equal(first.code, 1);
    assert.match(first.err, /git push -u origin main failed/);
    refused = false;
    outside.state.secrets.push(...Object.keys(ENV));
    outside.state.projects.push('my-blog');
    const result = await setup(dir, outside, [true]);
    assert.equal(result.code, 0, result.err);
    assert.match(result.asked[0]?.question ?? '', /^Push\?/);
    assert.equal(await git(bare, 'rev-parse', 'main'), await git(dir, 'rev-parse', 'HEAD'));
  }));

test('another branch than the deployed one is not pushed', () =>
  inRepository(async ({ dir }) => {
    await git(dir, 'symbolic-ref', 'HEAD', 'refs/heads/draft');
    const outside = world();
    const result = await setup(dir, outside, [true, true, true]);
    assert.equal(result.code, 1);
    assert.match(result.err, /branch "draft".*"main" is deployed/);
    assert.equal(await hasRevision(dir), false);
  }));

test('a missing lock file is made with npm install', () => {
  const { 'package-lock.json': _, ...files } = FILES;
  return inRepository(async ({ dir }) => {
    const outside = world();
    const result = await setup(dir, outside, YES);
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(outside.lines(/^npm/), ['npm install']);
    assert.ok('package-lock.json' in (await modes(dir)));
  }, files);
});

test('a failed run is reported, exits 1 and verifies nothing', () =>
  inRepository(async ({ dir }) => {
    const outside = world({ override: (line) => (line.startsWith('gh run watch') ? answer(1) : undefined) });
    const result = await setup(dir, outside, YES);
    assert.equal(result.code, 1);
    assert.match(result.err, /run failed[\s\S]*gh run view 4711 --log-failed/);
    assert.deepEqual(result.requests, []);
    assert.doesNotMatch(result.out, /setup is done/);
  }));

test('a run that never appears is reported and exits 1', () =>
  inRepository(async ({ dir }) => {
    const outside = world({ late: 1000 });
    const result = await setup(dir, outside, YES);
    assert.equal(result.code, 1);
    assert.match(result.err, /no run of deploy\.yml appeared/);
    assert.deepEqual(outside.lines(/gh run watch/), []);
    assert.deepEqual(result.requests, []);
  }));

test('a site that fails the verification after the run exits 1', () =>
  inRepository(async ({ dir }) => {
    const result = await setup(dir, world(), YES, { status: 500 });
    assert.equal(result.code, 1);
    assert.match(result.err, /failed the verification/);
    assert.doesNotMatch(result.out, /setup is done/);
  }));

test('a workflow that the user changed stays', () =>
  inRepository(
    async ({ dir }) => {
      const result = await setup(dir, world(), YES);
      assert.equal(result.code, 0, result.err);
      assert.match(result.err, /deploy\.yml stays as it is/);
      assert.equal(readFileSync(join(dir, '.github/workflows/deploy.yml'), 'utf8'), 'mine\n');
    },
    { ...FILES, '.github/workflows/deploy.yml': 'mine\n' },
  ));

test('runCommand writes the input to the standard input of the child', async () => {
  const result = await runCommand('node', ['-e', 'process.stdin.pipe(process.stdout)'], { cwd: tmpdir(), capture: true, input: 'a value' });
  assert.deepEqual([result.code, result.stdout], [0, 'a value']);
});

test('the terminal prompt does not show what is typed for a secret', async () => {
  for (const isTTY of [true, false]) {
    const input = Object.assign(new PassThrough(), { isTTY });
    const output = new PassThrough();
    let shown = '';
    output.setEncoding('utf8').on('data', (chunk) => (shown += chunk));
    setImmediate(() => input.write(`${TOKEN}\r`.concat(isTTY ? '' : '\n')));
    assert.equal(await terminalPrompt(input, output).askSecret('Token'), TOKEN);
    assert.equal(shown, 'Token: \n');
  }
  const closed = new PassThrough();
  setImmediate(() => closed.end());
  assert.equal(await terminalPrompt(closed, new PassThrough()).askSecret('Token'), undefined);
});
