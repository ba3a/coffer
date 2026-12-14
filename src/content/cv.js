import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';

import remarkParse from 'remark-parse';
import { unified } from 'unified';

import { isValidLinkUrl } from '../config.js';
import { parseAuthorYaml } from '../core/author-yaml.js';

/** Name of the CV file, inside a site's content directory. */
export const CV_FILE_NAME = 'cv.yaml';

/** Formats the CV can be downloaded in. */
export const CV_FORMATS = Object.freeze(['pdf', 'docx']);

/** Sections of the CV page that a text can link to as `#name`. */
export const CV_SECTIONS = Object.freeze(['experience', 'projects', 'education', 'skills', 'languages', 'certificates']);

/** Markdown nodes that the page and the DOCX file can both show. */
const MARKDOWN_NODES = new Set(['root', 'paragraph', 'text', 'strong', 'emphasis', 'link', 'inlineCode', 'break', 'list', 'listItem']);

/**
 * @typedef {'string' | 'markdown' | 'url' | 'date' | 'email'} Scalar
 * @typedef {{ type: Scalar, required?: boolean }
 *   | { type: 'object', keys: Record<string, Rule>, required?: boolean }
 *   | { type: 'list', of: Rule, required?: boolean }} Rule
 */

/** @type {Rule} */
const text = { type: 'string' };
/** @type {Rule} */
const name = { type: 'string', required: true };
/** @type {Rule} */
const markdown = { type: 'markdown' };
/** @type {Rule} */
const url = { type: 'url' };
/** @type {Rule} */
const date = { type: 'date' };
/** @type {Rule} */
const texts = { type: 'list', of: { type: 'string', required: true } };
/** @type {Rule} */
const highlights = { type: 'list', of: { type: 'markdown', required: true } };

/** @param {Record<string, Rule>} keys @returns {Rule} */
const list = (keys) => ({ type: 'list', of: { type: 'object', keys } });

/**
 * The keys of `cv.yaml`: the JSON Resume names, plus `basics.availability` and
 * `downloads`. A key that is not here fails the build, so nothing the author
 * writes is left out without a word.
 *
 * @type {Rule}
 */
const SCHEMA = {
  type: 'object',
  keys: {
    basics: {
      type: 'object',
      required: true,
      keys: {
        name,
        label: text,
        image: text,
        email: { type: 'email' },
        phone: text,
        url,
        summary: markdown,
        availability: text,
        location: { type: 'object', keys: { city: text, region: text, countryCode: text } },
        profiles: list({ network: name, username: text, url: { type: 'url', required: true } }),
      },
    },
    work: list({ name, position: name, location: text, url, startDate: { type: 'date', required: true }, endDate: date, description: markdown, summary: markdown, highlights, keywords: texts }),
    projects: list({ name, url, type: text, roles: texts, startDate: date, endDate: date, description: markdown, highlights, keywords: texts }),
    education: list({ institution: name, area: text, studyType: text, url, startDate: date, endDate: date }),
    skills: list({ name, keywords: texts }),
    languages: list({ language: name, fluency: text }),
    certificates: list({ name, issuer: text, date, url }),
    downloads: texts,
    // About the file itself, not about the person: accepted and not published.
    meta: { type: 'object', keys: { version: text, lastModified: text, canonical: url } },
  },
};

/**
 * @typedef {object} CvEntry
 * @property {string} [name]
 * @property {string} [position]
 * @property {string} [location]
 * @property {string} [url]
 * @property {string} [startDate]
 * @property {string} [endDate]
 * @property {string} [date]
 * @property {string} [summary]
 * @property {string} [description]
 * @property {string[]} [highlights]
 * @property {string} [institution]
 * @property {string} [area]
 * @property {string} [studyType]
 * @property {string[]} [keywords]
 * @property {string} [language]
 * @property {string} [fluency]
 * @property {string} [issuer]
 * @property {string} [type]
 * @property {string[]} [roles]
 */

/**
 * @typedef {object} CvBasics
 * @property {string} name
 * @property {string} [label]
 * @property {string} [image]
 * @property {string} [email]
 * @property {string} [phone]
 * @property {string} [url]
 * @property {string} [summary]
 * @property {string} [availability]
 * @property {{ city?: string, region?: string, countryCode?: string }} [location]
 * @property {{ network: string, username?: string, url: string }[]} [profiles]
 */

/**
 * The CV of a site, as read from `{contentDir}/cv.yaml`.
 *
 * @typedef {object} Cv
 * @property {string} file Absolute path of the file.
 * @property {CvBasics} basics
 * @property {CvEntry[]} work
 * @property {CvEntry[]} projects
 * @property {CvEntry[]} education
 * @property {CvEntry[]} skills
 * @property {CvEntry[]} languages
 * @property {CvEntry[]} certificates
 * @property {('pdf' | 'docx')[]} downloads
 * @property {string | null} imageFile Absolute path of the photo.
 */

/** Raised when the CV file is invalid. Every problem names the file and the field. */
export class CvError extends Error {
  /** @param {string[]} errors */
  constructor(errors) {
    super(errors.join('\n'));
    this.name = 'CvError';
    /** @type {string[]} */
    this.errors = errors;
  }
}

/**
 * The first Markdown construct of a text that a CV cannot show, or null.
 *
 * @param {any} node
 * @returns {string | null}
 */
