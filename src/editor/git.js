import { spawn } from 'node:child_process';

/**
 * Runs `git` as a child process for the editor's Publish. It uses the user's
 * own git configuration, credential helper and hooks. It never asks for a
 * password: `GIT_TERMINAL_PROMPT=0` makes git fail at once instead.
 */

/**
 * @typedef {object} GitResult
 * @property {number} code Exit code; -1 when git could not be started.
 * @property {string} stdout
 * @property {string} stderr
 * @property {boolean} missing True when the `git` program was not found.
 */

/**
 * @param {string[]} args Arguments after `git`.
 * @param {object} options
 * @param {string} options.cwd
 * @param {NodeJS.ProcessEnv} [options.env] Replaces the environment of the process; `GIT_TERMINAL_PROMPT=0` is always set.
 * @param {boolean} [options.literal] Reads pathspecs literally (no globs); `git check-ignore` does not support it.
 * @returns {Promise<GitResult>}
 */
export function git(args, { cwd, env = process.env, literal = true }) {
  return new Promise((resolve) => {
    /** @type {Buffer[]} */
    const out = [];
    /** @type {Buffer[]} */
    const err = [];
    let child;
    try {
      child = spawn('git', [...(literal ? ['--literal-pathspecs'] : []), ...args], {
        cwd,
        env: { ...env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      resolve({ code: -1, stdout: '', stderr: String(error), missing: true });
      return;
    }
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    child.on('error', (error) => {
      const missing = 'code' in error && error.code === 'ENOENT';
      resolve({ code: -1, stdout: '', stderr: error.message, missing });
    });
    child.on('close', (code) => {
      resolve({
        code: code ?? -1,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
        missing: false,
      });
    });
  });
}

/**
 * @typedef {object} StatusEntry
 * @property {string} path Path relative to the top of the repository, with `/`.
 * @property {'new' | 'changed' | 'deleted' | 'renamed'} status
 * @property {boolean} untracked
 */

/**
 * Parses the output of `git status --porcelain -z`.
 *
 * @param {string} output
 * @returns {StatusEntry[]}
 */
export function parseStatus(output) {
  const parts = output.split('\0');
  /** @type {StatusEntry[]} */
  const entries = [];
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (part.length < 4) continue;
    const xy = part.slice(0, 2);
    const path = part.slice(3);
    if (xy.includes('R') || xy.includes('C')) {
      // The next item is the old path.
      index += 1;
      entries.push({ path, status: 'renamed', untracked: false });
    } else if (xy === '??') {
      entries.push({ path, status: 'new', untracked: true });
    } else if (xy.includes('D')) {
      entries.push({ path, status: 'deleted', untracked: false });
    } else if (xy.includes('A')) {
      entries.push({ path, status: 'new', untracked: false });
    } else {
      entries.push({ path, status: 'changed', untracked: false });
    }
  }
  return entries;
}
