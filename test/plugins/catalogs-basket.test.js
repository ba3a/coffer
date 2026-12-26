/** The pages of a catalog with a basket, as the build writes them (specs/catalogs.md, sections 3 and 9.3). */

import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';

import { checkOutput } from '../../src/check/index.js';
import { FakeDocument } from '../helpers/dom.js';
import { BASKET, ITEMS, build, item, temporaryRoot } from './catalog-site.js';

const root = temporaryRoot();
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

/** @param {Record<string, string>} items @param {Parameters<typeof build>[2]} [options] The lines of the error. */
async function errorOf(items, options) {
  try {
    await build(root, items, options);
  } catch (error) {
    return /** @type {Error} */ (error).message;
  }
  return assert.fail('expected the build to fail');
}

/** The data of a page. @param {string} html */
const dataOf = (html) => JSON.parse(new FakeDocument(html).querySelector('.catalog-data')?.textContent ?? assert.fail('no data'));
/** What a visitor without a script reads. @param {string} html */
function readable(html) {
  /** @type {(element: import('../helpers/dom.js').FakeElement) => string} */
  const text = (element) => (element.hidden || element.localName === 'script' ? '' : element.childNodes.map((node) => (typeof node === 'string' ? node : text(node))).join(''));
  return text(new FakeDocument(html).querySelector('main') ?? assert.fail('no main')).replace(/\s+/gu, ' ');
}

describe('a catalog with a basket', () => {
  /** @type {Awaited<ReturnType<typeof build>>} */
  let built;
  before(async () => {
    built = await build(root, ITEMS, { keys: [...BASKET, 'search: true'] });
  });

  it('has a page that is in neither the sitemap nor the search', () => {
    assert.equal(built.manifest.pages.find((/** @type {any} */ page) => page.url === '/shop/basket/').type, 'catalog-basket');
    assert.equal(built.manifest.catalogs[0].basket, '/shop/basket/');
    assert.ok(!built.manifest.sitemap.includes('/shop/basket/'));
    assert.ok(built.manifest.sitemap.includes('/shop/oil/'));
    assert.doesNotMatch(built.page('shop/basket'), /data-pagefind-body/);
  });

  it('holds the data of every offer, also of a closed one, but not of an incomplete price', () => {
    const { offers } = dataOf(built.page('shop/basket'));
    assert.deepEqual(offers.map((/** @type {any} */ each) => each.slug).sort(), Object.keys(ITEMS).filter((slug) => slug !== 'half').sort());
    const find = (/** @type {string} */ slug) => offers.find((/** @type {any} */ each) => each.slug === slug);
    assert.deepEqual(find('set').kit, { components: [{ slug: 'oil', count: 1 }, { slug: 'wax', count: 1 }], optional: [['cloth', 3]] });
    assert.deepEqual(find('oil').extras, [['Lid', 3], ['Custom <b>', null]]);
    assert.equal(find('season').availability.closes, Date.UTC(2026, 5, 11));
    assert.equal(find('never').availability.available, false);
  });

  it('escapes "<" in the data', () => {
    for (const page of ['shop/basket', 'shop/oil']) {
      const [, data] = /<script type="application\/json" class="catalog-data">([\s\S]*?)<\/script>/.exec(built.page(page)) ?? [];
      assert.ok(data.includes('Custom \\u003cb>'), page);
      assert.ok(!data.includes('<'), page);
    }
  });

  it('has a control for an open offer only', () => {
    const slugs = Object.keys(ITEMS).filter((slug) => built.page(`shop/${slug}`).includes('<form class="catalog-add"'));
    assert.deepEqual(slugs, Object.keys(ITEMS).filter((slug) => !['half', 'never'].includes(slug)));
    assert.match(built.page('shop/half'), /Ribbon: €1/);
    assert.deepEqual(built.warnings, ['content/shop/half.md unit: has no effect without "rate"; the price is hidden']);
  });

  it('shows its controls, its link and its data to a script only', () => {
    for (const page of ['shop', 'shop/oil', 'shop/set', 'shop/basket']) {
      const document = new FakeDocument(built.page(page));
      const main = document.querySelector('main') ?? assert.fail(page);
      for (const control of main.querySelectorAll('input, select, textarea, button, .catalog-basket-link, .catalog-basket-blocked')) assert.ok(!control.isShown, `${page} ${control.className}`);
      assert.equal(main.querySelectorAll('.catalog-basket-link').length, 1, page);
    }
  });

  it('has a label for each field', () => {
    for (const page of ['shop/oil', 'shop/set', 'shop/cake', 'shop/soap', 'shop/basket']) {
      const fields = new FakeDocument(built.page(page)).querySelectorAll('input, select, textarea');
      assert.ok(fields.length > 0);
      for (const field of fields) assert.ok((field.closest('label')?.textContent ?? '').trim() !== '', `${page} ${field.name}`);
    }
  });

  it('gives a field the limits of the amount', () => {
    assert.match(built.page('shop/cake'), /<label>Amount, kg <input type="number" name="amount" value="0.5" min="0.5" max="2" step="0.5"/);
  });

  it('can be read without a script', () => {
    const texts = {
      oil: ['€12.50', 'Lid: €3', 'Custom <b>: by agreement', 'Beeswax kit €14', 'You save €3.50', 'Wax: €5'],
      set: ['€14', 'Oil & more', 'Wax', 'Cloth: €3 (usually €4)'],
      cake: ['from €6, €8 per kg'],
      soap: ['from €12', 'Large: €20', 'Small: €12'],
      bowl: ['from €24'],
      box: ['€24 – €60'],
      table: ['Price by agreement'],
      season: ['€7', 'Order by Jun 10, 2026'],
      basket: ['The basket needs JavaScript'],
    };
    const contacts = ['Telegram: @lathe_example', 'WhatsApp: +15550100', 'Email: hello@lathe.example', 'Instagram: @lathe.example'];
    for (const [page, expected] of Object.entries(texts)) {
      const text = readable(built.page(`shop/${page}`));
      for (const each of [...expected, ...contacts]) assert.ok(text.includes(each), `${page}: ${each}\n${text}`);
    }
    assert.doesNotMatch(readable(built.page('shop/basket')), /Wanted day|Something else/);
  });

  it('passes the checks of the output', async () => {
    assert.deepEqual((await checkOutput(built.config, { out: built.out })).failures, []);
  });
});

