import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ConfigError, loadConfig, normalizeConfig } from '../src/config.js';
import { STRATEGIES } from '../src/deploy/registry.js';

/** @typedef {import('../src/deploy/strategy.js').DeployStrategy} DeployStrategy */

const NAME = 'cloudflare-pages';
const file = resolve('coffer.yaml');

/**
 * @param {unknown} deploy The value of the `deploy` key; left out when undefined.
 * @param {import('../src/deploy/strategy.js').StrategyRegistry} [registry]
 */
function load(deploy, registry) {
  const site = { id: 'blog', baseUrl: 'https://example.org', title: 'Blog', ...(deploy === undefined ? {} : { deploy }) };
  return /** @type {import('../src/config.js').SiteConfig} */ (
    normalizeConfig({ sites: [site] }, { file, ...(registry ? { registry } : {}) }).sites[0]
  );
}

/**
 * @param {unknown} deploy
 * @param {import('../src/deploy/strategy.js').StrategyRegistry} [registry]
 * @returns {string[]} The problems of the configuration.
 */
function problemsOf(deploy, registry) {
  try {
    load(deploy, registry);
  } catch (error) {
    assert.ok(error instanceof ConfigError);
    return error.errors;
  }
  assert.fail('the configuration was accepted');
}

/** A strategy that only exists in this test. */
const made = /** @type {DeployStrategy} */ ({
  name: 'made-up',
  maxFileBytes: 1000000,
  settings: [],
  validate: (settings) =>
    typeof settings.bucket === 'string'
      ? { problems: [], value: { bucket: settings.bucket, folder: 'site' } }
      : { problems: [{ key: 'bucket', message: 'is required' }], value: {} },
  requirements: () => [],
  prepare: async () => {},
  deploy: async () => 'https://made-up.example.net',
});

test('a site without a deploy block has no deploy property', () => {
  assert.equal('deploy' in load(undefined), false);
  assert.equal('deploy' in load(null), false);
});

test('a valid block loads with the defaults applied', () => {
  assert.deepEqual(load({ strategy: NAME, project: 'my-blog' }).deploy, {
    strategy: NAME,
    project: 'my-blog',
    branch: 'main',
    apiTokenEnv: 'CLOUDFLARE_API_TOKEN',
    accountIdEnv: 'CLOUDFLARE_ACCOUNT_ID',
  });
});

test('settings that are given replace the defaults', () => {
  const deploy = { strategy: NAME, project: 'a1', branch: 'release/live', apiTokenEnv: 'BLOG_TOKEN', accountIdEnv: 'BLOG_ACCOUNT' };
  assert.deepEqual(load(deploy).deploy, deploy);
});

test('every problem of a bad block is reported with its path', () => {
  const problems = problemsOf({ strategy: NAME, project: 'My_Blog', branch: 'two words', apiTokenEnv: 'not a name', accountIdEnv: 7, region: 'x' });
  const paths = problems.map((problem) => problem.split(': ')[1]).sort();
  assert.deepEqual(paths, ['accountIdEnv', 'apiTokenEnv', 'branch', 'project', 'region'].map((key) => `sites[0].deploy.${key}`));
  assert.match(problems.join('\n'), /region: unknown key \(expected one of: strategy, project, branch, apiTokenEnv, accountIdEnv\)/);
});

test('the project is required and must be a name that Cloudflare accepts', () => {
  assert.deepEqual(problemsOf({ strategy: NAME }), ['coffer.yaml: sites[0].deploy.project: is required']);
  for (const project of ['', 'Blog', 'my_blog', 'my.blog', '-blog', 'blog-', 'a'.repeat(59), 2024]) {
    assert.match(problemsOf({ strategy: NAME, project }).join('\n'), /^coffer\.yaml: sites\[0\]\.deploy\.project: must be/, String(project));
  }
  for (const project of ['a', '2024', 'my--blog', 'a'.repeat(58)]) assert.doesNotThrow(() => load({ strategy: NAME, project }), project);
});

test('a branch that is not a plain git branch name is refused', () => {
  for (const branch of ['-x', 'a..b', 'a//b', 'a/', 'a.', 'a.lock', 'a b', 'a:b', '', 5]) {
    assert.match(problemsOf({ strategy: NAME, project: 'blog', branch }).join('\n'), /sites\[0\]\.deploy\.branch: /, String(branch));
  }
});

