// Deployment to Cloudflare Pages. Every default of this strategy lives here.
import { looksLikeVariableName } from '../media/config.js';

/** @typedef {import('./strategy.js').DeployStrategy} DeployStrategy */
/** @typedef {import('./strategy.js').SettingProblem} SettingProblem */

const KEYS = ['project', 'branch', 'apiTokenEnv', 'accountIdEnv'];

const DEFAULTS = Object.freeze({
  branch: 'main',
  apiTokenEnv: 'CLOUDFLARE_API_TOKEN',
  accountIdEnv: 'CLOUDFLARE_ACCOUNT_ID',
});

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

/** @type {DeployStrategy} */
export const cloudflarePages = Object.freeze({ name: 'cloudflare-pages', validate, requirements });
