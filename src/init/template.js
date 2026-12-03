// The starter site in templates/site/: which files it has and how they are filled in.
import { readFileSync, readdirSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readVersion } from '../version.js';

export const TEMPLATE_DIR = fileURLToPath(new URL('../../templates/site', import.meta.url));

/** npm leaves `.gitignore` out of packages, so the git files are stored under other names. */
const STORED_NAMES = new Map([
  ['_gitignore', '.gitignore'],
  ['_gitattributes', '.gitattributes'],
]);

const PLACEHOLDERS = new Set(['version', 'engine', 'title', 'url', 'lang', 'timezone']);

const PLACEHOLDER_RE = /\{\{([^{}]*)\}\}/g;

const BINARY_RE = /\.(jpe?g|png|webp|avif|gif|heic|heif|ico)$/i;

const FRONT_MATTER_RE = /^---\r?\n[\s\S]*?\r?\n---(?=\r?\n|$)/;

export class TemplateError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'TemplateError';
  }
}

/**
 * @typedef {object} TemplateFile
 * @property {string} source Stored path in the template, with forward slashes.
 * @property {string} target Path in the new site, with forward slashes.
 */

/**
 * @param {string} [dir] The template directory.
 * @returns {TemplateFile[]} Sorted by stored path.
 */
export function listTemplateFiles(dir = TEMPLATE_DIR) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort()
    .map((source) => ({ source, target: targetName(source) }));
}

/**
 * @param {string} source Stored path in the template.
 * @returns {string} The path in the new site.
 */
function targetName(source) {
  const name = posix.basename(source);
  return source.slice(0, source.length - name.length) + (STORED_NAMES.get(name) ?? name);
}

/**
 * The values that the running engine supplies: its version and the dependency
 * that installs exactly this release.
 *
 * @returns {{ version: string, engine: string }}
 */
function engineValues() {
  const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  const version = readVersion();
  return { version, engine: `${manifest.repository.url}#v${version}` };
}

/**
 * Fills the template. Values become double-quoted scalars in YAML and in front
 * matter, are escaped inside the strings of JSON files, and are inserted as
 * they are elsewhere.
 *
 * @param {Record<string, string>} values `title`, `url`, `lang` and `timezone`;
 *   `version` and `engine` default to those of the running engine.
 * @param {{ dir?: string }} [options]
 * @returns {{ path: string, content: string | Buffer }[]} Files by their path in the new site.
 * @throws {TemplateError} For an unknown placeholder or one without a value.
 */
export function renderTemplate(values, options = {}) {
  const dir = options.dir ?? TEMPLATE_DIR;
  const all = new Map(Object.entries({ ...engineValues(), ...values }));
  return listTemplateFiles(dir).map(({ source, target }) => {
    const buffer = readFileSync(join(dir, source));
    if (BINARY_RE.test(source)) return { path: target, content: buffer };

    /**
     * @param {string} text
     * @param {(value: string) => string} encode
     */
    const fill = (text, encode) =>
      text.replace(PLACEHOLDER_RE, (placeholder, name) => {
        if (!PLACEHOLDERS.has(name)) throw new TemplateError(`${source}: unknown placeholder ${placeholder}`);
        const value = all.get(name);
        if (!value) throw new TemplateError(`${source}: ${placeholder} has no value`);
        return encode(value);
      });
    const plain = (/** @type {string} */ value) => value;
    const quoted = (/** @type {string} */ value) => JSON.stringify(value);
    const escaped = (/** @type {string} */ value) => JSON.stringify(value).slice(1, -1);

    const text = buffer.toString('utf8');
    if (/\.ya?ml$/.test(source)) return { path: target, content: fill(text, quoted) };
    if (source.endsWith('.json')) return { path: target, content: fill(text, escaped) };
    const head = source.endsWith('.md') ? (FRONT_MATTER_RE.exec(text)?.[0] ?? '') : '';
    return { path: target, content: fill(head, quoted) + fill(text.slice(head.length), plain) };
  });
}
