/** Kits of a catalog (specs/catalogs.md, section 6). */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import { buildSites } from '../../src/build.js';
import { checkOutput } from '../../src/check/index.js';
import { loadConfig } from '../../src/config.js';
import { kitSaving } from '../../src/plugins/catalogs/assets/order.js';
import { TINY_PNG } from '../helpers/images.js';

const root = mkdtempSync(join(tmpdir(), 'coffer-catalog-kits-'));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

/** @param {string[]} fields @param {string} [body] */
const item = (fields, body = '') => ['---', ...fields, '---', '', body, ''].join('\n');

/**
 * @param {Record<string, string | Buffer>} files By path below the folder of the catalog.
 * @param {{ keys?: string[], more?: string[], drafts?: boolean }} [options] `keys` are more lines of the catalog, `more` the lines of further catalogs.
 */
async function build(files, { keys = [], more = [], drafts = false } = {}) {
  const dir = mkdtempSync(join(root, 'site-'));
  const config = [
    'sites:',
    '  - id: main',
    '    baseUrl: https://example.org',
    '    title: Main',
    '    typography: { enabled: false }',
    '    catalogs:',
    '      - id: shop',
    '        currency: EUR',
    ...keys.map((line) => `        ${line}`),
    ...more.map((line) => `      ${line}`),
    '',
  ].join('\n');
  for (const [name, content] of [['coffer.yaml', config], ...Object.entries(files).map(([path, value]) => [`content/shop/${path}`, value])]) {
    const target = join(dir, /** @type {string} */ (name));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  /** @type {any} */
  let report;
  const loaded = loadConfig({ configPath: join(dir, 'coffer.yaml') });
  const out = join(dir, 'out');
  const [result] = await buildSites(loaded, { out, cacheDir: join(dir, 'cache'), now: new Date('2026-06-01T12:00:00Z'), drafts, onReport: (data) => (report = data) });
  return {
    config: loaded,
    out,
    items: new Map(/** @type {any} */ (result.manifest).catalogs[0].items.map((/** @type {any} */ each) => [each.slug, each])),
    warnings: /** @type {string[]} */ (report.warnings.map((/** @type {any} */ each) => `${each.file ?? ''} ${each.message}`)),
    page: (/** @type {string} */ slug) => readFileSync(join(out, 'main', 'shop', slug, 'index.html'), 'utf8'),
  };
}

/** @param {Parameters<typeof build>} given */
async function errorOf(...given) {
  try {
    await build(...given);
  } catch (error) {
    return /** @type {Error} */ (error).message;
  }
  return assert.fail('expected the build to fail');
}

/** The text of a part of a page. @param {string} html */
const textOf = (html) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/gu, ' ').trim();
/** @param {string} html @param {RegExp} pattern The first group of every match. */
const all = (html, pattern) => [...html.matchAll(pattern)].map((match) => match[1]);
/** The first section of a class, also one with lists in it. @param {string} html @param {string} name */
const sectionOf = (html, name) => new RegExp(`<section class="${name}"[\\s\\S]*?</section>`).exec(html)?.[0] ?? '';
/** The rows of the table without those that open. @param {string} html */
const rowsOf = (html) => all(sectionOf(html, 'catalog-kit'), /<tr[^>]*>([\s\S]*?)<\/tr>/g).filter((row) => !row.includes('<details>')).map(textOf);

const FIELDS = 'fields: [{ key: storage, type: text, name: Storage }, { key: note, type: markdown }, { key: sheet, type: file }]';

const FILES = {
  'kits.md': item(['title: Kits']),
  'oil/index.md': item(['title: Oil & more', 'price: 12.5', 'summary: For wood.', 'storage: Cool.', 'note: "![Tin](tin.png) See [care](#care) and [the wax](../wax.md)."', 'sheet: sheet.pdf'], '## Care\n\nBody of the oil.'),
  'oil/tin.png': TINY_PNG,
  'oil/sheet.pdf': '%PDF-1.4\n',
  'wax.md': item(['title: Wax', 'price: 5']),
  'cloth.md': item(['title: Cloth', 'price: 4']),
  'brush.md': item(['title: Brush', 'price: 6']),
  'set.md': item(['title: Beeswax kit', 'in: kits', 'price: 24', 'components: [oil, wax, oil]', 'optional: { cloth: 3, brush: }'], 'Enough for one table.'),
  'pair.md': item(['title: Pair', 'in: kits', 'price: 17', 'components: [wax, oil]', 'optional: { cloth: 7 }']),
};

