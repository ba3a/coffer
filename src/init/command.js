// `coffer init`: makes a new site from the template. It runs no git, npm or network operation.
import { closeSync, fchmodSync, mkdirSync, openSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';

import { CONFIG_FILE_NAME, ConfigError, normalizeConfig } from '../config.js';
import { findRefusals } from './safety.js';
import { renderTemplate } from './template.js';

/** The `baseUrl` of a site made without `--url`. Nothing is deployed there. */
export const PLACEHOLDER_URL = 'https://example.org';

const DEFAULT_VALUES = { title: 'My blog', url: PLACEHOLDER_URL, lang: 'en', timezone: 'UTC' };

/** @type {Record<string, keyof typeof DEFAULT_VALUES>} */
const VALUED = { '--title': 'title', '--url': 'url', '--lang': 'lang', '--timezone': 'timezone' };

/** The option that fills each site key, to name it in a message. */
const OPTION_OF_KEY = new Map([
  ['title', '--title'],
  ['baseUrl', '--url'],
  ['lang', '--lang'],
  ['timezone', '--timezone'],
]);

/**
 * Reads the arguments of `coffer init`.
 *
 * @param {string[]} args
 * @returns {{ dir: string, values: typeof DEFAULT_VALUES, dryRun: boolean } | { error: string }}
 */
export function parseInitArgs(args) {
  const values = { ...DEFAULT_VALUES };
  /** @type {string | undefined} */
  let dir;
  let dryRun = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--dry-run') {
      dryRun = true;
      continue;
    }
    if (!arg.startsWith('-')) {
      if (dir !== undefined || arg === '') return { error: `unexpected argument "${arg}"` };
      dir = arg;
      continue;
    }
    const equals = arg.indexOf('=');
    const flag = equals < 0 ? arg : arg.slice(0, equals);
    if (!Object.hasOwn(VALUED, flag)) return { error: `unexpected argument "${arg}"` };
    let value = equals < 0 ? undefined : arg.slice(equals + 1);
    // A following option is not a value: `--title --dry-run` must not write a site.
    if (equals < 0 && !args[i + 1]?.startsWith('--')) {
      i += 1;
      value = args[i];
    }
    if (value === undefined || value === '') return { error: `${flag} needs a value` };
    values[VALUED[flag]] = value;
  }
  return { dir: dir ?? '.', values, dryRun };
}

/**
 * Loads the rendered configuration, so that a bad value is found before anything is written.
 *
 * @param {string} dir
 * @param {{ path: string, content: string | Buffer }[]} files
 * @returns {string[]} One message per problem.
 */
function findValueProblems(dir, files) {
  const config = parse(String(files.find((file) => file.path === CONFIG_FILE_NAME)?.content));
  try {
    normalizeConfig(config, { file: join(resolve(dir), CONFIG_FILE_NAME), label: CONFIG_FILE_NAME });
    return [];
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    return error.errors.map((problem) =>
      problem.replace(/^coffer\.yaml: sites\[0\]\.(\w+)/, (whole, key) => OPTION_OF_KEY.get(key) ?? whole),
    );
  }
}

/**
 * @param {string} path Target name of the file.
 * @param {string | Buffer} content Text, or the bytes of a binary file.
 * @returns {Buffer} The bytes to write, whatever line endings the checkout of the engine has.
 */
function toBytes(path, content) {
  if (typeof content !== 'string') return content;
  const ending = path.endsWith('.cmd') ? '\r\n' : '\n';
  return Buffer.from(content.replace(/\r\n?|\n/g, ending), 'utf8');
}

/**
 * @typedef {(file: number, content: Buffer) => void} WriteContent Fills a file that was just created.
 */

/**
 * Creates the files of a site without replacing anything. After a failure it
 * removes the files and directories that this call made, and nothing else.
 *
 * @param {string} dir
 * @param {{ path: string, content: string | Buffer }[]} files
 * @param {WriteContent} [write]
 * @throws The error of the failed operation. Its `leftovers` lists what could not be removed.
 */
