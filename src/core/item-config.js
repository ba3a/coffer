/**
 * What the configuration of a plugin that keeps its content as items of one
 * folder has in common: the folder, the prefix and the fields of an item.
 *
 * `src/plugins/api.js` exports this, so only modules that are safe in an import
 * cycle may be imported here.
 */

import { existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { checkUrlPath, isInsideDir, isMapping, isRealPathInside, readList, readString } from './config-helpers.js';
import { checkFieldSpec } from './fields.js';
import { posix } from './output.js';

/** @typedef {import('./config-helpers.js').ProblemSink} ProblemSink */
/** @typedef {import('./fields.js').FieldSpec} FieldSpec */

/**
 * The id of an entry, and a sink whose messages name the instance.
 *
 * @param {Record<string, unknown>} entry
 * @param {string} noun Such as `collection`.
 * @param {Required<ProblemSink>} problems
 * @returns {{ id: string | undefined, problems: ProblemSink }} No `id` for an entry whose id is not a text; the core reports that.
 */
export function namedInstance(entry, noun, problems) {
  const id = typeof entry.id === 'string' && entry.id.trim() !== '' ? entry.id.trim() : undefined;
  const named = id === undefined ? `the ${noun}` : `${noun} "${id}"`;
  return {
    id,
    problems: {
      add: (path, message) => problems.add(path, `${message} (${named})`),
      addKey: (path, key, message) => problems.addKey(path, key, `${message} (${named})`),
    },
  };
}

/**
 * The folder of the items: `{contentDir}/{id}`, or `dir` relative to the
 * configuration file. It must be inside the content directory as written, and
 * also with every link followed, so that a link cannot publish other files.
 *
 * @param {Record<string, unknown>} entry
 * @param {string | undefined} id
 * @param {{ configDir: string, contentDir: string }} paths
 * @param {ProblemSink} problems
 * @returns {string | undefined}
 */
export function readItemsDir(entry, id, paths, problems) {
  const value = readString(entry, 'dir', '', problems);
  /** @type {string} */
  let dir;
  if (value !== undefined) dir = resolve(paths.configDir, value);
  // A written value that is wrong has its problem, and so has an entry without an `id`.
  else if ((entry.dir === undefined || entry.dir === null) && id !== undefined) dir = join(paths.contentDir, id);
  else return undefined;
  const shown = `"${posix(relative(paths.configDir, dir)) || '.'}"`;
  if (!isInsideDir(paths.contentDir, dir)) problems.add('dir', `must be a folder inside contentDir, which ${shown} is not`);
  else if (!isRealPathInside(paths.contentDir, dir)) {
    problems.add('dir', `must be a folder inside contentDir, but a link in ${shown} leads elsewhere`);
  }
  return dir;
}

/**
 * The prefix of the addresses, by default the id. No two instances of a plugin have the same.
 *
 * @param {Record<string, unknown>} entry
 * @param {string | undefined} id
 * @param {readonly { path: string, options?: any }[]} earlier The entries before this one.
 * @param {ProblemSink} problems
 * @param {{ allowEmpty?: boolean }} [options]
 * @returns {string | undefined}
 */
export function readInstancePrefix(entry, id, earlier, problems, { allowEmpty = false } = {}) {
  const raw = entry.prefix ?? id;
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string') {
    problems.add('prefix', 'must be a string');
    return undefined;
  }
  const prefix = raw.trim();
  const problem = checkUrlPath(prefix, allowEmpty);
  if (problem !== undefined) {
    problems.add('prefix', problem);
    return undefined;
  }
  // Without the letter case: where the file system ignores it, the two would be one folder of the output.
  const first = earlier.find((other) => other.options?.prefix?.toLowerCase() === prefix.toLowerCase());
  if (first) problems.add('prefix', `duplicates ${first.path}.prefix`);
  return prefix;
}

/**
 * Reads a list of field specs. A field with a problem is left out of the result.
 *
 * @param {Record<string, unknown>} mapping
 * @param {string} name The key of the list.
 * @param {string} path Path of `mapping`; may be empty.
 * @param {ProblemSink} problems
 * @param {(field: FieldSpec) => { member: string, message: string } | undefined} problemOf What the plugin refuses.
 * @returns {{ fields: FieldSpec[], keys: Set<unknown> }} `keys` holds every key that was written, also of a wrong field.
 */
export function readFieldSpecs(mapping, name, path, problems, problemOf) {
  /** @type {FieldSpec[]} */
  const fields = [];
  /** @type {Set<unknown>} */
  const keys = new Set();
  readList(mapping, name, path, problems).forEach((spec, index) => {
    const here = `${path === '' ? '' : `${path}.`}${name}[${index}]`;
    const key = isMapping(spec) ? spec.key : undefined;
    const repeated = typeof key === 'string' && keys.has(key);
    keys.add(key);
    const wrong = checkFieldSpec(spec);
    if (wrong) {
      problems.add(wrong.member === '' ? here : `${here}.${wrong.member}`, wrong.message);
      return;
    }
    const field = /** @type {FieldSpec} */ (spec);
    /** @type {{ member: string, message: string } | undefined} */
    let refused;
    if (repeated) refused = { member: 'key', message: `the field "${field.key}" is listed twice` };
    // The editor keeps `more` for the rest of the front matter.
    else if (field.key === 'more') refused = { member: 'key', message: '"more" is taken by the editor' };
    else refused = problemOf(field);
    if (refused) problems.add(`${here}.${refused.member}`, refused.message);
    else fields.push(structuredClone(field));
  });
  return { fields, keys };
}

/**
 * The template of a page of an instance: that of the theme for this instance, else the generic one.
 *
 * @param {any} ctx The context of a hook.
 * @param {string} page Such as `index` for `{plugin}/{id}/index.njk`.
 * @param {string} generic
 */
export function instanceTemplate(ctx, page, generic) {
  const own = `${ctx.instance.plugin}/${ctx.instance.id}/${page}.njk`;
  const { theme } = ctx.site;
  return theme && existsSync(join(theme, 'templates', own)) ? own : generic;
}
