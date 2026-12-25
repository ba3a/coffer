// The installer job of CI and its script, test/installer/run.js. The script
// needs the network, so it runs here with a stand-in for npm and the launcher;
// git and `coffer init` are the real ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, matchesGlob, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

import { run } from '../src/cli.js';
import { runCommand } from '../src/run-command.js';
import { readVersion } from '../src/version.js';
import { INSTALL_COMMAND, launcherCommand, main, runProgram } from './installer/run.js';

const root = fileURLToPath(new URL('..', import.meta.url));
/** @param {string} path */
const read = (path) => readFileSync(join(root, ...path.split('/')), 'utf8').replace(/\r\n/g, '\n');
const SUBJECT = 'chore: Update the coffer lock file';

test('ci.yml runs the installer job on both systems for every push and pull request', () => {
  const workflow = parse(read('.github/workflows/ci.yml'));
  assert.deepEqual(Object.keys(workflow.on).sort(), ['pull_request', 'push']);
  // specloop.yml tests the ignored branches, installer included.
  assert.deepEqual(workflow.on.push, { 'branches-ignore': ['specloop-ci/**'], tags: ['**'] });
  assert.equal(workflow.on.pull_request, null, 'no filter on pull_request');
  const job = workflow.jobs.installer;
  assert.equal(job.if, undefined);
  assert.equal(job['runs-on'], '${{ matrix.os }}');
  assert.deepEqual(job.strategy.matrix.os, ['ubuntu-latest', 'windows-latest']);
  /** @type {{ uses?: string, run?: string, with?: Record<string, string> }[]} */
  const steps = job.steps;
  const node = steps.find((step) => step.uses?.startsWith('actions/setup-node@'));
  assert.equal(node?.with?.['node-version-file'], '.nvmrc');
  assert.deepEqual(
    steps.flatMap((step) => step.run ?? []),
    ['npm ci', 'node test/installer/run.js pack'],
  );
});

