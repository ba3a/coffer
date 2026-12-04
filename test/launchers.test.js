// The scripts of a new site: the writer's launchers write.* and the deployment
// scripts bootstrap-deploy.*, run against a stub engine and a stub npm.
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

/** @typedef {'write.cmd' | 'write.sh' | 'bootstrap-deploy.cmd' | 'bootstrap-deploy.sh'} Launcher */

const noCmd = windows ? false : 'needs Windows';
const noSh = sh ? false : 'needs sh';

/** @type {{ name: Launcher, command: string[], skip: string | false }[]} */
const LAUNCHERS = [
  { name: 'write.cmd', command: ['write'], skip: noCmd },
  { name: 'write.sh', command: ['write'], skip: noSh },
  { name: 'bootstrap-deploy.cmd', command: ['deploy', 'setup'], skip: noCmd },
  { name: 'bootstrap-deploy.sh', command: ['deploy', 'setup'], skip: noSh },
];

/** The stub engine records how it was called and exits with the code in STUB_EXIT. */
const STUB_ENGINE = `import { appendFileSync } from 'node:fs';
appendFileSync('calls.log', JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }) + '\\n');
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
 * @param {string | null} [shell] The sh that runs a .sh script.
 */
function launch(name, site, args, env = process.env, shell = sh) {
  const options = { cwd: dirname(site), env, input: '', encoding: /** @type {const} */ ('utf8'), timeout: 60_000 };
  const script = join(site, name);
  if (name.endsWith('.sh')) return spawnSync(/** @type {string} */ (shell), [script.replaceAll('\\', '/'), ...args], options);
  const line = [script, ...args].map((part) => `"${part}"`).join(' ');
  return spawnSync(cmd, ['/d', '/s', '/c', `"${line}"`], { ...options, windowsVerbatimArguments: true });
}

/** @param {string} site @returns {{ args: string[], cwd: string }[]} The runs of the stub engine, in order. */
const calls = (site) =>
  readFileSync(join(site, 'calls.log'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

/** @param {string} temp @returns {string} A folder with a stub npm, to put first on the PATH. */
function stubNpm(temp) {
  const bin = join(temp, 'bin');
  const script = put(bin, 'npm.cjs', STUB_NPM).replaceAll('\\', '/');
  const node = process.execPath.replaceAll('\\', '/');
  put(bin, 'npm.cmd', `@"${process.execPath}" "%~dp0npm.cjs" %*\r\n`);
  chmodSync(put(bin, 'npm', `#!/bin/sh\nexec "${node}" "${script}" "$@"\n`), 0o755);
  return bin;
}

test('init writes the scripts with the line endings and mode of their system', async () => {
  await inNewSite((site) => {
    for (const { name } of LAUNCHERS) {
      const text = readFileSync(join(site, name), 'utf8');
      if (name.endsWith('.cmd')) {
        assert.ok(text.includes('\r\n'), name);
        assert.doesNotMatch(text.replaceAll('\r\n', ''), /[\r\n]/, name);
      } else {
        assert.ok(text.startsWith('#!/bin/sh\n'), name);
        assert.ok(!text.includes('\r'), name);
        if (!windows) assert.equal(statSync(join(site, name)).mode & 0o777, 0o755, name);
      }
    }
  });
});

