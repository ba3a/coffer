// Deployment to Cloudflare Pages. Every default of this strategy lives here.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import { BUILD_INFO_FILE_NAME } from '../build-info.js';
import { looksLikeVariableName } from '../media/config.js';
import { DEPLOY_EXCLUDES } from '../output-files.js';

/** @typedef {import('./strategy.js').DeployStrategy} DeployStrategy */
/** @typedef {import('./strategy.js').SettingProblem} SettingProblem */

/** Cloudflare Pages refuses a file larger than 25 MiB. */
const MAX_FILE_BYTES = 25 * 1024 * 1024;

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

const TOKEN_HELP =
  'In the Cloudflare dashboard, open "My Profile", then "API Tokens", and create a custom token with the permission "Account, Cloudflare Pages, Edit" and no other permission.';
const ACCOUNT_HELP = 'Copy the Account ID from the "Workers & Pages" page of the Cloudflare dashboard.';

/** How often a credential is asked for while the answer cannot be one. */
const ATTEMPTS = 3;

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
      help: `${TOKEN_HELP} Put the token in this variable.`,
    },
    {
      kind: 'env',
      name: String(accountIdEnv),
      help: `${ACCOUNT_HELP} Put it in this variable.`,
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

/**
 * @param {string[]} secrets Read when a text is cleaned, so they may be added later.
 * @returns {(text: string) => string} Replaces every secret in a text with `***`.
 */
function redactor(secrets) {
  return (text) => secrets.reduce((safe, secret) => (secret === '' ? safe : safe.replaceAll(secret, '***')), text);
}

/** @param {import('../run-command.js').RunResult} result @returns {string} What a command printed. */
const outputOf = (result) => stripVTControlCharacters(`${result.stdout}\n${result.stderr}`).trim();

/**
 * @param {string} name What failed.
 * @param {import('../run-command.js').RunResult} result
 */
const failureOf = (name, result) =>
  `${name} failed${result.error ? `: ${result.error}` : ''}\n${outputOf(result)}`.trimEnd();

/** @param {string[]} args Arguments of wrangler. @returns {string[]} Arguments of npx. */
const wranglerArgs = (args) => ['--yes', `wrangler@${WRANGLER_VERSION}`, ...args];

/**
 * @param {string} token
 * @param {string} accountId
 */
const wranglerEnv = (token, accountId) => ({ [WRANGLER_ENV.apiToken]: token, [WRANGLER_ENV.accountId]: accountId });

/**
 * @param {import('./strategy.js').SetupContext} context
 * @returns {Promise<Set<string>>} The names of the secrets of the repository, in capitals.
 */
async function storedSecrets({ runner, dir }) {
  const result = await runner('gh', ['secret', 'list', '--json', 'name'], { cwd: dir, capture: true });
  if (result.code !== 0) throw new Error(failureOf('gh secret list', result));
  const list = /** @type {{ name: string }[]} */ (JSON.parse(result.stdout));
  return new Set(list.map(({ name }) => name.toUpperCase()));
}

/**
 * @param {import('./strategy.js').SetupContext} context
 * @param {string} question
 * @returns {Promise<string>}
 */
async function askCredential({ prompt, io }, question) {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const answer = await prompt.askSecret(question);
    if (answer === undefined) break;
    const value = answer.trim();
    if (value !== '' && !/\s/.test(value)) return value;
    // The answer is not repeated: it may hold most of a credential.
    io.err('A value without spaces is needed.\n');
  }
  throw new Error('no usable value was given. Nothing further was changed.');
}

/**
 * Makes the Pages project unless the account has it.
 *
 * @param {import('./strategy.js').SetupContext} context
 * @param {Record<string, string>} credentials The environment of wrangler.
 */
async function ensureProject({ settings, runner, prompt, io }, credentials) {
  const { project, branch } = /** @type {Record<string, string>} */ (settings);
  // In an empty folder, so that wrangler neither reads nor leaves anything in the site.
  const work = await mkdtemp(join(tmpdir(), 'coffer-pages-'));
  try {
    /** @param {string[]} args */
    const wrangler = async (args) => {
      const result = await runner('npx', wranglerArgs(args), { cwd: work, capture: true, env: credentials });
      if (result.code !== 0) throw new Error(failureOf('wrangler', result));
      return result;
    };
    const listed = await wrangler(['pages', 'project', 'list', '--json']);
    // Notices may stand around the list.
    const json = /^\[(?:\]|\r?\n[\s\S]*?^\])/m.exec(stripVTControlCharacters(listed.stdout))?.[0];
    if (json === undefined) throw new Error(`wrangler gave no list of projects\n${outputOf(listed)}`.trimEnd());
    const projects = /** @type {Record<string, unknown>[]} */ (JSON.parse(json));
    if (projects.some((entry) => entry['Project Name'] === project)) return;

    io.out(`Change at Cloudflare: make the Pages project "${project}" with the production branch "${branch}".\n`);
    const create = ['pages', 'project', 'create', project, '--production-branch', branch];
    if (!(await prompt.confirm('Make the project?'))) {
      throw new Error(`stopped without a yes. Nothing further was changed. To make the project yourself: npx wrangler@${WRANGLER_VERSION} ${create.join(' ')}`);
    }
    // Without --force, wrangler may make a Worker instead of a Pages project.
    await wrangler([...create, '--force']);
    io.out(`Made the Pages project "${project}".\n`);
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 3 }).catch(() => {
      io.err(`warning: cannot remove the temporary folder ${work}\n`);
    });
  }
}

