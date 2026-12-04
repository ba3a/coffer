// `coffer deploy setup`: asks for what a deployment needs, writes it into
// coffer.yaml, makes sure that the site has a repository on GitHub, lets the
// strategy set up its host and publishes. It shows every change and asks before
// it makes it.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { isAlias, isCollection, isMap, isNode, isScalar, isSeq, parseDocument, stringify, visit } from 'yaml';

import { ConfigError, findConfigFile, loadConfig, normalizeConfig, parseBaseUrl } from '../config.js';
import { PLACEHOLDER_URL } from '../init/command.js';
import { terminalPrompt } from './prompt.js';
import { publish } from './publish.js';
import { commandsIn, confirmed, declined, SetupError } from './setup-shared.js';
import { DEFAULT_BRANCH, workflowFiles, writeWorkflows } from './workflows.js';

/** @typedef {import('./strategy.js').DeployStrategy} DeployStrategy */
/** @typedef {import('./strategy.js').StrategyRegistry} StrategyRegistry */
/** @typedef {import('./strategy.js').CommandRunner} CommandRunner */
/** @typedef {import('./prompt.js').Prompt} Prompt */
/** @typedef {import('./setup-shared.js').Commands} Commands */
/** @typedef {Record<string, unknown>} Mapping */
/** @typedef {{ configPath?: string, site?: string, strategy?: string, replaceSecrets?: boolean }} SetupOptions */

/** How often a question is asked while its answer is refused. */
const ATTEMPTS = 3;

const GITHUB_URL_RE = /^(?:(?:https?|ssh|git):\/\/(?:[^@/]*@)?(?:ssh\.|www\.)?github\.com(?::\d+)?\/|(?:[^@/:]+@)?github\.com:)/i;

/**
 * @param {string[]} args Arguments after `deploy setup`.
 * @returns {SetupOptions | { error: string }}
 */
export function parseSetupArgs(args) {
  /** @type {SetupOptions} */
  const options = {};
  /** @type {Record<string, 'configPath' | 'site' | 'strategy'>} */
  const valued = { '--config': 'configPath', '--site': 'site', '--strategy': 'strategy' };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--replace-secrets') {
      options.replaceSecrets = true;
      continue;
    }
    const [flag, inline] = arg.startsWith('--') && arg.includes('=')
      ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]
      : [arg, undefined];
    if (!Object.hasOwn(valued, flag)) return { error: `unexpected argument "${arg}"` };
    const value = inline ?? args[i + 1];
    if (value === undefined || value === '' || (inline === undefined && value.startsWith('--'))) {
      return { error: `${flag} needs a value` };
    }
    if (inline === undefined) i += 1;
    options[valued[flag]] = value;
  }
  return options;
}

/** @param {unknown} value @returns {value is Mapping} */
const isMapping = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * @param {Mapping[]} sites The sites as written.
 * @param {string | undefined} id The value of `--site`.
 * @returns {number} The index of the site to set up.
 */
function chooseSite(sites, id) {
  const names = sites.map((site) => String(site.id).trim());
  if (id !== undefined) {
    const index = names.indexOf(id);
    if (index < 0) throw new SetupError(`no site "${id}" (known: ${names.join(', ')})`, 2);
    return index;
  }
  if (sites.length === 1) return 0;
  const deployable = sites.flatMap((site, index) => (site.deploy ? [index] : []));
  if (deployable.length === 1) return deployable[0];
  throw new SetupError(`choose a site with --site (${names.join(', ')})`, 2);
}

/**
 * Reads coffer.yaml. Everything but the `deploy` block of the chosen site must be
 * valid: that block is what the setup can repair.
 *
 * @param {SetupOptions} options
 * @param {StrategyRegistry} registry
 */
