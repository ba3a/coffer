// The GitHub workflows of a site: one that deploys and one that deploys when the
// live site is out of date. A site holds copies, so the steps only call coffer.
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { stringify } from 'yaml';

/** When the live site is asked whether it is out of date: once an hour, away from the busy full hour. */
export const REFRESH_CRON = '17 * * * *';

/** The branch of a strategy that has no `branch` setting. */
export const DEFAULT_BRANCH = 'main';

const FOLDER = '.github/workflows';
export const DEPLOY_PATH = `${FOLDER}/deploy.yml`;
export const REFRESH_PATH = `${FOLDER}/refresh.yml`;

const MARKER_RE = /^# Written by coffer, which updates this file only while it is unchanged\. sha256:([0-9a-f]{64})$/;

/** @param {string} text */
const hashOf = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

/** @param {string} body */
const withMarker = (body) => `# Written by coffer, which updates this file only while it is unchanged. sha256:${hashOf(body)}\n${body}`;

/** @param {Record<string, unknown>} workflow */
const toYaml = (workflow) => withMarker(stringify(workflow, { lineWidth: 0, nullStr: '' }));

/**
 * The steps that every job starts with.
 *
 * @param {string} branch
 */
const setupSteps = (branch) => [
  // The tip of the branch: a run that waited for its turn must not bring back an older revision.
  { name: 'Check out the repository', uses: 'actions/checkout@v7', with: { ref: branch } },
  { name: 'Set up Node.js', uses: 'actions/setup-node@v7', with: { 'node-version-file': '.nvmrc', cache: 'npm' } },
  { name: 'Install dependencies', run: 'npm ci' },
];

/**
 * @param {string} branch
 * @param {Record<string, unknown>[]} hostSteps
 */
const deployWorkflow = (branch, hostSteps) => ({
  name: 'Deploy',
  on: { push: { branches: [branch] }, workflow_dispatch: null, workflow_call: null },
  permissions: { contents: 'read' },
  // A literal name: in a called workflow, `github.workflow` is the name of the caller.
  concurrency: { group: 'coffer-deploy', 'cancel-in-progress': false },
  jobs: {
    deploy: {
      'runs-on': 'ubuntu-latest',
      'timeout-minutes': 30,
      steps: [...setupSteps(branch), { name: 'Build', run: 'npm run build' }, ...hostSteps],
    },
  },
});

/**
 * Only a successful command can answer: `set -e` stops the script at a failure,
 * before the output is written.
 *
 * @param {string[]} siteIds Ids are safe in a shell: the configuration limits their characters.
 */
function decisionScript(siteIds) {
  const questions = siteIds.map(
    (id) => `answer="$(npx --no-install coffer rebuild-needed --site ${id})"
printf '%s\\n' "$answer"
if [ "\${answer%%$'\\n'*}" = yes ]; then needed=yes; fi
`,
  );
  return `set -eo pipefail\nneeded=no\n${questions.join('')}echo "needed=$needed" >> "$GITHUB_OUTPUT"\n`;
}

/**
 * @param {string} branch
 * @param {string[]} siteIds
 */
const refreshWorkflow = (branch, siteIds) => ({
  name: 'Refresh',
  on: { schedule: [{ cron: REFRESH_CRON }], workflow_dispatch: null },
  permissions: { contents: 'read' },
  jobs: {
    // No secret reaches this job: it reads only what is public.
    check: {
      'runs-on': 'ubuntu-latest',
      'timeout-minutes': 10,
      outputs: { needed: '${{ steps.decide.outputs.needed }}' },
      steps: [
        ...setupSteps(branch),
        { name: 'Ask whether the site is out of date', id: 'decide', shell: 'bash', run: decisionScript(siteIds) },
      ],
    },
    deploy: {
      needs: 'check',
      if: "needs.check.outputs.needed == 'yes'",
      uses: `./${DEPLOY_PATH}`,
      secrets: 'inherit',
    },
  },
});