/**
 * Makes the Pages project, stores the credentials as secrets of the repository
 * and writes the workflows. A credential goes only into the environment of
 * wrangler and into the standard input of gh.
 *
 * @param {import('./strategy.js').SetupContext} context
 * @param {string[]} secrets Collects the credentials, to keep them out of messages.
 */
async function setUp(context, secrets) {
  const { settings, env, runner, dir, io, prompt, replaceSecrets } = context;
  const { apiTokenEnv, accountIdEnv } = /** @type {Record<string, string>} */ (settings);
  const credentials = [
    { name: apiTokenEnv, label: 'Cloudflare API token', help: TOKEN_HELP },
    { name: accountIdEnv, label: 'Cloudflare account ID', help: ACCOUNT_HELP },
  ];
  const stored = await storedSecrets(context);
  const names = credentials.map(({ name }) => name).filter((name) => replaceSecrets || !stored.has(name.toUpperCase()));

  if (names.length === 0 && credentials.some(({ name }) => !env[name])) {
    // The secrets are stored only after the project exists, so nothing needs to be asked.
    io.out(
      `The secrets ${apiTokenEnv} and ${accountIdEnv} are stored on GitHub. The Pages project is not checked: set both environment variables to check it, or use --replace-secrets to give new values.\n`,
    );
  } else {
    /** @type {Map<string, string>} */
    const values = new Map();
    for (const { name, label, help } of credentials) {
      let value = env[name] ?? '';
      if (value === '') {
        io.out(`${help}\n`);
        value = await askCredential(context, `${label} (the input is hidden; or stop and set ${name})`);
      } else {
        io.out(`Using the ${label} from the variable ${name}.\n`);
      }
      secrets.push(value);
      values.set(name, value);
    }
    await ensureProject(context, wranglerEnv(values.get(apiTokenEnv) ?? '', values.get(accountIdEnv) ?? ''));
    if (names.length > 0) {
      io.out(`Change at GitHub: store these secrets of the repository: ${names.join(', ')}\n`);
      if (!(await prompt.confirm('Store the secrets?'))) {
        throw new Error(`stopped without a yes. Nothing further was changed. To store them yourself: ${names.map((name) => `gh secret set ${name}`).join(' and ')}`);
      }
      for (const name of names) {
        const result = await runner('gh', ['secret', 'set', name], { cwd: dir, capture: true, input: values.get(name) });
        if (result.code !== 0) throw new Error(failureOf(`gh secret set ${name}`, result));
        io.out(`Stored the secret ${name}.\n`);
      }
    }
  }
  await context.writeWorkflows();
}

/** @type {NonNullable<DeployStrategy['setup']>} */
async function setup(context) {
  /** @type {string[]} */
  const secrets = [];
  try {
    await setUp(context, secrets);
  } catch (error) {
    // A command or the system may repeat a credential in its message.
    throw new Error(redactor(secrets)(error instanceof Error ? error.message : String(error)));
  }
}

/** @type {DeployStrategy['deploy']} */
async function deploy(siteDir, { settings, env, runner }) {
  const { project, branch, apiTokenEnv, accountIdEnv } = /** @type {Record<string, string>} */ (settings);
  const token = env[apiTokenEnv] ?? '';
  const accountId = env[accountIdEnv] ?? '';
  // wrangler may repeat a credential, for example the account ID in an address of its API.
  const redact = redactor([token, accountId]);

  const args = wranglerArgs(['pages', 'deploy', basename(siteDir)]);
  // From the parent folder, so that wrangler leaves nothing in the uploaded one.
  const result = await runner('npx', [...args, '--project-name', project, '--branch', branch], {
    cwd: dirname(siteDir),
    capture: true,
    env: wranglerEnv(token, accountId),
  });
  if (result.code !== 0) throw new Error(redact(failureOf('wrangler', result)));
  const address = /Take a peek over at\s+(https:\/\/[a-z0-9.-]+\.pages\.dev)/i.exec(outputOf(result))?.[1];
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
  maxFileBytes: MAX_FILE_BYTES,
  settings: SETTINGS,
  validate,
  requirements,
  setup,
  prepare,
  deploy,
  workflow,
});