function readSite(options, registry) {
  const file = findConfigFile(options);
  const label = options.configPath ?? file;
  const source = readFileSync(file, 'utf8');
  const document = parseDocument(source, { uniqueKeys: true });
  // loadConfig words the message of a file that is not YAML.
  if (document.errors.length > 0) loadConfig({ configPath: file, registry });
  const raw = document.toJS();
  const sites = isMapping(raw) && Array.isArray(raw.sites) ? raw.sites : [];
  if (sites.length === 0 || !sites.every(isMapping)) {
    normalizeConfig(raw, { file, label, registry });
  }
  const index = chooseSite(sites, options.site);
  const copy = structuredClone(raw);
  delete copy.sites[index].deploy;
  const config = normalizeConfig(copy, { file, label, registry });
  const block = sites[index].deploy ?? undefined;
  if (block !== undefined && !isMapping(block)) throw new SetupError(`${label}: sites[${index}].deploy must be a mapping`);
  return { file, label, source, document, index, site: config.sites[index], block };
}

/** @typedef {ReturnType<typeof readSite>} SiteFile */

/**
 * Reads from the file what the yaml library cannot keep by itself: one width of
 * indentation, whether a list is indented below its key, and the padding inside
 * brackets. The first mapping that shows a style decides, else the first list.
 *
 * @param {string} source
 */
function styleOf(source) {
  const text = source.replace(/^\uFEFF/, '');
  /** @param {number} offset */
  const column = (offset) => offset - (text.lastIndexOf('\n', offset - 1) + 1);
  /** @type {{ map?: number, seq?: number }} */
  const width = {};
  /** @type {{ map?: boolean, seq?: boolean }} */
  const padding = {};
  /** @type {boolean | undefined} */
  let indentSeq;
  visit(parseDocument(text), {
    Pair(_, { key, value }) {
      if (!isNode(key) || !isCollection(value) || value.flow || !key.range || !value.range) return;
      const step = column(value.range[0]) - column(key.range[0]);
      const kind = isSeq(value) ? 'seq' : 'map';
      if (kind === 'seq') indentSeq ??= step > 0;
      if (step > 0) width[kind] ??= step;
    },
    Collection(_, node) {
      if (node.flow && node.items.length > 0 && node.range) padding[isSeq(node) ? 'seq' : 'map'] ??= /\s/.test(text[node.range[0] + 1]);
    },
  });
  return {
    indent: width.map ?? width.seq ?? 2,
    indentSeq: indentSeq ?? true,
    flowCollectionPadding: padding.map ?? padding.seq ?? true,
  };
}

/**
 * Writes the document back in the style of the file.
 *
 * @param {SiteFile} target
 */
function save({ file, source, document }) {
  let text = document.toString({ lineWidth: 0, ...styleOf(source) });
  if (source.includes('\r\n')) text = text.replace(/\n/g, '\r\n');
  if (source.startsWith('\uFEFF') && !text.startsWith('\uFEFF')) text = `\uFEFF${text}`;
  writeFileSync(file, text);
}

/**
 * Puts a new node in the place of a value. The comments of the old one move to it.
 *
 * @param {SiteFile} target
 * @param {import('yaml').YAMLMap} map
 * @param {string} key
 * @param {unknown} value
 */
function replaceValue({ document, source }, map, key, value) {
  const pair = map.items.find((item) => (isScalar(item.key) ? item.key.value : item.key) === key);
  if (!pair) {
    map.set(key, document.createNode(value));
    return;
  }
  const node = document.createNode(value);
  const old = pair.value;
  if (isNode(old)) {
    node.spaceBefore = old.spaceBefore;
    // Other places may refer to the anchor.
    if (!isAlias(old) && 'anchor' in old) Object.assign(node, { anchor: old.anchor });
    if (!isCollection(node)) {
      node.commentBefore = old.commentBefore;
      node.comment = old.comment;
    } else if (old.comment && isScalar(pair.key) && pair.key.range && /^[^\n#]*#/.test(source.slice(pair.key.range[1]))) {
      // It stands on the line of the key, and stays there.
      node.commentBefore = old.commentBefore;
      pair.key.comment = old.comment;
    } else {
      node.commentBefore = [old.commentBefore, old.comment].filter(Boolean).join('\n') || undefined;
    }
  }
  pair.value = node;
}

/**
 * Asks until the answer is accepted.
 *
 * @template T
 * @param {Prompt} prompt
 * @param {import('../cli.js').Io} io
 * @param {string} question
 * @param {string | undefined} fallback What an empty answer means.
 * @param {(answer: string) => { value: T } | { error: string }} accept
 * @returns {Promise<T>}
 */
async function askFor(prompt, io, question, fallback, accept) {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const answer = await prompt.ask(question, fallback);
    if (answer === undefined) throw declined();
    const checked = accept(answer.trim() || (fallback ?? ''));
    if ('value' in checked) return checked.value;
    io.err(`${checked.error}\n`);
  }
  throw new SetupError('no usable answer. Nothing further was changed.');
}

