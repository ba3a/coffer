import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildSites, DEPLOY_EXCLUDES, MANIFEST_FILE_NAME } from '../src/build.js';
import { run, USAGE } from '../src/cli.js';
import { loadConfig } from '../src/config.js';
import { cloudflarePages, WRANGLER_VERSION } from '../src/deploy/cloudflare-pages.js';
import { resolveProgram } from '../src/run-command.js';

/** @typedef {import('../src/deploy/strategy.js').DeployStrategy} DeployStrategy */
/** @typedef {import('../src/deploy/strategy.js').CommandOptions} CommandOptions */

const TOKEN = 'token-value-5f1c9a';
const ACCOUNT = 'account-value-77b2d0';
const CREDENTIALS = { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT };
const RULE = '/build-info.json\n  Cache-Control: no-cache\n';

/** A folder with one built site, copied for every test. */
let built = '';

/** @param {string} dir @param {string} path @param {string} content */
function put(dir, path, content) {
  const file = join(dir, ...path.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/** @param {string} [deploy] Lines of the block of the first site. */
function configText(deploy = '      strategy: cloudflare-pages\n      project: my-blog\n') {
  return `sites:
  - id: blog
    baseUrl: https://blog.example.net
    title: Blog
    blogs:
      - id: notes
        dir: content/notes
${deploy === '' ? '' : `    deploy:\n${deploy}`}`;
}

before(async () => {
  built = mkdtempSync(join(tmpdir(), 'coffer-deploy-built-'));
  put(built, 'coffer.yaml', configText());
  put(built, 'content/notes/first.md', '---\ntitle: First\ndate: 2020-01-02\n---\n\nText.\n');
  await buildSites(loadConfig({ configPath: join(built, 'coffer.yaml') }), { out: join(built, 'dist') });
});

after(() => rmSync(built, { recursive: true, force: true }));

/** @param {(dir: string) => Promise<void>} body */
async function inSite(body) {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-deploy-test-'));
  try {
    cpSync(join(built, 'coffer.yaml'), join(dir, 'coffer.yaml'));
    cpSync(join(built, 'dist'), join(dir, 'dist'), { recursive: true });
    await body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** @param {string} dir @returns {Record<string, string>} Content of every file by path. */
function tree(dir) {
  return Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .sort()
      .map((path) => [path.slice(dir.length + 1).replaceAll('\\', '/'), readFileSync(path, 'base64')]),
  );
}

/**
 * Stands in for the command runner and records what an upload would have sent.
 *
 * @param {Partial<import('../src/run-command.js').RunResult>} [result]
 */
function fakeRunner(result = {}) {
  /** @type {{ command: string, args: string[], options: CommandOptions, folder: string, files: Record<string, string> }[]} */
  const calls = [];
  /** @type {import('../src/deploy/strategy.js').CommandRunner} */
  const runner = async (command, args, options) => {
    const folder = resolve(options.cwd, /** @type {string} */ (args[args.indexOf('deploy') + 1]));
    calls.push({ command, args, options, folder, files: tree(folder) });
    return { code: 0, stdout: '', stderr: '', ...result };
  };
  return { calls, runner };
}

/**
 * @param {string} dir
 * @param {string[]} args Arguments after `deploy`.
 * @param {NonNullable<import('../src/cli.js').Services['deploy']>} [services]
 */
async function deploy(dir, args, services = {}) {
  let out = '';
  let err = '';
  const code = await run(
    ['deploy', '--config', join(dir, 'coffer.yaml'), '--out', join(dir, 'dist'), ...args],
    { out: (text) => void (out += text), err: (text) => void (err += text) },
    { deploy: { env: CREDENTIALS, ...services } },
  );
  return { code, out, err };
}

/** @param {string} base64 */
const text = (base64) => Buffer.from(base64, 'base64').toString('utf8');

test('a passing build is uploaded once, without the manifest and with the cache rule', () =>
  inSite(async (dir) => {
    const before = tree(join(dir, 'dist'));
    const { calls, runner } = fakeRunner({ stdout: 'Deployment complete! Take a peek over at https://1a2b.my-blog.pages.dev\n' });
    const result = await deploy(dir, [], { runner });
    assert.equal(result.code, 0, result.err);
    assert.equal(calls.length, 1);
    const [call] = calls;
    assert.ok(call);
    assert.equal(call.command, 'npx');
    assert.deepEqual(call.args, ['--yes', `wrangler@${WRANGLER_VERSION}`, 'pages', 'deploy', 'site', '--project-name', 'my-blog', '--branch', 'main']);
    assert.equal(call.options.capture, true);
    assert.deepEqual(call.options.env, CREDENTIALS);
    assert.match(WRANGLER_VERSION, /^\d+\.\d+\.\d+$/);

    assert.ok(`blog/${MANIFEST_FILE_NAME}` in before);
    for (const name of DEPLOY_EXCLUDES) assert.equal(name in call.files, false, name);
    assert.equal(text(/** @type {string} */ (call.files._headers)), RULE);
    const expected = Object.keys(before)
      .map((path) => path.slice('blog/'.length))
      .filter((path) => !DEPLOY_EXCLUDES.includes(path));
    assert.deepEqual(Object.keys(call.files).sort(), [...expected, '_headers'].sort());

    // The build is as it was, and the copy is gone.
    assert.deepEqual(tree(join(dir, 'dist')), before);
    assert.equal(existsSync(call.folder), false);
    assert.equal(existsSync(call.options.cwd), false);
    assert.match(result.out, /blog: deployed to https:\/\/1a2b\.my-blog\.pages\.dev\n/);
  }));

test('without an address in the output, the address of the project is returned', () =>
  inSite(async (dir) => {
    const result = await deploy(dir, ['--site=blog'], { runner: fakeRunner({ stdout: 'done\n' }).runner });
    assert.equal(result.code, 0, result.err);
    assert.match(result.out, /deployed to https:\/\/my-blog\.pages\.dev\n/);
  }));

test('a failing check uploads nothing and exits 1', () =>
  inSite(async (dir) => {
    appendFileSync(join(dir, 'dist', 'blog', 'index.html'), '<a href="/no-such-page/">gone</a>\n');
    const { calls, runner } = fakeRunner();
    for (const args of [[], ['--dry-run']]) {
      const result = await deploy(dir, args, { runner });
      assert.equal(result.code, 1);
      assert.match(result.err, /no-such-page/);
      assert.match(result.err, /nothing was uploaded/);
    }
    assert.equal(calls.length, 0);
  }));

test('a missing build uploads nothing and exits 1', () =>
  inSite(async (dir) => {
    rmSync(join(dir, 'dist'), { recursive: true });
    const { calls, runner } = fakeRunner();
    const result = await deploy(dir, [], { runner });
    assert.equal(result.code, 1);
    assert.match(result.err, /no build found/);
    assert.equal(calls.length, 0);
  }));

test('--dry-run checks and prepares, needs no credentials and runs nothing', () =>
  inSite(async (dir) => {
    const before = tree(join(dir, 'dist'));
    const { calls, runner } = fakeRunner();
    const result = await deploy(dir, ['--dry-run'], { runner, env: {} });
    assert.equal(result.code, 0, result.err);
    assert.equal(calls.length, 0);
    assert.match(result.out, /would upload \d+ files? with cloudflare-pages \(project my-blog, branch main/);
    assert.match(result.out, /^ {2}_headers$/m);
    assert.match(result.out, /^ {2}index\.html$/m);
    assert.equal(result.out.includes(MANIFEST_FILE_NAME), false);
    assert.match(result.out, /Nothing was uploaded\./);
    assert.deepEqual(tree(join(dir, 'dist')), before);
  }));

test('a site without a deploy block calls no runner and exits 1', () =>
  inSite(async (dir) => {
    put(dir, 'coffer.yaml', configText(''));
    const { calls, runner } = fakeRunner();
    for (const args of [[], ['--site', 'blog'], ['--dry-run']]) {
      const result = await deploy(dir, args, { runner });
      assert.equal(result.code, 1);
      assert.match(result.err, /deploy block/);
    }
    assert.equal(calls.length, 0);
  }));

test('missing variables are listed with how to get them', () =>
  inSite(async (dir) => {
    const { calls, runner } = fakeRunner();
    const result = await deploy(dir, [], { runner, env: { CLOUDFLARE_ACCOUNT_ID: '' } });
    assert.equal(result.code, 1);
    assert.match(result.err, /CLOUDFLARE_API_TOKEN: .*Pages, Edit/);
    assert.match(result.err, /CLOUDFLARE_ACCOUNT_ID: .*Workers & Pages/);
    assert.equal(calls.length, 0);
  }));

const RENAMED = '      strategy: cloudflare-pages\n      project: my-blog\n      branch: live\n      apiTokenEnv: BLOG_TOKEN\n      accountIdEnv: BLOG_ACCOUNT\n';

test('renamed variables are honoured, and no secret appears in arguments or output', () =>
  inSite(async (dir) => {
    put(dir, 'coffer.yaml', configText(RENAMED));
    const env = { BLOG_TOKEN: TOKEN, BLOG_ACCOUNT: ACCOUNT, CLOUDFLARE_API_TOKEN: 'another' };
    const echo = `using ${TOKEN} for /accounts/${ACCOUNT}/pages`;
    for (const [code, expected] of /** @type {const} */ ([[0, 0], [1, 1]])) {
      const { calls, runner } = fakeRunner({ code, stdout: `${echo}\n`, stderr: `${echo}\n` });
      const result = await deploy(dir, [], { runner, env });
      assert.equal(result.code, expected);
      assert.deepEqual(calls[0]?.options.env, CREDENTIALS);
      assert.deepEqual(calls[0]?.args.slice(-2), ['--branch', 'live']);
      for (const secret of [TOKEN, ACCOUNT]) {
        assert.equal(calls[0]?.args.join(' ').includes(secret), false);
        assert.equal(`${result.out}${result.err}`.includes(secret), false);
      }
      if (code !== 0) assert.match(result.err, /using \*\*\* for \/accounts\/\*\*\*\/pages/);
    }

    const missing = await deploy(dir, [], { runner: fakeRunner().runner, env: CREDENTIALS });
    assert.equal(missing.code, 1);
    assert.match(missing.err, /BLOG_TOKEN: /);
    assert.match(missing.err, /BLOG_ACCOUNT: /);
  }));

test('an upload that cannot start exits 1 and removes the copy', () =>
  inSite(async (dir) => {
    const { calls, runner } = fakeRunner({ code: -1, error: 'npx was not found on the PATH' });
    const result = await deploy(dir, [], { runner });
    assert.equal(result.code, 1);
    assert.match(result.err, /npx was not found/);
    assert.equal(existsSync(/** @type {string} */ (calls[0]?.options.cwd)), false);
  }));

test('the cache rule is added to an existing _headers file once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-deploy-headers-'));
  const headers = () => readFileSync(join(dir, '_headers'), 'utf8');
  const prepare = /** @type {NonNullable<DeployStrategy['prepare']>} */ (cloudflarePages.prepare);
  try {
    const own = '/*\n  X-Frame-Options: DENY';
    put(dir, '_headers', own);
    put(dir, MANIFEST_FILE_NAME, '{}');
    await prepare(dir);
    assert.equal(headers(), `${own}\n\n${RULE}`);
    assert.equal(existsSync(join(dir, MANIFEST_FILE_NAME)), false);
    await prepare(dir);
    assert.equal(headers(), `${own}\n\n${RULE}`);

    const present = '/build-info.json\r\n  X-Other: 1\r\n  cache-control: no-cache\r\n';
    put(dir, '_headers', present);
    await prepare(dir);
    assert.equal(headers(), present);

    // The header of another path does not count.
    const other = '/build-info.json\n  X-Other: 1\n/*\n  Cache-Control: no-cache\n';
    put(dir, '_headers', other);
    await prepare(dir);
    assert.equal(headers(), `${other}\n${RULE}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A strategy that only exists in this test. */
const made = /** @type {DeployStrategy} */ ({
  name: 'made-up',
  maxFileBytes: 1000000,
  settings: [],
  validate: () => ({ problems: [], value: {} }),
  requirements: () => [{ kind: 'env', name: 'MADE_UP_KEY', help: 'Make one up.' }],
  prepare: async () => {},
  deploy: async (_siteDir, context) => `https://${context.env.MADE_UP_KEY}.example.net`,
});

const TWO_SITES = `sites:
  - { id: one, baseUrl: "https://one.example.net", title: One, deploy: { strategy: made-up } }
  - { id: two, baseUrl: "https://two.example.net", title: Two, deploy: { strategy: made-up } }
`;

test('the registry and the strategy come from the services, and --site chooses among several', () =>
  inSite(async (dir) => {
    put(dir, 'coffer.yaml', TWO_SITES);
    const registry = { 'made-up': made };
    await buildSites(loadConfig({ configPath: join(dir, 'coffer.yaml'), registry }), { out: join(dir, 'dist') });

    const several = await deploy(dir, [], { registry });
    assert.equal(several.code, 2);
    assert.match(several.err, /--site.*one, two/);

    const chosen = await deploy(dir, ['--site', 'two'], { registry, env: { MADE_UP_KEY: 'abc' } });
    assert.equal(chosen.code, 0, chosen.err);
    assert.match(chosen.out, /two: deployed to https:\/\/abc\.example\.net/);
  }));

test('--site may be left out when exactly one site has a deploy block', () =>
  inSite(async (dir) => {
    put(dir, 'coffer.yaml', `${configText()}  - { id: other, baseUrl: "https://other.example.net", title: Other }\n`);
    // Only the deployed site is checked: the other one has no build.
    const result = await deploy(dir, [], { runner: fakeRunner().runner });
    assert.equal(result.code, 0, result.err);
    assert.match(result.out, /blog: deployed to/);
  }));

test('usage errors exit 2 and run nothing', () =>
  inSite(async (dir) => {
    const { calls, runner } = fakeRunner();
    for (const args of [['--force'], ['now'], ['--site'], ['--out='], ['--site', 'nope'], ['--dry-run=yes']]) {
      const result = await deploy(dir, args, { runner });
      assert.equal(result.code, 2, args.join(' '));
      assert.match(result.err, /^coffer/);
    }
    assert.equal(calls.length, 0);
  }));

test('an invalid configuration exits 1', () =>
  inSite(async (dir) => {
    put(dir, 'coffer.yaml', configText('      strategy: cloudflare-pages\n'));
    const result = await deploy(dir, []);
    assert.equal(result.code, 1);
    assert.match(result.err, /deploy\.project: is required/);
  }));

test('npx runs through node on Windows', () => {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-deploy-npx-'));
  try {
    const execPath = join(dir, 'node.exe');
    const where = { platform: /** @type {const} */ ('win32'), execPath };
    assert.throws(() => resolveProgram('npx', [], { ...where, env: {} }), /npx-cli\.js/);
    put(dir, 'node_modules/npm/bin/npx-cli.js', '');
    const beside = join(dirname(execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js');
    assert.deepEqual(resolveProgram('npx', ['x'], { ...where, env: {} }), { command: execPath, args: [beside, 'x'] });
    put(dir, 'own/npm-cli.js', '');
    put(dir, 'own/npx-cli.js', '');
    const env = { npm_execpath: join(dir, 'own', 'npm-cli.js') };
    assert.deepEqual(resolveProgram('npx', [], { ...where, env }).args, [join(dir, 'own', 'npx-cli.js')]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the usage text and the documentation describe the command', () => {
  assert.match(USAGE, /^ {2}deploy /m);
  const docs = readFileSync(fileURLToPath(new URL('../docs/deploy.md', import.meta.url)), 'utf8');
  assert.ok(docs.includes('coffer deploy [--site <id>] [--out <dir>] [--config <path>] [--dry-run]'));
  assert.ok(docs.includes(`wrangler@${WRANGLER_VERSION}`));
});
