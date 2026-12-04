// The end of `coffer deploy setup`: records and pushes what a deployment needs,
// after a yes, then waits for the first run and verifies the site.
import { chmodSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { LOCK_FILE } from '../write/state.js';
import { SetupError } from './setup-shared.js';
import { DEPLOY_PATH, REFRESH_PATH } from './workflows.js';

/** @typedef {import('./setup-shared.js').Commands} Commands */

const MESSAGE = 'chore: Set up deployment';

/** The scripts of a site that must be executable in a checkout. */
const EXECUTABLES = ['write.sh', 'bootstrap-deploy.sh'];

/** The files of a site, beside its configuration, that a deployment needs. */
const FILES = [
  'package.json',
  LOCK_FILE,
  '.nvmrc',
  '.gitignore',
  '.gitattributes',
  DEPLOY_PATH,
  REFRESH_PATH,
  'write.cmd',
  'bootstrap-deploy.cmd',
  ...EXECUTABLES,
];

/** How often, and how long apart, GitHub is asked for the run of a push. */
const RUN_ATTEMPTS = 20;
const RUN_PAUSE_MS = 3000;

/** @param {string} text Output of git with `-z`. @returns {string[]} */
const entries = (text) => text.split('\0').filter(Boolean);

/** @param {string} path @returns {string} It, as one word of a command line. */
const word = (path) => (/^[\w./-]+$/.test(path) ? path : `"${path}"`);

/** @param {string} dir @returns {string[]} The scripts that are there. */
const scriptsIn = (dir) => EXECUTABLES.filter((name) => existsSync(join(dir, name)));

/**
 * npm writes the lock file that `npm ci` in the workflows needs.
 *
 * @param {Commands} commands
 * @param {string} dir
 * @param {import('../cli.js').Io} io
 */
async function ensureLockFile({ show }, dir, io) {
  if (existsSync(join(dir, LOCK_FILE))) return;
  if (!existsSync(join(dir, 'package.json'))) {
    throw new SetupError('there is no package.json, so the workflows cannot install coffer. Make a site with coffer init (see docs/init.md).');
  }
  io.out(`Running npm install: ${LOCK_FILE} is missing.\n`);
  const result = await show('npm', ['install']);
  if (result.code !== 0 || !existsSync(join(dir, LOCK_FILE))) {
    throw new SetupError(`npm install made no ${LOCK_FILE}${result.error ? `: ${result.error}` : ''}`);
  }
}

/**
 * @param {Commands} commands
 * @param {string} dir
 * @returns {Promise<string[]>} The scripts that git holds without the executable bit.
 */
async function notExecutable({ must }, dir) {
  const scripts = scriptsIn(dir);
  if (scripts.length === 0) return [];
  return entries(await must('git', ['ls-files', '--stage', '-z', '--', ...scripts]))
    .filter((entry) => entry.startsWith('100644 '))
    .map((entry) => entry.slice(entry.indexOf('\t') + 1));
}

/**
 * @param {Commands} commands
 * @param {string} dir
 * @param {string[]} relevant
 * @param {boolean} history Whether the repository has a revision.
 * @returns {Promise<{ files: string[], unstaged: string[] }>} What would be
 *   recorded, and which of it `git add` must still take.
 */
async function pendingFiles(commands, dir, relevant, history) {
  const { must } = commands;
  // The first revision holds everything that .gitignore allows.
  if (!history) {
    const files = entries(await must('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard']));
    return { files, unstaged: files };
  }
  const status = entries(await must('git', ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--', ...relevant]));
  const files = new Set(status.map((entry) => entry.slice(3)));
  for (const file of await notExecutable(commands, dir)) files.add(file);
  return { files: [...files], unstaged: status.filter((entry) => entry[1] !== ' ').map((entry) => entry.slice(3)) };
}

/**
 * @param {Commands} commands
 * @param {string} dir
 * @param {string[]} unstaged
 * @param {boolean} history
 */
async function record(commands, dir, unstaged, history) {
  const { must, call, failure } = commands;
  const scripts = scriptsIn(dir);
  // Where git reads the mode from the file, the file needs it too.
  for (const name of scripts) chmodSync(join(dir, name), 0o755);
  if (!history) await must('git', ['add', '--all']);
  else if (unstaged.length > 0) await must('git', ['add', '--', ...unstaged]);
  const tracked = scripts.length > 0 ? entries(await must('git', ['ls-files', '-z', '--', ...scripts])) : [];
  if (tracked.length > 0) await must('git', ['update-index', '--chmod=+x', '--', ...tracked]);
  const args = ['diff', '--cached', '--quiet'];
  const staged = await call('git', args);
  if (staged.code === 0) return;
  if (staged.code !== 1) throw failure('git', args, staged);
  await must('git', ['commit', '-m', MESSAGE]);
}

/**
 * Waits for the run that a push of the revision started.
 *
 * @param {Commands} commands
 * @param {string} revision
 * @param {string} afterwards What to run once the problem is solved.
 * @param {(milliseconds: number) => Promise<unknown>} wait
 * @param {import('../cli.js').Io} io
 */
async function watchRun({ call, show }, revision, afterwards, wait, io) {
  const args = ['run', 'list', '--workflow', 'deploy.yml', '--commit', revision, '--event', 'push', '--limit', '1', '--json', 'databaseId'];
  io.out('Waiting for the deployment run on GitHub.\n');
  /** @type {string | undefined} */
  let id;
  let problem = '';
  for (let attempt = 0; attempt < RUN_ATTEMPTS && id === undefined; attempt += 1) {
    if (attempt > 0) await wait(RUN_PAUSE_MS);
    // GitHub needs a moment to know a new workflow and its run.
    const result = await call('gh', args);
    problem = result.code === 0 ? '' : (result.error ?? result.stderr).trim();
    if (result.code === 0) id = /"databaseId"\s*:\s*(\d+)/.exec(result.stdout)?.[1];
  }
  if (id === undefined) {
    throw new SetupError(
      `no run of deploy.yml appeared for the pushed revision.${problem && `\n${problem}`}\nLook with: gh run list --workflow deploy.yml\nAfter a successful run: ${afterwards}`,
    );
  }
  const watched = await show('gh', ['run', 'watch', id, '--exit-status']);
  if (watched.code !== 0) {
    throw new SetupError(
      `the deployment run failed, or could not be watched.\nSee why: gh run view ${id} --log-failed\nRun it again: gh run rerun ${id}\nAfter a successful run: ${afterwards}`,
    );
  }
}

/**
 * @param {object} options
 * @param {Commands} options.commands
 * @param {string} options.dir The folder of the site, which is the root of its repository.
 * @param {string} options.configFile
 * @param {string} options.site Id of the site that was set up.
 * @param {string} options.remote Name of the GitHub remote.
 * @param {string} options.branch The branch that is deployed.
 * @param {import('./prompt.js').Prompt} options.prompt
 * @param {import('../cli.js').Io} options.io
 * @param {(milliseconds: number) => Promise<unknown>} options.wait
 * @param {() => Promise<number>} options.verify The check of `coffer deploy verify`.
 * @returns {Promise<number>} 0 when there is nothing to push or the deployed site passes.
 */
export async function publish({ commands, dir, configFile, site, remote, branch, prompt, io, wait, verify }) {
  const { call, must, show } = commands;
  await ensureLockFile(commands, dir, io);

  const current = (await call('git', ['symbolic-ref', '--short', '-q', 'HEAD'])).stdout.trim();
  if (current !== branch) {
    throw new SetupError(
      `the repository is ${current ? `on the branch "${current}"` : 'on no branch'}, but "${branch}" is deployed. Switch to "${branch}" (git switch ${branch}, or git branch -M ${branch} to rename this one), then run the setup again.`,
    );
  }
  const history = (await call('git', ['rev-parse', '--verify', '--quiet', 'HEAD'])).code === 0;
  const relevant = [relative(dir, configFile).split(sep).join('/'), ...FILES];
  const { files, unstaged } = await pendingFiles(commands, dir, relevant, history);
  let ahead = true;
  if (history) {
    const counted = await call('git', ['rev-list', '--count', `refs/remotes/${remote}/${branch}..HEAD`]);
    ahead = counted.code !== 0 || counted.stdout.trim() !== '0';
  }
  if (files.length === 0 && !ahead) {
    io.out('Everything is committed and pushed. To deploy again: gh workflow run deploy.yml\n');
    return 0;
  }
  if (files.length > 0 && history) {
    // All that is staged would be recorded.
    const others = entries(await must('git', ['diff', '--cached', '--name-only', '-z', '--no-renames']))
      .filter((file) => !relevant.includes(file));
    if (others.length > 0) {
      throw new SetupError(`other changes are staged. Commit or unstage them, then run the setup again:\n${others.map((file) => `  ${file}`).join('\n')}`);
    }
  }

  const verifying = `npx coffer deploy verify --site ${site}`;
  const push = ['push', '-u', remote, branch];
  io.out(
    files.length > 0
      ? `Change: commit these files and push the branch "${branch}" to "${remote}":\n${files.map((file) => `  ${file}\n`).join('')}`
      : `Change: push the branch "${branch}" to "${remote}".\n`,
  );
  if (!(await prompt.confirm(files.length > 0 ? 'Commit and push?' : 'Push?'))) {
    const scripts = scriptsIn(dir);
    const recording = files.length === 0 ? [] : [
      history ? `git add -- ${files.map(word).join(' ')}` : 'git add --all',
      ...(scripts.length > 0 ? [`git update-index --chmod=+x -- ${scripts.join(' ')}`] : []),
      `git commit -m "${MESSAGE}"`,
    ];
    const lines = [...recording, `git ${push.join(' ')}`, 'gh run watch', verifying];
    io.out(`The files stay as they are. To do it yourself:\n${lines.map((line) => `  ${line}\n`).join('')}`);
    throw new SetupError('stopped without a yes. Nothing was committed or pushed.');
  }

  if (files.length > 0) await record(commands, dir, unstaged, history);
  const pushed = await show('git', push);
  if (pushed.code !== 0) {
    throw new SetupError(`git ${push.join(' ')} failed${pushed.error ? `: ${pushed.error}` : ''}. Solve the problem and run the setup again.`);
  }
  if (!existsSync(join(dir, DEPLOY_PATH))) {
    io.out(`Pushed. There is no ${DEPLOY_PATH}, so there is no run to wait for.\n`);
    return 0;
  }
  const revision = (await must('git', ['rev-parse', 'HEAD'])).trim();
  await watchRun(commands, revision, verifying, wait, io);
  return verify();
}