test('the scripts hold no build, check, git write or deployment logic', () => {
  for (const { name, command } of LAUNCHERS) {
    const code = readFileSync(join(root, 'templates', 'site', name), 'utf8')
      .split(/\r?\n/)
      .filter((line) => !/^\s*(#|rem\b|echo\b)/i.test(line))
      .join('\n');
    const rest = code.replaceAll('/dev/null', '').replace(`coffer.js ${command.join(' ')}`, 'coffer.js');
    assert.doesNotMatch(rest, /\b(build|check|dev|deploy|setup|commit|push|add|init|stash|reset|pull)\b/i, name);
    // Project, branch, tool version and variable names belong to the engine.
    assert.doesNotMatch(code, /\b(main|master|gh|wrangler|cloudflare\w*|project|branch)\b|\d+\.\d+/i, name);
    assert.deepEqual(code.match(/\bnpm [a-z]+/g), ['npm install'], name);
    assert.deepEqual(code.match(/coffer\.js( [a-z-]+)+/g), [`coffer.js ${command.join(' ')}`], name);
  }
});

for (const { name, command, skip } of LAUNCHERS) {
  test(`${name} runs only coffer ${command.join(' ')}, with its arguments and exit code`, { skip }, async () => {
    await inNewSite((site, temp) => {
      putEngine(site, 'node_modules/coffer');
      const bin = stubNpm(temp);
      const path = `${bin}${delimiter}${ownPath}`;
      for (const [args, exit] of /** @type {[string[], number][]} */ ([
        [['--check-only'], 0],
        [['--check-only', 'two words'], 7],
        [[], 0],
      ])) {
        rmSync(join(site, 'calls.log'), { force: true });
        const result = launch(name, site, args, environment(path, { STUB_EXIT: String(exit) }));
        assert.equal(result.status, exit, `${result.stdout}${result.stderr}`);
        assert.deepEqual(calls(site).map((call) => call.args), [[...command, ...args]]);
        assert.equal(realpathSync.native(calls(site)[0].cwd), site);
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
      assert.deepEqual(calls(site).map((call) => call.args), [[...command, '--check-only']]);
    });
  });

  test(`${name} stops with the exit code of a failed npm install`, { skip }, async () => {
    await inNewSite((site, temp) => {
      putEngine(site, 'stub');
      const path = `${stubNpm(temp)}${delimiter}${ownPath}`;
      const result = launch(name, site, ['--check-only'], environment(path, { NPM_EXIT: '3' }));
      assert.equal(result.status, 3, `${result.stdout}${result.stderr}`);
      assert.ok(!existsSync(join(site, 'calls.log')));
    });
  });

  test(`${name} says which programs are missing and where to get them`, { skip }, async () => {
    await inNewSite((site, temp) => {
      putEngine(site, 'node_modules/coffer');
      // A PATH without node and git, which still has what the script itself needs.
      let path = system32;
      if (name.endsWith('.sh')) {
        path = join(temp, 'tools');
        chmodSync(put(path, 'dirname', '#!/bin/sh\nexec /usr/bin/dirname "$@"\n'), 0o755);
      }
      const result = launch(name, site, ['--check-only'], environment(path), bareSh);
      const output = `${result.stdout}${result.stderr}`;
      assert.equal(result.status, 1, output);
      assert.match(output, /Node\.js is missing.*https:\/\/nodejs\.org/);
      assert.match(output, /git is missing.*https:\/\/git-scm\.com/);
      assert.ok(!existsSync(join(site, 'calls.log')));
    });
  });
}

/**
 * @param {Launcher} name A .cmd script.
 * @param {string} site
 * @returns {(args: string[], exit: number) => boolean} Whether a run with this exit code of coffer waits for a key.
 */
function pauses(name, site) {
  putEngine(site, 'node_modules/coffer');
  // The prompt of `pause` is in the language of the system.
  const prompt = spawnSync(cmd, ['/d', '/c', 'pause'], { input: '', encoding: 'utf8' }).stdout.trim();
  assert.notEqual(prompt, '');
  return (args, exit) => {
    const result = launch(name, site, args, environment(ownPath, { STUB_EXIT: String(exit) }));
    assert.equal(result.status, exit, `${result.stdout}${result.stderr}`);
    return result.stdout.includes(prompt);
  };
}

test('write.cmd pauses after a failure only when started without arguments', { skip: noCmd }, async () => {
  await inNewSite((site) => {
    const paused = pauses('write.cmd', site);
    assert.equal(paused([], 4), true);
    assert.equal(paused([], 0), false);
    assert.equal(paused(['--check-only'], 4), false);
  });
});

test('bootstrap-deploy.cmd pauses after every run without arguments', { skip: noCmd }, async () => {
  await inNewSite((site) => {
    const paused = pauses('bootstrap-deploy.cmd', site);
    assert.equal(paused([], 4), true);
    assert.equal(paused([], 0), true);
    assert.equal(paused(['--site', 'blog'], 4), false);
    assert.equal(paused(['--site', 'blog'], 0), false);
  });
});
