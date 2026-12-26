/** When the items of a catalog can be ordered (specs/catalogs.md, section 7). */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import { buildSites } from '../../src/build.js';
import { loadConfig } from '../../src/config.js';
import { orderState } from '../../src/plugins/catalogs/assets/order.js';
import { availabilityOf, checkAvailability } from '../../src/plugins/catalogs/availability.js';

const root = mkdtempSync(join(tmpdir(), 'coffer-catalog-availability-'));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

/**
 * @param {Record<string, string[]>} items The front matter of each item, without its title.
 * @param {{ now: string, timezone?: string, lang?: string, keys?: string }} options `keys` are more keys of the catalog.
 */
async function build(items, { now, timezone = 'UTC', lang = 'en', keys = '' }) {
  const dir = mkdtempSync(join(root, 'site-'));
  const folder = join(dir, 'content', 'shop');
  mkdirSync(folder, { recursive: true });
  for (const [slug, fields] of Object.entries(items)) writeFileSync(join(folder, `${slug}.md`), ['---', `title: ${slug}`, ...fields, '---', ''].join('\n'));
  const site = `{ id: main, baseUrl: "https://example.org", title: Main, lang: ${lang}, timezone: ${timezone}, catalogs: [{ id: shop, currency: EUR${keys} }] }`;
  writeFileSync(join(dir, 'coffer.yaml'), `sites: [${site}]\n`);
  /** @type {any} */
  let report;
  const out = join(dir, 'out');
  const [result] = await buildSites(loadConfig({ configPath: join(dir, 'coffer.yaml') }), { out, cacheDir: join(dir, 'cache'), now: new Date(now), onReport: (data) => (report = data) });
  const read = (/** @type {string} */ path) => readFileSync(join(out, 'main', ...path.split('/')), 'utf8');
  return {
    read,
    warnings: /** @type {string[]} */ (report.warnings.map((/** @type {any} */ each) => `${each.file ?? ''} ${each.message}`)),
    orders: new Map(/** @type {any} */ (result.manifest).catalogs[0].items.map((/** @type {any} */ each) => [each.slug, each.orders])),
    next: JSON.parse(read('build-info.json')).nextScheduledAt,
    /** What a page says about orders. @param {string} slug */
    texts: (slug) => [...read(`shop/${slug}/index.html`).matchAll(/<p class="catalog-availability[^"]*">([^<]*)</g)].map((match) => match[1]),
  };
}

const NOW = '2026-06-01T12:00:00Z';

describe('the texts of an item', () => {
  const items = {
    always: ['price: 5'],
    never: ['price: 5', 'available: false', 'order_by: 2026-07-01', 'notice: 2'],
    early: ['price: 5', 'order_from: 2026-06-10', 'order_by: 2026-06-20'],
    until: ['price: 5', 'order_from: 2026-05-10', 'order_by: 2026-06-20', 'notice: 2'],
    closed: ['price: 5', 'order_by: 2026-05-31', 'notice: 2'],
    soon: ['price: 5', 'notice: 1'],
    now: ['price: 5', 'notice: 0', 'available: true'],
  };

  it('say whether it can be ordered, and it keeps its page, card and price', async () => {
    const built = await build(items, { now: NOW });
    assert.deepEqual(Object.fromEntries(Object.keys(items).map((slug) => [slug, built.texts(slug)])), {
      always: [],
      never: ['Not available now'],
      early: ['Orders from Jun 10, 2026', 'Order by Jun 20, 2026'],
      until: ['Order by Jun 20, 2026', 'Order 2 days ahead'],
      closed: ['Orders are closed'],
      soon: ['Order 1 day ahead'],
      now: [],
    });
    const index = built.read('shop/index.html');
    for (const slug of Object.keys(items)) {
      assert.match(built.read(`shop/${slug}/index.html`), /catalog-price-fixed">€5</, slug);
      assert.match(index, new RegExp(`<h2><a href="/shop/${slug}/">${slug}</a></h2>\\s*<span[^>]*>€5<`), slug);
    }
    assert.deepEqual(built.orders.get('until'), { state: 'open', opens: '2026-05-10T00:00:00.000Z', closes: '2026-06-21T00:00:00.000Z', notice: 2 });
    assert.deepEqual([...built.orders.values()].map(({ state }) => state).sort(), ['closed', 'early', 'open', 'open', 'open', 'open', 'unavailable']);
  });

  it('are in the language of the site, also for an entry without a page', async () => {
    const built = await build({ card: [], ...Object.fromEntries([1, 3, 5].map((n) => [`e${n}`, ['in: card', `notice: ${n}`]])) }, { now: NOW, lang: 'ru', keys: ', entryPages: false' });
    assert.deepEqual(built.texts('card'), ['Заказывайте за 1 день', 'Заказывайте за 3 дня', 'Заказывайте за 5 дней']);
  });
});

/** The last day to order, and the moment when the next day starts. The clock changes on or after most of them. */
const LAST_DAYS = /** @type {const} */ ([
  ['Asia/Yerevan', '2026-06-20', '2026-06-20T20:00:00.000Z'],
  ['Europe/Berlin', '2026-03-29', '2026-03-29T22:00:00.000Z'], // 23 hours.
  ['Europe/Berlin', '2026-10-25', '2026-10-25T23:00:00.000Z'], // 25 hours.
  ['America/New_York', '2026-11-01', '2026-11-02T05:00:00.000Z'],
  ['America/Santiago', '2026-04-04', '2026-04-05T04:00:00.000Z'], // 23:00 comes twice.
  ['America/Santiago', '2026-09-05', '2026-09-06T04:00:00.000Z'], // The next day starts at 01:00.
]);

describe('the last day to order', () => {
  for (const [timezone, day, end] of LAST_DAYS) {
    it(`is open to its last moment in ${timezone} on ${day}, in the build and in the module`, async () => {
      const last = new Date(Date.parse(end) - 1).toISOString();
      const availability = availabilityOf({ order_by: day }, timezone);
      assert.equal(orderState(availability, Date.parse(last)), 'open');
      assert.equal(orderState(availability, Date.parse(end)), 'closed');

      const items = { cake: ['price: 5', `order_by: ${day}`] };
      const open = await build(items, { now: last, timezone });
      assert.match(open.texts('cake')[0], /^Order by /);
      assert.equal(open.next, end);
      const closed = await build(items, { now: end, timezone });
      assert.deepEqual(closed.texts('cake'), ['Orders are closed']);
      assert.equal(closed.next, null);
    });
  }

  it('opens at the start of the first day', () => {
    const availability = availabilityOf({ order_from: '2026-09-06', order_by: '2026-09-06' }, 'America/Santiago');
    const start = Date.parse('2026-09-06T04:00:00Z');
    assert.deepEqual([start - 1, start, start + 23 * 3600_000 - 1, start + 23 * 3600_000].map((now) => orderState(availability, now)), ['early', 'open', 'open', 'closed']);
  });

  it('means nothing for an item that is not available', () => {
    assert.equal(orderState({ available: false, opens: null, closes: null }, 0), 'unavailable');
  });
});

describe('the time to rebuild', () => {
  const cake = ['price: 5', 'order_from: 2026-06-10', 'order_by: 2026-06-20'];

  it('is the next of the two moments', async () => {
    const next = async (/** @type {string} */ now, fields = cake) => (await build({ cake: fields }, { now, timezone: 'Asia/Yerevan' })).next;
    assert.equal(await next(NOW), '2026-06-09T20:00:00.000Z');
    assert.equal(await next('2026-06-09T20:00:00Z'), '2026-06-20T20:00:00.000Z');
    assert.equal(await next('2026-06-20T20:00:00Z'), null);
    // Nothing changes then.
    assert.equal(await next(NOW, [...cake, 'available: false']), null);
    assert.equal(await next(NOW, [...cake, 'date: 2026-06-05']), '2026-06-04T20:00:00.000Z');
  });
});

describe('a wrong availability', () => {
  it('names the file and the key', async () => {
    const items = {
      order: ['order_from: 2026-06-10', 'order_by: 2026-06-09'],
      part: ['notice: 1.5'],
      minus: ['notice: -1'],
      types: ['available: 1', 'order_from: soon', 'order_by: 2026-06-09T10:00', 'notice: two'],
      end: ['order_by: 9999-12-31'],
    };
    const message = await build(items, { now: NOW }).then(() => assert.fail('expected the build to fail'), (error) => error.message);
    for (const expected of [
      'order.md order_by: must not be before "order_from"',
      'part.md notice: must be a whole number of days, not negative',
      'minus.md notice: must be a whole number of days, not negative',
      'types.md available: must be true or false',
      'types.md order_from: must be a date',
      'types.md order_by: must be a date (YYYY-MM-DD), without a time',
      'types.md notice: must be a number',
      'end.md order_by: must be before 9999-12-31',
    ]) assert.ok(message.includes(expected), `${expected}\n${message}`);
  });

  it('is not one day for both dates', () => {
    assert.deepEqual(checkAvailability({ order_from: '2026-06-10', order_by: ' 2026-06-10 ', notice: 0 }), []);
  });
});

describe('a kit that can be ordered', () => {
  const parts = {
    good: ['price: 5'],
    never: ['price: 5', 'available: false'],
    early: ['price: 5', 'order_from: 2026-06-10'],
    closed: ['price: 5', 'order_by: 2026-05-31'],
  };
  const kit = ['price: 1', 'components: [good, never, early, closed, never]', 'optional: { never: 1 }'];

  it('gives a warning for each component that cannot', async () => {
    const built = await build({ ...parts, kit }, { now: NOW });
    assert.deepEqual(built.warnings, [
      'content/shop/kit.md components: the kit can be ordered, but its component "never" cannot: it is not available now',
      'content/shop/kit.md components: the kit can be ordered, but its component "early" cannot: its orders are not open yet',
      'content/shop/kit.md components: the kit can be ordered, but its component "closed" cannot: its orders are closed',
    ]);
  });

  it('gives none when the kit is not open either, or only an optional component is not', async () => {
    for (const fields of [[...kit, 'available: false'], [...kit, 'order_from: 2026-06-10'], ['price: 1', 'components: [good]', 'optional: { never: }']]) {
      assert.deepEqual((await build({ ...parts, kit: fields }, { now: NOW })).warnings, []);
    }
  });
});
