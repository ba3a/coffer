/**
 * What Publish is asked to commit is what git commits, under the names on disk.
 * git can leave a file out, or keep an old name of it, without an error: after
 * a rename that only changes the case or the Unicode form (of the file or a
 * folder above it), for a repository inside a folder, and for a file whose
 * changes it is told to ignore. Publish refuses all of these.
 *
 * A message gives a command only when it is safe to run as it is: it changes,
 * stages and commits nothing but the files it is about, in sh, PowerShell and cmd.
 */

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

import { git } from './git.js';
import { holds, isThere } from './publish-document.js';

/** @typedef {(args: string[], cwd?: string) => Promise<import('./git.js').GitResult>} Run */
/** @typedef {{ code: string, message: string }} Problem */

/**
 * @param {string} path
 * @returns {string} The real path; of a path that is gone, below its nearest folder that is there.
 */
export function real(path) {
  try {
    return realpathSync.native(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(real(parent), basename(path));
  }
}

/** @param {string} path @returns {boolean} */
function isLink(path) {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * @param {string} toplevel
 * @param {string} path
 * @returns {string} The path as git names it: relative, with `/`. A link is named, not followed.
 */
export function repositoryPath(toplevel, path) {
  const named = isLink(path) ? join(real(dirname(path)), basename(path)) : real(path);
  return relative(toplevel, named).split(sep).join('/');
}

/**
 * @param {Run} run
 * @param {string[]} args
 * @param {string} toplevel
 * @returns {Promise<string[]>} The entries of a `-z` output. A failure throws: an empty list would drop files.
 */
async function list(run, args, toplevel) {
  const result = await run(args, toplevel);
  if (result.code !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.trim()}`);
  return result.stdout.split('\0').filter((entry) => entry !== '');
}

/** @param {Run} run @param {string} key @param {string} toplevel */
async function isSet(run, key, toplevel) {
  return (await run(['config', '--type=bool', '--get', key], toplevel)).stdout.trim() === 'true';
}

/**
 * @param {Run} run
 * @param {string} toplevel
 * @returns {Promise<(name: string) => string>} The form in which git records a name of the disk.
 */
async function recorder(run, toplevel) {
  const composed = process.platform === 'darwin' && (await isSet(run, 'core.precomposeunicode', toplevel));
  return (name) => (composed ? name.normalize('NFC') : name);
}

/**
 * @param {string} text A path for a command, between double quotes.
 * @returns {boolean} Whether no shell reads anything into it.
 */
export function plainInQuotes(text) {
  return /^[\p{L}\p{M}\p{N} ._/()[\]{}+,=@#&;'~^-]+$/u.test(text);
}

/** @param {string} name */
const fold = (name) => name.normalize('NFC').toLowerCase();

/**
 * Compares the names that git has, in the index and in HEAD, with the names on
 * disk. `git mv` alone is not enough: `git commit --only` keeps the old name.
 *
 * @param {Run} run
 * @param {string} toplevel
 * @param {string[]} specs Paths of {@link repositoryPath}.
 * @returns {Promise<Problem | null>}
 */
export async function misnamed(run, toplevel, specs) {
  const record = await recorder(run, toplevel);
  const ignoresCase = await isSet(run, 'core.ignorecase', toplevel);
  const indexed = await list(run, ['ls-files', '-z'], toplevel);
  const inHead = new Set(await list(run, ['ls-tree', '-r', '-z', '--name-only', 'HEAD'], toplevel));
  const known = new Set([...indexed, ...inHead]);
  /** @type {Map<string, Map<string, string>>} The names in a folder: folded to recorded. */
  const folders = new Map();
  /** @param {string} folder */
  const namesIn = (folder) => {
    let names = folders.get(folder);
    if (names === undefined) {
      names = new Map();
      try {
        for (const name of readdirSync(join(toplevel, folder))) {
          names.set(record(name), record(name));
          if (!names.has(fold(name))) names.set(fold(name), record(name));
        }
      } catch {
        // Not a folder: nothing is in it.
      }
      folders.set(folder, names);
    }
    return names;
  };
  /** @param {string[]} parts @returns {string[]} The names as the disk has them; a name that is gone stays. */
  const diskParts = (parts) =>
    parts.map((part, at) => {
      const names = namesIn(parts.slice(0, at).join('/'));
      return names.get(part) ?? names.get(fold(part)) ?? part;
    });
  /** @param {Iterable<string>} entries @param {string} path */
  const has = (entries, path) => {
    for (const entry of entries) if (entry === path || entry.startsWith(`${path}/`)) return true;
    return false;
  };
  const wanted = specs.map((spec) => spec.split('/'));
  for (const name of known) {
    const parts = name.split('/');
    for (const spec of wanted) {
      // Only the folders above a path, the path itself and what lies below it matter.
      let shared = 0;
      while (shared < spec.length && shared < parts.length && fold(parts[shared]) === fold(spec[shared])) shared += 1;
      if (shared === 0) continue;
      // Publish commits the entry itself, or only shares folders above it.
      const below = shared === spec.length;
      // Without "core.ignorecase", git records a new file under its name on disk.
      if (!below && !ignoresCase) continue;
      const disk = diskParts(parts);
      // HEAD has both names: a leftover from a machine that tells them apart, not a rename.
      if (below && inHead.has(name) && disk.join('/') !== name && inHead.has(disk.join('/'))) continue;
      for (let index = 0; index < (below ? parts.length : shared); index += 1) {
        const names = namesIn(parts.slice(0, index).join('/'));
        if (names.get(parts[index]) === parts[index]) continue;
        const prefix = parts.slice(0, index + 1).join('/');
        const onDisk = names.get(fold(parts[index]));
        // Gone for good is a deletion, which git finds by the old name only.
        const resolves = onDisk !== undefined && isThere(join(toplevel, prefix));
        const dropped = !resolves && ignoresCase && below && spec.some((part, at) => part !== parts[at]);
        if (!resolves && !dropped) break;
        const now = [...disk.slice(0, index), resolves ? onDisk : spec[index]].join('/');
        // A folder above that git also has under the name on disk: git records that one.
        if (!below && has(known, now)) continue;
        return { code: 'name-mismatch', message: renamed(prefix, now, { gone: !resolves, staged: has(indexed, now) && !has(indexed, prefix) }) };
      }
    }
  }
  return null;
}

/**
 * @param {string} prefix The name that git has.
 * @param {string} now
 * @param {{ gone: boolean, staged: boolean }} state
 * @returns {string} What is wrong and what to do.
 */
function renamed(prefix, now, { gone, staged }) {
  const differ = 'The names differ only in case or Unicode form';
  if (gone) {
    const what = `git has "${prefix}", which is deleted, but the name is now "${now}". ${differ}, so git would not commit the deletion.`;
    if (!plainInQuotes(prefix)) return `${what} Commit the deletion in git yourself, then publish again.`;
    return `${what} Commit the deletion first, then publish again. In a terminal at the top of the repository, run: git --literal-pathspecs commit -m "Delete old files" -- "${prefix}"`;
  }
  const what = `git has "${prefix}", but the name is now "${now}". ${differ}, so git would keep the old name or leave the file out.`;
  // Only a commit of all that is staged records a new case, so no command is safe.
  if (staged) return `${what} The new name is staged but not committed. Commit the rename in git yourself, then publish again.`;
  return `${what} Rename "${now}" back to "${prefix}", or commit the new name in git yourself. Then publish again.`;
}

/**
 * @param {string} toplevel
 * @param {string} path Relative, with `/`.
 * @param {(path: string) => 'link' | 'submodule' | undefined} entry What git has under exactly this name.
 * @returns {string[]} The files and links at and below the path, by their names on disk.
 */
function filesAt(toplevel, path, entry) {
  const full = join(toplevel, path);
  let info;
  try {
    info = lstatSync(full);
    // git records a symbolic link, but adds the files below a Windows junction.
    if (info.isSymbolicLink() && entry(path) === undefined) info = statSync(full);
  } catch {
    return info === undefined ? [] : [path];
  }
  // git records a submodule as one entry.
  if (!info.isDirectory() || entry(path) === 'submodule') return [path];
  return readdirSync(full)
    .filter((name) => name.toLowerCase() !== '.git')
    .flatMap((name) => filesAt(toplevel, `${path}/${name}`, entry));
}

/**
 * @param {Run} run
 * @param {string} toplevel
 * @returns {Promise<Set<string>>} The paths of the submodules that `.gitmodules` names.
 */
async function submodules(run, toplevel) {
  if (!existsSync(join(toplevel, '.gitmodules'))) return new Set();
  const result = await run(['config', '-z', '-f', '.gitmodules', '--get-regexp', '^submodule\\..*\\.path$'], toplevel);
  // 1 says that no key matches.
  if (result.code > 1) throw new Error(`git config failed: ${result.stderr.trim()}`);
  return new Set(result.stdout.split('\0').filter((item) => item !== '').map((item) => item.slice(item.indexOf('\n') + 1)));
}

/**
 * @param {Run} run
 * @param {string} toplevel
 * @param {string[]} specs
 * @returns {Promise<string[]>} The entries whose changes git ignores: "assume-unchanged" or "skip-worktree".
 */
async function flaggedPaths(run, toplevel, specs) {
  // A lower-case tag is "assume-unchanged", "S" is "skip-worktree".
  return (await list(run, ['ls-files', '-z', '-v', '--', ...specs], toplevel))
    .filter((entry) => entry[0] === 'S' || entry[0] !== entry[0].toUpperCase())
    .map((entry) => entry.slice(2));
}

/**
 * A file that git would not stage, although it changed.
 *
 * @param {Run} run
 * @param {string} toplevel
 * @param {string[]} specs
 * @returns {Promise<Problem | null>}
 */
export async function frozen(run, toplevel, specs) {
  for (const path of await flaggedPaths(run, toplevel, specs)) {
    if (!isThere(join(toplevel, path))) continue;
    const indexed = (await list(run, ['ls-files', '-z', '--stage', '--', path], toplevel))[0]?.split(/[ \t]/)[1];
    const hash = await run(['hash-object', '--', path], toplevel);
    if (hash.stdout.trim() === indexed) continue;
    const what = `git is told to ignore the changes of "${path}".`;
    const clear = plainInQuotes(path)
      ? `Then publish again. In a terminal at the top of the repository, run: git update-index --no-assume-unchanged --no-skip-worktree -- "${path}"`
      : 'Clear its "assume-unchanged" and "skip-worktree" flags, then publish again.';
    return { code: 'not-staged', message: `${what} ${clear}` };
  }
  return null;
}

/**
 * Whether the index holds exactly the files of the paths, as they are on disk.
 * Files that git ignores and does not track stay out.
 *
 * @param {Run} run
 * @param {string} toplevel
 * @param {string[]} specs
 * @param {string} file The document file, relative.
 * @returns {Promise<Problem | null>}
 */
export async function unstaged(run, toplevel, specs, file) {
  const record = await recorder(run, toplevel);
  const refuse = (/** @type {string} */ message) => ({ code: 'not-staged', message });
  const ignored = await list(run, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', ...specs], toplevel);
  const isIgnored = (/** @type {string} */ path) =>
    ignored.some((entry) => entry === path || (entry.endsWith('/') && path.startsWith(entry)));
  /** @type {Map<string, string>} The entries of the index: path to mode. */
  const indexed = new Map();
  for (const entry of await list(run, ['ls-files', '-z', '--stage', '--', ...specs], toplevel)) {
    const tab = entry.indexOf('\t');
    indexed.set(entry.slice(tab + 1), entry.slice(0, tab).split(' ')[0]);
  }
  const registered = await submodules(run, toplevel);
  const entry = (/** @type {string} */ path) => {
    const mode = indexed.get(record(path));
    if (mode === '160000') return registered.has(record(path)) ? 'submodule' : undefined;
    return mode === '120000' ? 'link' : undefined;
  };
  const onDisk = new Set(specs.flatMap((spec) => filesAt(toplevel, spec, entry)).map(record).filter((path) => !isIgnored(path)));
  const flagged = await flaggedPaths(run, toplevel, specs);
  for (const path of new Set([record(file), ...onDisk])) {
    if (!indexed.has(path)) {
      return refuse(
        `git would leave "${path}" out of the commit or record another name for it, as for a file of a repository inside a folder. Move it out, or publish from a terminal.`,
      );
    }
  }
  for (const path of indexed.keys()) {
    // A sparse checkout leaves files out on purpose.
    if (!onDisk.has(path) && !flagged.includes(path)) {
      return refuse(`git has "${path}", which is not on disk under this name. Publish from a terminal.`);
    }
  }
  return null;
}

/**
 * The document file as git commits it. A link to a file outside the paths would
 * commit the link, not the text.
 *
 * @param {string} toplevel
 * @param {string} file
 * @param {string[]} paths Absolute paths that are committed.
 * @returns {Problem | null}
 */
export function linkedAway(toplevel, file, paths) {
  const target = real(file);
  const named = join(toplevel, ...repositoryPath(toplevel, file).split('/'));
  if (named === target || paths.some((path) => holds(join(toplevel, ...repositoryPath(toplevel, path).split('/')), target))) return null;
  return { code: 'not-staged', message: `"${repositoryPath(toplevel, file)}" is a link, so git would commit the link and not the text. Publish from a terminal.` };
}

/**
 * @param {Run} run
 * @param {string} toplevel
 * @returns {Promise<string>} The index file.
 */
export async function indexFile(run, toplevel) {
  const result = await run(['rev-parse', '--git-path', 'index'], toplevel);
  if (result.code !== 0) throw new Error(`git rev-parse failed: ${result.stderr.trim()}`);
  return resolve(toplevel, result.stdout.trim());
}

/**
 * Puts the index back, under the lock of git.
 *
 * @param {string} index
 * @param {Buffer} before
 * @returns {boolean} False when another git command holds the lock; the index is left as it is.
 */
export function restoreIndex(index, before) {
  if (readFileSync(index).equals(before)) return true;
  const lock = `${index}.lock`;
  try {
    writeFileSync(lock, before, { flag: 'wx' });
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'EEXIST') return false;
    throw error;
  }
  try {
    renameSync(lock, index);
  } catch (error) {
    rmSync(lock, { force: true });
    throw error;
  }
  return true;
}

/**
 * Stages the paths into a copy of the index and checks the result, so Publish
 * can refuse before it changes anything.
 *
 * @param {object} options
 * @param {Run} options.run
 * @param {string} options.toplevel
 * @param {string[]} options.specs
 * @param {string} options.file The document file, relative.
 * @param {NodeJS.ProcessEnv} [options.env]
 * @returns {Promise<Problem | null>}
 */
export async function dryRun({ run, toplevel, specs, file, env = process.env }) {
  const folder = await mkdtemp(join(tmpdir(), 'coffer-publish-index-'));
  try {
    const index = join(folder, 'index');
    await copyFile(await indexFile(run, toplevel), index);
    const stuck = await frozen(run, toplevel, specs);
    if (stuck !== null) return stuck;
    /** @type {Run} */
    const copy = (args, cwd = toplevel) => git(args, { cwd, env: { ...env, GIT_INDEX_FILE: index } });
    const present = [];
    for (const spec of specs) {
      if (isThere(join(toplevel, spec)) || (await list(copy, ['ls-files', '-z', '--', spec], toplevel)).length > 0) present.push(spec);
    }
    const added = await copy(['add', '-A', '--', ...present]);
    if (added.code !== 0) return { code: 'not-staged', message: `git add fails: ${added.stderr.trim()}` };
    return await unstaged(copy, toplevel, specs, file);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
