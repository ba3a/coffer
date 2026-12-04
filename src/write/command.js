// `coffer write`: the logic of the writer's launchers.
//
// `npm install` replaces the running engine, so this module and everything it
// imports must be loaded before that, and must not use a third-party package:
// a loaded native module would lock its files on Windows.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { runCommand } from '../run-command.js';
import { cofferSpec, installReason, LOCK_FILE, parseJson } from './state.js';

const COMMIT_MESSAGE = 'chore: Update the coffer lock file';

/** A failure that ends the command with exit code 1; its message is for the writer. */
class WriteError extends Error {}

/**
 * @param {string} version A Node.js version such as `24.1.0`.
 * @param {string} range `engines.node`, in the form `>=24` or `>=24.1.0`.
 * @returns {boolean} True also for a range of another form, which npm judges.
 */
function satisfies(version, range) {
  const minimum = /^>=\s*(\d+(?:\.\d+)*)$/.exec(range.trim())?.[1];
  return minimum === undefined || version.localeCompare(minimum, 'en', { numeric: true }) >= 0;
}

/**
 * @param {import('../run-command.js').Runner} run
 * @param {string} dir
 */
function gitIn(run, dir) {
  /** @param {string[]} args @param {Record<string, string>} [env] */
  const call = (args, env) => run('git', args, { cwd: dir, capture: true, env: { GIT_TERMINAL_PROMPT: '0', ...env } });

  /** @param {string[]} args @param {import('../run-command.js').RunResult} result */
  const failure = (args, result) =>
    new WriteError(`git ${args.join(' ')} failed:\n${(result.error ?? `${result.stdout}${result.stderr}`).trimEnd()}`);

  /**
   * @param {string[]} args
   * @param {number[]} [codes] The exit codes that are answers.
   */
  const must = async (args, codes = [0]) => {
    const result = await call(args);
    if (!codes.includes(result.code)) throw failure(args, result);
    return result;
  };

  return {
    must,
    /** @returns {Promise<boolean>} Whether the folder is in the working tree of a repository. */
    async inRepository() {
      const args = ['rev-parse', '--is-inside-work-tree'];
      // The message is read below, so it must not be translated.
      const result = await call(args, { LC_ALL: 'C' });
      if (result.code === 0) return result.stdout.trim() === 'true';
      if (result.stderr.includes('not a git repository')) return false;
      throw failure(args, result);
    },
    /**
     * @param {string} file
     * @returns {Promise<boolean>} Whether HEAD holds the file.
     */
    async inHead(file) {
      const head = await must(['rev-parse', '--verify', '--quiet', 'HEAD'], [0, 1]);
      if (head.code !== 0) return false;
      return (await must(['ls-tree', '--name-only', 'HEAD', '--', file])).stdout.trim() !== '';
    },
  };
}

/** @typedef {ReturnType<typeof gitIn>} Git */

/** @param {Git} git */
async function lockChanged(git) {
  if (!(await git.inHead(LOCK_FILE))) return true;
  return (await git.must(['diff', '--quiet', 'HEAD', '--', LOCK_FILE], [0, 1])).code === 1;
}

/**
 * @param {Git} git
 * @param {string} dir
 */
async function pinChanged(git, dir) {
  if (!(await git.inHead('package.json'))) return true;
  const committed = parseJson((await git.must(['show', 'HEAD:./package.json'])).stdout);
  return cofferSpec(committed) !== cofferSpec(parseJson(readFileSync(join(dir, 'package.json'), 'utf8')));
}

/**
 * Commits the lock file, and package.json with it when the pin changed. Naming
 * the paths keeps everything else that is staged out of the commit.
 *
 * @param {Git} git
 * @param {string} dir
 * @returns {Promise<string[]>} The committed files.
 */
async function commitLock(git, dir) {
  const paths = (await pinChanged(git, dir)) ? [LOCK_FILE, 'package.json'] : [LOCK_FILE];
  await git.must(['add', '--', ...paths]);
  await git.must(['commit', '--only', '-m', COMMIT_MESSAGE, '--', ...paths]);
  return paths;
}

/**
 * @param {boolean} checkOnly
 * @param {import('../cli.js').Io} io
 * @param {NonNullable<import('../cli.js').Services['write']>} services
 * @returns {Promise<number>}
 */
async function write(checkOnly, io, services) {
  const dir = services.cwd ?? process.cwd();
  const run = services.run ?? runCommand;
  if (!existsSync(join(dir, 'coffer.yaml')) || !existsSync(join(dir, 'package.json'))) {
    throw new WriteError(`run it in the folder of a site, which has coffer.yaml and package.json (this is ${dir})`);
  }

  const engine = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  const node = services.nodeVersion ?? process.versions.node;
  /** @type {string[]} */
  const missing = [];
  if (!satisfies(node, engine.engines.node)) {
    missing.push(`Node.js ${engine.engines.node} is needed, and this is ${node}. Get it from https://nodejs.org.`);
  }
  const version = await run('git', ['--version'], { cwd: dir, capture: true });
  if (version.code !== 0) {
    missing.push(`git is needed and does not run (${(version.error ?? version.stderr).trim()}). Get it from https://git-scm.com.`);
  }
  if (missing.length > 0) throw new WriteError(missing.join('\n'));

  let installed = false;
  const reason = installReason(dir);
  if (reason !== null) {
    io.out(`Running npm install: ${reason}.\n`);
    const result = await run('npm', ['install'], { cwd: dir });
    if (result.code !== 0) throw new WriteError(`npm install failed${result.error ? `: ${result.error}` : ''}`);
    installed = true;
  }

  const coffer = join(dir, 'node_modules', 'coffer', 'bin', 'coffer.js');
  /** @param {string[]} args */
  const engineRun = (args) => run('node', [coffer, ...args], { cwd: dir });

  const git = gitIn(run, dir);
  const repository = await git.inRepository();
  // The launcher may have installed before this command, so git decides.
  if (repository ? await lockChanged(git) : installed) {
    for (const step of ['build', 'check']) {
      const result = await engineRun([step]);
      if (result.code !== 0) {
        throw new WriteError(`${step} failed${result.error ? `: ${result.error}` : ''}. Nothing was committed.`);
      }
    }
    if (repository) {
      const paths = await commitLock(git, dir);
      io.out(`Committed ${paths.join(' and ')}.\n`);
    }
  }

  if (checkOnly) return 0;
  const dev = await engineRun(['dev', '--edit', '--open']);
  if (dev.error) throw new WriteError(`cannot start the editor: ${dev.error}`);
  return dev.code;
}

/**
 * @param {string[]} args Arguments after `write`.
 * @param {import('../cli.js').Io} io
 * @param {import('../cli.js').Services} [services]
 * @returns {Promise<number>} The exit code of `dev`; 0 after `--check-only`, 1 on a failure, 2 for a usage error.
 */
export async function runWrite(args, io, services = {}) {
  const unknown = args.find((arg) => arg !== '--check-only');
  if (unknown !== undefined) {
    io.err(`coffer: unexpected argument "${unknown}"\n`);
    return 2;
  }
  try {
    return await write(args.length > 0, io, services.write ?? {});
  } catch (error) {
    if (!(error instanceof WriteError)) throw error;
    io.err(`coffer write: ${error.message}\n`);
    return 1;
  }
}
