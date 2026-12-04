import { spawn as nodeSpawn } from 'node:child_process';
import { win32 } from 'node:path';

/**
 * Opens an address in the default browser (`coffer dev --edit --open`).
 */

/**
 * Opens an address; a thrown error or a rejection means that it could not.
 *
 * @typedef {(url: string) => void | Promise<void>} Opener
 */

/**
 * The part of `spawn` that is used here.
 *
 * @typedef {(command: string, args: readonly string[], options: import('node:child_process').SpawnOptions) => Pick<import('node:child_process').ChildProcess, 'once' | 'unref'>} Spawn
 */

/**
 * @param {string} url
 * @param {NodeJS.Platform} [platform]
 * @param {Record<string, string | undefined>} [env]
 * @returns {{ command: string, args: string[] }} The program of the system that opens `url`.
 */
export function openCommand(url, platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    // By its absolute path: Windows would otherwise look in the working directory first.
    const system = env.SystemRoot ?? env.windir ?? 'C:\\Windows';
    return { command: win32.join(system, 'System32', 'rundll32.exe'), args: ['url.dll,FileProtocolHandler', url] };
  }
  return { command: platform === 'darwin' ? 'open' : 'xdg-open', args: [url] };
}

/**
 * Starts the opener without a shell, which could read characters of the address
 * as its own, and detached, so that a browser it starts outlives coffer.
 *
 * @param {string} url
 * @param {{ platform?: NodeJS.Platform, spawn?: Spawn }} [options] Replaced in tests.
 * @returns {Promise<void>} Resolves when the opener has exited with code 0.
 */
export function openUrl(url, options = {}) {
  const { command, args } = openCommand(url, options.platform);
  const spawn = options.spawn ?? nodeSpawn;
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with code ${code}`));
    });
    child.unref();
  });
}
