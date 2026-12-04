// The installer test of CI: makes a site from a package of this checkout,
// installs it and runs its launcher. It needs the network, so its name keeps it
// out of `npm test`.
//
//   node test/installer/run.js pack
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runCommand } from '../../src/run-command.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const LOCK_FILE = 'package-lock.json';
const SUBJECT = 'chore: Update the coffer lock file';
const USAGE = 'Usage: node test/installer/run.js pack\n';

/** @typedef {import('../../src/run-command.js').RunOptions} RunOptions */
/** @typedef {import('../../src/run-command.js').RunResult} RunResult */
/**
 * `launcher` is write.cmd or write.sh of the folder in `cwd`.
 *
 * @typedef {(program: import('../../src/run-command.js').Program | 'launcher', args: string[], options: RunOptions) => Promise<RunResult>} InstallerRunner
 */

/**
 * @param {string[]} args Arguments of the launcher.
 * @param {NodeJS.Platform} [platform]
 * @param {Record<string, string | undefined>} [env]
 * @returns {{ command: string, args: string[] }} What starts the launcher of the system.
 */
export function launcherCommand(args, platform = process.platform, env = process.env) {
  if (platform !== 'win32') return { command: 'sh', args: ['write.sh', ...args] };
  return { command: env.ComSpec ?? 'cmd.exe', args: ['/d', '/c', '.\\write.cmd', ...args] };
}

/** @type {InstallerRunner} */
function runProgram(program, args, options) {
  if (program !== 'launcher') return runCommand(program, args, options);
  const launcher = launcherCommand(args);
  return new Promise((done) => {
    const child = spawn(launcher.command, launcher.args, { cwd: options.cwd, stdio: ['ignore', 'inherit', 'inherit'] });
    child.on('error', (error) => done({ code: -1, stdout: '', stderr: '', error: error.message }));
    child.on('close', (code) => done({ code: code ?? 1, stdout: '', stderr: '' }));
  });
}

/**
 * @param {string} dir
 * @returns {Record<string, string>} A hash of every file, without .git and node_modules.
 */
function snapshot(dir) {
  /** @type {Record<string, string>} */
  const files = {};
  /** @param {string} folder */
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else files[relative(dir, path).split(sep).join('/')] = createHash('sha256').update(readFileSync(path)).digest('hex');
    }
  };
  walk(dir);
  return files;
}

/**
 * The test of the code of the checkout, for a version that has no tag yet.
 *
 * @param {string} temp An empty directory for the package and the site.
 * @param {import('../../src/cli.js').Io} io
 * @param {InstallerRunner} run
 * @throws {Error} At the first step or assertion that fails.
 */
async function testPackage(temp, io, run) {
  const packDir = join(temp, 'pack');
  const site = join(temp, 'site');
  mkdirSync(packDir);
  mkdirSync(site);

  /**
   * @param {import('../../src/run-command.js').Program | 'launcher'} program
   * @param {string[]} args
   * @param {{ cwd?: string, capture?: boolean }} [options]
   * @returns {Promise<string>} The captured output.
   */
  const must = async (program, args, { cwd = site, capture = false } = {}) => {
    const line = [program, ...args].join(' ');
    if (!capture) io.out(`> ${line}\n`);
    const result = await run(program, args, { cwd, capture });
    assert.equal(result.code, 0, `${line} failed with exit code ${result.code}\n${result.error ?? result.stderr}`);
    return result.stdout;
  };
  /** @param {string[]} args */
  const git = async (...args) => (await must('git', args, { capture: true })).trim();

  io.out('1. Pack the checkout.\n');
  await must('npm', ['pack', '--pack-destination', packDir], { cwd: root });
  const packages = readdirSync(packDir).filter((name) => name.endsWith('.tgz'));
  assert.equal(packages.length, 1, `npm pack made ${packages.length} packages`);
  const tarball = join(packDir, packages[0]);
  const init = ['exec', '--yes', `--package=${tarball}`, '--', 'coffer', 'init'];

  io.out('2. Run init from the package into an empty directory.\n');
  await must('npm', init);

  io.out('3. Check the pin, then depend on the package file.\n');
  const { version, repository } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const manifestPath = join(site, 'package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.dependencies.coffer, `${repository.url}#v${version}`, 'the pin of the new site');
  manifest.dependencies.coffer = `file:${relative(site, tarball).split(sep).join('/')}`;
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  io.out('4. Install, build and check.\n');
  await must('npm', ['install']);
  await must('npm', ['run', 'build']);
  await must('npm', ['run', 'check']);

  io.out('5. Run the launcher up to the editor.\n');
  await git('init', '--quiet');
  await git('config', 'user.name', 'Installer Test');
  await git('config', 'user.email', 'installer@example.org');
  // A signing key of the person who runs this must not be needed.
  await git('config', 'commit.gpgsign', 'false');
  await git('add', '--all', '--', '.', `:(exclude)${LOCK_FILE}`);
  await git('commit', '--quiet', '-m', 'chore: Add the site');
  const before = await git('rev-parse', 'HEAD');
  await must('launcher', ['--check-only']);
  assert.equal(await git('rev-list', '--count', `${before}..HEAD`), '1', 'the launcher makes exactly one new revision');
  assert.equal(await git('log', '-1', '--format=%s'), SUBJECT, 'the subject of the new revision');
  const changed = (await git('diff', '--name-only', before, 'HEAD')).split('\n');
  assert.ok(changed.includes(LOCK_FILE), `the new revision holds ${LOCK_FILE}, not only ${changed.join(', ')}`);
  assert.equal(await git('status', '--porcelain'), '', 'the working tree is clean after the launcher');

  io.out('6. Run init again. It must refuse.\n');
  const head = await git('rev-parse', 'HEAD');
  const files = snapshot(site);
  const again = await run('npm', init, { cwd: site, capture: true });
  io.out(`${again.stdout}${again.stderr}`);
  assert.equal(again.code, 1, 'the exit code of the second init');
  // npm itself also exits 1 when it fails.
  assert.match(again.stderr, /nothing was written/, 'the second init refuses');
  assert.deepEqual(snapshot(site), files, 'the second init leaves the files unchanged');
  assert.equal(await git('rev-parse', 'HEAD'), head, 'the second init leaves the history unchanged');
  assert.equal(await git('status', '--porcelain'), '', 'the second init leaves the working tree unchanged');
}

/**
 * @param {string[]} args
 * @param {import('../../src/cli.js').Io} io
 * @param {InstallerRunner} [run] Replaced in tests.
 * @returns {Promise<number>} 0 on success, 1 on a failure, 2 for a usage error.
 */
export async function main(args, io, run = runProgram) {
  if (args.length !== 1 || args[0] !== 'pack') {
    io.err(USAGE);
    return 2;
  }
  // The real path: Windows may give a short name for the temporary directory.
  const temp = realpathSync.native(mkdtempSync(join(tmpdir(), 'coffer-installer-')));
  try {
    await testPackage(temp, io, run);
    io.out('The installer test passed.\n');
    return 0;
  } catch (error) {
    io.err(`The installer test failed: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  } finally {
    // Windows holds files of a process that has just ended for a moment.
    rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), {
    out: (text) => void process.stdout.write(text),
    err: (text) => void process.stderr.write(text),
  });
}