it('sums the components in whole units, and subtracts the price of the kit', () => {
  assert.deepEqual(kitSaving(3, [{ price: 1.1, count: 2 }, { price: 2.2, count: 1 }], 2), { sum: 440n, saving: 140n });
  assert.deepEqual(kitSaving(5, [{ price: 2, count: 1 }], 0), { sum: 2n, saving: -3n });
});

describe('a kit', () => {
  /** @type {Awaited<ReturnType<typeof build>>} */
  let built;
  before(async () => {
    built = await build(FILES, { keys: [FIELDS, 'search: true'] });
  });

  it('has a table with every component, a repeated one once, then the sum, the price and the saving', () => {
    assert.deepEqual(built.warnings, []);
    assert.deepEqual(rowsOf(built.page('set')), [
      'Component Count Price',
      'Oil &amp; more × 2 €25',
      'Wax × 1 €5',
      'Bought separately €30',
      'Price of the kit €24',
      'You save €6',
    ]);
    assert.match(built.page('set'), /<th scope="row"><a href="\/shop\/oil\/">Oil &amp; more<\/a><\/th>/);
    assert.deepEqual(rowsOf(built.page('pair')).slice(-3), ['Bought separately €17.50', 'Price of the kit €17', 'You save €0.50']);
  });

  it('opens a row without a script, with the summary and the fields of the component', () => {
    const [details, ...others] = all(built.page('set'), /(<details>[\s\S]*?<\/details>)/g);
    // The wax has nothing to show.
    assert.deepEqual(others, []);
    assert.match(details, /<summary>About Oil &amp; more<\/summary>\s*<p class="catalog-summary">For wood\.<\/p>/);
    assert.deepEqual(all(details, /<dt>([^<]*)<\/dt>/g), ['Storage', 'Note', 'Sheet']);
    assert.match(details, /<img [^>]*alt="Tin"/);
    assert.doesNotMatch(details, /Body of the oil/);
    // The file is beside the page of the component, once.
    assert.match(details, /<a href="\/shop\/oil\/sheet\.pdf" download>/);
    assert.deepEqual(built.items.get('set').files, []);
    assert.equal(built.items.get('oil').files.length, 1);
  });

  it('resolves the links in a field of a component', () => {
    const [details] = all(built.page('set'), /(<details>[\s\S]*?<\/details>)/g);
    assert.match(details, /<a href="\/shop\/wax\/">the wax<\/a>/);
    assert.match(details, /<a href="\/shop\/oil\/#care">care<\/a>/);
    assert.match(built.page('oil'), /<a href="#care">care<\/a>/);
  });

  it('shows an optional component with its price in the kit, and the usual one only when that is higher', () => {
    const optional = (/** @type {string} */ slug) => all(sectionOf(built.page(slug), 'catalog-kit').split('catalog-kit-optional')[1], /<li>([\s\S]*?)<\/li>/g);
    assert.deepEqual(optional('set').map(textOf), ['Cloth : €3 (usually €4)', 'Brush : €6']);
    assert.match(optional('set')[0], /<a href="\/shop\/cloth\/">/);
    assert.deepEqual(optional('pair').map(textOf), ['Cloth : €7']);
  });

  it('is on the page of each component, with its price, saving and link, and the other components', () => {
    const oil = sectionOf(built.page('oil'), 'catalog-kits');
    assert.equal(textOf(oil), 'In a kit Beeswax kit €24 You save €6 Together with: Wax : €5 Pair €17 You save €0.50 Together with: Wax : €5');
    assert.deepEqual(all(oil, /<a href="([^"]*)"/g), ['/shop/set/', '/shop/wax/', '/shop/pair/', '/shop/wax/']);
    assert.match(textOf(sectionOf(built.page('wax'), 'catalog-kits')), /^In a kit Beeswax kit €24 You save €6 Together with: Oil &amp; more × 2: €25 /);
    // A kit does not hold what a buyer can add.
    for (const slug of ['cloth', 'set', 'kits']) assert.equal(sectionOf(built.page(slug), 'catalog-kits'), '', slug);
  });

  it('is in the manifest, and passes the checks of the output', async () => {
    assert.deepEqual(built.items.get('set').kit, { components: [{ slug: 'oil', count: 2 }, { slug: 'wax', count: 1 }], optional: ['cloth', 'brush'] });
    assert.equal(built.items.get('oil').kit, null);
    assert.deepEqual((await checkOutput(built.config, { out: built.out })).failures, []);
  });

  it('is a section with the same parts without a page for each entry', async () => {
    const sections = await build(
      { ...FILES, 'oil/index.md': item(['title: Oil', 'in: kits', 'price: 12.5', 'note: "## Use\\n\\n![Tin](tin.png)"', 'sheet: sheet.pdf']) },
      { keys: [FIELDS, 'entryPages: false'] },
    );
    const html = sections.page('kits');
    const parts = new Map(html.split('<section class="catalog-entry" id="').slice(1).map((part) => [part.split('"')[0], part]));
    const [oil, set] = [parts.get('oil') ?? '', parts.get('set') ?? ''];
    assert.match(set, /<th scope="row"><a href="\/shop\/kits\/#oil">Oil<\/a>/);
    assert.match(textOf(sectionOf(set, 'catalog-kit')), /You save €6 Can be added Cloth : €3/);
    assert.match(sectionOf(oil, 'catalog-kits'), /<a href="\/shop\/kits\/#set">Beeswax kit<\/a>/);
    // The fields of the oil are there three times.
    const ids = all(html, /\sid="([^"]+)"/g);
    assert.deepEqual(ids, [...new Set(ids)]);
    assert.deepEqual(ids.filter((id) => id.endsWith(':use')).length, 3);
    assert.deepEqual(all(html, /data-viewer="(\d+)"/g), ['0', '1', '2']);
    assert.deepEqual((await checkOutput(sections.config, { out: sections.out })).failures, []);
  });
});

