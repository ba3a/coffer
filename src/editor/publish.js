import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { tailOf } from '../core/sources.js';
import { compileGlob } from '../core/glob.js';
import { isGeneratedHook } from '../hooks.js';
import { MissingCredentialsError } from '../media/credentials.js';
import { LockError } from '../media/lock.js';
import { MediaStoreError } from '../media/store.js';
import { createStore } from '../media/stores.js';
import { formatLock, formatPush, lockMedia, MediaError, pushMedia } from '../media/sync.js';
import { setFrontMatterKey } from './front-matter.js';
import { git } from './git.js';
import { buildRefusal, checkBuild, inspectPublish } from './publish-checks.js';
import { isThere } from './publish-document.js';
import { frozen, indexFile, misnamed, real, repositoryPath, restoreIndex, unstaged } from './publish-names.js';
import { decode, saveText, versionOf } from './save.js';

/**
 * Publish: commits the files of one document and pushes the branch. The checks
 * of {@link checkPublish} come first; then, in this order, the draft key is
 * removed (when asked) and the site is built again, the media originals are locked, the commit is made
 * with `git commit --only`, the originals are pushed and `git push` runs.
 * Both git calls run with the hooks of the repository. There is no `--force`
 * and no `--no-verify`.
 */

/**
 * @typedef {object} PublishResult
 * @property {string} commit Hash of the commit; `HEAD` when there was nothing new to commit.
 * @property {string} branch
 * @property {string} remote
 * @property {boolean} pushed
 * @property {string} output What git (and the media push) said.
 */

/**
 * @typedef {object} PublishOptions
 * @property {import('./publish-document.js').PublishDocument} document
 * @property {string} root Folder of the configuration file.
 * @property {string} message The commit message.
 * @property {boolean} [removeDraft] Remove `draft` from the front matter before the commit.
 * @property {string} baseVersion The version of the file the editor shows.
 * @property {import('../media/config.js').MediaConfig} [media]
 * @property {import('../config.js').CofferConfig} [config] When given, the production build runs as a check.
 * @property {string} [siteId]
 * @property {string} [timezone]
 * @property {NodeJS.ProcessEnv} [env]
 * @property {Date} [now]
 * @property {import('../build.js').BuildOptions} [buildOptions]
 * @property {(step: string, text: string) => void} [onProgress] Called with a step name (`check`, `draft`, `lock`, `commit`, `media`, `push`) and a line of text.
 */

/**
 * @param {import('./git.js').GitResult} result
 * @returns {string}
 */
function said(result) {
  return [result.stdout, result.stderr].map((text) => text.trim()).filter((text) => text !== '').join('\n');
}

/**
 * Whether the hooks of coffer (`coffer hooks install`) are active here.
 *
 * @param {(args: string[]) => Promise<import('./git.js').GitResult>} run
 * @param {string} toplevel
 * @returns {Promise<boolean>}
 */
