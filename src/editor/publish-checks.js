import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';

import { buildSites } from '../build.js';
import { PostError, parsePostSource, resolveNow } from '../plugins/blogs/posts.js';
import { git, parseStatus } from './git.js';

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
 * @property {PublishFile[]} files The files of the post (and the lock file) that Publish commits.
 * @property {PublishFile[]} others Other changes that Publish does not commit.
 * @property {'Publish' | 'Update'} prefix
 * @property {string} message The suggested commit message.
 * @property {import('../report.js').ReportIssue[]} warnings Warnings of the production build; they need one more click.
 * @property {boolean} draft True when the post has `draft: true`.
 * @property {string | null} scheduled The date of the post (ISO 8601) when it lies after now, else null.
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
 * @param {string} path
 * @returns {string}
 */
function real(path) {
  try {
    return realpathSync.native(path);
  } catch {
    // A file that does not exist yet (the lock file): resolve its nearest existing folder.
    const parent = dirname(path);
    return parent === path ? path : join(real(parent), basename(path));
  }
}

/**
 * Checks that Publish may go on for one post, and says what it would commit.
 * Nothing is written to the working copy or the index; `git fetch` only
 * updates remote-tracking references.
 *
 * @param {object} options
 * @param {import('./save.js').PostSource} options.source The post.
 * @param {string} options.root Folder of the configuration file: git runs here.
 * @param {import('../media/config.js').MediaConfig} [options.media] The `media` block, when the site has one.
 * @param {string} [options.timezone]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {import('../config.js').CofferConfig} [options.config] When given, the site is built as `coffer build` does (see {@link checkBuild}).
 * @param {string} [options.siteId] The site to build.
 * @param {Date} [options.now]
 * @param {import('../build.js').BuildOptions} [options.buildOptions] Extra options of the build; used by tests.
 * @returns {Promise<PublishChecks | PublishRefusal>}
 */