test('npm test does not run the installer script', () => {
  const script = JSON.parse(read('package.json')).scripts.test;
  const patterns = [...script.matchAll(/--test "([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(patterns, ['test/**/*.test.js']);
  assert.ok(existsSync(join(root, 'test', 'installer', 'run.js')));
  assert.ok(!patterns.some((pattern) => matchesGlob('test/installer/run.js', pattern)));
});

test('CONTRIBUTING.md describes the installer job', () => {
  const text = read('CONTRIBUTING.md');
  assert.match(text, /`installer`/);
  assert.match(text, /node test\/installer\/run\.js pack/);
  assert.match(text, /network/);
});

test('the script runs the launcher of the system', () => {
  assert.deepEqual(launcherCommand(['--check-only'], 'linux'), { command: 'sh', args: ['write.sh', '--check-only'] });
  const windows = launcherCommand(['--check-only'], 'win32', { ComSpec: 'C:\\cmd.exe' });
  assert.deepEqual(windows, { command: 'C:\\cmd.exe', args: ['/d', '/c', '.\\write.cmd', '--check-only'] });
});

/**
 * @typedef {object} Faults What the stand-in does wrong.
 * @property {string} [fail] The call that exits 1, as `program first second`.
 * @property {boolean} [otherPin] init pins another version.
 * @property {'nothing' | 'twice' | 'subject' | 'dirty' | 'without lock'} [launcher]
 * @property {'succeeds' | 'writes' | 'crashes'} [again] The second init.
 */

/**
 * Runs the script with a stand-in for npm and the launcher.
 *
 * @param {Faults} [faults]
 */
async function runScript(faults = {}) {
  /** @type {string[]} */
  const calls = [];
  /** @type {{ temp: string, site: string, dependency: string, committed: string[] }} */
  const seen = { temp: '', site: '', dependency: '', committed: [] };
  let inits = 0;
  const ok = { code: 0, stdout: '', stderr: '' };

  /** @param {string} cwd @param {string[]} args */
  const git = async (cwd, ...args) => {
    const result = await runCommand('git', args, { cwd, capture: true });
    assert.equal(result.code, 0, result.stderr);
    return result.stdout;
  };

  /** @param {string} cwd */
  const init = async (cwd) => {
    inits += 1;
    if (inits === 2 && faults.again === 'succeeds') return ok;
    if (inits === 2 && faults.again === 'crashes') return { code: 1, stdout: '', stderr: 'npm error\n' };
    let stderr = '';
    const code = await run(['init', cwd], { out: () => {}, err: (text) => void (stderr += text) });
    if (inits === 1 && faults.otherPin) {
      const path = join(cwd, 'package.json');
      writeFileSync(path, readFileSync(path, 'utf8').replace(`#v${readVersion()}`, '#v0.0.1'));
    }
    if (inits === 2 && faults.again === 'writes') writeFileSync(join(cwd, 'extra.txt'), 'x\n');
    return { code, stdout: '', stderr };
  };

  /** @param {string} cwd */
  const launcher = async (cwd) => {
    seen.committed = (await git(cwd, 'ls-files')).split('\n').filter(Boolean);
    if (faults.launcher === 'nothing') return ok;
    if (faults.launcher === 'without lock') {
      writeFileSync(join(cwd, '.gitignore'), `${readFileSync(join(cwd, '.gitignore'), 'utf8')}package-lock.json\n`);
      await git(cwd, 'commit', '-q', '-m', SUBJECT, '--', '.gitignore');
      return ok;
    }
    await git(cwd, 'add', 'package-lock.json');
    await git(cwd, 'commit', '-q', '-m', faults.launcher === 'subject' ? 'chore: Other' : SUBJECT);
    if (faults.launcher === 'twice') await git(cwd, 'commit', '-q', '--allow-empty', '-m', SUBJECT);
    if (faults.launcher === 'dirty') writeFileSync(join(cwd, 'left.txt'), 'x\n');
    return ok;
  };

  /** @type {import('./installer/run.js').InstallerRunner} */
  const runner = async (program, args, options) => {
    const { cwd } = options;
    if (program === 'git') return runCommand(program, args, { ...options, capture: true });
    const call = [program, ...args.slice(0, 2)].join(' ');
    calls.push(program === 'npm' && args[0] === 'run' ? call : `${program} ${args[0]}`);
    if (faults.fail && call.startsWith(faults.fail)) return { code: 1, stdout: '', stderr: 'failed\n' };
    if (program === 'launcher') {
      assert.deepEqual(args, ['--check-only']);
      return launcher(cwd);
    }
    if (args[0] === 'pack') {
      assert.equal(resolve(cwd), resolve(root));
      const destination = args[args.indexOf('--pack-destination') + 1];
      seen.temp = resolve(destination, '..');
      writeFileSync(join(destination, `coffer-${readVersion()}.tgz`), 'package');
    } else if (args[0] === 'exec') {
      const spec = args.find((arg) => arg.startsWith('--package='))?.slice('--package='.length) ?? '';
      assert.ok(existsSync(spec), `no package at ${spec}`);
      assert.deepEqual(args.slice(args.indexOf('--') + 1), ['coffer', 'init']);
      seen.site = cwd;
      return init(cwd);
    } else if (args[0] === 'install') {
      seen.dependency = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')).dependencies.coffer;
      assert.ok(existsSync(resolve(cwd, seen.dependency.replace(/^file:/, ''))), seen.dependency);
      writeFileSync(join(cwd, 'package-lock.json'), '{}\n');
      mkdirSync(join(cwd, 'node_modules'));
    }
    return ok;
  };

  let out = '';
  let err = '';
  const io = { out: (/** @type {string} */ text) => void (out += text), err: (/** @type {string} */ text) => void (err += text) };
  const code = await main(['pack'], io, runner);
  return { code, out, err, calls, seen };
}

test('the script performs the steps of the spec in order and leaves nothing behind', async () => {
  const { code, err, calls, seen } = await runScript();
  assert.equal(code, 0, err);
  assert.deepEqual(calls, [
    'npm pack',
    'npm exec',
    'npm install',
    'npm run build',
    'npm run check',
    'launcher --check-only',
    'npm exec',
  ]);
  assert.match(seen.dependency, /^file:.*\.tgz$/);
  assert.ok(seen.committed.includes('package.json'));
  assert.ok(seen.committed.includes('coffer.yaml'));
  assert.ok(!seen.committed.includes('package-lock.json'));
  assert.ok(!existsSync(seen.temp), 'the temporary directory is removed');
});

/** @type {[string, Faults, RegExp][]} */
const FAILURES = [
  ['npm pack fails', { fail: 'npm pack' }, /npm pack/],
  ['the first init fails', { fail: 'npm exec' }, /npm exec/],
  ['the new site pins another version', { otherPin: true }, /pin/],
  ['npm install fails', { fail: 'npm install' }, /npm install/],
  ['the build fails', { fail: 'npm run build' }, /npm run build/],
  ['the check fails', { fail: 'npm run check' }, /npm run check/],
  ['the launcher fails', { fail: 'launcher' }, /launcher/],
  ['the launcher commits nothing', { launcher: 'nothing' }, /one new revision/],
  ['the launcher commits twice', { launcher: 'twice' }, /one new revision/],
  ['the commit has another subject', { launcher: 'subject' }, /subject/],
  ['the commit lacks the lock file', { launcher: 'without lock' }, /package-lock\.json/],
  ['the launcher leaves a change', { launcher: 'dirty' }, /clean/],
  ['the second init succeeds', { again: 'succeeds' }, /second init/],
  ['the second init fails for another reason', { again: 'crashes' }, /second init/],
  ['the second init changes the tree', { again: 'writes' }, /unchanged/],
];

for (const [name, faults, message] of FAILURES) {
  test(`the script exits 1 when ${name}`, async () => {
    const { code, err, seen } = await runScript(faults);
    assert.equal(code, 1, err);
    assert.match(err, message);
    if (seen.temp) assert.ok(!existsSync(seen.temp), 'the temporary directory is removed');
  });
}

test('the script exits 2 for a missing or unknown mode', async () => {
  for (const args of [[], ['other'], ['pack', 'more'], ['tag', 'more']]) {
    let err = '';
    const code = await main(args, { out: () => {}, err: (text) => void (err += text) }, async () => assert.fail('ran'));
    assert.equal(code, 2);
    assert.match(err, /Usage/);
  }
});

/**
 * Runs the tag mode with a stand-in for the documented command and for npm.
 *
 * @param {{ tag?: string, fail?: string }} [options] `fail` is the call that exits 1.
 */
async function runTag({ tag = `v${readVersion()}`, fail } = {}) {
  /** @type {string[]} */
  const calls = [];
  const seen = { temp: '', before: /** @type {string[]} */ ([]), npm: /** @type {string[]} */ ([]) };
  const ok = { code: 0, stdout: '', stderr: '' };

  /** @type {import('./installer/run.js').InstallerRunner} */
  const runner = async (program, args, { cwd }) => {
    const call = [program, ...args].join(' ');
    calls.push(call);
    if (program === 'shell') {
      seen.temp = cwd;
      seen.before = readdirSync(cwd);
    } else seen.npm.push(cwd);
    if (fail && call.startsWith(fail)) return { code: 1, stdout: '', stderr: 'failed\n' };
    if (program !== 'shell') return ok;
    const code = await run(['init', join(cwd, 'my-site')], { out: () => {}, err: () => {} });
    return { code, stdout: '', stderr: '' };
  };

  let err = '';
  const io = { out: () => {}, err: (/** @type {string} */ text) => void (err += text) };
  const code = await main(['tag'], io, runner, { GITHUB_REF_NAME: tag });
  return { code, err, calls, seen };
}

test('the tag mode runs the documented command in an empty directory, then installs, builds and checks', async () => {
  const { code, err, calls, seen } = await runTag();
  assert.equal(code, 0, err);
  assert.deepEqual(calls, [`shell ${INSTALL_COMMAND}`, 'npm install', 'npm run build', 'npm run check']);
  assert.deepEqual(seen.before, []);
  assert.deepEqual(seen.npm, Array(3).fill(join(seen.temp, 'my-site')));
  assert.ok(!existsSync(seen.temp), 'the temporary directory is removed');
});

/** @type {[string, { tag?: string, fail?: string }, RegExp][]} */
const TAG_FAILURES = [
  ['the new site does not pin the pushed tag', { tag: 'v999.0.0' }, /pin/],
  ['the pushed tag only starts like the pin', { tag: `v${readVersion()}-rc.1` }, /pin/],
  ['the documented command fails', { fail: 'shell' }, /npx/],
  ['npm install fails', { fail: 'npm install' }, /npm install/],
  ['the build fails', { fail: 'npm run build' }, /npm run build/],
  ['the check fails', { fail: 'npm run check' }, /npm run check/],
];

for (const [name, options, message] of TAG_FAILURES) {
  test(`the tag mode exits 1 when ${name}`, async () => {
    const { code, err, seen } = await runTag(options);
    assert.equal(code, 1, err);
    assert.match(err, message);
    assert.ok(!existsSync(seen.temp), 'the temporary directory is removed');
  });
}

test('the tag mode exits 2 without a pushed v* tag', async () => {
  for (const env of [{}, { GITHUB_REF_NAME: 'main' }]) {
    let err = '';
    const io = { out: () => {}, err: (/** @type {string} */ text) => void (err += text) };
    assert.equal(await main(['tag'], io, async () => assert.fail('ran'), env), 2);
    assert.match(err, /GITHUB_REF_NAME/);
  }
});

test('the shell of the system gives npx the arguments of the documented command', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-npx-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // A stand-in for npx that records its arguments.
  writeFileSync(join(dir, 'record.cjs'), "require('node:fs').writeFileSync('args.json', JSON.stringify(process.argv.slice(2)));\n");
  writeFileSync(join(dir, 'npx'), `#!/bin/sh\nexec "${process.execPath}" "${join(dir, 'record.cjs')}" "$@"\n`);
  chmodSync(join(dir, 'npx'), 0o755);
  writeFileSync(join(dir, 'npx.cmd'), `@"${process.execPath}" "%~dp0record.cjs" %*\r\n`);
  const result = await runProgram('shell', [INSTALL_COMMAND], { cwd: dir, env: { PATH: `${dir}${delimiter}${process.env.PATH}` } });
  assert.equal(result.code, 0, result.error);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'args.json'), 'utf8')), [
    '--yes',
    'git+https://github.com/ba3a/coffer.git#semver:*',
    'init',
    'my-site',
  ]);
});
