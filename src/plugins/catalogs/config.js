/** The configuration of one catalog (specs/catalogs.md, section 3). */

import {
  namedInstance,
  readFieldSpecs,
  readFlag,
  readInstancePrefix,
  readItemsDir,
  readMapping,
  readString,
  rejectUnknownKeys,
} from '../api.js';
import { RESERVED_KEYS } from './items.js';

/** @typedef {import('../../core/config-helpers.js').ProblemSink} ProblemSink */
/** @typedef {import('../api.js').FieldSpec} FieldSpec */

/** @typedef {Partial<Record<'telegram' | 'whatsapp' | 'email' | 'instagram', string>>} Contacts */

/**
 * One catalog of a site.
 *
 * @typedef {object} CatalogConfig
 * @property {string} id
 * @property {string} dir Absolute path of the folder of the items, inside the content directory.
 * @property {string} prefix URL prefix without slashes at either end; empty for the front page.
 * @property {string} title Title of the index page and of the nav entry.
 * @property {boolean} nav
 * @property {boolean} search
 * @property {string} currency ISO 4217 code.
 * @property {number} decimals Decimals of a price.
 * @property {boolean} entryPages Whether each entry has a page; else it is a section of the page of its card.
 * @property {FieldSpec[]} fields Facts about an item.
 * @property {number} latestPosts How many posts an item lists.
 * @property {Contacts} contacts
 */

const KEYS = ['id', 'dir', 'prefix', 'title', 'nav', 'search', 'currency', 'decimals', 'entryPages', 'fields', 'latestPosts', 'contacts'];

const MAX_DECIMALS = 3;

const MAX_LATEST_POSTS = 50;

/** What each contact must look like. @type {Record<keyof Contacts, { shape: RegExp, problem: string }>} */
const CONTACTS = {
  telegram: { shape: /^\w+$/, problem: 'must be a user name without "@", made of letters, digits and "_"' },
  whatsapp: { shape: /^[1-9]\d*$/, problem: 'must be the international number, digits only, without "+" and zeros at the start' },
  instagram: { shape: /^[\w.]+$/, problem: 'must be a user name without "@", made of letters, digits, "." and "_"' },
  email: { shape: /^[^\s@]+@[^\s@]+$/, problem: 'must be an email address' },
};

/**
 * @param {Record<string, unknown>} entry
 * @param {ProblemSink} problems
 * @returns {Contacts}
 */
function readContacts(entry, problems) {
  /** @type {Contacts} */
  const contacts = {};
  const raw = readMapping(entry, 'contacts', '', problems);
  if (!raw) return contacts;
  rejectUnknownKeys(raw, Object.keys(CONTACTS), 'contacts', problems);
  for (const [name, { shape, problem }] of Object.entries(CONTACTS)) {
    // YAML reads a number without quotes as a number, which loses digits of a long one.
    if (typeof raw[name] === 'number') {
      problems.add(`contacts.${name}`, 'must be written as a string, in quotes');
      continue;
    }
    const value = readString(raw, name, 'contacts', problems);
    if (value === undefined) continue;
    if (shape.test(value)) contacts[/** @type {keyof Contacts} */ (name)] = value;
    else problems.add(`contacts.${name}`, problem);
  }
  return contacts;
}

/**
 * @param {Record<string, unknown>} entry
 * @param {string} key
 * @param {number} max
 * @param {number} fallback For an entry without the key.
 * @param {ProblemSink} problems
 */
function readWholeNumber(entry, key, max, fallback, problems) {
  const value = entry[key];
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max) return value;
  problems.add(key, `must be a whole number from 0 to ${max}`);
  return fallback;
}

/**
 * @param {Record<string, unknown>} entry
 * @param {ProblemSink} problems
 * @returns {{ currency: string, decimals: number }}
 */
function readCurrency(entry, problems) {
  const code = readString(entry, 'currency', '', problems, { required: true });
  const currency = code !== undefined && Intl.supportedValuesOf('currency').includes(code) ? code : undefined;
  if (code !== undefined && currency === undefined) problems.add('currency', `"${code}" is not an ISO 4217 code such as EUR`);
  const usual = currency === undefined ? 0 : (new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 0);
  return { currency: currency ?? '', decimals: readWholeNumber(entry, 'decimals', MAX_DECIMALS, Math.min(usual, MAX_DECIMALS), problems) };
}

/**
 * The options of one catalog. The core has checked that the entry is a
 * mapping, and checks its `id`. After a problem, the core does not use the
 * result. Every problem names the catalog.
 *
 * @param {Record<string, unknown>} entry
 * @param {any} ctx
 * @returns {CatalogConfig}
 */
export function config(entry, ctx) {
  const { id, problems } = namedInstance(entry, 'catalog', ctx.problems);
  rejectUnknownKeys(entry, KEYS, '', problems);
  ctx.reportId();
  const dir = readItemsDir(entry, id, ctx.paths, problems);
  const prefix = readInstancePrefix(entry, id, ctx.earlier, problems, { allowEmpty: true });
  const title = readString(entry, 'title', '', problems, { fallback: id });
  const { fields } = readFieldSpecs(entry, 'fields', '', problems, ({ key }) =>
    RESERVED_KEYS.includes(key) ? { member: 'key', message: `"${key}" is a key of every item; name the field differently` } : undefined,
  );
  return {
    id: /** @type {string} */ (id),
    dir: /** @type {string} */ (dir),
    prefix: /** @type {string} */ (prefix),
    title: /** @type {string} */ (title),
    nav: readFlag(entry, 'nav', '', problems),
    search: readFlag(entry, 'search', '', problems),
    ...readCurrency(entry, problems),
    entryPages: entry.entryPages === undefined || entry.entryPages === null ? true : readFlag(entry, 'entryPages', '', problems),
    fields,
    latestPosts: readWholeNumber(entry, 'latestPosts', MAX_LATEST_POSTS, 5, problems),
    contacts: readContacts(entry, problems),
  };
}