export async function checkPublish({ source, root, media, timezone, env, config, siteId, now, buildOptions }) {
  const run = (/** @type {string[]} */ args, /** @type {string} */ cwd = root) =>
    git(args, { cwd, env, literal: args[0] !== 'check-ignore' });

  const top = await run(['rev-parse', '--show-toplevel']);
  if (top.missing) {
    return refuse('no-git', 'git was not found. Install git and make sure it is on the PATH of the process that runs "coffer dev".');
  }
  if (top.code !== 0) {
    return refuse(
      'not-repository',
      'The folder of the configuration file is not in a git repository. In a terminal, run "git init" there, add a remote and push once.',
    );
  }
  const toplevel = real(top.stdout.trim());
  const postDir = source.kind === 'folder' ? source.dir : dirname(source.file);
  const inPost = await run(['rev-parse', '--show-toplevel'], postDir);
  if (inPost.code !== 0 || real(inPost.stdout.trim()) !== toplevel) {
    return refuse('not-repository', 'The post is not in the git repository of the configuration file. Move it into that repository, or publish it from a terminal.');
  }

  /** @param {string} path @returns {string} */
  const rel = (path) => relative(toplevel, real(path)).split(sep).join('/');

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
        const finish = what === 'bisect' ? 'git bisect reset' : `git ${what} --abort`;
        return refuse('in-progress', `A ${what} is in progress. In a terminal, finish it or run "${finish}", then publish again.`);
      }
    }
  }

  const head = await run(['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (head.code !== 0) {
    return refuse('detached-head', 'No branch is checked out (detached HEAD). In a terminal, run "git switch <branch>" and publish again.');
  }
  const branch = head.stdout.trim();

  const ignored = await run(['check-ignore', '-q', '--', rel(source.file)]);
  if (ignored.code === 0) {
    return refuse('ignored', 'git ignores the files of this post. In a terminal, run "git check-ignore -v" on the post folder and change .gitignore.');
  }

  const upstreamResult = await run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']);
  if (upstreamResult.code !== 0) {
    const setUp = ['git', 'push', '--set-upstream', 'origin', branch].join(' ');
    return refuse('no-upstream', `The branch "${branch}" has no upstream. In a terminal, run "${setUp}".`);
  }
  const upstream = upstreamResult.stdout.trim();
  const remoteResult = await run(['config', '--get', `branch.${branch}.remote`]);
  const remote = remoteResult.code === 0 && remoteResult.stdout.trim() !== '' ? remoteResult.stdout.trim() : upstream.split('/')[0];

  const fetched = await run(['fetch', '--quiet', remote]);
  if (fetched.code !== 0) {
    const reason = fetched.stderr.trim().split('\n')[0] || 'git fetch failed';
    return refuse(
      'fetch-failed',
      `"git fetch ${remote}" failed: ${reason}. Check the network, and set up a credential helper or an SSH key; the editor cannot type a password.`,
    );
  }
  const behind = await run(['rev-list', '--count', 'HEAD..@{upstream}']);
  if (behind.code === 0 && Number.parseInt(behind.stdout.trim(), 10) > 0) {
    return refuse('behind', `The branch "${branch}" is behind ${upstream}. Pull first; the editor never merges. In a terminal, run "git pull".`);
  }

  // What would be committed.
  const postPath = source.kind === 'folder' ? rel(source.dir) : rel(source.file);
  const lockPath = media === undefined ? undefined : rel(media.lockFile);
  const statusOf = async (/** @type {string[]} */ pathspec) =>
    parseStatus((await run(['status', '--porcelain', '-z', '--untracked-files=all', ...pathspec], toplevel)).stdout);
  /** @type {PublishFile[]} */
  const files = (await statusOf(['--', postPath])).map((entry) => ({ path: entry.path, status: entry.status }));
  if (lockPath !== undefined && !files.some((file) => file.path === lockPath)) {
    const lockStatus = await statusOf(['--', lockPath]);
    files.push(lockStatus.length > 0 ? { path: lockPath, status: lockStatus[0].status } : { path: lockPath, status: 'lock' });
  }
  const isPost = (/** @type {string} */ path) =>
    source.kind === 'folder' ? path === postPath || path.startsWith(`${postPath}/`) : path === postPath;
  const others = (await statusOf([]))
    .filter((entry) => !isPost(entry.path) && entry.path !== lockPath)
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
        return refuse(
          'large-file',
          `"${big.path}" is over 100 MB and the remote is on GitHub, which refuses it. In a terminal, set up media originals (see docs/media.md) or move the file out of the post folder.`,
        );
      }
    }
  }

  // The production build, and the draft and future-date states.
  let warnings = /** @type {import('../report.js').ReportIssue[]} */ ([]);
  if (config !== undefined) {
    const built = await checkBuild({ config, siteId, now, buildOptions });
    if (built.errors.length > 0) {
      return {
        ok: false,
        code: 'build-errors',
        message: `The build of the site has ${built.errors.length} error(s). Fix them and publish again.`,
        errors: built.errors,
        warnings: built.warnings,
      };
    }
    warnings = built.warnings;
  }

  // The prefix: has the post file ever been committed?
  const log = await run(['log', '-1', '--format=%H', '--', rel(source.file)]);
  const prefix = log.code === 0 && log.stdout.trim() !== '' ? 'Update' : 'Publish';
  let title = source.slug;
  let draft = false;
  /** @type {string | null} */
  let scheduled = null;
  try {
    const post = parsePostSource({ ...source, text: readFileSync(source.file, 'utf8') }, { timezone });
    title = post.title || title;
    draft = post.draft === true;
    if (post.date.getTime() > (now ?? resolveNow({ env, timezone })).getTime()) scheduled = post.date.toISOString();
  } catch (error) {
    if (!(error instanceof PostError)) throw error;
  }
  return { ok: true, branch, upstream, remote, files, others, prefix, message: `${prefix}: ${title}`, warnings, draft, scheduled };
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