export function writeSite(dir, files, write = writeFileSync) {
  const root = resolve(dir);
  /** @type {{ path: string, remove: (path: string) => void }[]} */
  const made = [];

  /** @param {string} path */
  const makeDirectory = (path) => {
    if (statSync(path, { throwIfNoEntry: false })?.isDirectory()) return;
    if (dirname(path) !== path) makeDirectory(dirname(path));
    mkdirSync(path);
    made.push({ path, remove: rmdirSync });
  };

  try {
    makeDirectory(root);
    for (const file of files) {
      const path = join(root, ...file.path.split('/'));
      makeDirectory(dirname(path));
      const descriptor = openSync(path, 'wx');
      made.push({ path, remove: unlinkSync });
      try {
        write(descriptor, toBytes(file.path, file.content));
        // Set after creation, so that the umask does not take the bits away.
        if (file.path.endsWith('.sh')) fchmodSync(descriptor, 0o755);
      } finally {
        closeSync(descriptor);
      }
    }
  } catch (error) {
    /** @type {string[]} */
    const leftovers = [];
    for (const { path, remove } of made.reverse()) {
      try {
        remove(path);
      } catch {
        leftovers.push(path);
      }
    }
    throw Object.assign(/** @type {Error} */ (error), { leftovers });
  }
}

/**
 * @param {string} dir The directory as the user typed it.
 * @returns {string} The commands that follow `init`.
 */
function nextSteps(dir) {
  // `.\write.cmd` runs in the Command Prompt and in PowerShell; `sh` needs no executable bit.
  const steps = [process.platform === 'win32' ? '.\\write.cmd' : 'sh write.sh'];
  // A backslash is quoted too: a POSIX shell on Windows removes an unquoted one.
  if (resolve(dir) !== process.cwd()) steps.unshift(/^[\w./:~-]+$/.test(dir) ? `cd ${dir}` : `cd "${dir}"`);
  const list = steps.map((step) => `  ${step}\n`).join('');
  return `Next steps:\n${list}The launcher installs coffer when it is missing and opens the editor.\n`;
}

/** @param {unknown} error */
const describe = (error) => (error instanceof Error ? error.message : String(error));

/**
 * @param {string[]} args Arguments after `init`.
 * @param {import('../cli.js').Io} io
 * @param {import('../cli.js').Services} services
 * @returns {number} 0 on success, 1 when nothing could be written, 2 for a usage error.
 */
export function runInit(args, io, services) {
  const parsed = parseInitArgs(args);
  if ('error' in parsed) {
    io.err(`coffer: ${parsed.error}\n`);
    return 2;
  }
  const { dir, values, dryRun } = parsed;
  const files = renderTemplate(values);
  const problems = findValueProblems(dir, files);
  if (problems.length > 0) {
    io.err(problems.map((problem) => `coffer: ${problem}\n`).join(''));
    return 2;
  }

  const targets = files.map((file) => file.path).sort();
  /** @type {import('./safety.js').Refusal[]} */
  let refusals;
  try {
    refusals = findRefusals(dir, targets);
  } catch (error) {
    io.err(`coffer init: cannot check ${resolve(dir)}, nothing was written: ${describe(error)}\n`);
    return 1;
  }
  if (refusals.length > 0) {
    io.err('coffer init: nothing was written.\n');
    for (const { reason, paths } of refusals) io.err(`${reason}:\n${paths.map((path) => `  ${path}\n`).join('')}`);
    return 1;
  }

  const list = targets.map((target) => `  ${target}\n`).join('');
  if (dryRun) {
    io.out(`init would write ${targets.length} files in ${resolve(dir)}:\n${list}Nothing was written.\n`);
    return 0;
  }
  try {
    writeSite(dir, files, services.init?.write);
  } catch (error) {
    const { leftovers } = /** @type {{ leftovers: string[] }} */ (error);
    io.err(`coffer init: cannot write the site: ${describe(error)}\n`);
    io.err(
      leftovers.length === 0
        ? 'What this run made is removed.\n'
        : `Not removed:\n${leftovers.map((path) => `  ${path}\n`).join('')}`,
    );
    return 1;
  }
  io.out(`Created a new site in ${resolve(dir)}:\n${list}\n${nextSteps(dir)}`);
  return 0;
}
