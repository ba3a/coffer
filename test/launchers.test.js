// The writer's launchers of a new site: write.cmd and write.sh, run against a stub engine and a stub npm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { run } from '../src/cli.js';
import { findExecutable } from '../src/docs/sources.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const windows = process.platform === 'win32';
const sh = findExecutable('sh', process.env.PATH ?? process.env.Path);
const cmd = process.env.ComSpec ?? 'cmd.exe';
// Git for Windows has a bin\sh.exe that adds the folders of git to the PATH. The shell behind it does not.
const wrapped = windows && sh ? join(dirname(sh), '..', 'usr', 'bin', 'sh.exe') : '';
const bareSh = wrapped && existsSync(wrapped) ? wrapped : sh;
const system32 = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');

/** @typedef {'write.cmd' | 'write.sh'} Launcher */

/** @type {{ name: Launcher, skip: string | false }[]} */
const LAUNCHERS = [
  { name: 'write.cmd', skip: windows ? false : 'needs Windows' },
  { name: 'write.sh', skip: sh ? false : 'needs sh' },
];

/** The stub engine records how it was called and exits with the code in STUB_EXIT. */
const STUB_ENGINE = `import { writeFileSync } from 'node:fs';
writeFileSync('called.json', JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }));
process.exit(Number(process.env.STUB_EXIT ?? 0));
`;

/** The stub npm records its arguments, then installs the stub engine or fails with the code in NPM_EXIT. */
const STUB_NPM = `const { appendFileSync, cpSync } = require('node:fs');
appendFileSync('npm.log', process.argv.slice(2).join(' ') + '\\n');
const code = Number(process.env.NPM_EXIT ?? 0);
if (code === 0) cpSync('stub', 'node_modules/coffer', { recursive: true });
process.exit(code);
`;