/**
 * @typedef {object} WorkflowFile
 * @property {string} path Relative to the folder of the site, with forward slashes.
 * @property {string} content With the marker line and LF line endings.
 */

/**
 * @param {import('../config.js').SiteConfig[]} sites The sites of a configuration.
 * @param {import('./strategy.js').StrategyRegistry} registry The registry the configuration was loaded with.
 * @returns {WorkflowFile[]} Empty when no site has a `deploy` block.
 * @throws {Error} When one pair of workflows cannot deploy the sites.
 */
export function workflowFiles(sites, registry) {
  const targets = sites.flatMap(({ id, deploy }) => {
    if (!deploy) return [];
    const branch = typeof deploy.branch === 'string' ? deploy.branch : DEFAULT_BRANCH;
    return [{ id, settings: deploy, branch }];
  });
  const [first] = targets;
  if (!first) return [];
  if (targets.some((target) => target.branch !== first.branch)) {
    const list = targets.map((target) => `${target.id}: ${target.branch}`).join(', ');
    throw new Error(`one workflow deploys every site, so their deploy blocks must name the same branch (${list})`);
  }
  const hostSteps = targets.flatMap(({ id, settings }) => {
    const strategy = registry[settings.strategy];
    if (!strategy?.workflow) throw new Error(`the strategy "${settings.strategy}" has no CI steps`);
    return strategy.workflow({ site: id, settings });
  });
  return [
    { path: DEPLOY_PATH, content: toYaml(deployWorkflow(first.branch, hostSteps)) },
    { path: REFRESH_PATH, content: toYaml(refreshWorkflow(first.branch, targets.map((target) => target.id))) },
  ];
}

/**
 * @typedef {object} WriteResult
 * @property {string} path
 * @property {'created' | 'updated' | 'unchanged' | 'kept'} status `kept`: coffer must not replace what is there.
 * @property {string} [reason] Why the file is kept.
 */

/** @param {string} path */
const statOf = (path) => lstatSync(path, { throwIfNoEntry: false });

/**
 * @param {string} root
 * @param {WorkflowFile} file
 * @param {boolean} dryRun
 * @returns {WriteResult}
 */
function writeWorkflow(root, { path, content }, dryRun) {
  const kept = (/** @type {string} */ reason) => ({ path, status: /** @type {const} */ ('kept'), reason });
  const segments = path.split('/');
  const target = join(root, ...segments);
  for (let end = 1; end <= segments.length; end += 1) {
    const part = segments.slice(0, end).join('/');
    const stat = statOf(join(root, part));
    if (stat?.isSymbolicLink()) return kept(`${part} is a symbolic link or junction`);
    if (end < segments.length && stat && !stat.isDirectory()) return kept(`${part} is not a folder`);
  }

  const present = statOf(target);
  if (!present) {
    if (dryRun) return { path, status: 'created' };
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, { flag: 'wx' });
    return { path, status: 'created' };
  }
  if (!present.isFile()) return kept('it is not a file');
  // A checkout may have changed the line endings; that is not a change of the user.
  const text = readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
  const end = text.indexOf('\n');
  const marker = MARKER_RE.exec(text.slice(0, end));
  if (!marker || marker[1] !== hashOf(text.slice(end + 1))) return kept('it was changed or not written by coffer');
  if (text === content) return { path, status: 'unchanged' };
  if (dryRun) return { path, status: 'updated' };
  // Replaced in one step, so that a failure leaves the old file whole.
  const temporary = `${target}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, content, { flag: 'wx' });
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
  }
  return { path, status: 'updated' };
}

/**
 * Writes what is missing and updates what is unchanged since coffer wrote it.
 *
 * @param {string} dir The folder of the site, which is the root of its repository.
 * @param {WorkflowFile[]} files
 * @param {{ dryRun?: boolean }} [options] `dryRun` says what would happen and writes nothing.
 * @returns {WriteResult[]} One per file, in the same order.
 */
export function writeWorkflows(dir, files, { dryRun = false } = {}) {
  const root = resolve(dir);
  return files.map((file) => writeWorkflow(root, file, dryRun));
}