/** @param {string} text */
function acceptAddress(text) {
  const parsed = parseBaseUrl(text);
  if ('error' in parsed) return { error: `The address ${parsed.error}.` };
  if (parsed.url === PLACEHOLDER_URL) return { error: `${PLACEHOLDER_URL} is a placeholder; give the address of your site.` };
  return { value: parsed.url };
}

/**
 * @param {SiteFile} target
 * @param {Prompt} prompt
 * @param {import('../cli.js').Io} io
 */
async function setAddress(target, prompt, io) {
  const { document, index, site, block } = target;
  const written = /** @type {import('yaml').YAMLMap} */ (document.getIn(['sites', index], true));
  const placeholder = site.baseUrl === PLACEHOLDER_URL;
  // With a block and a real address, the address was set before.
  if (block !== undefined && !placeholder) return;
  const url = await askFor(prompt, io, `Address of the site "${site.id}" (https://...)`, placeholder ? undefined : site.baseUrl, acceptAddress);
  if (url === site.baseUrl) return;
  io.out(`Change in ${target.label}: baseUrl of site "${site.id}": ${site.baseUrl} -> ${url}\n`);
  await confirmed(prompt, 'Make this change?');
  const node = written.get('baseUrl', true);
  // Changing the value in place keeps the quotes and the comment of the line.
  if (isScalar(node)) node.value = url;
  else replaceValue(target, written, 'baseUrl', url);
  save(target);
}

/**
 * @param {SiteFile} target
 * @param {Mapping} block The new `deploy` block.
 */
function putBlock(target, block) {
  const { document, index, block: before } = target;
  const site = /** @type {import('yaml').YAMLMap} */ (document.getIn(['sites', index], true));
  const node = site.get('deploy', true);
  if (!isMap(node)) {
    replaceValue(target, site, 'deploy', block);
    return;
  }
  for (const key of Object.keys(/** @type {Mapping} */ (node.toJSON()))) {
    if (!Object.hasOwn(block, key)) node.delete(key);
  }
  for (const [key, value] of Object.entries(block)) {
    const present = node.get(key, true);
    if (present === undefined) {
      if (key === 'strategy') node.items.unshift(document.createPair(key, value));
      else node.set(key, value);
    } else if (!isDeepStrictEqual(before?.[key], value)) {
      // Changing a scalar in place keeps its quotes.
      if (isScalar(present)) present.value = value;
      else replaceValue(target, node, key, value);
    }
  }
}

/**
 * Asks for the settings that the block lacks and writes the block.
 *
 * @param {SiteFile} target
 * @param {DeployStrategy} strategy
 * @param {Prompt} prompt
 * @param {import('../cli.js').Io} io
 * @returns {Promise<Mapping>} The settings of the block.
 */
async function setBlock(target, strategy, prompt, io) {
  const { label, index, site, block } = target;
  const { strategy: written, ...previous } = block ?? {};
  // A block of another strategy only offers defaults.
  const own = block !== undefined && (written === undefined || written === strategy.name);
  const asked = strategy.settings;
  const found = own ? strategy.validate(previous).problems : [];
  const unrepairable = found.filter((problem) => !asked.some((setting) => setting.key === problem.key));
  if (unrepairable.length > 0) {
    throw new SetupError(
      `correct the file first:\n${unrepairable.map((problem) => `${label}: sites[${index}].deploy.${problem.key}: ${problem.message}`).join('\n')}`,
    );
  }
  const pending = own ? asked.filter((setting) => found.some((problem) => problem.key === setting.key)) : asked;
  if (own && written !== undefined && pending.length === 0) return previous;

  /** @type {Mapping} */
  const values = own ? { ...previous } : {};
  for (const { key } of pending) delete values[key];
  for (const { key, question, default: standard } of pending) {
    /** @param {unknown} value */
    const problemOf = (value) =>
      strategy.validate({ ...values, ...(value === '' ? {} : { [key]: value }) }).problems.find((problem) => problem.key === key);
    const before = previous[key];
    const fallback = typeof before === 'string' && !problemOf(before) ? before : standard;
    const answer = await askFor(prompt, io, question, fallback, (text) => {
      const problem = problemOf(text);
      return problem ? { error: `${key} ${problem.message}` } : { value: text };
    });
    // A default of the strategy need not be written.
    if (answer !== '' && answer !== standard) values[key] = answer;
  }
  const { problems } = strategy.validate(values);
  if (problems.length > 0) {
    throw new SetupError(problems.map((problem) => `${problem.key} ${problem.message}`).join('\n'));
  }

  const next = { strategy: strategy.name, ...values };
  const shown = stringify({ deploy: next }, { lineWidth: 0 }).replace(/^(?=.)/gm, '  ');
  io.out(`Change in ${label}: the deploy block of site "${site.id}" becomes\n${shown}`);
  await confirmed(prompt, 'Make this change?');
  putBlock(target, next);
  save(target);
  return values;
}

