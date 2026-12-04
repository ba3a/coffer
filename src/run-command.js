// Runs node, npm, npx, git and gh as child processes, without a shell.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { findExecutable } from './docs/sources.js';

/**
 * @typedef {'node' | 'npm' | 'npx' | 'git' | 'gh'} Program
 */

/**
 * @typedef {object} RunOptions
 * @property {string} cwd
 * @property {boolean} [capture] Collects the output; otherwise the child uses the terminal of coffer.
 * @property {Record<string, string>} [env] Added to the environment of the process.
 * @property {string} [input] Written to the standard input of the child, which is then closed.
 */

/**
 * @typedef {object} RunResult
 * @property {number} code Exit code; -1 when the program could not be started.
 * @property {string} stdout Empty unless captured.
 * @property {string} stderr
 * @property {string} [error] Why the program did not start.
 */

/** @typedef {(program: Program, args: string[], options: RunOptions) => Promise<RunResult>} Runner */

/**
 * @param {Program} program
 * @param {string[]} args
 * @param {{ platform?: NodeJS.Platform, execPath?: string, env?: Record<string, string | undefined> }} [system] Replaced in tests.
 * @returns {{ command: string, args: string[] }} What to spawn.
 * @throws {Error} When the program is not found.
 */
export function resolveProgram(program, args, system = {}) {
  const { platform = process.platform, execPath = process.execPath, env = process.env } = system;
  if (program === 'node') return { command: execPath, args };
  // npm.cmd and npx.cmd cannot be spawned without a shell.
  if ((program === 'npm' || program === 'npx') && platform === 'win32') {
    const file = `${program}-cli.js`;
    const own = env.npm_execpath;
    const beside = join(dirname(execPath), 'node_modules', 'npm', 'bin', file);
    const mine = own && basename(own) === 'npm-cli.js' ? join(dirname(own), file) : undefined;
    const script = [mine, beside].find((path) => path && existsSync(path));
    if (!script) throw new Error(`${program} was not found: there is no ${beside}`);
    return { command: execPath, args: [script, ...args] };
  }
  // By its absolute path: Windows would otherwise look in the working directory first.
  const command = findExecutable(program, env.PATH, platform);
  if (command === null) throw new Error(`${program} was not found on the PATH`);
  return { command, args };
}

/** @type {Runner} */
export function runCommand(program, args, { cwd, capture = false, env, input }) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    /** @param {unknown} error */
    const failed = (error) =>
      resolve({ code: -1, stdout, stderr, error: error instanceof Error ? error.message : String(error) });
    /** @type {import('node:child_process').ChildProcess} */
    let child;
    try {
      const found = resolveProgram(program, args);
      child = spawn(found.command, found.args, {
        cwd,
        env: { ...process.env, ...env },
        stdio: [
          input !== undefined ? 'pipe' : capture ? 'ignore' : 'inherit',
          capture ? 'pipe' : 'inherit',
          capture ? 'pipe' : 'inherit',
        ],
      });
    } catch (error) {
      failed(error);
      return;
    }
    // Ctrl+C reaches a child on the same terminal too: wait until it has stopped.
    const wait = () => {};
    const forward = () => void child.kill('SIGTERM');
    if (!capture) {
      process.on('SIGINT', wait);
      process.on('SIGTERM', forward);
    }
    const release = () => {
      process.off('SIGINT', wait);
      process.off('SIGTERM', forward);
    };
    // A child that ends without reading says why with its exit code.
    child.stdin?.on('error', () => {}).end(input);
    child.stdout?.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
    child.stderr?.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
    child.on('error', (error) => {
      release();
      failed(error);
    });
    child.on('close', (code) => {
      release();
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}
