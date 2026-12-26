/** A site with a catalog that has a basket, for the tests of the basket. */

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { buildSites } from '../../src/build.js';
import { loadConfig } from '../../src/config.js';

export const NOW = new Date('2026-06-01T12:00:00Z');

/** An item with a title. @param {string} title @param {string[]} [fields] @param {string} [body] */
export const item = (title, fields = [], body = '') => ['---', `title: ${JSON.stringify(title)}`, ...fields, '---', '', body, ''].join('\n');

/** Every form of a price, and what each control can have. */
export const ITEMS = {
  oil: item('Oil & more', ['price: 12.5', 'extras: { Lid: 3, "Custom <b>": }', 'notice: 2']),
  wax: item('Wax', ['price: 5']),
  cloth: item('Cloth', ['price: 4']),
  set: item('Beeswax kit', ['price: 14', 'components: [oil, wax]', 'optional: { cloth: 3 }']),
  cake: item('Cake', ['rate: 8', 'price: 2', 'unit: kg', 'min: 0.5', 'max: 2', 'step: 0.5']),
  soap: item('Soap', ['sizes: { Large: 20, Small: 12 }']),
  bowl: item('Bowl', ['price: 24', 'from: true']),
  box: item('Box', ['price: 24', 'up_to: 60']),
  table: item('Table', ['ask: true']),
  half: item('Half', ['price: 5', 'unit: kg', 'extras: { Ribbon: 1 }']),
  season: item('Season', ['price: 7', 'order_by: 2026-06-10']),
  never: item('Never', ['price: 7', 'available: false']),
};

const CONTACTS = 'contacts: { telegram: lathe_example, whatsapp: "15550100", email: hello@lathe.example, instagram: lathe.example }';
export const BASKET = [CONTACTS, 'basket: { send: [telegram, whatsapp, email], delivery: [Pickup, Courier], allergens: true }'];

/**
 * @param {string} root A folder that the test removes.
 * @param {Record<string, string>} items By slug.
 * @param {{ keys?: string[], site?: string[], now?: Date, theme?: Record<string, string>, drafts?: boolean }} [options] `keys` are lines of the catalog, `site` those of the site.
 */
export async function build(root, items, { keys = BASKET, site = [], now = NOW, theme = {}, drafts = false } = {}) {
  const dir = mkdtempSync(join(root, 'site-'));
  const config = [
    'sites:',
    '  - id: main',
    '    baseUrl: https://example.org',
    '    title: Main',
    '    typography: { enabled: false }',
    ...site.map((line) => `    ${line}`),
    '    catalogs:',
    '      - id: shop',
    '        title: The shop',
    '        currency: EUR',
    ...keys.map((line) => `        ${line}`),
    '',
  ].join('\n');
  const files = {
    'coffer.yaml': config,
    ...Object.fromEntries(Object.entries(items).map(([slug, text]) => [`content/shop/${slug}.md`, text])),
    ...Object.fromEntries(Object.entries(theme).map(([path, text]) => [`theme/templates/${path}`, text])),
  };
  for (const [name, content] of Object.entries(files)) {
    const target = join(dir, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  /** @type {any} */
  let report;
  const loaded = loadConfig({ configPath: join(dir, 'coffer.yaml') });
  const out = join(dir, 'out');
  const [result] = await buildSites(loaded, { out, cacheDir: join(dir, 'cache'), now, drafts, onReport: (data) => (report = data) });
  return {
    config: loaded,
    out,
    manifest: /** @type {any} */ (result.manifest),
    warnings: /** @type {string[]} */ (report.warnings.map((/** @type {any} */ each) => `${each.file ?? ''} ${each.message}`)),
    page: (/** @type {string} */ url) => readFileSync(join(out, 'main', url, 'index.html'), 'utf8'),
  };
}

export const temporaryRoot = () => mkdtempSync(join(tmpdir(), 'coffer-catalog-basket-'));
