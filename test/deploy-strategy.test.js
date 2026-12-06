// A strategy that exists only here goes through every deploy command: the core
// must work with the interface of a strategy alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

import { buildSites, DEPLOY_EXCLUDES, MANIFEST_FILE_NAME } from '../src/build.js';
import { run } from '../src/cli.js';
import { ConfigError, loadConfig } from '../src/config.js';
import { workflowFiles, writeWorkflows } from '../src/deploy/workflows.js';

/** @typedef {import('../src/deploy/strategy.js').DeployStrategy} DeployStrategy */
/** @typedef {import('../src/deploy/strategy.js').CommandOptions} CommandOptions */

const KEY = 'harbor-key-4b81e0';
const ADDRESS = 'https://blog.example.net';
const UPLOADED = 'https://my-dock.harbor.example';
const HOST_FILE = 'harbor.json';

/** Its settings, defaults and requirements differ from those of every real strategy. */
const harbor = /** @type {DeployStrategy} */ ({
  name: 'harbor',
  maxFileBytes: 1000000,
  settings: [
    { key: 'dock', question: 'Name of the dock' },
    { key: 'branch', question: 'Branch that sails', default: 'release' },
  ],
  validate(settings) {
    const problems = Object.keys(settings)
      .filter((key) => !['dock', 'branch', 'keyEnv'].includes(key))
      .map((key) => ({ key, message: 'unknown key' }));
    if (typeof settings.dock !== 'string') problems.push({ key: 'dock', message: 'is required' });
    return { problems, value: { branch: 'release', keyEnv: 'HARBOR_KEY', ...settings } };
  },
  requirements: (settings = {}) => [
    { kind: 'tool', name: 'harbor', help: 'Install harbor.' },
    { kind: 'env', name: String(settings.keyEnv ?? 'HARBOR_KEY'), help: 'Ask the harbor master for a key.' },
  ],
  async setup({ settings, env, runner, dir, prompt, writeWorkflows: write }) {
    if (!(await prompt.confirm('Make the dock?'))) throw new Error('no dock');
    await runner('harbor', ['dock', 'create', String(settings.dock)], { cwd: dir, capture: true });
    const name = String(settings.keyEnv);
    await runner('gh', ['secret', 'set', name], { cwd: dir, capture: true, input: env[name] });
    await write();
  },
  async prepare(siteDir) {
    for (const name of DEPLOY_EXCLUDES) rmSync(join(siteDir, name), { force: true });
    writeFileSync(join(siteDir, HOST_FILE), '{ "fresh": ["/build-info.json"] }\n');
  },
  async deploy(siteDir, { settings, env, runner }) {
    const name = String(settings.keyEnv);
    const result = await runner('harbor', ['ship', siteDir, '--dock', String(settings.dock)], {
      cwd: dirname(siteDir),
      capture: true,
      env: { HARBOR_KEY: env[name] ?? '' },
    });
    if (result.code !== 0) throw new Error('harbor refused the cargo');
    return `https://${settings.dock}.harbor.example`;
  },
  workflow: ({ site, settings }) => [
    { name: 'Open the dock', run: 'harbor open' },
    {
      name: `Ship ${site}`,
      run: `npx --no-install coffer deploy --site ${site}`,
      env: { [String(settings.keyEnv)]: `\${{ secrets.${settings.keyEnv} }}` },
    },
  ],
});

const registry = Object.freeze({ harbor });

const SITE = `sites:
  - id: blog
    baseUrl: https://example.org
    title: Blog
    blogs:
      - { id: notes, dir: content/notes }
`;

const READY = `${SITE.replace('https://example.org', ADDRESS)}    deploy:
      strategy: harbor
      dock: my-dock
`;

