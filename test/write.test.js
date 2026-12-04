import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, win32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { run, USAGE } from '../src/cli.js';
import { resolveProgram, runCommand } from '../src/run-command.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const bin = join(root, 'bin', 'coffer.js');

const pin = (/** @type {string} */ version) => `git+https://example.org/engine.git#v${version}`;

/**
 * @param {(dir: string) => Promise<void> | void} body
 */
async function inTempDir(body) {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-write-'));
  const ceiling = process.env.GIT_CEILING_DIRECTORIES;
  // A repository above the temporary directory must not count.
  process.env.GIT_CEILING_DIRECTORIES = dirname(dir);
  try {
    await body(dir);
  } finally {
    if (ceiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
    else process.env.GIT_CEILING_DIRECTORIES = ceiling;
    rmSync(dir, { recursive: true, force: true });
  }
}

/** @param {string} dir @param {string} path @param {unknown} content */
function put(dir, path, content) {
  const file = join(dir, ...path.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`);
}

/** @param {string} dir @param {string} path */
const get = (dir, path) => readFileSync(join(dir, ...path.split('/')), 'utf8');

/** @param {string} dir @param {string} version */
function writeManifest(dir, version) {
  put(dir, 'package.json', { private: true, dependencies: { coffer: pin(version) } });
}

/** @param {string} version */
function lockPackages(version) {
  return {
    'node_modules/coffer': { version, resolved: `git+ssh://git@example.org/engine.git#${version}` },
    'node_modules/other-system': { version: '1.0.0', optional: true },
  };
}

/**
 * What `npm install` leaves behind for the pin in package.json.
 *
 * @param {string} dir
 */
function install(dir) {
  const spec = JSON.parse(get(dir, 'package.json')).dependencies.coffer;
  const version = spec.slice(spec.indexOf('#v') + 2);
  const packages = lockPackages(version);
  put(dir, 'package-lock.json', { lockfileVersion: 3, packages: { '': { dependencies: { coffer: spec } }, ...packages } });
  put(dir, 'node_modules/.package-lock.json', {
    lockfileVersion: 3,
    packages: { 'node_modules/coffer': packages['node_modules/coffer'] },
  });
  put(dir, 'node_modules/coffer/package.json', { version });
}

/** @param {string} dir */
function writeSite(dir, version = '1.0.0') {
  put(dir, 'coffer.yaml', 'sites: []\n');
  writeManifest(dir, version);
}

/**
 * A runner that fakes npm and node, and git unless `realGit` is set.
 *
 * @param {string} dir
 * @param {object} [options]
 * @param {boolean} [options.realGit]
 * @param {Record<string, number>} [options.codes] Exit codes by "npm install", "node build", "git commit" and so on.
 * @param {(args: string[]) => { code: number, stdout?: string, stderr?: string }} [options.git] Answers git.
 */
function fakeRunner(dir, options = {}) {
  /** @type {string[]} */
  const calls = [];
  /** @type {import('../src/run-command.js').Runner} */
  const runner = async (program, args, runOptions) => {
    assert.equal(runOptions.cwd, dir);
    const words = program === 'node' ? [args[0], ...args.slice(1)] : args;
    if (program === 'node') {
      assert.equal(args[0], join(dir, 'node_modules', 'coffer', 'bin', 'coffer.js'));
    }
    const name = `${program} ${(program === 'node' ? words.slice(1) : words).join(' ')}`;
    calls.push(name);
    const key = `${program} ${program === 'node' ? args[1] : args[0]}`;
    if (program === 'git' && options.realGit) return runCommand(program, args, runOptions);
    if (program === 'git' && options.git) return { stdout: '', stderr: '', ...options.git(args) };
    if (program === 'git' && args[0] === 'rev-parse') {
      return { code: 128, stdout: '', stderr: 'fatal: not a git repository (or any of the parent directories): .git\n' };
    }
    const code = options.codes?.[key] ?? 0;
    if (key === 'npm install' && code === 0) install(dir);
    return { code, stdout: '', stderr: '' };
  };
  return { runner, calls, writes: () => calls.filter((call) => /^git (add|commit|push)\b/.test(call)) };
}

/**
 * @param {string} dir
 * @param {import('../src/run-command.js').Runner} runner
 * @param {string[]} [args]
 * @param {{ nodeVersion?: string }} [extra]
 */
async function write(dir, runner, args = [], extra = {}) {
  let out = '';
  let err = '';
  const code = await run(
    ['write', ...args],
    { out: (text) => (out += text), err: (text) => (err += text) },
    { write: { cwd: dir, run: runner, ...extra } },
  );
  return { code, out, err };
}

/** The git of a repository whose HEAD holds nothing yet. */
const emptyRepository = (/** @type {Record<string, number>} */ codes = {}) => (/** @type {string[]} */ args) => {
  if (args[0] === 'rev-parse' && args.includes('--is-inside-work-tree')) return { code: 0, stdout: 'true\n' };
  if (args[0] === 'rev-parse') return { code: 1 };
  return { code: codes[args[0]] ?? 0, stderr: codes[args[0]] ? 'Author identity unknown\n' : '' };
};

test('without node_modules it installs once, builds, checks and starts the editor', () =>
  inTempDir(async (dir) => {
    writeSite(dir);
    const fake = fakeRunner(dir);
    const result = await write(dir, fake.runner);
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(
      fake.calls.filter((call) => !call.startsWith('git ')),
      ['npm install', 'node build', 'node check', 'node dev --edit --open'],
    );
  }));

test('an up-to-date folder without git neither installs nor builds', () =>
  inTempDir(async (dir) => {
    writeSite(dir);
    install(dir);
    const fake = fakeRunner(dir);
    assert.equal((await write(dir, fake.runner)).code, 0);
    assert.deepEqual(fake.calls.filter((call) => !call.startsWith('git ')), ['node dev --edit --open']);
    assert.deepEqual(fake.writes(), []);
  }));

test('a changed pin installs', () =>
  inTempDir(async (dir) => {
    writeSite(dir);
    install(dir);
    writeManifest(dir, '1.1.0');
    const fake = fakeRunner(dir);
    assert.equal((await write(dir, fake.runner, ['--check-only'])).code, 0);
    assert.equal(fake.calls.filter((call) => call === 'npm install').length, 1);
    assert.ok(fake.calls.includes('node build'));
  }));

test('node_modules that differ from the lock file or the pin are installed', async () => {
  /** @type {Record<string, (dir: string) => void>} */
  const damages = {
    'no lock file': (dir) => rmSync(join(dir, 'package-lock.json')),
    'a lock file with conflict markers': (dir) => put(dir, 'package-lock.json', '<<<<<<< HEAD\n'),
    'no hidden lock file': (dir) => rmSync(join(dir, 'node_modules', '.package-lock.json')),
    'another installed entry': (dir) => put(dir, 'node_modules/.package-lock.json', { packages: lockPackages('0.9.0') }),
    'a missing entry': (dir) => put(dir, 'node_modules/.package-lock.json', { packages: {} }),
    'an extra entry': (dir) =>
      put(dir, 'node_modules/.package-lock.json', {
        packages: { ...lockPackages('1.0.0'), 'node_modules/extra': { version: '1.0.0' } },
      }),
    'another installed version': (dir) => put(dir, 'node_modules/coffer/package.json', { version: '0.9.0' }),
    'no installed coffer': (dir) => rmSync(join(dir, 'node_modules', 'coffer'), { recursive: true }),
  };
  for (const [name, damage] of Object.entries(damages)) {
    await inTempDir(async (dir) => {
      writeSite(dir);
      install(dir);
      damage(dir);
      const fake = fakeRunner(dir);
      assert.equal((await write(dir, fake.runner, ['--check-only'])).code, 0, name);
      assert.equal(fake.calls.filter((call) => call === 'npm install').length, 1, name);
    });
  }
});

test('a failing install stops with exit 1', () =>
  inTempDir(async (dir) => {
    writeSite(dir);
    const fake = fakeRunner(dir, { codes: { 'npm install': 1 }, git: emptyRepository() });
    const result = await write(dir, fake.runner);
    assert.equal(result.code, 1);
    assert.match(result.err, /npm install failed/);
    assert.ok(!fake.calls.some((call) => call.startsWith('node ')));
    assert.deepEqual(fake.writes(), []);
  }));

for (const step of ['build', 'check']) {
  test(`a failing ${step} records nothing in git and starts no editor`, () =>
    inTempDir(async (dir) => {
      writeSite(dir);
      const fake = fakeRunner(dir, { codes: { [`node ${step}`]: 1 }, git: emptyRepository() });
      const result = await write(dir, fake.runner);
      assert.equal(result.code, 1);
      assert.match(result.err, new RegExp(`${step} failed`));
      assert.deepEqual(fake.writes(), []);
      assert.ok(!fake.calls.includes('node dev --edit --open'));
    }));
}

test('a failing git command is shown and exits 1', () =>
  inTempDir(async (dir) => {
    writeSite(dir);
    const fake = fakeRunner(dir, { git: emptyRepository({ commit: 128 }) });
    const result = await write(dir, fake.runner);
    assert.equal(result.code, 1);
    assert.match(result.err, /git commit/);
    assert.match(result.err, /Author identity unknown/);
    assert.ok(!fake.calls.includes('node dev --edit --open'));
    assert.ok(!fake.calls.some((call) => call.startsWith('git push')));
  }));

test('a repository that git refuses to read is an error, not a folder without git', () =>
  inTempDir(async (dir) => {
    writeSite(dir);
    const fake = fakeRunner(dir, {
      git: (args) => (args[0] === '--version' ? { code: 0 } : { code: 128, stderr: 'fatal: detected dubious ownership\n' }),
    });
    const result = await write(dir, fake.runner);
    assert.equal(result.code, 1);
    assert.match(result.err, /dubious ownership/);
  }));

test('the exit code of dev is returned', () =>
  inTempDir(async (dir) => {
    writeSite(dir);
    install(dir);
    const fake = fakeRunner(dir, { codes: { 'node dev': 7 } });
    assert.equal((await write(dir, fake.runner)).code, 7);
  }));

test('--check-only never starts dev', () =>
  inTempDir(async (dir) => {
    writeSite(dir);
    for (let i = 0; i < 2; i += 1) {
      const fake = fakeRunner(dir);
      assert.equal((await write(dir, fake.runner, ['--check-only'])).code, 0);
      assert.ok(!fake.calls.some((call) => call.startsWith('node dev')));
    }
  }));

test('an old Node and a missing git are both named, and nothing else runs', () =>
  inTempDir(async (dir) => {
    writeSite(dir);
    const fake = fakeRunner(dir, { git: () => ({ code: -1, error: 'git was not found' }) });
    const result = await write(dir, fake.runner, [], { nodeVersion: '20.1.0' });
    assert.equal(result.code, 1);
    assert.match(result.err, /Node\.js .*20\.1\.0/);
    assert.match(result.err, /git/);
    assert.deepEqual(fake.calls, ['git --version']);
  }));

test('a folder without coffer.yaml is refused, and an unknown argument is a usage error', () =>
  inTempDir(async (dir) => {
    const fake = fakeRunner(dir);
    const result = await write(dir, fake.runner);
    assert.equal(result.code, 1);
    assert.match(result.err, /coffer\.yaml/);
    assert.equal((await write(dir, fake.runner, ['--push'])).code, 2);
    assert.deepEqual(fake.calls, []);
  }));

/** @param {string} dir @param {string[]} args */
const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** @param {string} dir */
function initRepository(dir) {
  git(dir, 'init', '--quiet');
  git(dir, 'config', 'user.name', 'Writer');
  git(dir, 'config', 'user.email', 'writer@example.org');
  git(dir, 'config', 'commit.gpgsign', 'false');
  git(dir, 'config', 'core.autocrlf', 'false');
  git(dir, 'config', 'core.hooksPath', '.no-hooks');
  put(dir, '.gitignore', 'node_modules/\n');
}

/** @param {string} dir */
const lastCommit = (dir) => ({
  message: git(dir, 'log', '-1', '--format=%s').trim(),
  files: git(dir, 'show', '--name-only', '--format=', 'HEAD').split('\n').filter(Boolean).sort(),
});

test('in a repository the commit holds only the lock file, and package.json when the pin changed', () =>
  inTempDir(async (dir) => {
    initRepository(dir);
    writeSite(dir);
    put(dir, 'staged.txt', 'one\n');
    put(dir, 'unstaged.txt', 'one\n');
    git(dir, 'add', '.');
    git(dir, 'commit', '--quiet', '-m', 'start');
    put(dir, 'staged.txt', 'two\n');
    git(dir, 'add', 'staged.txt');
    put(dir, 'new-staged.txt', 'new\n');
    git(dir, 'add', 'new-staged.txt');
    put(dir, 'unstaged.txt', 'two\n');
    put(dir, 'untracked.txt', 'new\n');
    const others = () => git(dir, 'status', '--porcelain').split('\n').filter(Boolean).sort();
    const before = others();

    // The launcher has already installed: the new lock file is found through git.
    install(dir);
    const first = fakeRunner(dir, { realGit: true });
    const result = await write(dir, first.runner, ['--check-only']);
    assert.equal(result.code, 0, result.err);
    assert.ok(!first.calls.includes('npm install'));
    assert.ok(first.calls.includes('node build') && first.calls.includes('node check'));
    assert.deepEqual(lastCommit(dir), { message: 'chore: Update the coffer lock file', files: ['package-lock.json'] });
    assert.deepEqual(others(), before);

    // Nothing changed: no build and no commit.
    const again = fakeRunner(dir, { realGit: true });
    assert.equal((await write(dir, again.runner, ['--check-only'])).code, 0);
    assert.ok(!again.calls.includes('node build'));
    assert.deepEqual(again.writes(), []);

    // A change of package.json that leaves the pin alone stays out.
    const manifest = { private: true, description: 'mine', dependencies: { coffer: pin('1.0.0') } };
    put(dir, 'package.json', manifest);
    put(dir, 'package-lock.json', `${get(dir, 'package-lock.json')}\n`);
    assert.equal((await write(dir, fakeRunner(dir, { realGit: true }).runner, ['--check-only'])).code, 0);
    assert.deepEqual(lastCommit(dir).files, ['package-lock.json']);
    assert.ok(others().includes(' M package.json'));
    git(dir, 'checkout', '--quiet', '--', 'package.json');

    writeManifest(dir, '1.1.0');
    const third = fakeRunner(dir, { realGit: true });
    assert.equal((await write(dir, third.runner, ['--check-only'])).code, 0);
    assert.deepEqual(lastCommit(dir).files, ['package-lock.json', 'package.json']);
    assert.deepEqual(others(), before);
    assert.equal(get(dir, 'unstaged.txt'), 'two\n');
  }));

test('in a repository without a commit, the lock file and package.json are committed', () =>
  inTempDir(async (dir) => {
    initRepository(dir);
    writeSite(dir);
    const result = await write(dir, fakeRunner(dir, { realGit: true }).runner, ['--check-only']);
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(lastCommit(dir).files, ['package-lock.json', 'package.json']);
  }));

test('in a repository a failing build leaves the history and the index alone', () =>
  inTempDir(async (dir) => {
    initRepository(dir);
    writeSite(dir);
    const fake = fakeRunner(dir, { realGit: true, codes: { 'node build': 1 } });
    assert.equal((await write(dir, fake.runner)).code, 1);
    assert.equal(spawnSync('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], { cwd: dir }).status, 1);
    assert.equal(git(dir, 'diff', '--cached', '--name-only'), '');
  }));

test('in a folder without git the command succeeds and writes nothing to git', () =>
  inTempDir(async (dir) => {
    writeSite(dir);
    const fake = fakeRunner(dir, { realGit: true });
    const result = await write(dir, fake.runner, ['--check-only']);
    assert.equal(result.code, 0, result.err);
    assert.ok(fake.calls.includes('node build'));
    assert.deepEqual(fake.writes(), []);
    assert.ok(!existsSync(join(dir, '.git')));
  }));

test('on Windows npm runs through node and npm-cli.js', () =>
  inTempDir((dir) => {
    const execPath = join(dir, 'node.exe');
    const beside = join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js');
    const other = join(dir, 'elsewhere', 'npm-cli.js');
    const where = { platform: /** @type {const} */ ('win32'), execPath };
    assert.throws(() => resolveProgram('npm', ['install'], { ...where, env: {} }), /npm-cli\.js/);
    put(dir, 'node_modules/npm/bin/npm-cli.js', '');
    put(dir, 'elsewhere/npm-cli.js', '');
    assert.deepEqual(resolveProgram('npm', ['install'], { ...where, env: {} }), { command: execPath, args: [beside, 'install'] });
    assert.deepEqual(resolveProgram('npm', ['install'], { ...where, env: { npm_execpath: other } }), {
      command: execPath,
      args: [other, 'install'],
    });
    // Another package manager is not npm.
    const pnpm = win32.join(dir, 'pnpm.cjs');
    assert.deepEqual(resolveProgram('npm', [], { ...where, env: { npm_execpath: pnpm } }).args, [beside]);
    assert.deepEqual(resolveProgram('node', ['x.js'], { ...where, env: {} }), { command: execPath, args: ['x.js'] });
  }));

test('the runner captures output, and reports a program that cannot start', async () => {
  const ok = await runCommand('node', ['-e', 'process.stdout.write("a"); process.exit(3)'], { cwd: root, capture: true });
  assert.deepEqual([ok.code, ok.stdout], [3, 'a']);
  const missing = await runCommand('node', [], { cwd: join(root, 'no-such-folder'), capture: true });
  assert.equal(missing.code, -1);
  assert.ok(missing.error);
});

test('npm really runs through the runner', async () => {
  const result = await runCommand('npm', ['--version'], { cwd: root, capture: true });
  assert.equal(result.code, 0, result.error ?? result.stderr);
  assert.match(result.stdout, /^\d+\./);
});

test('bin/coffer.js write loads only Node built-ins and plain engine modules', () =>
  inTempDir((dir) => {
    const hooks = `import { registerHooks } from 'node:module';
import { writeSync } from 'node:fs';
registerHooks({ resolve(specifier, context, next) {
  const found = next(specifier, context);
  writeSync(2, 'loaded ' + found.url + '\\n');
  return found;
} });`;
    const result = spawnSync(
      process.execPath,
      ['--import', `data:text/javascript,${encodeURIComponent(hooks)}`, bin, 'write'],
      { cwd: dir, encoding: 'utf8' },
    );
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /coffer\.yaml/);
    const loaded = [...result.stderr.matchAll(/^loaded (.+)$/gm)].map((match) => match[1]);
    assert.ok(loaded.some((url) => url.endsWith('/src/write/command.js')));
    const engine = pathToFileURL(join(root, 'src')).href;
    for (const url of loaded) {
      if (url.startsWith('node:') || url.startsWith('data:') || url === pathToFileURL(bin).href) continue;
      assert.ok(url.startsWith(`${engine}/`), `write loads ${url}`);
      assert.ok(!url.endsWith('/src/cli.js'), 'write must not load the whole command line');
    }
  }));

test('help lists write', () => {
  assert.match(USAGE, /^ {2}write /m);
});