function markdownProblem(node) {
  if (!MARKDOWN_NODES.has(node.type)) return `${node.type} is not supported`;
  if (node.type === 'list' && node.ordered) return 'numbered lists are not supported';
  if (node.type === 'link' && !isValidLinkUrl(node.url) && !CV_SECTIONS.some((section) => node.url === `#${section}`)) {
    return `the link "${node.url}" must be an http(s) or mailto: URL, a path starting with "/", or a section: ${CV_SECTIONS.map((section) => `#${section}`).join(', ')}`;
  }
  for (const child of node.children ?? []) {
    const found = markdownProblem(child);
    if (found !== null) return found;
  }
  return null;
}

/**
 * @param {unknown} value
 * @param {Rule} rule
 * @param {string} path
 * @param {(path: string, message: string) => void} fail
 * @returns {unknown} The cleaned value.
 */
function check(value, rule, path, fail) {
  if (rule.type === 'object') {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      fail(path, 'must be a mapping');
      return {};
    }
    const input = /** @type {Record<string, unknown>} */ (value);
    const at = (/** @type {string} */ key) => (path === '' ? key : `${path}.${key}`);
    for (const key of Object.keys(input)) {
      if (!Object.hasOwn(rule.keys, key)) fail(at(key), `unknown key (expected one of: ${Object.keys(rule.keys).join(', ')})`);
    }
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [key, child] of Object.entries(rule.keys)) {
      if (input[key] === undefined || input[key] === null) {
        if (child.required) fail(at(key), 'is required');
      } else {
        out[key] = check(input[key], child, at(key), fail);
      }
    }
    return out;
  }
  if (rule.type === 'list') {
    if (!Array.isArray(value)) {
      fail(path, 'must be a list');
      return [];
    }
    return value.map((entry, index) => check(entry, rule.of, `${path}[${index}]`, fail));
  }
  // A year alone is a number in YAML.
  const raw = rule.type === 'date' && Number.isInteger(value) ? String(value) : value;
  if (typeof raw !== 'string' || raw.trim() === '') {
    fail(path, 'must be a non-empty string (quote a value that YAML reads as something else)');
    return '';
  }
  const result = raw.trim();
  if (rule.type === 'url' && !(isValidLinkUrl(result) && !result.startsWith('mailto:'))) {
    fail(path, 'must be an http(s) URL, or a path starting with "/"');
  } else if (rule.type === 'email' && !/^[^\s@:]+@[^\s@]+$/.test(result)) {
    fail(path, 'must be an e-mail address, without "mailto:"');
  } else if (rule.type === 'date' && !/^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/.test(result)) {
    fail(path, 'must be a date: YYYY, YYYY-MM or YYYY-MM-DD');
  } else if (rule.type === 'markdown') {
    const problem = markdownProblem(unified().use(remarkParse).parse(result));
    if (problem !== null) fail(path, `${problem} (a CV text may use paragraphs, bulleted lists, bold, italics, code and links)`);
  }
  return result;
}

/**
 * Parses the text of a CV file.
 *
 * @param {string} file Absolute path of the file.
 * @param {string} source Content of the file.
 * @param {string} contentDir Absolute path of the content directory.
 * @returns {Cv}
 * @throws {CvError}
 */
export function parseCvSource(file, source, contentDir) {
  /** @type {string[]} */
  const errors = [];
  const fail = (/** @type {string} */ path, /** @type {string} */ message) => {
    errors.push(`${file}: ${path === '' ? '' : `${path}: `}${message}`);
  };
  const document = parseAuthorYaml(source);
  if (document.errors.length > 0) throw new CvError(document.errors.map((error) => `${file}: ${error.message}`));
  const data = /** @type {any} */ (check(document.toJS() ?? {}, SCHEMA, '', fail));

  const downloads = data.downloads ?? ['docx'];
  for (const format of downloads) {
    if (!CV_FORMATS.includes(format)) fail('downloads', `"${format}" is not a format (expected: ${CV_FORMATS.join(', ')})`);
  }

  /** @type {string | null} */
  let imageFile = null;
  const image = data.basics?.image;
  if (image) {
    imageFile = resolve(contentDir, image);
    const inside = relative(contentDir, imageFile);
    if (inside.startsWith('..') || isAbsolute(inside)) fail('basics.image', 'must be a file inside the content directory');
    else if (!existsSync(imageFile) || !statSync(imageFile).isFile()) fail('basics.image', `"${image}" does not exist`);
  }

  if (errors.length > 0) throw new CvError(errors);
  return {
    file,
    basics: data.basics,
    work: data.work ?? [],
    projects: data.projects ?? [],
    education: data.education ?? [],
    skills: data.skills ?? [],
    languages: data.languages ?? [],
    certificates: data.certificates ?? [],
    downloads: [...new Set(/** @type {('pdf' | 'docx')[]} */ (downloads))],
    imageFile,
  };
}

/**
 * Reads `{contentDir}/cv.yaml`.
 *
 * @param {string} contentDir Absolute path of a site's content directory.
 * @returns {Cv | null} Null when the site has no CV.
 * @throws {CvError}
 */
export function loadCv(contentDir) {
  const file = join(contentDir, CV_FILE_NAME);
  if (!existsSync(file)) return null;
  let source;
  try {
    source = readFileSync(file, 'utf8');
  } catch (error) {
    throw new CvError([`${file}: cannot be read: ${error instanceof Error ? error.message : error}`]);
  }
  return parseCvSource(file, source, contentDir);
}
