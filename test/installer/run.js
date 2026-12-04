// The installer test of CI. It needs the network, so its name keeps it out of
// `npm test`.
//
//   node test/installer/run.js pack   makes a site from a package of this
//                                     checkout, installs it and runs its launcher
//   node test/installer/run.js tag    makes a site with the documented command and
//                                     expects the tag in GITHUB_REF_NAME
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
const USAGE = 'Usage: node test/installer/run.js pack|tag\n';
const SITE = 'my-site';
/** The installer command of docs/init.md, as a user types it. */
export const INSTALL_COMMAND = `npx --yes "git+https://github.com/ba3a/coffer.git#semver:*" init ${SITE}`;

/** @typedef {import('../../src/run-command.js').RunOptions} RunOptions */
/** @typedef {import('../../src/run-command.js').RunResult} RunResult */
/**
 * `launcher` is write.cmd or write.sh of the folder in `cwd`. `shell` runs its
 * one argument as a command line of the shell of the system.
 *
 * @typedef {import('../../src/run-command.js').Program | 'launcher' | 'shell'} InstallerProgram
 * @typedef {(program: InstallerProgram, args: string[], options: RunOptions) => Promise<RunResult>} InstallerRunner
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
export function runProgram(program, args, options) {
  if (program !== 'launcher' && program !== 'shell') return runCommand(program, args, options);
  /** @type {import('node:child_process').SpawnOptions} */
  const settings = { cwd: options.cwd, env: { ...process.env, ...options.env }, stdio: ['ignore', 'inherit', 'inherit'] };
  return new Promise((done) => {
    let child;
    // npx is npx.cmd on Windows, which only a shell can run.
    if (program === 'shell') child = spawn(args[0], { ...settings, shell: true });
    else {
      const launcher = launcherCommand(args);
      child = spawn(launcher.command, launcher.args, settings);
    }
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
 * @param {import('../../src/cli.js').Io} io
 * @param {InstallerRunner} run
 * @param {string} site The default working directory.
 */
function mustRun(io, run, site) {
  /**
   * @param {InstallerProgram} program
   * @param {string[]} args
   * @param {{ cwd?: string, capture?: boolean }} [options]
   * @returns {Promise<string>} The captured output.
   * @throws {Error} When the program does not exit 0.
   */
  return async (program, args, { cwd = site, capture = false } = {}) => {
    const line = (program === 'shell' ? args : [program, ...args]).join(' ');
    if (!capture) io.out(`> ${line}\n`);
    const result = await run(program, args, { cwd, capture });
    assert.equal(result.code, 0, `${line} failed with exit code ${result.code}\n${result.error ?? result.stderr}`);
    return result.stdout;
  };
}

/** @returns {{ version: string, repository: { url: string } }} The manifest of the checkout. */
const checkoutManifest = () => JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

/** @param {string} site @returns {any} The manifest of the new site. */
const siteManifest = (site) => JSON.parse(readFileSync(join(site, 'package.json'), 'utf8'));

/** @param {ReturnType<typeof mustRun>} must */
async function installBuildCheck(must) {
  await must('npm', ['install']);
  await must('npm', ['run', 'build']);
  await must('npm', ['run', 'check']);
}

/**
 * The test of a release: the documented command, as a user runs it.
 *
 * @param {string} temp An empty directory to run the command in.
 * @param {string} tag The pushed tag, which the new site must pin.
 * @param {import('../../src/cli.js').Io} io
 * @param {InstallerRunner} run
 * @throws {Error} At the first step or assertion that fails.
 */
async function testRelease(temp, tag, io, run) {
  const site = join(temp, SITE);
  const must = mustRun(io, run, site);

  io.out('1. Run the documented command in an empty directory.\n');
  await must('shell', [INSTALL_COMMAND], { cwd: temp });

  io.out(`2. Check that the new site pins ${tag}.\n`);
  assert.equal(siteManifest(site).dependencies.coffer, `${checkoutManifest().repository.url}#${tag}`, 'the pin of the new site');

  io.out('3. Install, build and check.\n');
  await installBuildCheck(must);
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
  const must = mustRun(io, run, site);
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
  const { version, repository } = checkoutManifest();
  const manifest = siteManifest(site);
  assert.equal(manifest.dependencies.coffer, `${repository.url}#v${version}`, 'the pin of the new site');
  manifest.dependencies.coffer = `file:${relative(site, tarball).split(sep).join('/')}`;
  writeFileSync(join(site, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  io.out('4. Install, build and check.\n');
  await installBuildCheck(must);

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
 * @param {Record<string, string | undefined>} [env] Replaced in tests.
 * @returns {Promise<number>} 0 on success, 1 on a failure, 2 for a usage error.
 */
export async function main(args, io, run = runProgram, env = process.env) {
  const [mode] = args;
  if (args.length !== 1 || (mode !== 'pack' && mode !== 'tag')) {
    io.err(USAGE);
    return 2;
  }
  const tag = env.GITHUB_REF_NAME ?? '';
  if (mode === 'tag' && !tag.startsWith('v')) {
    io.err(`The mode tag needs the pushed v* tag in GITHUB_REF_NAME.\n${USAGE}`);
    return 2;
  }
  // The real path: Windows may give a short name for the temporary directory.
  const temp = realpathSync.native(mkdtempSync(join(tmpdir(), 'coffer-installer-')));
  try {
    if (mode === 'tag') await testRelease(temp, tag, io, run);
    else await testPackage(temp, io, run);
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