/** @param {string} dir @param {string} path @param {string} content */
function put(dir, path, content) {
  const file = join(dir, ...path.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/** @param {(dir: string) => Promise<void>} body @param {string} config */
async function inSite(body, config) {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-strategy-test-'));
  try {
    put(dir, 'coffer.yaml', config);
    put(dir, 'package.json', '{ "private": true }\n');
    put(dir, 'package-lock.json', '{}\n');
    put(dir, 'content/notes/first.md', '---\ntitle: First\ndate: 2020-01-02\n---\n\nText.\n');
    await body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** @param {string} dir */
const load = (dir) => loadConfig({ configPath: join(dir, 'coffer.yaml'), registry });

/** Stands in for git, gh and harbor, for a folder that has no repository yet. */
function fakeRunner() {
  /** @type {{ line: string, args: string[], options: CommandOptions, files: string[] }[]} */
  const calls = [];
  /** @param {number} code @param {string} [stdout] @param {string} [stderr] */
  const answer = (code, stdout = '', stderr = '') => ({ code, stdout, stderr });
  /** @type {Map<string, ReturnType<typeof answer>>} */
  const answers = new Map([
    ['git --version', answer(0)],
    ['gh auth status', answer(0)],
    ['git rev-parse --show-prefix', answer(128, '', 'fatal: not a git repository\n')],
    ['git init --initial-branch=release', answer(0)],
    ['gh repo create --private --source . --remote origin', answer(0)],
    ['harbor dock create my-dock', answer(0)],
    ['gh secret set HARBOR_KEY', answer(0)],
    ['git symbolic-ref --short -q HEAD', answer(0, 'release\n')],
    ['git rev-parse --verify --quiet HEAD', answer(1)],
    ['git ls-files -z --cached --others --exclude-standard', answer(0, 'coffer.yaml\0')],
    ['git add --all', answer(0)],
    ['git diff --cached --quiet', answer(1)],
    ['git commit -m chore: Set up deployment', answer(0)],
    ['git push -u origin release', answer(0)],
    ['git rev-parse HEAD', answer(0, 'abc123\n')],
    ['gh run list --workflow deploy.yml --commit abc123 --event push --limit 1 --json databaseId', answer(0, '[{"databaseId":7}]\n')],
    ['gh run watch 7 --exit-status', answer(0)],
  ]);
  /** @type {import('../src/deploy/strategy.js').CommandRunner} */
  const runner = async (command, args, options) => {
    const line = [command, ...args].join(' ');
    const shipping = command === 'harbor' && args[0] === 'ship';
    calls.push({ line, args, options, files: shipping ? readdirSync(String(args[1])) : [] });
    const known = shipping ? answer(0) : answers.get(line);
    if (!known) throw new Error(`unexpected command: ${line}`);
    return known;
  };
  return { calls, runner };
}

/** @param {(string | boolean)[]} answers In the order of the questions. */
function script(answers) {
  const left = [...answers];
  /** @type {{ question: string, fallback?: string }[]} */
  const asked = [];
  /** @param {string} question @param {string} [fallback] */
  const next = (question, fallback) => {
    asked.push({ question, fallback });
    assert.ok(left.length > 0, `no scripted answer for: ${question}`);
    return left.shift();
  };
  /** @type {import('../src/deploy/prompt.js').Prompt} */
  const prompt = {
    ask: async (question, fallback) => /** @type {string} */ (next(question, fallback)),
    confirm: async (question) => next(question) === true,
    askSecret: async (question) => /** @type {string} */ (next(question)),
  };
  return { asked, left, prompt };
}

/**
 * @param {string} dir
 * @param {string[]} args The command, without `--config`.
 * @param {NonNullable<import('../src/cli.js').Services['deploy']>} [services]
 */
async function coffer(dir, args, services = {}) {
  let out = '';
  let err = '';
  /** @type {string[]} */
  const requests = [];
  const fetchFake = /** @type {typeof fetch} */ (async (input) => {
    requests.push(String(input));
    if (!String(input).endsWith('.json')) return new Response('<!doctype html>');
    const info = { builtAt: '2026-01-02T03:04:05.000Z', engineVersion: '9.8.7', sources: {}, nextScheduledAt: null };
    return new Response(JSON.stringify(info), { headers: { 'cache-control': 'no-cache' } });
  });
  const code = await run(
    [...args, '--config', join(dir, 'coffer.yaml')],
    { out: (text) => void (out += text), err: (text) => void (err += text) },
    { deploy: { registry, env: { HARBOR_KEY: KEY }, ...services }, http: { fetch: fetchFake } },
  );
  return { code, out, err, requests };
}

test('the configuration loads with the settings and defaults of the made-up strategy', () =>
  inSite(async (dir) => {
    assert.deepEqual(load(dir).sites[0]?.deploy, { strategy: 'harbor', dock: 'my-dock', branch: 'release', keyEnv: 'HARBOR_KEY' });
    put(dir, 'coffer.yaml', READY.replace('dock: my-dock', 'project: my-blog'));
    assert.throws(
      () => load(dir),
      (error) => error instanceof ConfigError && /deploy\.project: unknown key[\s\S]*deploy\.dock: is required/.test(error.errors.join('\n')),
    );
  }, READY));

test('setup runs the made-up strategy from the first question to the verification', () =>
  inSite(async (dir) => {
    const { runner, calls } = fakeRunner();
    // Address, dock, branch (its default), git init, repository, dock, workflows, push.
    const { prompt, asked, left } = script([ADDRESS, true, 'my-dock', '', true, true, true, true, true, true]);
    const result = await coffer(dir, ['deploy', 'setup'], { runner, prompt });
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(left, []);
    assert.equal(readFileSync(join(dir, 'coffer.yaml'), 'utf8'), READY);
    assert.deepEqual(asked.slice(2, 4), [
      { question: 'Name of the dock', fallback: undefined },
      { question: 'Branch that sails', fallback: 'release' },
    ]);

    const lines = calls.map((call) => call.line);
    // The default branch of the strategy is not written, yet it is the one that is used.
    assert.ok(lines.includes('git init --initial-branch=release'));
    assert.ok(lines.includes('git push -u origin release'));
    assert.ok(lines.includes('harbor dock create my-dock'));
    assert.equal(calls.find((call) => call.line === 'gh secret set HARBOR_KEY')?.options.input, KEY);
    assert.ok(!lines.some((line) => line.includes(KEY)));
    assert.ok(!`${result.out}${result.err}`.includes(KEY));
    const deployFile = parse(readFileSync(join(dir, '.github/workflows/deploy.yml'), 'utf8'));
    assert.deepEqual(deployFile.on.push.branches, ['release']);
    assert.deepEqual(result.requests.sort(), [`${ADDRESS}/`, `${ADDRESS}/build-info.json`]);
    assert.match(result.out, /blog: the deployment setup is done\./);
  }, SITE));

test('deploy and its dry run use the made-up strategy', () =>
  inSite(async (dir) => {
    const out = join(dir, 'dist');
    await buildSites(load(dir), { out });
    const { runner, calls } = fakeRunner();

    const dry = await coffer(dir, ['deploy', '--out', out, '--dry-run'], { runner, env: {} });
    assert.equal(dry.code, 0, dry.err);
    assert.equal(calls.length, 0);
    assert.match(dry.out, /with harbor \(.*dock my-dock/);
    assert.ok(dry.out.includes(`  ${HOST_FILE}\n`));

    const missing = await coffer(dir, ['deploy', '--out', out], { runner, env: {} });
    assert.equal(missing.code, 1);
    assert.match(missing.err, /HARBOR_KEY: Ask the harbor master/);
    assert.equal(calls.length, 0);

    const done = await coffer(dir, ['deploy', '--out', out], { runner });
    assert.equal(done.code, 0, done.err);
    assert.ok(done.out.includes(`blog: deployed to ${UPLOADED}\n`));
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]?.options.env, { HARBOR_KEY: KEY });
    assert.ok(calls[0]?.files.includes(HOST_FILE));
    assert.ok(!calls[0]?.files.includes(MANIFEST_FILE_NAME));
    assert.ok(!existsSync(join(out, 'blog', HOST_FILE)), 'the build stays as it was');
  }, READY));

test('deploy verify works for a site of the made-up strategy', () =>
  inSite(async (dir) => {
    const result = await coffer(dir, ['deploy', 'verify']);
    assert.equal(result.code, 0, result.err);
    assert.match(result.out, /passed the verification/);
  }, READY));

test('the workflows hold the steps of the made-up strategy', () =>
  inSite(async (dir) => {
    const files = workflowFiles(load(dir).sites, registry);
    assert.deepEqual(writeWorkflows(dir, files).map((file) => file.status), ['created', 'created']);
    const [deployFile, refreshFile] = files.map((file) => parse(file.content));
    assert.deepEqual(deployFile.on.push.branches, ['release']);
    assert.deepEqual(deployFile.jobs.deploy.steps.slice(-2), [
      { name: 'Open the dock', run: 'harbor open' },
      { name: 'Ship blog', run: 'npx --no-install coffer deploy --site blog', env: { HARBOR_KEY: '${{ secrets.HARBOR_KEY }}' } },
    ]);
    assert.equal(refreshFile.jobs.check.steps[0].with.ref, 'release');
    assert.doesNotMatch(files.map((file) => file.content).join(''), /cloudflare|wrangler/i);
  }, READY));

test('only the registry and the strategy itself know the cloudflare-pages strategy', () => {
  const folder = fileURLToPath(new URL('../src/deploy/', import.meta.url));
  const knowing = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .filter((entry) => /cloudflare|wrangler|pages\.dev/i.test(readFileSync(join(entry.parentPath, entry.name), 'utf8')))
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(knowing, ['cloudflare-pages.js', 'registry.js']);
});
