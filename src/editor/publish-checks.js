import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';

import { buildSites } from '../build.js';
import { compileGlob } from '../core/glob.js';
import { matchesAny, scanOriginals } from '../media/paths.js';
import { resolveNow } from '../plugins/api.js';
import { git, parseStatus } from './git.js';
import { holds, isThere } from './publish-document.js';
import { dryRun, linkedAway, misnamed, real, repositoryPath } from './publish-names.js';

/**
 * The checks the editor makes before Publish writes anything: the state of
 * the git repository, the files that would be committed and the message.
 */

/** GitHub refuses files larger than this. */
export const GITHUB_FILE_LIMIT = 100 * 1024 * 1024;

/**
 * @typedef {object} PublishFile
 * @property {string} path Path relative to the top of the repository, with `/`.
 * @property {'new' | 'changed' | 'deleted' | 'renamed' | 'lock'} status `lock` is the lock file of the media originals when it has no changes yet; Publish writes it.
 */

/**
 * @typedef {object} PublishChecks
 * @property {true} ok
 * @property {string} branch
 * @property {string} upstream Such as `origin/main`.
 * @property {string} remote
 * @property {PublishFile[]} files The files of the document (and the lock file) that Publish commits.
 * @property {PublishFile[]} others Other changes that Publish does not commit.
 * @property {'Publish' | 'Update'} prefix
 * @property {string} message The suggested commit message.
 * @property {import('../report.js').ReportIssue[]} warnings Warnings of the production build; they need one more click.
 * @property {boolean} draft True when the kind says so, as for a post with `draft: true`.
 * @property {string | null} scheduled The date of the document (ISO 8601) when it lies after now, else null.
 */

/**
 * @typedef {object} PublishRefusal
 * @property {false} ok
 * @property {string} code
 * @property {string} message What is wrong and what to do in a terminal.
 * @property {import('../report.js').ReportIssue[]} [errors] The errors of the production build, for the code `build-errors`.
 * @property {import('../report.js').ReportIssue[]} [warnings] The warnings of the same build.
 */

/**
 * @param {string} code
 * @param {string} message
 * @returns {PublishRefusal}
 */
const refuse = (code, message) => ({ ok: false, code, message });

/**
 * @param {{ errors: import('../report.js').ReportIssue[], warnings: import('../report.js').ReportIssue[] }} built A build with errors.
 * @returns {PublishRefusal}
 */
export function buildRefusal({ errors, warnings }) {
  const message = `The build of the site has ${errors.length} error(s). Fix them and publish again.`;
  return { ok: false, code: 'build-errors', message, errors, warnings };
}

/**
 * @typedef {object} PublishCheckOptions
 * @property {import('./publish-document.js').PublishDocument} document
 * @property {string} root Folder of the configuration file: git runs here.
 * @property {import('../media/config.js').MediaConfig} [media] The `media` block, when the site has one.
 * @property {string} [timezone]
 * @property {NodeJS.ProcessEnv} [env]
 * @property {import('../config.js').CofferConfig} [config] When given, the site is built as `coffer build` does (see {@link checkBuild}).
 * @property {string} [siteId] The site to build.
 * @property {Date} [now]
 * @property {import('../build.js').BuildOptions} [buildOptions] Extra options of the build; used by tests.
 */