test('the two variable names must differ', () => {
  assert.match(
    problemsOf({ strategy: NAME, project: 'blog', apiTokenEnv: 'SAME', accountIdEnv: 'SAME' }).join('\n'),
    /sites\[0\]\.deploy\.accountIdEnv: must name another variable than apiTokenEnv/,
  );
});

test('a secret value in the block is refused and not repeated', () => {
  const value = '0123456789abcdef0123456789abcdef';
  for (const key of ['apiToken', 'accountId', 'token', 'api_key', 'secret', 'password']) {
    const text = problemsOf({ strategy: NAME, project: 'blog', [key]: value }).join('\n');
    assert.match(text, new RegExp(`sites\\[0\\]\\.deploy\\.${key}: credentials are never read from the configuration file.*apiTokenEnv and accountIdEnv`));
    assert.ok(!text.includes(value));
  }
});

test('a secret pasted where a variable name belongs is refused and not repeated', () => {
  const value = '0123456789ABCDEF0123456789ABCDEF';
  const text = problemsOf({ strategy: NAME, project: 'blog', accountIdEnv: value }).join('\n');
  assert.match(text, /sites\[0\]\.deploy\.accountIdEnv: must be the NAME of an environment variable/);
  assert.ok(!text.includes(value));
});

test('the block must be a mapping with a known strategy', () => {
  assert.deepEqual(problemsOf('pages'), ['coffer.yaml: sites[0].deploy: must be a mapping']);
  assert.deepEqual(problemsOf({ project: 'blog' }), [`coffer.yaml: sites[0].deploy.strategy: is required (known strategies: ${NAME})`]);
  for (const strategy of ['ftp', 'toString', 7]) {
    assert.deepEqual(problemsOf({ strategy, project: 'blog' }), [`coffer.yaml: sites[0].deploy.strategy: must be one of: ${NAME}`]);
  }
});

test('a registry passed in is used for validation', () => {
  const registry = { ...STRATEGIES, [made.name]: made };
  assert.deepEqual(load({ strategy: 'made-up', bucket: 'b' }, registry).deploy, { strategy: 'made-up', bucket: 'b', folder: 'site' });
  assert.deepEqual(problemsOf({ strategy: 'made-up' }, registry), ['coffer.yaml: sites[0].deploy.bucket: is required']);
  assert.deepEqual(problemsOf({ strategy: 'ftp' }, registry), [`coffer.yaml: sites[0].deploy.strategy: must be one of: ${NAME}, made-up`]);
});

test('loadConfig accepts a registry', () => {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-deploy-config-'));
  try {
    writeFileSync(join(dir, 'coffer.yaml'), 'sites:\n  - id: blog\n    baseUrl: https://example.org\n    title: Blog\n    deploy: { strategy: made-up, bucket: b }\n');
    assert.equal(loadConfig({ cwd: dir, registry: { [made.name]: made } }).sites[0]?.deploy?.strategy, 'made-up');
    assert.throws(() => loadConfig({ cwd: dir }), /sites\[0\]\.deploy\.strategy: must be one of/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the requirements say how to get each tool and variable', () => {
  const strategy = /** @type {DeployStrategy} */ (STRATEGIES[NAME]);
  assert.equal(strategy.name, NAME);
  const defaults = strategy.requirements();
  assert.deepEqual(
    defaults.map(({ kind, name }) => `${kind} ${name}`),
    ['tool npx', 'env CLOUDFLARE_API_TOKEN', 'env CLOUDFLARE_ACCOUNT_ID'],
  );
  for (const requirement of defaults) assert.ok(requirement.help.length > 20, requirement.name);
  assert.match(defaults[1]?.help ?? '', /Cloudflare Pages.*Edit.*no other permission/);
  const renamed = strategy.requirements({ apiTokenEnv: 'BLOG_TOKEN', accountIdEnv: 'BLOG_ACCOUNT' });
  assert.deepEqual(renamed.filter((r) => r.kind === 'env').map((r) => r.name), ['BLOG_TOKEN', 'BLOG_ACCOUNT']);
});

test('only the registry and the strategy module refer to the strategy', () => {
  const src = fileURLToPath(new URL('../src', import.meta.url));
  const naming = readdirSync(src, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => /cloudflare-pages|cloudflarePages/.test(readFileSync(path, 'utf8')))
    .map((path) => relative(src, path).split(sep).join('/'))
    .sort();
  assert.deepEqual(naming, ['deploy/cloudflare-pages.js', 'deploy/registry.js']);
});
