// `coffer deploy`: checks a finished build and hands a copy of it to the strategy of the site.
// `coffer deploy verify` then asks the deployed site whether it answers.
// `coffer deploy setup` is in setup.js.
import { readdirSync } from 'node:fs';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';

import { DEFAULT_OUT_DIR } from '../build.js';
import { checkOutput } from '../check/index.js';
import { ConfigError, loadConfig } from '../config.js';
import { publishesRoot } from '../core/urls.js';
import { PLACEHOLDER_URL } from '../init/command.js';
import { runCommand } from '../run-command.js';
import { STRATEGIES } from './registry.js';
import { runSetup } from './setup.js';
import { verifyDeployment } from './verify.js';

/** @typedef {import('../config.js').SiteConfig} SiteConfig */
/** @typedef {import('./strategy.js').DeployConfig} DeployConfig */

/** @type {import('./strategy.js').CommandRunner} */
const defaultRunner = (command, args, options) =>
  runCommand(/** @type {import('../run-command.js').Program} */ (command), args, options);

/**
 * Reads the options of `coffer deploy` and `coffer deploy verify`.
 *
 * @param {string[]} args
 * @param {boolean} [verify] Whether they follow `verify`, which takes no `--out` or `--dry-run`.
 * @returns {{ configPath?: string, out?: string, site?: string, dryRun: boolean } | { error: string }}
 */
export function parseDeployArgs(args, verify = false) {
  /** @type {{ configPath?: string, out?: string, site?: string, dryRun: boolean }} */
  const options = { dryRun: false };
  /** @type {Record<string, 'configPath' | 'out' | 'site'>} */
  const valued = { '--config': 'configPath', '--site': 'site', ...(verify ? {} : { '--out': 'out' }) };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--dry-run' && !verify) {
      options.dryRun = true;
      continue;
    }
    const [flag, inline] = arg.startsWith('--') && arg.includes('=')
      ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]
      : [arg, undefined];
    if (!Object.hasOwn(valued, flag)) return { error: `unexpected argument "${arg}"` };
    const value = inline ?? args[i + 1];
    // A following option is not a value.
    if (value === undefined || value === '' || (inline === undefined && value.startsWith('--'))) {
      return { error: `${flag} needs a value` };
    }
    if (inline === undefined) i += 1;
    options[valued[flag]] = value;
  }
  return options;
}

/**
 * @param {SiteConfig[]} sites
 * @param {string | undefined} id The value of `--site`.
 * @param {string} outcome What does not happen to a site without a block.
 * @returns {{ site: SiteConfig, deploy: DeployConfig } | { error: string, code: 1 | 2 }}
 */
function chooseSite(sites, id, outcome) {
  const names = (/** @type {SiteConfig[]} */ list) => list.map((site) => site.id).join(', ');
  const deployable = sites.filter((site) => site.deploy);
  let site;
  if (id !== undefined) {
    site = sites.find((entry) => entry.id === id);
    if (!site) return { error: `no site "${id}" (known: ${names(sites)})`, code: 2 };
  } else if (deployable.length > 1) {
    return { error: `several sites have a deploy block; choose one with --site (${names(deployable)})`, code: 2 };
  } else {
    site = deployable[0];
  }
  if (!site?.deploy) {
    const which = site ? `site "${site.id}" has no deploy block` : 'no site has a deploy block';
    return { error: `${which}, so ${outcome} (see docs/deploy.md)`, code: 1 };
  }
  return { site, deploy: site.deploy };
}

/** @param {string} dir @returns {string[]} The files below a directory, with forward slashes. */
function listFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();
}

/**
 * @param {SiteConfig} site
 * @param {import('../cli.js').Io} io
 * @param {import('../build-info.js').HttpOptions} [http]
 * @returns {Promise<number>} 0 when the deployed site passes, 1 when it does not.
 */
async function runVerify(site, io, http) {
  if (site.baseUrl === PLACEHOLDER_URL) {
    io.err(`coffer deploy verify: site "${site.id}" has the placeholder address ${PLACEHOLDER_URL}; set its baseUrl to the address of the deployed site.\n`);
    return 1;
  }
  const { failures, warnings, build } = await verifyDeployment(site.baseUrl, http, { rootPublished: publishesRoot(site) });
  for (const warning of warnings) io.err(`warning: ${warning}\n`);
  for (const failure of failures) io.err(`${failure}\n`);
  if (build) io.out(`builtAt: ${build.builtAt}\nengineVersion: ${build.engineVersion}\n`);
  if (failures.length > 0) {
    io.err(`${site.id}: ${site.baseUrl} failed the verification.\n`);
    return 1;
  }
  io.out(`${site.id}: ${site.baseUrl} passed the verification.\n`);
  return 0;
}