/** @param {string} path @returns {boolean} */
function isFolderThere(path) {
  return isThere(path) && statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

/**
 * @param {(args: string[], cwd?: string) => Promise<import('./git.js').GitResult>} run
 * @param {string} toplevel
 * @param {(path: string) => string} rel
 * @param {string} gone A file or a folder that the document may have had.
 * @returns {Promise<string[]>} The files of HEAD with this name, in any case, or below it, that are gone.
 */
async function removed(run, toplevel, rel, gone) {
  // The name has a new owner, whose own Publish commits what changed there.
  if (isFolderThere(gone)) return [];
  const parent = dirname(gone);
  const folder = rel(parent);
  const listed = await run(['ls-files', '-z', '--with-tree=HEAD', '--', folder === '' ? '.' : folder], toplevel);
  if (listed.code !== 0) throw new Error(`git ls-files failed: ${listed.stderr.trim()}`);
  const wanted = rel(gone).toLowerCase();
  return listed.stdout
    .split('\0')
    .filter((name) => name.toLowerCase() === wanted || name.toLowerCase().startsWith(`${wanted}/`))
    .map((name) => join(toplevel, name))
    .filter((path) => !isThere(path));
}

/**
 * Checks that Publish may go on for one document, and says what it would commit.
 * Nothing is written to the working copy or the index; `git fetch` only
 * updates remote-tracking references.
 *
 * @param {PublishCheckOptions} options
 * @returns {Promise<PublishChecks | PublishRefusal>}
 */
export async function checkPublish(options) {
  return (await inspectPublish(options)).result;
}

/**
 * {@link checkPublish}, with the paths that git gets.
 *
 * @param {PublishCheckOptions} options
 * @returns {Promise<{ result: PublishChecks, paths: string[] } | { result: PublishRefusal, paths?: undefined }>}
 */
export async function inspectPublish(options) {
  const { document, root, media, timezone, env, config, siteId, now, buildOptions } = options;
  const { file: documentFile, noun } = document;
  /** @param {string} code @param {string} message */
  const stop = (code, message) => ({ result: refuse(code, message) });
  const run = (/** @type {string[]} */ args, /** @type {string} */ cwd = root) =>
    git(args, { cwd, env, literal: args[0] !== 'check-ignore' });

  const top = await run(['rev-parse', '--show-toplevel']);
  if (top.missing) {
    return stop('no-git', 'git was not found. Install git and make sure it is on the PATH of the process that runs "coffer dev".');
  }
  if (top.code !== 0) {
    return stop(
      'not-repository',
      'The folder of the configuration file is not in a git repository. In a terminal, run "git init" there, add a remote and push once.',
    );
  }
  const toplevel = real(top.stdout.trim());
  /** @param {string} path @returns {boolean} */
  const isFolder = (path) => {
    try {
      return statSync(path).isDirectory();
    } catch {
      return false;
    }
  };
  /** @param {string} path @returns {string} The folder of a file, or the nearest one that is there. */
  const folderOf = (path) => {
    let folder = isFolder(path) ? path : dirname(path);
    while (!isFolder(folder) && dirname(folder) !== folder) folder = dirname(folder);
    return folder;
  };
  const outside = `The ${noun} is not in the git repository of the configuration file. Move it into that repository, or publish it from a terminal.`;
  for (const folder of new Set([dirname(documentFile), ...document.paths.map(folderOf)])) {
    const found = await run(['rev-parse', '--show-toplevel'], folder);
    if (found.code !== 0 || real(found.stdout.trim()) !== toplevel) return stop('not-repository', outside);
  }
  // The whole repository is never one document, and a link may lead out of it.
  if (document.paths.some((path) => real(path) === toplevel || !holds(toplevel, real(path)))) return stop('not-repository', outside);

  /** @param {string} path @returns {string} */
  const rel = (path) => repositoryPath(toplevel, path);

  // A merge, rebase, cherry-pick or bisect in progress.
  const gitDirResult = await run(['rev-parse', '--absolute-git-dir']);
  if (gitDirResult.code === 0) {
    const gitDir = gitDirResult.stdout.trim();
    /** @type {[string, string][]} */
    const states = [
      ['MERGE_HEAD', 'merge'],
      ['rebase-merge', 'rebase'],
      ['rebase-apply', 'rebase'],
      ['CHERRY_PICK_HEAD', 'cherry-pick'],
      ['BISECT_LOG', 'bisect'],
    ];
    for (const [name, what] of states) {
      if (existsSync(join(gitDir, name))) {
        // "--abort" throws away staged changes, so no command is given for it.
        const finish = what === 'bisect' ? 'finish it or run "git bisect reset"' : 'finish or abort it';
        return stop('in-progress', `A ${what} is in progress. In a terminal, ${finish}, then publish again.`);
      }
    }
  }

  const head = await run(['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (head.code !== 0) {
    return stop('detached-head', 'No branch is checked out (detached HEAD). In a terminal, run "git switch <branch>" and publish again.');
  }
  const branch = head.stdout.trim();

  // At the top of the repository, where the paths are relative to. "./" keeps a name that starts with ":" a name.
  const ignore = (/** @type {string} */ path) => run(['check-ignore', '-q', '--', `./${rel(path)}`], toplevel);
  const ignoredMessage = `git ignores the files of this ${noun}. In a terminal, run "git check-ignore -v" on the ${noun} folder and change .gitignore.`;
  if ((await ignore(documentFile)).code === 0) return stop('ignored', ignoredMessage);
  // Each other path of the kind. git cannot commit an ignored one, so only a media original may be left to the store.
  const globs = media?.include?.map((pattern) => compileGlob(pattern)) ?? [];
  /** @type {Set<string> | undefined} */
  let originals;
  /** @type {string[]} */
  const paths = [];
  for (const path of document.paths) {
    if (!holds(path, documentFile)) {
      const { code } = await ignore(path);
      const name = repositoryPath(real(root), path);
      if (code === 0 && media !== undefined && !isFolder(path) && matchesAny(globs, name)) {
        originals ??= new Set((await scanOriginals(root, media.include, globs)).files.map((file) => file.path));
        // The store leaves out links, hidden files and node_modules: nothing would keep such a file.
        if (!isThere(path) || originals.has(name)) continue;
      }
      if (code !== 1) return stop('ignored', ignoredMessage);
    }
    paths.push(path);
  }

  const upstreamResult = await run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']);
  if (upstreamResult.code !== 0) {
    // The command has no quotes, so the name must be one that no shell reads anything into.
    const setUp =
      /^[\p{L}\p{M}\p{N}._/-]+$/u.test(branch)
        ? `In a terminal, run "${['git', 'push', '--set-upstream', 'origin', branch].join(' ')}".`
        : 'Push it once in a terminal and set the upstream.';
    return stop('no-upstream', `The branch "${branch}" has no upstream. ${setUp}`);
  }
  const upstream = upstreamResult.stdout.trim();
  const remoteResult = await run(['config', '--get', `branch.${branch}.remote`]);
  const remote = remoteResult.code === 0 && remoteResult.stdout.trim() !== '' ? remoteResult.stdout.trim() : upstream.split('/')[0];

  const fetched = await run(['fetch', '--quiet', remote]);
  if (fetched.code !== 0) {
    const reason = fetched.stderr.trim().split('\n')[0] || 'git fetch failed';
    return stop(
      'fetch-failed',
      `"git fetch ${remote}" failed: ${reason}. Check the network, and set up a credential helper or an SSH key; the editor cannot type a password.`,
    );
  }
  const behind = await run(['rev-list', '--count', 'HEAD..@{upstream}']);
  if (behind.code === 0 && Number.parseInt(behind.stdout.trim(), 10) > 0) {
    return stop('behind', `The branch "${branch}" is behind ${upstream}. Pull first; the editor never merges. In a terminal, run "git pull --ff-only".`);
  }

  // After a convert or a rename, git has the old files still: the commit removes them, or the pushed site has the document twice.
  /** @type {Set<string>} */
  const old = new Set();
  for (const gone of [...(document.flatFile === undefined ? [] : [document.flatFile]), ...(document.former ?? [])]) {
    for (const path of await removed(run, toplevel, rel, gone)) if (!paths.includes(path)) old.add(path);
  }
  paths.push(...old);

  // What would be committed, under which names.
  const specs = paths.map(rel);
  const lockPath = media === undefined ? undefined : rel(media.lockFile);
  if (media !== undefined && (await ignore(media.lockFile)).code === 0) {
    return stop('ignored', `git ignores "${lockPath}", the lock file of the media originals. Change .gitignore.`);
  }
  const problem =
    linkedAway(toplevel, documentFile, paths) ??
    (await misnamed(run, toplevel, lockPath === undefined ? specs : [...specs, lockPath])) ??
    (await dryRun({ run, toplevel, specs, file: rel(documentFile), env }));
  if (problem !== null) return stop(problem.code, problem.message);
  const statusOf = async (/** @type {string[]} */ pathspec) => {
    const status = await run(['status', '--porcelain', '-z', '--untracked-files=all', ...pathspec], toplevel);
    // An empty list here would say that there is nothing to commit.
    if (status.code !== 0) throw new Error(`git status failed: ${status.stderr.trim()}`);
    return parseStatus(status.stdout);
  };
  /** @type {PublishFile[]} */
  const files = (await statusOf(['--', ...specs])).map((entry) => ({ path: entry.path, status: entry.status }));
  if (lockPath !== undefined && !files.some((file) => file.path === lockPath)) {
    const lockStatus = await statusOf(['--', lockPath]);
    files.push(lockStatus.length > 0 ? { path: lockPath, status: lockStatus[0].status } : { path: lockPath, status: 'lock' });
  }
  const isOwn = (/** @type {string} */ path) => specs.some((spec) => path === spec || path.startsWith(`${spec}/`));
  const others = (await statusOf([]))
    .filter((entry) => !isOwn(entry.path) && entry.path !== lockPath)
    .map((entry) => ({ path: entry.path, status: entry.status }));

  // GitHub refuses files over 100 MB; with a `media` block the originals leave git.
  if (media === undefined) {
    const url = await run(['config', '--get', `remote.${remote}.url`]);
    if (url.code === 0 && /(^|[/@.])github\.com[:/]/i.test(url.stdout.trim())) {
      const big = files.find((file) => {
        if (file.status === 'deleted' || file.status === 'lock') return false;
        try {
          return statSync(join(toplevel, file.path)).size > GITHUB_FILE_LIMIT;
        } catch {
          return false;
        }
      });
      if (big !== undefined) {
        return stop(
          'large-file',
          `"${big.path}" is over 100 MB and the remote is on GitHub, which refuses it. In a terminal, set up media originals (see docs/media.md) or move the file out of the ${noun} folder.`,
        );
      }
    }
  }

  // The production build, and the draft and future-date states.
  let warnings = /** @type {import('../report.js').ReportIssue[]} */ ([]);
  if (config !== undefined) {
    const built = await checkBuild({ config, siteId, now, buildOptions });
    if (built.errors.length > 0) return { result: buildRefusal(built) };
    warnings = built.warnings;
  }

  // The checks of the kind come after those of the editor, so none of them is replaced.
  const checks = document.checks();
  const refusals = checks.flatMap((check) => (check.refuse === undefined ? [] : [check.refuse]));
  if (refusals.length > 0) return stop('kind-check', refusals.join('\n'));

  // The prefix: has the file ever been committed?
  const log = await run(['log', '-1', '--format=%H', '--', rel(documentFile), ...[...old].map(rel)]);
  const prefix = log.code === 0 && log.stdout.trim() !== '' ? 'Update' : 'Publish';
  const title = checks.find((check) => check.title)?.title ?? document.id;
  const draft = checks.some((check) => check.draft === true);
  const moment = now ?? resolveNow({ env, timezone });
  const later = checks.flatMap((check) => (check.date === undefined ? [] : [new Date(check.date)])).find((date) => date > moment);
  const scheduled = later?.toISOString() ?? null;
  return { result: { ok: true, branch, upstream, remote, files, others, prefix, message: `${prefix}: ${title}`, warnings, draft, scheduled }, paths };
}

/**
 * Builds the site as `coffer build` does (not preview mode) into a temporary
 * folder, which is removed after. No `report.json` is written. A failed video
 * preview fetch is a warning of the build, so it never stops Publish.
 *
 * @param {object} options
 * @param {import('../config.js').CofferConfig} options.config
 * @param {string} [options.siteId] The site to build; all sites when missing.
 * @param {Date} [options.now]
 * @param {import('../build.js').BuildOptions} [options.buildOptions]
 * @returns {Promise<{ errors: import('../report.js').ReportIssue[], warnings: import('../report.js').ReportIssue[] }>}
 */
export async function checkBuild({ config, siteId, now, buildOptions = {} }) {
  const out = mkdtempSync(join(tmpdir(), 'coffer-publish-build-'));
  /** @type {import('../report.js').ReportData | null} */
  let report = null;
  try {
    await buildSites(config, {
      ...buildOptions,
      out,
      drafts: false,
      ...(now === undefined ? {} : { now }),
      ...(siteId === undefined ? {} : { siteIds: [siteId] }),
      onReport: (data) => {
        report = data;
      },
    });
  } catch {
    // The failure is in the report.
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
  const data = /** @type {import('../report.js').ReportData | null} */ (report);
  return { errors: data?.errors ?? [], warnings: data?.warnings ?? [] };
}
