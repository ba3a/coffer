/**
 * The command `coffer docs fetch` (specs/plugins.md, sections 12 and 14.2).
 */

import { join } from 'node:path';

import { describeFetched, DocsSourceError, fetchDocsSources, ListedError, planDocsFetch } from '../api.js';
import { DOCS_REPOS_CACHE_DIR } from './prepare-docs.js';
import { loadSections } from './sections.js';

/**
 * Reads the options of `coffer docs fetch`.
 *
 * @param {string[]} args
 * @returns {{ configPath?: string, project?: string } | { error: string }}
 */
export function parseDocsFetchArgs(args) {
  /** @type {{ configPath?: string, project?: string }} */
  const options = {};
  /** @type {Record<string, 'configPath' | 'project'>} */
  const valued = { '--config': 'configPath', '--project': 'project' };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const [flag, inline] = arg.startsWith('--') && arg.includes('=')
      ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]
      : [arg, undefined];
    if (!Object.hasOwn(valued, flag)) return { error: `unexpected argument "${arg}"` };
    const value = inline ?? args[i + 1];
    if (value === undefined || value === '') return { error: `${flag} needs a value` };
    if (inline === undefined) i += 1;
    options[valued[flag]] = value;
  }
  return options;
}

/**
 * @param {Exclude<ReturnType<typeof parseDocsFetchArgs>, { error: string }>} options
 * @param {{ out: (text: string) => void, err: (text: string) => void }} io
 * @param {any} ctx
 * @returns {Promise<number>}
 */
async function run(options, io, ctx) {
  try {
    /** @type {any[]} */
    const entries = [];
    let projectCount = 0;
    for (const site of ctx.sites) {
      for (const project of loadSections(site.instances.map((/** @type {any} */ section) => section.options)).flat()) {
        projectCount += 1;
        if (options.project !== undefined && project.slug !== options.project) continue;
        if (!project.fields.docs) continue;
        entries.push({ site: site.id, slug: project.slug, docs: /** @type {any} */ (project.fields.docs) });
      }
    }
    const plan = planDocsFetch(entries);
    if (plan.conflicts.length > 0) {
      io.err(`${plan.conflicts.join('\n')}\n`);
      return 1;
    }
    if (options.project !== undefined && entries.length === 0) {
      io.err(`coffer: no project "${options.project}" with a docs source (${projectCount} project(s) read)${ctx.disabledNote(ctx.sites)}\n`);
      return 1;
    }
    /** @type {Parameters<typeof describeFetched>[0][]} */
    const fetched = [];
    /** @type {string[]} */
    const failures = [];
    for (const part of plan.runs) {
      try {
        const result = await fetchDocsSources(part, {
          cacheDir: join(ctx.paths.cacheDir, DOCS_REPOS_CACHE_DIR),
          ...ctx.outside.docs,
        });
        fetched.push(...result.values());
      } catch (error) {
        if (!(error instanceof DocsSourceError)) throw error;
        failures.push(...error.errors);
      }
    }
    if (failures.length > 0) throw new DocsSourceError(failures);
    for (const entry of fetched) io.out(`${describeFetched(entry)}\n`);
    if (fetched.length === 0) io.out(`no project has a docs source${ctx.disabledNote(ctx.sites)}\n`);
    return 0;
  } catch (error) {
    if (!(error instanceof ListedError || error instanceof DocsSourceError)) throw error;
    io.err(`${error.errors.join('\n')}\n`);
    return 1;
  }
}

export const docsFetchCommand = {
  usage: `
Fetch the documentation sources of the tool projects
(git repositories into the cache, folders in place) and
print the commit of each; exits 1 if any cannot be fetched
(--config <path>, --project <slug> for one project)`,
  parse: parseDocsFetchArgs,
  run,
};