/**
 * @param {string[]} args Arguments after `deploy`.
 * @param {import('../cli.js').Io} io
 * @param {import('../cli.js').Services} [services]
 * @returns {Promise<number>} 0 on success, 1 on a failure, 2 for a usage error.
 */
export async function runDeploy(args, io, services = {}) {
  const { registry = STRATEGIES, runner = defaultRunner, env = process.env, prompt, wait } = services.deploy ?? {};
  if (args[0] === 'setup') {
    const verify = (/** @type {SiteConfig} */ site) => runVerify(site, io, services.http);
    return runSetup(args.slice(1), io, { registry, runner, env, prompt, wait, verify, stdin: services.stdin });
  }
  const verify = args[0] === 'verify';
  const command = verify ? 'coffer deploy verify' : 'coffer deploy';
  const parsed = parseDeployArgs(verify ? args.slice(1) : args, verify);
  if ('error' in parsed) {
    io.err(`coffer: ${parsed.error}\n`);
    return 2;
  }

  /** @type {import('../config.js').CofferConfig} */
  let config;
  try {
    config = loadConfig({ configPath: parsed.configPath, registry });
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    io.err(`${error.errors.join('\n')}\n`);
    return 1;
  }
  const chosen = chooseSite(config.sites, parsed.site, verify ? 'there is nothing to verify' : 'nothing is deployed');
  if ('error' in chosen) {
    io.err(`${command}: ${chosen.error}\n`);
    return chosen.code;
  }
  const { site, deploy: settings } = chosen;
  if (verify) return runVerify(site, io, services.http);
  // The configuration is only valid with a strategy of this registry.
  const strategy = /** @type {import('./strategy.js').DeployStrategy} */ (registry[settings.strategy]);

  const out = resolve(parsed.out ?? DEFAULT_OUT_DIR);
  /** @type {string | undefined} */
  let work;
  try {
    const checked = await checkOutput({ ...config, sites: [site] }, { out });
    for (const { file, message } of checked.warnings) io.err(`warning: ${site.id}/${file}: ${message}\n`);
    for (const { file, message } of checked.failures) io.err(`${site.id}/${file}: ${message}\n`);
    if (checked.failures.length > 0) {
      io.err(`coffer deploy: the check has ${checked.failures.length} failure(s); nothing was uploaded.\n`);
      return 1;
    }

    if (!parsed.dryRun) {
      const missing = strategy.requirements(settings).filter((need) => need.kind === 'env' && !env[need.name]);
      if (missing.length > 0) {
        const list = missing.map((need) => `  ${need.name}: ${need.help}\n`).join('');
        io.err(`coffer deploy: set these environment variables; nothing was uploaded.\n${list}`);
        return 1;
      }
    }

    // The strategy changes a copy, so the build stays as it was checked.
    work = await mkdtemp(join(tmpdir(), 'coffer-deploy-'));
    const copy = join(work, 'site');
    await cp(join(out, site.id), copy, { recursive: true });
    await strategy.prepare(copy);

    if (parsed.dryRun) {
      const files = listFiles(copy);
      const { strategy: name, ...rest } = settings;
      const target = Object.entries(rest).map(([key, value]) => `${key} ${value}`).join(', ');
      io.out(`${site.id}: would upload ${files.length} file${files.length === 1 ? '' : 's'} with ${name}${target && ` (${target})`}:\n`);
      io.out(`${files.map((file) => `  ${file}\n`).join('')}Nothing was uploaded.\n`);
      return 0;
    }
    io.out(`${site.id}: uploading with ${settings.strategy}.\n`);
    const address = await strategy.deploy(copy, { settings, env, runner });
    io.out(`${site.id}: deployed to ${address}\n`);
    return 0;
  } catch (error) {
    io.err(`coffer deploy: ${error instanceof Error ? error.message : error}\n`);
    return 1;
  } finally {
    // A copy that cannot be removed must not hide the result of the upload.
    if (work !== undefined) {
      await rm(work, { recursive: true, force: true, maxRetries: 3 }).catch(() => {
        io.err(`warning: cannot remove the temporary copy ${work}\n`);
      });
    }
  }
}
