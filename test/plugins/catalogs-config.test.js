/** The configuration of the built-in plugin `catalogs` (specs/catalogs.md, section 3). */

import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

import { ConfigError, normalizeConfig } from '../../src/config.js';
import { SURFACES } from '../../src/core/surfaces.js';
import catalogs from '../../src/plugins/catalogs/index.js';

const BASE = { id: 'main', baseUrl: 'https://example.org', title: 'Main' };
const ENTRY = { id: 'finishes', currency: 'EUR' };
const NAMED = ' (catalog "finishes")';

/** @param {Record<string, unknown>[]} entries */
const load = (entries) => /** @type {any} */ (normalizeConfig({ sites: [{ ...BASE, catalogs: entries }] }, { file: resolve('coffer.yaml') }).sites[0]);

/** @param {Record<string, unknown>[]} entries */
const errorsOf = (entries) => {
  try {
    load(entries);
  } catch (error) {
    assert.ok(error instanceof ConfigError, String(error));
    return error.errors.map((line) => line.replace('coffer.yaml: sites[0].', ''));
  }
  return assert.fail('expected a ConfigError');
};

/** @param {Record<string, unknown>} changes @returns {any} The options of the one catalog. */
const optionsOf = (changes) => load([{ ...ENTRY, ...changes }]).instances.find((/** @type {any} */ i) => i.plugin === 'catalogs').options;

/** The problems of an entry, without its path and the name of the catalog. @param {Record<string, unknown>} changes */
const problemsOf = (changes) =>
  errorsOf([{ ...ENTRY, ...changes }]).map((line) => {
    assert.ok(line.startsWith('catalogs[0].') && line.endsWith(NAMED), line);
    return line.slice('catalogs[0].'.length, -NAMED.length);
  });

describe('the configuration of a catalog', () => {
  it('has many instances and the surface catalog-item, with the options of post-body', () => {
    assert.equal(catalogs.instances, 'many');
    assert.deepEqual(Object.keys(catalogs.surfaces), ['catalog-item']);
    assert.deepEqual(/** @type {any} */ (SURFACES)['catalog-item'], SURFACES['post-body']);
  });

  it('gives each key its default', () => {
    assert.deepEqual(optionsOf({}), {
      id: 'finishes',
      dir: resolve('content/finishes'),
      prefix: 'finishes',
      title: 'finishes',
      nav: false,
      search: false,
      currency: 'EUR',
      decimals: 2,
      entryPages: true,
      fields: [],
      latestPosts: 5,
      contacts: {},
      basket: null,
    });
  });

  it('keeps every key that is written', () => {
    const written = {
      prefix: 'shop/all',
      title: 'Shop',
      nav: true,
      search: true,
      currency: 'AMD',
      decimals: 0,
      entryPages: false,
      fields: [{ key: 'storage', type: 'text', name: 'Storage' }, { key: 'sheet', type: 'file' }],
      latestPosts: 0,
      contacts: { telegram: 'lathe_example', whatsapp: '15550100', instagram: 'lathe.example', email: 'hello@lathe.example' },
      basket: { send: ['whatsapp', 'telegram'], delivery: ['Pickup', 'By agreement'], allergens: true },
    };
    assert.deepEqual(optionsOf({ ...written, dir: 'content/things' }), { id: 'finishes', dir: resolve('content/things'), ...written });
  });

  it('has a basket with a list to send only', () => {
    assert.deepEqual(optionsOf({ contacts: { email: 'hello@lathe.example' }, basket: { send: ['email'] } }).basket, { send: ['email'], delivery: [], allergens: false });
  });

  it('takes the decimals of the currency, and an empty prefix', () => {
    assert.deepEqual(['JPY', 'EUR', 'KWD'].map((currency) => optionsOf({ currency }).decimals), [0, 2, 3]);
    assert.equal(optionsOf({ prefix: '' }).prefix, '');
  });
});