/** @param {string} dir @param {string} path @param {string} content */
function put(dir, path, content) {
  const file = join(dir, ...path.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}

/** @param {string} dir @param {string} path */
function putEngine(dir, path) {
  put(dir, `${path}/package.json`, '{ "type": "module" }\n');
  put(dir, `${path}/bin/coffer.js`, STUB_ENGINE);
}

/**
 * A new site made by init, in a folder with a space in its name.
 *
 * @param {(site: string, temp: string) => Promise<void> | void} body
 */
async function inNewSite(body) {
  const temp = realpathSync.native(mkdtempSync(join(tmpdir(), 'coffer-launchers-')));
  try {
    const site = join(temp, 'my site');
    let err = '';
    const code = await run(['init', site], { out: () => {}, err: (text) => void (err += text) });
    assert.equal(code, 0, err);
    await body(site, temp);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/**
 * The environment with another PATH. Windows names the variable without regard to case.
 *
 * @param {string} path
 * @param {Record<string, string>} [extra]
 */
function environment(path, extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'PATH'));
  return { ...env, PATH: path, ...extra };
}

const ownPath = process.env.PATH ?? process.env.Path ?? '';

/**
 * Runs a launcher from outside its folder, with nothing to read on standard input.
 *
 * @param {Launcher} name
 * @param {string} site
 * @param {string[]} args Without double quotes.
 * @param {Record<string, string | undefined>} [env]
 * @param {string | null} [shell] The sh that runs write.sh.
 */
function launch(name, site, args, env = process.env, shell = sh) {
  const options = { cwd: dirname(site), env, input: '', encoding: /** @type {const} */ ('utf8'), timeout: 60_000 };
  const script = join(site, name);
  if (name === 'write.sh') return spawnSync(/** @type {string} */ (shell), [script.replaceAll('\\', '/'), ...args], options);
  const line = [script, ...args].map((part) => `"${part}"`).join(' ');
  return spawnSync(cmd, ['/d', '/s', '/c', `"${line}"`], { ...options, windowsVerbatimArguments: true });
}

/** @param {string} site */
const called = (site) => JSON.parse(readFileSync(join(site, 'called.json'), 'utf8'));

/** @param {string} temp @returns {string} A folder with a stub npm, to put first on the PATH. */
function stubNpm(temp) {
  const bin = join(temp, 'bin');
  const script = put(bin, 'npm.cjs', STUB_NPM).replaceAll('\\', '/');
  const node = process.execPath.replaceAll('\\', '/');
  put(bin, 'npm.cmd', `@"${process.execPath}" "%~dp0npm.cjs" %*\r\n`);
  chmodSync(put(bin, 'npm', `#!/bin/sh\nexec "${node}" "${script}" "$@"\n`), 0o755);
  return bin;
}

test('init writes the launchers with the line endings of their system', async () => {
  await inNewSite((site) => {
    const batch = readFileSync(join(site, 'write.cmd'), 'utf8');
    assert.ok(batch.includes('\r\n'));
    assert.doesNotMatch(batch.replaceAll('\r\n', ''), /[\r\n]/);
    const shell = readFileSync(join(site, 'write.sh'), 'utf8');
    assert.ok(shell.startsWith('#!/bin/sh\n'));
    assert.ok(!shell.includes('\r'));
    if (!windows) assert.equal(statSync(join(site, 'write.sh')).mode & 0o777, 0o755);
  });
});

test('the launchers hold no build, check or git write logic', () => {
  for (const { name } of LAUNCHERS) {
    const code = readFileSync(join(root, 'templates', 'site', name), 'utf8')
      .split(/\r?\n/)
      .filter((line) => !/^\s*(#|rem\b|echo\b)/i.test(line))
      .join('\n');
    assert.doesNotMatch(code.replaceAll('/dev/null', ''), /\b(build|check|dev|commit|push|add|init|stash|reset|pull)\b/i, name);
    assert.deepEqual(code.match(/\bnpm [a-z]+/g), ['npm install'], name);
    assert.deepEqual(code.match(/coffer\.js [a-z-]+/g), ['coffer.js write'], name);
  }
});

for (const { name, skip } of LAUNCHERS) {
  test(`${name} passes the arguments and the exit code of coffer write on`, { skip }, async () => {
    await inNewSite((site, temp) => {
      putEngine(site, 'node_modules/coffer');
      const bin = stubNpm(temp);
      const path = `${bin}${delimiter}${ownPath}`;
      for (const [args, exit] of /** @type {[string[], number][]} */ ([
        [['--check-only'], 0],
        [['--check-only', 'two words'], 7],
        [[], 0],
      ])) {
        const result = launch(name, site, args, environment(path, { STUB_EXIT: String(exit) }));
        assert.equal(result.status, exit, `${result.stdout}${result.stderr}`);
        assert.deepEqual(called(site).args, ['write', ...args]);
        assert.equal(realpathSync.native(called(site).cwd), site);
      }
      assert.ok(!existsSync(join(site, 'npm.log')), 'npm must not run when coffer is installed');
    });
  });

  test(`${name} runs npm install first when coffer is not installed`, { skip }, async () => {
    await inNewSite((site, temp) => {
      putEngine(site, 'stub');
      const path = `${stubNpm(temp)}${delimiter}${ownPath}`;
      const result = launch(name, site, ['--check-only'], environment(path, { STUB_EXIT: '5' }));
      assert.equal(result.status, 5, `${result.stdout}${result.stderr}`);
      assert.equal(readFileSync(join(site, 'npm.log'), 'utf8'), 'install\n');
      assert.deepEqual(called(site).args, ['write', '--check-only']);
    });
  });

  test(`${name} stops with the exit code of a failed npm install`, { skip }, async () => {
    await inNewSite((site, temp) => {
      putEngine(site, 'stub');
      const path = `${stubNpm(temp)}${delimiter}${ownPath}`;
      const result = launch(name, site, ['--check-only'], environment(path, { NPM_EXIT: '3' }));
      assert.equal(result.status, 3, `${result.stdout}${result.stderr}`);
      assert.ok(!existsSync(join(site, 'called.json')));
    });
  });

  test(`${name} says which programs are missing and where to get them`, { skip }, async () => {
    await inNewSite((site, temp) => {
      putEngine(site, 'node_modules/coffer');
      // A PATH without node and git, which still has what the script itself needs.
      let path = system32;
      if (name === 'write.sh') {
        path = join(temp, 'tools');
        chmodSync(put(path, 'dirname', '#!/bin/sh\nexec /usr/bin/dirname "$@"\n'), 0o755);
      }
      const result = launch(name, site, ['--check-only'], environment(path), bareSh);
      const output = `${result.stdout}${result.stderr}`;
      assert.equal(result.status, 1, output);
      assert.match(output, /Node\.js is missing.*https:\/\/nodejs\.org/);
      assert.match(output, /git is missing.*https:\/\/git-scm\.com/);
      assert.ok(!existsSync(join(site, 'called.json')));
    });
  });
}

test('write.cmd pauses after a failure only when started without arguments', { skip: windows ? false : 'needs Windows' }, async () => {
  await inNewSite((site) => {
    putEngine(site, 'node_modules/coffer');
    // The prompt of `pause` is in the language of the system.
    const prompt = spawnSync(cmd, ['/d', '/c', 'pause'], { input: '', encoding: 'utf8' }).stdout.trim();
    assert.notEqual(prompt, '');
    /** @param {string[]} args @param {number} exit */
    const paused = (args, exit) => {
      const result = launch('write.cmd', site, args, environment(ownPath, { STUB_EXIT: String(exit) }));
      assert.equal(result.status, exit, `${result.stdout}${result.stderr}`);
      return result.stdout.includes(prompt);
    };
    assert.equal(paused([], 4), true);
    assert.equal(paused([], 0), false);
    assert.equal(paused(['--check-only'], 4), false);
  });
});