async function hooksInstalled(run, toplevel) {
  const result = await run(['config', '--get', 'core.hooksPath']);
  const value = result.code === 0 ? result.stdout.trim() : '';
  if (value === '') return false;
  const dir = resolve(toplevel, value);
  for (const name of ['pre-commit', 'pre-push']) {
    try {
      if (!isGeneratedHook(readFileSync(join(dir, name), 'utf8'))) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Publishes one document.
 *
 * @param {PublishOptions} options
 * @returns {Promise<{ status: number, body: Record<string, unknown> }>}
 *   200 with a {@link PublishResult} (also when the push failed: `pushed` is false and the commit stays);
 *   409 with `refused` and `error` when the checks refuse or the file changed (`refused: 'conflict'`, with `version`);
 *   500 with `step` and `error` when the lock, the commit or the media push failed.
 */
export async function runPublish(options) {
  /** @type {DraftUndo} */
  const draft = { restore: null };
  try {
    const answer = await publishSteps(options, draft);
    // Status 200 means that the commit is made.
    if (answer.status !== 200) draft.restore?.();
    return answer;
  } catch (error) {
    draft.restore?.();
    throw error;
  }
}

/**
 * How to put a removed `draft` back. It is set from the removal until the commit.
 *
 * @typedef {{ restore: (() => void) | null }} DraftUndo
 */

/**
 * @param {PublishOptions} options
 * @param {DraftUndo} draft
 * @returns {Promise<{ status: number, body: Record<string, unknown> }>}
 */
async function publishSteps(options, draft) {
  const { document, root, media, env, onProgress = () => {} } = options;
  const { file, noun } = document;
  const message = options.message.trim();
  if (message === '') return { status: 400, body: { error: 'The commit message is empty.' } };

  const { result: checks, paths: own = [] } = await inspectPublish({
    document,
    root,
    media,
    timezone: options.timezone,
    env,
    config: options.config,
    siteId: options.siteId,
    now: options.now,
    buildOptions: options.buildOptions,
  });
  if (!checks.ok) {
    const { ok: _no, code, message: text, ...rest } = checks;
    return { status: 409, body: { refused: code, error: text, ...rest } };
  }

  const current = readFileSync(file);
  const currentVersion = versionOf(current);
  const changed = `The ${noun} changed on disk. Reload it and publish again.`;
  if (currentVersion !== options.baseVersion) {
    return { status: 409, body: { refused: 'conflict', error: changed, version: currentVersion } };
  }

  onProgress('check', `Checked: branch ${checks.branch}, upstream ${checks.upstream}.`);

  const run = (/** @type {string[]} */ args, /** @type {string} */ cwd = root) => git(args, { cwd, env });
  const top = await run(['rev-parse', '--show-toplevel']);
  const toplevel = real(top.stdout.trim());
  /** @param {string} path @returns {string} */
  const rel = (path) => repositoryPath(toplevel, path);
  const lockBefore = media !== undefined && existsSync(media.lockFile) ? readFileSync(media.lockFile) : null;

  // The draft key goes first, so the commit holds the text that is published.
  if (options.removeDraft === true) {
    const text = decode(current).text;
    const edited = setFrontMatterKey(text, 'draft', null);
    if (edited === null) {
      return { status: 409, body: { refused: 'draft-edit', error: 'The front matter cannot be edited here. Remove "draft" in the editor, save, and publish again.' } };
    }
    if (edited !== text) {
      const saved = saveText(file, edited, currentVersion, () => []);
      if (!saved.ok) return { status: 409, body: { refused: 'conflict', error: changed, version: saved.version } };
      draft.restore = () => {
        // A newer save, or a delete, by another program stays.
        if (existsSync(file) && versionOf(readFileSync(file)) === saved.version) writeFileSync(file, current);
      };
      onProgress('draft', 'Removed "draft" from the front matter.');
      // The build of the checks left the draft out. This one builds it as it is pushed.
      if (options.config !== undefined) {
        onProgress('check', 'Building the site without "draft".');
        const { config, siteId, now, buildOptions } = options;
        const built = await checkBuild({ config, siteId, now, buildOptions });
        const version = versionOf(readFileSync(file));
        if (version !== saved.version) return { status: 409, body: { refused: 'conflict', error: changed, version } };
        if (built.errors.length > 0) {
          const { ok: _no, code, message: text, ...rest } = buildRefusal(built);
          return { status: 409, body: { refused: code, error: text, ...rest } };
        }
      }
    }
  }

  const hooks = await hooksInstalled(run, toplevel);
  const mediaContext =
    media === undefined ? undefined : { root, media, globs: media.include.map((pattern) => compileGlob(pattern)) };
  /** @type {string[]} */
  const output = [];

  if (mediaContext !== undefined && !hooks) {
    onProgress('lock', 'Locking the media originals.');
    try {
      const text = formatLock(await lockMedia(mediaContext), media?.lock ?? '');
      output.push(text.trim());
      onProgress('lock', text.trim());
    } catch (error) {
      if (error instanceof MediaError || error instanceof LockError) {
        return { status: 500, body: { step: 'lock', error: error.errors.join('\n') } };
      }
      throw error;
    }
  }

  // Stage the document (and the lock file); `--only` then commits just these paths.
  // git refuses a path that it knows nothing about, such as an empty folder.
  /** @param {string} path @param {string[]} [tree] */
  const known = async (path, tree = []) => {
    const listed = await run(['ls-files', '-z', ...tree, '--', path], toplevel);
    if (listed.code !== 0) throw new Error(`git ls-files failed: ${listed.stderr.trim()}`);
    return listed.stdout !== '';
  };
  const lock = media !== undefined && existsSync(media.lockFile) ? [rel(media.lockFile)] : [];
  /** @type {string[]} */
  const staged = [];
  for (const path of own) {
    if (isThere(path) || (await known(rel(path)))) staged.push(rel(path));
  }
  const index = await indexFile(run, toplevel);
  const indexBefore = readFileSync(index);
  // Puts the working copy and the index back as they were.
  const undo = () => {
    draft.restore?.();
    if (media !== undefined) {
      if (lockBefore === null) rmSync(media.lockFile, { force: true });
      else writeFileSync(media.lockFile, lockBefore);
    }
    return restoreIndex(index, indexBefore)
      ? ''
      : ' The git index could not be put back, because "index.lock" exists. Check "git status".';
  };
  /** @type {string[]} */
  const paths = [];
  try {
    const added = await run(['add', '-A', '--', ...staged, ...lock], toplevel);
    if (added.code !== 0) {
      const left = undo();
      return { status: 500, body: { step: 'commit', error: `git add failed: ${tailOf(said(added))}${left}` } };
    }
    // The checks tried this on a copy of the index. The files may have changed since.
    const specs = own.map(rel);
    const problem =
      (await misnamed(run, toplevel, [...specs, ...lock])) ??
      (await frozen(run, toplevel, specs)) ??
      (await unstaged(run, toplevel, specs, rel(file)));
    if (problem !== null) {
      const left = undo();
      return { status: 409, body: { refused: problem.code, error: `${problem.message}${left}` } };
    }
    // With the files of HEAD, a staged deletion is known too. A path that is not known holds no file for git
    // (see `unstaged`). The document is among the paths, so the list is not empty.
    for (const path of [...specs, ...lock]) {
      if (await known(path, ['--with-tree=HEAD'])) paths.push(path);
    }
  } catch (error) {
    undo();
    throw error;
  }
  // Without a path, git would look at all that is staged.
  if (paths.length === 0) return { status: 500, body: { step: 'commit', error: `git add failed: nothing of the ${noun} can be committed.` } };

  const indexStaged = readFileSync(index);
  onProgress('commit', 'Committing.');
  const pending = await run(['diff', '--cached', '--quiet', '--', ...paths], toplevel);
  let commitOutput = '';
  if (pending.code !== 0) {
    const committed = await run(['commit', '--only', '-m', message, '--', ...paths], toplevel);
    commitOutput = said(committed);
    if (committed.code !== 0) {
      // With "draft" removed, the file and the index must not keep that text. An index that
      // changed during the commit stays: it may hold work of another program.
      let left = '';
      if (draft.restore !== null) {
        left = readFileSync(index).equals(indexStaged) ? undo() : ' The git index changed during the commit. Check "git status".';
      }
      return { status: 500, body: { step: 'commit', error: `git commit failed: ${tailOf(commitOutput, 12, 1500)}${left}`, output: commitOutput } };
    }
    output.push(commitOutput);
  }
  draft.restore = null;
  const hash = (await run(['rev-parse', 'HEAD'], toplevel)).stdout.trim() || 'HEAD';
  onProgress('commit', `Committed ${hash.slice(0, 7)}.`);

  /** @type {PublishResult} */
  const result = { commit: hash, branch: checks.branch, remote: checks.remote, pushed: false, output: output.join('\n') };

  if (mediaContext !== undefined && !hooks) {
    onProgress('media', 'Uploading the media originals.');
    let failure = '';
    try {
      const pushed = await pushMedia(mediaContext, () =>
        createStore(mediaContext.media.store, { env, configDir: root, warn: (/** @type {string} */ text) => onProgress('media', text) }),
      );
      const text = formatPush(pushed).trim();
      output.push(text);
      if (pushed.errors.length > 0) failure = text;
    } catch (error) {
      if (error instanceof MediaError || error instanceof LockError) failure = error.errors.join('\n');
      else if (error instanceof MediaStoreError) failure = error instanceof MissingCredentialsError ? error.message : `coffer: ${error.message}`;
      else throw error;
    }
    if (failure !== '') {
      // The commit stays; git push does not run.
      return { status: 200, body: { ...result, output: [...output, failure].join('\n'), mediaFailed: true } };
    }
  }

  onProgress('push', `Pushing to ${checks.upstream}.`);
  const branchRef = await run(['config', '--get', `branch.${checks.branch}.merge`], toplevel);
  const target = branchRef.code === 0 && branchRef.stdout.trim() !== '' ? branchRef.stdout.trim() : `refs/heads/${checks.branch}`;
  const pushed = await run(['push', checks.remote, `HEAD:${target}`], toplevel);
  const pushOutput = said(pushed);
  output.push(pushOutput);
  return { status: 200, body: { ...result, pushed: pushed.code === 0, output: output.filter((text) => text !== '').join('\n') } };
}