describe('a finding in a field of a component of two kits', () => {
  const NOTE = 'fields: [{ key: note, type: markdown }]';
  /** @param {string} note */
  const files = (note) => ({
    'oil/index.md': item(['title: Oil', 'price: 12', `note: "${note}"`]),
    'oil/tin.png': TINY_PNG,
    'oil/demo.mp4': 'no picture',
    'one.md': item(['title: One', 'price: 10', 'components: [oil]']),
    'two.md': item(['title: Two', 'price: 11', 'components: [oil]']),
  });
  const unsupported = (/** @type {string} */ message) => message.split("unsupported image format 'demo.mp4'").length - 1;

  it('is one warning for a picture without alt text', async () => {
    const { warnings } = await build(files('![](tin.png)'), { keys: [NOTE] });
    assert.equal(warnings.length, 1, warnings.join('\n'));
    assert.match(warnings[0], /oil\/index\.md:\d+:\d+: the image "tin\.png" has no alt text/);
  });

  it('is one error for a picture that cannot be made', async () => {
    assert.equal(unsupported(await errorOf(files('![Demo](demo.mp4)'), { keys: [NOTE] })), 1);
  });

  it('is one error for a poster that cannot be made', async () => {
    const note = "::video[Demo]{src='https://www.youtube.com/watch?v=dQw4w9WgXcQ' poster='demo.mp4'}";
    assert.equal(unsupported(await errorOf(files(note), { keys: [NOTE] })), 1);
  });

  it('is reported by each catalog that reads the folder', async () => {
    const { warnings } = await build(files('![](tin.png)'), { keys: [NOTE], more: ['- id: again', '  dir: content/shop', '  currency: EUR', `  ${NOTE}`] });
    assert.equal(warnings.length, 2, warnings.join('\n'));
  });
});

describe('a kit without a saving', () => {
  it('shows none, and gives a warning', async () => {
    const files = { 'oil.md': item(['title: Oil', 'price: 12']), 'same.md': item(['title: Same', 'price: 12', 'components: [oil]']), 'more.md': item(['title: More', 'price: 24.5', 'components: [oil, oil]']) };
    const built = await build(files);
    assert.deepEqual(built.warnings, [
      'content/shop/more.md the kit costs €24.50, and its components €24: there is no saving',
      'content/shop/same.md the kit costs €12, and its components €12: there is no saving',
    ]);
    for (const slug of ['same', 'more']) assert.doesNotMatch(built.page(slug), /You save/);
    assert.doesNotMatch(built.page('oil'), /You save/);
    assert.match(built.page('oil'), /<a href="\/shop\/more\/">More<\/a>/);
  });
});