it('has the catalog as the front page and the basket below it with an empty prefix', async () => {
  const built = await build(root, { oil: ITEMS.oil }, { keys: ['prefix: ""', ...BASKET] });
  assert.match(built.page(''), /<h2><a href="\/oil\/">/);
  assert.match(built.page(''), /<a href="\/basket\/">Basket<\/a>/);
  assert.match(built.page('basket'), /<h1>Basket<\/h1>/);
  assert.equal(built.manifest.catalogs[0].basket, '/basket/');
});

it('has a control for each entry on the page of a card, with its own id', async () => {
  const entry = (/** @type {string} */ title, /** @type {string[]} */ ...fields) => item(title, ['in: care', ...fields]);
  const items = { care: item('Care'), oil: entry('Oil', 'price: 12.5'), wax: entry('Wax', 'price: 5'), set: entry('Kit', 'price: 14', 'components: [oil, wax]') };
  const built = await build(root, items, { keys: ['entryPages: false', ...BASKET] });
  const document = new FakeDocument(built.page('shop/care'));
  assert.deepEqual(document.querySelectorAll('.catalog-add').map((form) => form.getAttribute('id')).sort(), ['basket:oil', 'basket:set', 'basket:wax']);
  assert.deepEqual((await checkOutput(built.config, { out: built.out })).failures, []);
});

it('adds nothing to a catalog without a basket', async () => {
  const built = await build(root, { oil: ITEMS.oil, none: item('None'), basket: item('Basket') }, { keys: [] });
  assert.equal(built.manifest.catalogs[0].basket, null);
  for (const page of ['shop', 'shop/oil']) assert.doesNotMatch(built.page(page), /catalog-data|catalog-add|add\.js/);
  assert.match(built.page('shop/basket'), /<h1>Basket<\/h1>/);
});

it('takes the template of a theme for one catalog', async () => {
  const theme = { 'catalogs/shop/basket.njk': '{% extends "catalog-basket.njk" %}{% block heading %}<h1>My own basket</h1>{% endblock %}' };
  const built = await build(root, { oil: ITEMS.oil }, { site: ['theme: theme'], theme });
  assert.match(built.page('shop/basket'), /<h1>My own basket<\/h1>/);
});

describe('a wrong item of a catalog with a basket', () => {
  it('has the slug of the basket, whatever the letter case', async () => {
    assert.match(await errorOf({ basket: item('Mine', ['price: 1']) }), /content\/shop\/basket\.md slug: "basket" is the address of the basket; rename the item/);
    assert.match(await errorOf({ Basket: item('Mine', ['price: 1']) }), /slug: "Basket" is the address of the basket/);
    const entry = { card: item('Card'), basket: item('Mine', ['price: 1', 'in: card']) };
    assert.match(await errorOf(entry, { keys: ['entryPages: false', ...BASKET] }), /slug: "basket" is the address of the basket/);
  });

  it('has no price, for an entry or a card without entries', async () => {
    const message = await errorOf({ card: item('Card'), entry: item('Entry', ['in: card']), alone: item('Alone', ['extras: { Lid: 1 }']), half: ITEMS.half, ask: ITEMS.table });
    const found = message.split('\n').filter((line) => line.includes('the item has no price'));
    assert.equal(found.length, 2, message);
    assert.match(message, /content\/shop\/entry\.md the item has no price; write one, or "ask: true"/);
    assert.match(message, /content\/shop\/alone\.md the item has no price; write one, or "ask: true"/);
  });

  it('can be a draft without a price: the build warns, and shows no control', async () => {
    const draft = item('Alone', ['draft: true']);
    const built = await build(root, { alone: draft, oil: ITEMS.oil });
    const message = 'content/shop/alone.md the item has no price; write one, or "ask: true", before you publish it';
    assert.deepEqual(built.warnings.filter((each) => each.includes('no price')), [message]);
    const preview = await build(root, { alone: draft, oil: ITEMS.oil }, { drafts: true });
    assert.doesNotMatch(preview.page('shop/alone'), /class="catalog-(?:add|price)"/);
    assert.doesNotMatch(preview.page('shop/basket'), /"slug":"alone"/);
    // A date does not make it unfinished: it is published without another change.
    assert.match(await errorOf({ alone: item('Alone', ['date: 2099-01-01']) }), /alone\.md the item has no price; write one, or "ask: true"/);
  });

  it('has a rate without a unit, and the build names the key', async () => {
    assert.match(await errorOf({ cake: item('Cake', ['rate: 8', 'min: 1']) }), /cake\.md unit: is required with "rate"/);
  });

  it('is not a card whose only entry has a problem of its own', async () => {
    const message = await errorOf({ card: item('Card'), entry: item('Entry', ['in: card', 'price: x']) });
    assert.match(message, /entry\.md price: must be a number/);
    assert.doesNotMatch(message, /no price/);
  });
});