describe('a wrong catalog', () => {
  const allowed = 'id, dir, prefix, title, nav, search, currency, decimals, entryPages, fields, latestPosts, contacts, basket';
  const field = (/** @type {string} */ key) => ({ fields: [{ key, type: 'string' }] });
  const basket = (/** @type {Record<string, unknown>} */ changes) => ({ contacts: { telegram: 'lathe' }, basket: { send: ['telegram'], ...changes } });
  const contact = (/** @type {Record<string, unknown>} */ contacts) => ({ contacts });
  /** @type {[string, Record<string, unknown>, string][]} */
  const cases = [
    ['an unknown key', { colour: 'red' }, `colour: unknown key (expected one of: ${allowed})`],
    ['dir outside contentDir', { dir: 'elsewhere' }, 'dir: must be a folder inside contentDir, which "elsewhere" is not'],
    ['a prefix that is no string', { prefix: 7 }, 'prefix: must be a string'],
    ['a prefix with a slash at the end', { prefix: 'a/' }, 'prefix: must not start or end with a slash'],
    ['title that is no string', { title: 7 }, 'title: must be a non-empty string'],
    ['nav that is no switch', { nav: 'no' }, 'nav: must be true or false'],
    ['search that is no switch', { search: 1 }, 'search: must be true or false'],
    ['entryPages that is no switch', { entryPages: 'no' }, 'entryPages: must be true or false'],
    ['no currency', { currency: undefined }, 'currency: is required'],
    ['a currency that is none', { currency: 'euro' }, 'currency: "euro" is not an ISO 4217 code such as EUR'],
    ['too many decimals', { decimals: 4 }, 'decimals: must be a whole number from 0 to 3'],
    ['decimals that are not whole', { decimals: 1.5 }, 'decimals: must be a whole number from 0 to 3'],
    ['too many posts', { latestPosts: 51 }, 'latestPosts: must be a whole number from 0 to 50'],
    ['a number of posts below 0', { latestPosts: -1 }, 'latestPosts: must be a whole number from 0 to 50'],
    ['a number of posts that is a text', { latestPosts: '5' }, 'latestPosts: must be a whole number from 0 to 50'],
    ['fields that are no list', { fields: {} }, 'fields: must be a list'],
    ['a wrong field', { fields: ['x'] }, 'fields[0]: the field must be an object'],
    ['a field listed twice', { fields: [...field('a').fields, ...field('a').fields] }, 'fields[1].key: the field "a" is listed twice'],
    ['the field more', field('more'), 'fields[0].key: "more" is taken by the editor'],
    ['contacts that are no mapping', { contacts: [] }, 'contacts: must be a mapping'],
    ['an unknown contact', contact({ phone: '1' }), 'contacts.phone: unknown key (expected one of: telegram, whatsapp, instagram, email)'],
    ['a telegram name with "@"', contact({ telegram: '@lathe' }), 'contacts.telegram: must be a user name without "@", made of letters, digits and "_"'],
    ['an instagram name with "@"', contact({ instagram: '@lathe' }), 'contacts.instagram: must be a user name without "@", made of letters, digits, "." and "_"'],
    ['a whatsapp number with "+"', contact({ whatsapp: '+15550100' }), 'contacts.whatsapp: must be the international number, digits only, without "+" and zeros at the start'],
    ['a whatsapp number with zeros at the start', contact({ whatsapp: '0015550100' }), 'contacts.whatsapp: must be the international number, digits only, without "+" and zeros at the start'],
    ['a whatsapp number without quotes', contact({ whatsapp: 15550100 }), 'contacts.whatsapp: must be written as a string, in quotes'],
    ['a wrong email', contact({ email: 'lathe' }), 'contacts.email: must be an email address'],
    ['a basket that is no mapping', { basket: true }, 'basket: must be a mapping'],
    ['an unknown key of the basket', basket({ colour: 'red' }), 'basket.colour: unknown key (expected one of: send, delivery, allergens)'],
    ['a basket that sends nowhere', basket({ send: undefined }), 'basket.send: is required'],
    ['a basket with an empty list to send', basket({ send: [] }), 'basket.send: must name a contact'],
    ['a list to send that is none', basket({ send: 'telegram' }), 'basket.send: must be a list'],
    ['a contact that takes no message', basket({ send: ['instagram'] }), 'basket.send[0]: must be one of: telegram, whatsapp, email'],
    ['a contact to send that is not there', basket({ send: ['telegram', 'email'] }), 'basket.send[1]: "email" is not in "contacts"'],
    ['a contact to send that is there twice', basket({ send: ['telegram', 'telegram'] }), 'basket.send[1]: "telegram" is listed twice'],
    ['a contact to send that is wrong itself, once', { ...basket({}), contacts: { telegram: '@lathe' } }, 'contacts.telegram: must be a user name without "@", made of letters, digits and "_"'],
    ['delivery that is no list', basket({ delivery: 'Pickup' }), 'basket.delivery: must be a list'],
    ['a way of delivery that is no text', basket({ delivery: ['Pickup', 7] }), 'basket.delivery[1]: must be a non-empty string'],
    ['a way of delivery that is there twice', basket({ delivery: ['Pickup', ' Pickup '] }), 'basket.delivery[1]: "Pickup" is listed twice'],
    ['allergens that is no switch', basket({ allergens: 'yes' }), 'basket.allergens: must be true or false'],
  ];
  for (const [name, changes, problem] of cases) {
    it(`refuses ${name}`, () => assert.deepEqual(problemsOf(changes), [problem]));
  }

  it('refuses a field with the key of an item, also of a later step', () => {
    const keys = [
      ...['title', 'in', 'summary', 'order', 'listed', 'tags', 'draft', 'date'],
      ...['price', 'rate', 'unit', 'min', 'max', 'step', 'sizes', 'from', 'up_to', 'ask', 'extras'],
      ...['components', 'optional', 'available', 'order_from', 'order_by', 'notice'],
    ];
    for (const key of keys) assert.deepEqual(problemsOf(field(key)), [`fields[0].key: "${key}" is a key of every item; name the field differently`]);
  });

  it('refuses the prefix of another catalog, whatever the letter case, also an empty one', () => {
    for (const [first, second] of [['Finishes', 'finishes'], ['', '']]) {
      assert.deepEqual(errorsOf([{ ...ENTRY, prefix: first }, { ...ENTRY, id: 'other', prefix: second }]), [
        'catalogs[1].prefix: duplicates sites[0].catalogs[0].prefix (catalog "other")',
      ]);
    }
  });

  it('needs an id', () => {
    assert.ok(errorsOf([{ currency: 'EUR' }]).includes('catalogs[0].id: is required'));
  });
});