describe('a wrong kit', () => {
  const others = {
    'oil.md': item(['title: Oil', 'price: 12']),
    'set.md': item(['title: Set', 'price: 1', 'components: [oil]']),
    'from.md': item(['title: From', 'price: 1', 'from: true']),
    'none.md': item(['title: None']),
    'half.md': item(['title: Half', 'price: 5', 'unit: kg']),
    'draft.md': item(['title: Draft', 'price: 5', 'draft: true']),
    'later.md': item(['title: Later', 'price: 5', 'date: 2026-07-01']),
    'below.md': item(['title: Below', 'price: 5', 'in: draft']),
    'wrong.md': item(['title: Wrong', 'price: x']),
  };
  const PROBLEMS = {
    gone: 'no item "gone" in the catalog "shop"',
    set: '"set" is a kit itself',
    from: '"from" needs a fixed price',
    none: '"none" needs a fixed price',
    half: '"half" needs a fixed price',
    draft: '"draft" is a draft or scheduled, and the kit is published',
    later: '"later" is a draft or scheduled, and the kit is published',
    below: '"below" is a draft or scheduled, and the kit is published',
  };
  const slugs = Object.keys(PROBLEMS);

  for (const [key, keys] of /** @type {const} */ ([
    ['components', [`components: [${slugs.join(', ')}, gone, wrong]`]],
    ['optional', ['components: [oil]', `optional: { ${slugs.map((slug) => `${slug}: 1`).join(', ')}, wrong: 1 }`]],
  ])) {
    it(`names the file and each problem of "${key}", once`, async () => {
      const message = await errorOf({ ...others, 'kit.md': item(['title: Kit', 'price: 3', ...keys]) });
      const found = message.split('\n').flatMap((line) => line.split('content/shop/kit.md ').slice(1));
      assert.deepEqual(found, Object.values(PROBLEMS).map((problem) => `${key}: ${problem}`));
    });
  }

  it('needs a fixed price itself', async () => {
    for (const price of ['ask: true', 'summary: No price', 'up_to: 5']) {
      assert.match(await errorOf({ 'oil.md': others['oil.md'], 'kit.md': item(['title: Kit', price, 'components: [oil]']) }), /kit\.md components: the kit itself needs a fixed price/);
    }
  });

  it('is also one that names itself, or has a wrong value', async () => {
    const message = await errorOf({
      'oil.md': others['oil.md'],
      'self.md': item(['title: Self', 'price: 3', 'components: [self]']),
      'type.md': item(['title: Type', 'price: 3', 'components: oil', 'optional: [oil]']),
      'low.md': item(['title: Low', 'price: 3', 'components: [oil]', 'optional: { oil: -1.234 }']),
    });
    assert.match(message, /self\.md components: "self" is a kit itself/);
    assert.match(message, /type\.md components: must be a list/);
    assert.match(message, /type\.md optional: must be a map/);
    assert.match(message, /low\.md optional: must not be negative \("oil"\)/);
    assert.match(message, /low\.md optional: has more than 2 decimals \("oil"\)/);
  });

  it('may hold a draft while it is a draft, and shows it in a preview', async () => {
    const files = { 'oil.md': item(['title: Oil', 'price: 12', 'draft: true']), 'kit.md': item(['title: Kit', 'price: 3', 'components: [oil]', 'draft: true']) };
    assert.deepEqual([...(await build({ ...files, 'wax.md': item(['title: Wax']) })).items.keys()], ['wax']);
    assert.match(textOf(sectionOf((await build(files, { drafts: true })).page('oil'), 'catalog-kits')), /Kit €3 You save €9/);
  });

  it('gives a warning for "optional" without "components"', async () => {
    const built = await build({ 'oil.md': others['oil.md'], 'kit.md': item(['title: Kit', 'price: 3', 'components: []', 'optional: { oil: 1 }']) });
    assert.deepEqual(built.warnings, ['content/shop/kit.md optional: has no effect without "components"']);
    assert.equal(sectionOf(built.page('kit'), 'catalog-kit'), '');
  });
});