/** @param {Commands} commands */
async function checkTools({ call }) {
  const git = await call('git', ['--version']);
  if (git.code !== 0) {
    throw new SetupError(`git is needed and does not run (${(git.error ?? git.stderr).trim()}). Get it from https://git-scm.com.`);
  }
  const gh = await call('gh', ['auth', 'status']);
  if (gh.code === -1) {
    throw new SetupError(`gh, the GitHub CLI, is needed and does not run (${gh.error}). Get it from https://cli.github.com, then run: gh auth login`);
  }
  if (gh.code !== 0) {
    throw new SetupError(`gh is not signed in to GitHub. Run: gh auth login\n${gh.stderr.trim()}`.trimEnd());
  }
}

/**
 * @param {Commands} commands
 * @returns {Promise<{ exists: boolean, remote: string | undefined }>} Whether the
 *   folder has a repository, and the name of its GitHub remote.
 */
async function inspectRepository({ call, failure, must }) {
  const args = ['rev-parse', '--show-prefix'];
  const found = await call('git', args);
  if (found.code !== 0) {
    if (found.stderr.includes('not a git repository')) return { exists: false, remote: undefined };
    throw failure('git', args, found);
  }
  if (found.stdout.trim() !== '') {
    throw new SetupError('the site must be at the root of its repository, where GitHub looks for workflows. This folder is below the root.');
  }
  const remotes = (await must('git', ['remote', '-v']))
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(([name]) => name !== '');
  const github = remotes.filter(([, url]) => GITHUB_URL_RE.test(url ?? '')).map(([name]) => name);
  const remote = github.includes('origin') ? 'origin' : github[0];
  if (remote !== undefined) return { exists: true, remote };
  if (remotes.some(([name]) => name === 'origin')) {
    throw new SetupError('the remote "origin" is not on GitHub. Rename it (git remote rename origin <name>) and run the setup again.');
  }
  return { exists: true, remote: undefined };
}

/**
 * @param {Commands} commands
 * @param {{ exists: boolean, remote: string | undefined }} repository
 * @param {string} branch
 * @param {Prompt} prompt
 * @param {import('../cli.js').Io} io
 * @returns {Promise<string>} The name of the GitHub remote.
 */
async function makeRepository({ must }, repository, branch, prompt, io) {
  if (!repository.exists) {
    const args = ['init', `--initial-branch=${branch}`];
    io.out(`This folder has no git repository. Change: git ${args.join(' ')}\n`);
    await confirmed(prompt, 'Make a git repository here?');
    await must('git', args);
  }
  if (!repository.remote) {
    const args = ['repo', 'create', '--private', '--source', '.', '--remote', 'origin'];
    io.out(`The repository has no GitHub remote. Change: gh ${args.join(' ')}\n`);
    await confirmed(prompt, 'Create a private repository on GitHub, named after this folder?');
    io.out(await must('gh', args));
  }
  return repository.remote ?? 'origin';
}

/**
 * Writes the workflows of every site with a deploy block, after a yes.
 *
 * @param {string} dir
 * @param {import('../config.js').SiteConfig[]} sites
 * @param {StrategyRegistry} registry
 * @param {Prompt} prompt
 * @param {import('../cli.js').Io} io
 */
