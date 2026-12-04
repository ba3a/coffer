// Deployment to Cloudflare Pages. Every default of this strategy lives here.
import { readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import { BUILD_INFO_FILE_NAME } from '../build-info.js';
import { looksLikeVariableName } from '../media/config.js';
import { DEPLOY_EXCLUDES } from '../output-files.js';

/** @typedef {import('./strategy.js').DeployStrategy} DeployStrategy */
/** @typedef {import('./strategy.js').SettingProblem} SettingProblem */

const KEYS = ['project', 'branch', 'apiTokenEnv', 'accountIdEnv'];

/** The release of wrangler, the tool of Cloudflare, that uploads a site. */
export const WRANGLER_VERSION = '4.171.0';

/** The variables that wrangler itself reads the credentials from. */
const WRANGLER_ENV = Object.freeze({ apiToken: 'CLOUDFLARE_API_TOKEN', accountId: 'CLOUDFLARE_ACCOUNT_ID' });

const DEFAULTS = Object.freeze({
  branch: 'main',
  apiTokenEnv: WRANGLER_ENV.apiToken,
  accountIdEnv: WRANGLER_ENV.accountId,
});

const HEADERS_FILE = '_headers';
const CACHE_PATH = `/${BUILD_INFO_FILE_NAME}`;
const CACHE_RULE = `${CACHE_PATH}\n  Cache-Control: no-cache\n`;

/** @type {DeployStrategy['settings']} */
const SETTINGS = [
  { key: 'project', question: 'Name of the Cloudflare Pages project' },
  { key: 'branch', question: 'Git branch that is deployed', default: DEFAULTS.branch },
];

/** A project name is also a label of the `pages.dev` address. */
const PROJECT_RE = /^[a-z0-9](?:[a-z0-9-]{0,56}[a-z0-9])?$/;

/** Keys that look like they hold a credential itself. */
const SECRET_KEY_RE = /token|secret|password|credential|api.?key|account.?id/i;

/**
 * Stricter than git: the branch also goes into commands and workflow files.
 *
 * @param {string} name
 * @returns {boolean}
 */
function isBranchName(name) {
  return /^[A-Za-z0-9_][A-Za-z0-9._/-]*$/.test(name) && !/\.\.|\/\/|\/\.|[./]$|\.lock(?:\/|$)/.test(name);
}

/** @type {DeployStrategy['validate']} */
function validate(settings) {
  /** @type {SettingProblem[]} */
  const problems = [];
  const add = (/** @type {string} */ key, /** @type {string} */ message) => problems.push({ key, message });
  for (const key of Object.keys(settings)) {
    if (KEYS.includes(key)) continue;
    add(
      key,
      SECRET_KEY_RE.test(key)
        ? 'credentials are never read from the configuration file; name the environment variables that hold them with apiTokenEnv and accountIdEnv'
        : `unknown key (expected one of: strategy, ${KEYS.join(', ')})`,
    );
  }

  /**
   * @param {string} key
   * @param {(text: string) => boolean} fits
   * @param {string} message
   * @param {string} [fallback] The key is required without one.
   * @returns {string | undefined}
   */
  const read = (key, fits, message, fallback) => {
    const value = settings[key];
    if (value === undefined || value === null) {
      if (fallback === undefined) add(key, 'is required');
      return fallback;
    }
    if (typeof value === 'string' && fits(value)) return value;
    add(key, message);
    return undefined;
  };

  const project = read(
    'project',
    (text) => PROJECT_RE.test(text),
    'must be a project name: 1 to 58 lowercase letters, digits and "-", with no "-" at either end (write a name made of digits in quotes)',
  );
  const branch = read('branch', isBranchName, 'must be a git branch name such as "main"', DEFAULTS.branch);
  const variable = 'must be the NAME of an environment variable (capital letters, digits and "_"); put the credential itself in that variable, never in this file';
  const apiTokenEnv = read('apiTokenEnv', looksLikeVariableName, variable, DEFAULTS.apiTokenEnv);
  const accountIdEnv = read('accountIdEnv', looksLikeVariableName, variable, DEFAULTS.accountIdEnv);
  if (apiTokenEnv !== undefined && apiTokenEnv === accountIdEnv) add('accountIdEnv', 'must name another variable than apiTokenEnv');

  return { problems, value: { project, branch, apiTokenEnv, accountIdEnv } };
}

/** @type {DeployStrategy['requirements']} */
function requirements(settings = {}) {
  const { apiTokenEnv, accountIdEnv } = { ...DEFAULTS, ...settings };
  return [
    {
      kind: 'tool',
      name: 'npx',
      help: 'It comes with Node.js: install Node.js from https://nodejs.org.',
    },
    {
      kind: 'env',
      name: String(apiTokenEnv),
      help: 'In the Cloudflare dashboard, open "My Profile", then "API Tokens", and create a custom token with the permission "Account, Cloudflare Pages, Edit" and no other permission. Put the token in this variable.',
    },
    {
      kind: 'env',
      name: String(accountIdEnv),
      help: 'Copy the Account ID from the "Workers & Pages" page of the Cloudflare dashboard. Put it in this variable.',
    },
  ];
}

/**
 * @param {string} headers The text of a `_headers` file.
 * @returns {boolean} Whether a rule for `build-info.json` already says `no-cache`.
 */
function hasCacheRule(headers) {
  let inRule = false;
  for (const line of headers.split(/\r?\n/)) {
    if (/^\S/.test(line)) inRule = line.trim() === CACHE_PATH;
    else if (inRule && /^\s+cache-control\s*:.*\bno-cache\b/i.test(line)) return true;
  }
  return false;
}

/** @type {DeployStrategy['prepare']} */
async function prepare(siteDir) {
  for (const name of DEPLOY_EXCLUDES) await rm(join(siteDir, name), { force: true });
  const file = join(siteDir, HEADERS_FILE);
  const present = await readFile(file, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  if (hasCacheRule(present)) return;
  const before = present === '' ? '' : `${present.replace(/(?:\r?\n)+$/, '')}\n\n`;
  await writeFile(file, `${before}${CACHE_RULE}`);
}

/** @type {DeployStrategy['deploy']} */
async function deploy(siteDir, { settings, env, runner }) {
  const { project, branch, apiTokenEnv, accountIdEnv } = /** @type {Record<string, string>} */ (settings);
  const token = env[apiTokenEnv] ?? '';
  const accountId = env[accountIdEnv] ?? '';
  // wrangler may repeat a credential, for example the account ID in an address of its API.
  const redact = (/** @type {string} */ text) =>
    [token, accountId].reduce((safe, secret) => (secret === '' ? safe : safe.replaceAll(secret, '***')), text);

  const args = ['--yes', `wrangler@${WRANGLER_VERSION}`, 'pages', 'deploy', basename(siteDir)];
  // From the parent folder, so that wrangler leaves nothing in the uploaded one.
  const result = await runner('npx', [...args, '--project-name', project, '--branch', branch], {
    cwd: dirname(siteDir),
    capture: true,
    env: { [WRANGLER_ENV.apiToken]: token, [WRANGLER_ENV.accountId]: accountId },
  });
  const output = stripVTControlCharacters(`${result.stdout}\n${result.stderr}`).trim();
  if (result.code !== 0) {
    throw new Error(redact(`wrangler failed${result.error ? `: ${result.error}` : ''}\n${output}`.trimEnd()));
  }
  const address = /Take a peek over at\s+(https:\/\/[a-z0-9.-]+\.pages\.dev)/i.exec(output)?.[1];
  return address ?? `https://${project}.pages.dev`;
}

/** @type {NonNullable<DeployStrategy['workflow']>} */
function workflow({ site, settings }) {
  const names = requirements(settings).filter((need) => need.kind === 'env').map((need) => need.name);
  return [
    {
      name: `Deploy ${site}`,
      run: `npx --no-install coffer deploy --site ${site}`,
      // Each secret of the repository has the name of its variable.
      env: Object.fromEntries(names.map((name) => [name, `\${{ secrets.${name} }}`])),
    },
  ];
}

/** @type {DeployStrategy} */
export const cloudflarePages = Object.freeze({
  name: 'cloudflare-pages',
  settings: SETTINGS,
  validate,
  requirements,
  prepare,
  deploy,
  workflow,
});
