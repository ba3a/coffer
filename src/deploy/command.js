// `coffer deploy`: checks a finished build and hands a copy of it to the strategy of the site.
import { readdirSync } from 'node:fs';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';

import { DEFAULT_OUT_DIR } from '../build.js';
import { checkOutput } from '../check/index.js';
import { ConfigError, loadConfig } from '../config.js';
import { runCommand } from '../run-command.js';
import { STRATEGIES } from './registry.js';

/** @typedef {import('../config.js').SiteConfig} SiteConfig */
/** @typedef {import('./strategy.js').DeployConfig} DeployConfig */

/** @type {import('./strategy.js').CommandRunner} */
const defaultRunner = (command, args, options) =>
  runCommand(/** @type {import('../run-command.js').Program} */ (command), args, options);

/**
 * Reads the options of `coffer deploy`.
 *
 * @param {string[]} args
 * @returns {{ configPath?: string, out?: string, site?: string, dryRun: boolean } | { error: string }}
 */
export function parseDeployArgs(args) {
  /** @type {{ configPath?: string, out?: string, site?: string, dryRun: boolean }} */
  const options = { dryRun: false };
  /** @type {Record<string, 'configPath' | 'out' | 'site'>} */
  const valued = { '--config': 'configPath', '--out': 'out', '--site': 'site' };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--dry-run') {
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
 * @returns {{ site: SiteConfig, deploy: DeployConfig } | { error: string, code: 1 | 2 }}
 */
function chooseSite(sites, id) {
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
    return { error: `${which}, so nothing is deployed (see docs/deploy.md)`, code: 1 };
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
 * @param {string[]} args Arguments after `deploy`.
 * @param {import('../cli.js').Io} io
 * @param {import('../cli.js').Services} [services]
 * @returns {Promise<number>} 0 on success, 1 on a failure, 2 for a usage error.
 */
export async function runDeploy(args, io, services = {}) {
  const parsed = parseDeployArgs(args);
  if ('error' in parsed) {
    io.err(`coffer: ${parsed.error}\n`);
    return 2;
  }
  const { registry = STRATEGIES, runner = defaultRunner, env = process.env } = services.deploy ?? {};

  /** @type {import('../config.js').CofferConfig} */
  let config;
  try {
    config = loadConfig({ configPath: parsed.configPath, registry });
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    io.err(`${error.errors.join('\n')}\n`);
    return 1;
  }
  const chosen = chooseSite(config.sites, parsed.site);
  if ('error' in chosen) {
    io.err(`coffer deploy: ${chosen.error}\n`);
    return chosen.code;
  }
  const { site, deploy: settings } = chosen;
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