async function setWorkflows(dir, sites, registry, prompt, io) {
  const files = workflowFiles(sites, registry);
  const planned = writeWorkflows(dir, files, { dryRun: true });
  for (const { path, status, reason } of planned) {
    if (status === 'kept') io.err(`warning: ${path} stays as it is: ${reason}.\n`);
  }
  const changes = planned.filter(({ status }) => status === 'created' || status === 'updated');
  if (changes.length === 0) return;
  io.out(changes.map(({ path, status }) => `Change: ${status === 'created' ? 'write' : 'update'} ${path}\n`).join(''));
  await confirmed(prompt, 'Write the workflows?');
  writeWorkflows(dir, files);
}

/**
 * @param {string[]} args Arguments after `deploy setup`.
 * @param {import('../cli.js').Io} io
 * @param {object} outside
 * @param {StrategyRegistry} outside.registry
 * @param {CommandRunner} outside.runner
 * @param {Record<string, string | undefined>} outside.env
 * @param {Prompt} [outside.prompt] Without one, the terminal is asked.
 * @param {(milliseconds: number) => Promise<unknown>} [outside.wait] Pauses while GitHub starts a run.
 * @param {(site: import('../config.js').SiteConfig) => Promise<number>} outside.verify The check of `coffer deploy verify`.
 * @param {NodeJS.ReadableStream & { isTTY?: boolean }} [outside.stdin]
 * @returns {Promise<number>} 0 on success, 1 on a failure or without a yes, 2 for a usage error.
 */
export async function runSetup(args, io, { registry, runner, env, prompt, wait = sleep, verify, stdin = process.stdin }) {
  const parsed = parseSetupArgs(args);
  if ('error' in parsed) {
    io.err(`coffer: ${parsed.error}\n`);
    return 2;
  }
  try {
    if (parsed.strategy !== undefined && !Object.hasOwn(registry, parsed.strategy)) {
      throw new SetupError(`no strategy "${parsed.strategy}" (known: ${Object.keys(registry).join(', ')})`, 2);
    }
    if (!prompt && !(stdin.isTTY && process.stdout.isTTY)) {
      throw new SetupError('it asks questions, so run it in a terminal.');
    }
    const asking = prompt ?? terminalPrompt(stdin);
    const target = readSite(parsed, registry);
    // The first strategy of a registry is its default.
    const name = parsed.strategy ?? target.block?.strategy ?? Object.keys(registry)[0];
    if (typeof name !== 'string' || !Object.hasOwn(registry, name)) {
      throw new SetupError(`${target.label}: sites[${target.index}].deploy.strategy must be one of: ${Object.keys(registry).join(', ')}`);
    }
    const strategy = registry[name];

    // What cannot work is found before the first question.
    const dir = dirname(target.file);
    const commands = commandsIn(runner, dir);
    await checkTools(commands);
    const repository = await inspectRepository(commands);

    await setAddress(target, asking, io);
    const values = await setBlock(target, strategy, asking, io);
    const branch = typeof values.branch === 'string' ? values.branch : DEFAULT_BRANCH;
    const remote = await makeRepository(commands, repository, branch, asking, io);

    const config = loadConfig({ configPath: target.file, registry });
    const site = config.sites[target.index];
    const settings = /** @type {import('./strategy.js').DeployConfig} */ (site.deploy);
    await strategy.setup?.({
      settings,
      env,
      runner,
      dir,
      io,
      prompt: asking,
      replaceSecrets: parsed.replaceSecrets ?? false,
      writeWorkflows: () => setWorkflows(dir, config.sites, registry, asking, io),
    });
    const code = await publish({
      commands,
      dir,
      configFile: target.file,
      site: site.id,
      remote,
      branch,
      prompt: asking,
      io,
      wait,
      verify: () => verify(site),
    });
    if (code === 0) io.out(`${site.id}: the deployment setup is done.\n`);
    return code;
  } catch (error) {
    if (error instanceof ConfigError) {
      io.err(`${error.errors.join('\n')}\n`);
      return 1;
    }
    io.err(`coffer deploy setup: ${error instanceof Error ? error.message : error}\n`);
    return error instanceof SetupError ? error.code : 1;
  }
}
