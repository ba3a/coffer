/**
 * The scripts of the basket, on the pages that the build writes (specs/catalogs.md, section 9.3).
 *
 * A page is a small document, and its script runs in it as in a browser. All pages of a test share the storage.
 */

import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { after, afterEach, before, describe, it } from 'node:test';

import { openBasket, readStored } from '../../src/plugins/catalogs/assets/basket-state.js';
import { priceText } from '../../src/plugins/catalogs/assets/order.js';
import { FakeDocument } from '../helpers/dom.js';
import { line } from './catalog-offers.js';
import { BASKET, ITEMS, NOW, build, item, temporaryRoot } from './catalog-site.js';

/** @typedef {import('../helpers/dom.js').FakeElement} FakeElement */
/** @typedef {import('./catalog-offers.js').StoredLine} StoredLine */

const KEY = 'coffer-catalog-main-shop';
const root = temporaryRoot();
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

/** A storage that a test can read. @param {StoredLine[] | string} [lines] */
function storageWith(lines = []) {
  /** @type {Map<string, string>} */
  const texts = new Map([[KEY, typeof lines === 'string' ? lines : JSON.stringify(lines)]]);
  /** @type {string[]} Everything that was ever written. */
  const written = [];
  return {
    texts,
    written,
    lines: () => JSON.parse(texts.get(KEY) ?? '[]'),
    getItem: (/** @type {string} */ key) => texts.get(key) ?? null,
    setItem: (/** @type {string} */ key, /** @type {string} */ value) => {
      written.push(key, value);
      texts.set(key, value);
    },
  };
}
const refuse = () => {
  throw new Error('SecurityError');
};

const globals = /** @type {any} */ (globalThis);
const originals = Object.fromEntries(['window', 'document', 'navigator'].map((name) => [name, Object.getOwnPropertyDescriptor(globals, name)]));
const realNow = Date.now;
afterEach(() => {
  Date.now = realNow;
  for (const [name, descriptor] of Object.entries(originals)) {
    if (descriptor) Object.defineProperty(globals, name, descriptor);
    else delete globals[name];
  }
});

let run = 0;

/**
 * Opens a page and runs its script.
 *
 * @param {string} html
 * @param {{ storage?: any, now?: number, clipboard?: { writeText: (text: string) => Promise<void> } }} [options] `storage` null is blocked.
 */
async function open(html, { storage = storageWith(), now = NOW.getTime(), clipboard } = {}) {
  const document = new FakeDocument(html);
  const opened = /** @type {string[]} */ ([]);
  const events = new FakeDocument('');
  const window = {
    get localStorage() {
      return storage ?? refuse();
    },
    location: { href: '' },
    open: (/** @type {string} */ url) => void opened.push(url),
    addEventListener: events.addEventListener.bind(events),
    getSelection: () => ({ selectAllChildren: () => {} }),
  };
  Object.assign(document, { execCommand: () => false });
  for (const [name, value] of Object.entries({ window, document, navigator: { clipboard } })) Object.defineProperty(globals, name, { value, configurable: true, writable: true });
  const clock = { now };
  Date.now = () => clock.now;
  const script = document.querySelectorAll('script').map((each) => each.getAttribute('src') ?? '').find((src) => /\/(?:add|basket)\.js$/.test(src)) ?? assert.fail('no script');
  await import(new URL(`../../src/plugins/catalogs/assets/${script.split('/').at(-1)}?${++run}`, import.meta.url).href);
  const find = (/** @type {string} */ selector) => document.querySelector(selector) ?? assert.fail(`no ${selector}`);
  return {
    document,
    find,
    opened,
    window,
    clock,
    link: () => find('.catalog-basket-link').textContent,
    texts: (/** @type {string} */ selector) => document.querySelectorAll(selector).map((each) => each.textContent),
    /** An event of the window. @param {string} type @param {object} [event] */
    happen: (type, event) => events.fire(type, event),
  };
}

/** @param {string} html */
async function openBasketPage(html, /** @type {Parameters<typeof open>[1]} */ options) {
  const page = await open(html, options);
  const { document, find } = page;
  const form = find('.catalog-basket-details');
  return {
    ...page,
    field: (/** @type {string} */ name) => form.querySelector(`[name="${name}"]`) ?? assert.fail(name),
    lines: () => find('.catalog-basket-lines').children.map((each) => each.children.map((part) => part.textContent)),
    removes: () => find('.catalog-basket-lines').querySelectorAll('button'),
    kits: () => find('.catalog-basket-kits').querySelectorAll('li').map((each) => each.children[0].textContent),
    takes: () => find('.catalog-basket-kits').querySelectorAll('button'),
    total: () => find('.catalog-basket-total').textContent,
    message: () => (find('.catalog-basket-message').isShown ? find('pre').textContent : ''),
    send: (/** @type {string} */ kind) => find(`[data-send="${kind}"]`).click(),
    status: () => find('.catalog-basket').children.find((each) => each.className === 'catalog-status')?.textContent,
    focused: () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.localName,
  };
}

/** @type {Awaited<ReturnType<typeof build>>} */
let built;
/** @type {string} */
let basketPage;
before(async () => {
  built = await build(root, ITEMS);
  basketPage = built.page('shop/basket');
});

describe('the lines in the storage', () => {
  it('are none for data of another shape, and only what is a line of a list', () => {
    for (const text of [null, '', 'x', '{', 'null', '7', '"a"', '{}', '{"slug":"oil"}', '[null, 7, "oil", [], {}]']) assert.deepEqual(readStored(text), [], String(text));
    const good = line('oil', 2, { amount: 1.5, size: 'L', extras: ['Lid'], optional: ['cloth'] });
    const wrong = [{ ...good, slug: 7 }, { ...good, count: '2' }, { ...good, extras: 'Lid' }, { ...good, optional: [1] }, { ...good, amount: null }, { ...good, size: 5 }, { slug: 'oil', count: 1 }];
    assert.deepEqual(readStored(JSON.stringify([...wrong, { ...good, price: 5, comment: 'x' }])), [good]);
    // The buyer sees these, and can remove them.
    assert.deepEqual(readStored(JSON.stringify([line('oil', 0), line('gone', -1.5)])), [line('oil', 0), line('gone', -1.5)]);
  });

  it('get the newest lines before a change', () => {
    const storage = storageWith([line('oil')]);
    const [one, two] = [openBasket(() => storage, KEY), openBasket(() => storage, KEY)];
    one.change((lines) => [...lines, line('wax')]);
    two.change((lines) => [...lines, line('cloth')]);
    assert.deepEqual(storage.lines().map((/** @type {StoredLine} */ each) => each.slug), ['oil', 'wax', 'cloth']);
  });

  it('stay in the page when the storage is blocked or full', () => {
    for (const storageOf of [refuse, () => ({ getItem: () => null, setItem: refuse })]) {
      const basket = openBasket(storageOf, KEY);
      basket.change((lines) => [...lines, line('oil')]);
      basket.reload();
      basket.change((lines) => [...lines, line('wax')]);
      assert.deepEqual(basket.lines(), [line('oil'), line('wax')]);
      assert.equal(basket.isBlocked(), true);
    }
  });
});

describe('the control of an item', () => {
  /** @param {string} slug @param {Parameters<typeof open>[1]} [options] */
  async function openItem(slug, options) {
    const page = await open(built.page(`shop/${slug}`), options);
    const form = page.find('.catalog-add');
    return {
      ...page,
      form,
      button: () => form.querySelector('button')?.textContent,
      field: (/** @type {string} */ name) => form.elements.find((each) => each.name === name) ?? assert.fail(name),
      box: (/** @type {string} */ value) => form.elements.find((each) => each.getAttribute('value') === value) ?? assert.fail(value),
      submit: () => form.fire('submit'),
    };
  }

  it('shows the same text as the build for each form of a price', async () => {
    const { offers, format, prices } = JSON.parse(new FakeDocument(basketPage).querySelector('.catalog-data')?.textContent ?? '');
    const forms = new Set();
    for (const offer of offers) {
      const shown = new FakeDocument(built.page(`shop/${offer.slug}`)).querySelector('.catalog-price')?.textContent;
      assert.equal(priceText(offer.price, format, prices), shown, offer.slug);
      forms.add(offer.price.form);
    }
    assert.deepEqual([...forms].sort(), ['agreement', 'amount', 'fixed', 'from', 'range', 'size']);
  });

  it('has the price of the line in its button, for each form', async () => {
    const expected = { wax: '€5', set: '€14', cake: '€6', soap: '€20', bowl: 'from €24', box: 'from €24', table: 'by agreement' };
    for (const [slug, price] of Object.entries(expected)) {
      const { form, button, link } = await openItem(slug);
      assert.equal(form.isShown, true);
      assert.equal(button(), `Add to basket: ${price}`, slug);
      assert.equal(link(), 'Basket (0)');
    }
  });

  it('follows the amount, the size, the extras, the optional components and the count', async () => {
    const cake = await openItem('cake');
    await cake.field('amount').type('1.5');
    assert.equal(cake.button(), 'Add to basket: €14');
    await cake.field('count').type('2');
    assert.equal(cake.button(), 'Add to basket: €28');
    for (const amount of ['', '0.7', '3']) {
      await cake.field('amount').type(amount);
      assert.equal(cake.button(), 'Add to basket', amount);
    }

    const soap = await openItem('soap');
    await soap.field('size').type('Small');
    // The text of the build beside the size.
    assert.equal(soap.button(), 'Add to basket: €12');
    assert.ok(soap.texts('option').includes('Small: €12'));

    const oil = await openItem('oil');
    await oil.box('Lid').tick();
    assert.equal(oil.button(), 'Add to basket: €15.50');
    await oil.box('Custom <b>').tick();
    assert.equal(oil.button(), 'Add to basket: from €15.50');

    const set = await openItem('set');
    await set.box('cloth').tick();
    assert.equal(set.button(), 'Add to basket: €17');
  });

  it('adds the line, joins the same choices, and shows the number of lines', async () => {
    const storage = storageWith();
    const oil = await openItem('oil', { storage });
    await oil.box('Lid').tick();
    await oil.submit();
    await oil.submit();
    assert.deepEqual(storage.lines(), [line('oil', 2, { extras: ['Lid'] })]);
    assert.equal(oil.link(), 'Basket (1)');
    assert.equal(oil.form.querySelector('.catalog-status')?.textContent, 'Added to the basket.');
    const cake = await openItem('cake', { storage });
    await cake.field('amount').type('0.7');
    await cake.submit();
    assert.equal(storage.lines().length, 1);
    await cake.field('amount').type('1');
    await cake.submit();
    assert.deepEqual(storage.lines()[1], line('cake', 1, { amount: 1 }));
    // The index has the link too.
    assert.equal((await open(built.page('shop'), { storage })).link(), 'Basket (2)');
  });

  it('adds the other components of a kit that are ticked', async () => {
    const storage = storageWith();
    const wax = await openItem('wax', { storage });
    const box = wax.box('oil');
    assert.equal(box.isShown, true);
    assert.equal(box.closest('label')?.textContent.trim(), 'Add this too: Oil & more');
    await box.tick();
    assert.equal(wax.button(), 'Add to basket: €17.50');
    await wax.submit();
    assert.deepEqual(storage.lines(), [line('wax'), line('oil')]);
  });

  it('refuses an offer on the day after order_by, on a page that was not rebuilt', async () => {
    const [last, next] = [Date.UTC(2026, 5, 11) - 1, Date.UTC(2026, 5, 11)];
    const closed = (/** @type {Awaited<ReturnType<typeof openItem>>} */ page) => {
      assert.equal(page.form.isShown, false);
      assert.equal(page.find('.catalog-add-closed').isShown, true);
    };
    const storage = storageWith();
    const season = await openItem('season', { storage, now: last });
    assert.equal(season.form.isShown, true);
    assert.equal(season.find('.catalog-add-closed').isShown, false);
    // The page stays open over midnight.
    season.clock.now = next;
    await season.submit();
    assert.deepEqual(storage.lines(), []);
    closed(season);
    closed(await openItem('season', { storage, now: next }));

    storage.setItem(KEY, JSON.stringify([line('season')]));
    const basket = await openBasketPage(basketPage, { storage, now: next });
    assert.deepEqual(basket.lines(), [['Season', 'No longer available', 'Remove']]);
    assert.equal(basket.message(), '');
  });

  it('hides a component whose orders have closed', async () => {
    const late = await build(root, { oil: ITEMS.oil, wax: item('Wax', ['price: 5', 'order_by: 2026-06-10']), set: item('Kit', ['price: 10', 'components: [oil]', 'optional: { wax: }']), pair: item('Pair', ['price: 10', 'components: [oil, wax]']) });
    for (const [slug, name] of [['set', 'optional'], ['oil', 'other']]) {
      const page = await open(late.page(`shop/${slug}`));
      const box = page.find(`[name="${name}"]`);
      assert.equal(box.isShown, true);
      await box.tick();
      page.clock.now = Date.UTC(2026, 5, 11);
      await page.happen('pageshow');
      assert.deepEqual([box.isShown, box.checked], [false, false], slug);
      assert.equal(page.find('.catalog-add').isShown, true);
    }
  });

  it('is one of several on the page of a card, and each adds its own entry', async () => {
    const entries = {
      care: item('Care'),
      oil: item('Oil', ['in: care', 'order: 1', 'price: 12', 'extras: { Lid: 3 }']),
      cake: item('Cake', ['in: care', 'order: 2', 'rate: 8', 'unit: kg', 'min: 1']),
      wax: item('Wax', ['in: care', 'order: 3', 'price: 5', 'extras: { Lid: 1 }', 'order_by: 2026-06-10']),
      set: item('Kit', ['in: care', 'order: 4', 'price: 15', 'components: [oil, wax]']),
    };
    const sections = await build(root, entries, { keys: ['entryPages: false', ...BASKET] });
    const storage = storageWith();
    const page = await open(sections.page('shop/care'), { storage });
    const forms = page.document.querySelectorAll('.catalog-add');
    assert.deepEqual(forms.map((form) => form.dataset.offer), ['oil', 'cake', 'wax', 'set']);
    const [oil, cake, wax, set] = forms;
    const buttons = () => forms.map((form) => form.querySelector('button')?.textContent);
    const statuses = () => forms.map((form) => form.querySelector('.catalog-status')?.textContent);
    const field = (/** @type {FakeElement} */ form, /** @type {string} */ name) => form.elements.find((each) => each.name === name) ?? assert.fail(name);

    await field(wax, 'extra').tick();
    await field(cake, 'amount').type('2');
    await field(oil, 'count').type('3');
    assert.deepEqual(buttons(), ['€36', '€16', '€6', '€15'].map((price) => `Add to basket: ${price}`));
    await wax.fire('submit');
    assert.deepEqual(statuses(), ['', '', 'Added to the basket.', '']);
    await cake.fire('submit');
    await set.fire('submit');
    assert.deepEqual(storage.lines(), [line('wax', 1, { extras: ['Lid'] }), line('cake', 1, { amount: 2 }), line('set')]);
    assert.equal(page.link(), 'Basket (3)');

    // The orders of one entry close: the others keep their control.
    page.clock.now = Date.UTC(2026, 5, 11);
    await page.happen('pageshow');
    assert.deepEqual(forms.map((form) => form.isShown), [true, true, false, true]);
  });

  it('works until the page is left when the storage is blocked, and says so', async () => {
    const wax = await openItem('wax', { storage: null });
    assert.equal(wax.find('.catalog-basket-blocked').isShown, true);
    await wax.submit();
    assert.equal(wax.link(), 'Basket (1)');
    assert.equal((await openItem('wax')).find('.catalog-basket-blocked').isShown, false);
  });
});

describe('the page of the basket', () => {
  it('shows each line with its choices and price, and the message that it sends', async () => {
    const storage = storageWith([line('set', 2, { optional: ['cloth'] }), line('cake', 1, { amount: 1.5 }), line('oil', 1, { extras: ['Custom <b>'] })]);
    const page = await openBasketPage(basketPage, { storage });
    assert.equal(page.find('.catalog-basket-off').isShown, false);
    assert.equal(page.find('.catalog-basket-empty').isShown, false);
    assert.deepEqual(page.lines(), [
      ['Beeswax kit × 2 (with Cloth)', '€34', 'Remove'],
      ['Cake, 1.5 kg', '€14', 'Remove'],
      ['Oil & more (Custom <b>: by agreement)', 'from €12.50', 'Remove'],
    ]);
    assert.equal(page.total(), 'Approximate total: from €60.50');
    assert.equal(page.find('.catalog-basket-lines').querySelector('a')?.href, '/shop/set/');
    await page.field('other').type('A chair');
    await page.field('day').type('2026-06-20');
    await page.field('delivery').type('Courier');
    await page.field('allergic').tick();
    await page.field('allergens').type('nuts');
    await page.field('comment').type('Please\ncall first.');
    const message = [
      'Hello! I would like to order:',
      '',
      '1. Beeswax kit × 2: €34 (with Cloth)',
      '2. Cake, 1.5 kg: €14',
      '3. Oil & more: from €12.50 (Custom <b>: by agreement)',
      '4. A chair: by agreement',
      '',
      'Approximate total: from €60.50',
      'Day: June 20, 2026',
      'Delivery: Courier',
      'Allergens: nuts',
      'Comment: Please call first.',
    ];
    assert.equal(page.message(), message.join('\n'));

    await page.send('telegram');
    await page.send('whatsapp');
    await page.send('email');
    assert.deepEqual(page.opened, ['https://t.me/lathe_example?text=', 'https://wa.me/15550100?text='].map((start) => start + encodeURIComponent(message.join('\n'))));
    assert.equal(page.window.location.href, `mailto:hello@lathe.example?subject=The%20shop&body=${encodeURIComponent(message.join('\r\n'))}`);
    // The site cannot know whether it was sent.
    assert.equal(page.lines().length, 3);
  });

  it('writes no price, no allergens, no comment and no free text to the storage', async () => {
    const storage = storageWith();
    const oil = await open(built.page('shop/oil'), { storage });
    await oil.find('.catalog-add').fire('submit');
    const wax = await open(built.page('shop/wax'), { storage });
    await wax.find('.catalog-add').fire('submit');
    const page = await openBasketPage(basketPage, { storage });
    await page.field('other').type('SECRET-other');
    await page.field('allergic').tick();
    await page.field('allergens').type('SECRET-allergens');
    await page.field('comment').type('SECRET-comment');
    await page.field('day').type('2026-06-20');
    await page.takes()[0].click();
    await page.send('telegram');
    await page.find('.catalog-copy').click();
    await page.happen('storage', { key: KEY });
    await page.removes()[0].click();
    assert.match(page.message(), /SECRET-other[\s\S]*SECRET-allergens[\s\S]*SECRET-comment/);
    assert.ok(storage.written.length >= 8);
    assert.deepEqual([...storage.texts.keys()], [KEY]);
    for (const text of storage.written.filter((each) => each !== KEY)) {
      assert.doesNotMatch(text, /SECRET|€|12\.5|2026/);
      for (const each of JSON.parse(text)) assert.deepEqual(Object.keys(each).sort(), ['count', 'extras', 'optional', 'slug']);
    }
  });

  it('keeps an offer that was removed from the site, without a price, and can remove it', async () => {
    const storage = storageWith([line('gone', 2, { size: 'Large', extras: ['Lid'] }), line('wax'), line('soap', 1, { size: 'Huge' }), line('half')]);
    const page = await openBasketPage(basketPage, { storage });
    assert.deepEqual(page.lines(), [
      ['gone (Large, Lid, × 2)', 'No longer available', 'Remove'],
      ['Wax', '€5', 'Remove'],
      ['Soap (Huge)', 'No longer available', 'Remove'],
      ['half', 'No longer available', 'Remove'],
    ]);
    assert.equal(page.total(), 'Approximate total: €5');
    assert.equal(page.message(), 'Hello! I would like to order:\n\n1. Wax: €5\n\nApproximate total: €5');
    await page.removes()[0].click();
    assert.deepEqual(storage.lines().map((/** @type {StoredLine} */ each) => each.slug), ['wax', 'soap', 'half']);
  });

  it('keeps the focus after Remove', async () => {
    const page = await openBasketPage(basketPage, { storage: storageWith([line('oil'), line('wax'), line('cloth')]) });
    await page.removes()[1].click();
    assert.equal(page.focused(), 'Remove: Cloth');
    await page.removes()[1].click();
    assert.equal(page.focused(), 'Remove: Oil & more');
    await page.removes()[0].click();
    assert.equal(page.focused(), 'h2');
    assert.equal(page.find('.catalog-basket-empty').isShown, true);
    assert.equal(page.find('.catalog-basket-message').isShown, false);
    assert.equal(page.total(), '');
  });

  it('says the changes of the total and of the message politely', async () => {
    const page = await openBasketPage(basketPage, { storage: storageWith([line('wax')]) });
    for (const selector of ['.catalog-basket-total', 'pre']) assert.equal(page.find(selector).getAttribute('aria-live'), 'polite');
  });

  it('stops sending and copying while the box of the allergies is ticked and the field is empty', async () => {
    /** @type {string[]} */
    const copied = [];
    const clipboard = { writeText: async (/** @type {string} */ text) => void copied.push(text) };
    const page = await openBasketPage(basketPage, { storage: storageWith([line('wax')]), clipboard });
    const [field, problem] = [page.field('allergens'), page.find('[id="basket-allergens-problem"]')];
    assert.equal(field.isShown, false);
    await page.field('allergic').tick();
    assert.equal(field.isShown, true);
    assert.equal(problem.textContent, '');
    for (const text of ['', ' \n']) {
      await field.type(text);
      await page.send('telegram');
      await page.find('.catalog-copy').click();
      assert.deepEqual([page.opened, copied], [[], []]);
      assert.equal(problem.textContent, 'Write your allergens, or clear the box above.');
      assert.equal(field.getAttribute('aria-invalid'), 'true');
      assert.equal(page.document.activeElement, field);
    }
    await field.type('nuts');
    assert.equal(problem.textContent, '');
    assert.equal(field.getAttribute('aria-invalid'), null);
    await page.find('.catalog-copy').click();
    assert.match(copied[0], /\nAllergens: nuts$/);
    assert.equal(page.status(), 'Copied.');
    // Without the box, the text is not sent.
    await page.field('allergic').tick(false);
    await page.send('telegram');
    assert.doesNotMatch(decodeURIComponent(page.opened[0]), /nuts/);
  });

  it('says so when the browser does not copy', async () => {
    const page = await openBasketPage(basketPage, { storage: storageWith([line('wax')]), clipboard: { writeText: () => Promise.reject(new Error('no')) } });
    await page.find('.catalog-copy').click();
    assert.match(page.status() ?? '', /did not copy the message/);
  });

  it('takes no day before the earliest one, which follows the notice of the lines', async () => {
    const page = await openBasketPage(basketPage, { storage: storageWith([line('wax'), line('oil')]) });
    const day = page.field('day');
    assert.equal(day.min, '2026-06-03');
    await day.type('2026-06-02');
    await page.send('telegram');
    assert.deepEqual(page.opened, []);
    assert.equal(page.find('[id="basket-day-problem"]').textContent, 'The earliest day is June 3, 2026.');
    assert.equal(page.document.activeElement, day);
    await page.removes()[1].click();
    assert.equal(day.min, '2026-06-01');
    assert.equal(page.find('[id="basket-day-problem"]').textContent, '');
    await page.send('telegram');
    assert.equal(page.opened.length, 1);
  });

  it('stops sending and copying while the day is not complete', async () => {
    /** @type {string[]} */
    const copied = [];
    const page = await openBasketPage(basketPage, { storage: storageWith([line('wax')]), clipboard: { writeText: async (text) => void copied.push(text) } });
    const [day, problem] = [page.field('day'), page.find('[id="basket-day-problem"]')];
    day.validity.badInput = true;
    // Another field does not take away what is typed.
    await page.field('comment').type('Hello');
    await page.send('telegram');
    await page.find('.catalog-copy').click();
    assert.deepEqual([page.opened, copied], [[], []]);
    assert.equal(problem.textContent, 'Write the whole day, or clear the field.');
    assert.equal(day.getAttribute('aria-invalid'), 'true');
    assert.equal(page.document.activeElement, day);
    await day.type('2026-06-20');
    assert.equal(problem.textContent, '');
    assert.equal(day.getAttribute('aria-invalid'), null);
    await page.send('telegram');
    assert.match(decodeURIComponent(page.opened[0]), /\nDay: June 20, 2026/);
  });

  it('counts the days in the time zone of the site', async () => {
    const east = await build(root, { wax: ITEMS.wax }, { site: ['timezone: Asia/Yerevan'] });
    const page = await openBasketPage(east.page('shop/basket'), { now: Date.UTC(2026, 5, 1, 21) });
    assert.equal(page.field('day').min, '2026-06-02');
  });

  it('offers a kit, and replaces the lines when the buyer takes it', async () => {
    const storage = storageWith([line('oil', 3), line('wax', 2), line('cloth')]);
    const page = await openBasketPage(basketPage, { storage });
    assert.deepEqual(page.kits(), ['The kit Beeswax kit × 2 costs €7 less']);
    await page.takes()[0].click();
    assert.deepEqual(storage.lines(), [line('oil'), line('cloth'), line('set', 2)]);
    assert.deepEqual(page.lines().map(([name]) => name), ['Oil & more', 'Cloth', 'Beeswax kit × 2']);
    assert.equal(page.find('.catalog-basket-kits').isShown, false);
    assert.equal(page.focused(), 'h2');

    const one = await openBasketPage(basketPage, { storage: storageWith([line('oil'), line('wax'), line('cloth')]) });
    assert.deepEqual(one.kits(), ['The kit Beeswax kit costs €4.50 less (with Cloth)']);
  });

  it('follows a change in another tab, and leaves the fields as they are', async () => {
    const storage = storageWith([line('wax')]);
    const page = await openBasketPage(basketPage, { storage });
    await page.field('comment').type('Hello');
    storage.setItem(KEY, JSON.stringify([line('cloth', 2)]));
    await page.happen('storage', { key: 'other' });
    assert.deepEqual(page.lines().map(([name]) => name), ['Wax']);
    await page.happen('storage', { key: KEY });
    assert.deepEqual(page.lines().map(([name]) => name), ['Cloth × 2']);
    assert.equal(page.link(), 'Basket (1)');
    assert.match(page.message(), /Cloth × 2: €8[\s\S]*Comment: Hello$/);
  });

  it('does not send an order that changed since the buyer saw it', async () => {
    const page = await openBasketPage(basketPage, { storage: storageWith([line('season'), line('wax')]), now: Date.UTC(2026, 5, 11) - 1 });
    page.clock.now += 1;
    await page.send('telegram');
    assert.deepEqual(page.opened, []);
    assert.equal(page.status(), 'The order has changed. Check the message and try again.');
    assert.doesNotMatch(page.message(), /Season/);
    await page.send('telegram');
    assert.equal(page.opened.length, 1);
  });

  it('empties the basket', async () => {
    const storage = storageWith([line('wax')]);
    const page = await openBasketPage(basketPage, { storage });
    await page.field('other').type('A chair');
    await page.find('.catalog-basket-clear').click();
    assert.deepEqual(storage.lines(), []);
    assert.deepEqual([page.lines(), page.message()], [[], '']);
    assert.equal(page.focused(), 'h2');
  });

  it('can order only something that is not in the catalog', async () => {
    const page = await openBasketPage(basketPage, {});
    assert.equal(page.message(), '');
    await page.field('other').type('A chair');
    assert.match(page.message(), /1\. A chair: by agreement/);
  });

  it('works with blocked storage and says so, and with damaged storage', async () => {
    const blocked = await openBasketPage(basketPage, { storage: null });
    assert.equal(blocked.find('.catalog-basket-blocked').isShown, true);
    await blocked.field('other').type('A chair');
    assert.match(blocked.message(), /A chair/);
    for (const text of ['{', '{"lines":1}', '[{"slug":"wax"},{"slug":"wax","extras":[],"optional":[],"count":null},7]']) {
      const page = await openBasketPage(basketPage, { storage: storageWith(text) });
      assert.deepEqual(page.lines(), []);
      assert.equal(page.find('.catalog-basket-blocked').isShown, false);
    }
    const odd = await openBasketPage(basketPage, { storage: storageWith([line('wax', 0), line('wax', 1.5), line('cake', 1, { amount: -1 }), line('cake')]) });
    assert.deepEqual(odd.lines().map(([, price]) => price), Array(4).fill('No longer available'));
  });

  it('gives a complete message for an order of 20 lines', async () => {
    const lines = Array.from({ length: 20 }, (_, index) => line('oil', index + 1, { extras: index % 2 ? ['Lid'] : [] }));
    const page = await openBasketPage(basketPage, { storage: storageWith(lines) });
    await page.send('telegram');
    const sent = new URL(page.opened[0]).searchParams.get('text') ?? '';
    assert.equal(sent, page.message());
    assert.equal(sent.split('\n').filter((each) => /^\d+\. Oil & more/.test(each)).length, 20);
  });

  it('works without delivery and allergens', async () => {
    const plain = await build(root, { wax: ITEMS.wax }, { keys: ['contacts: { email: hello@lathe.example }', 'basket: { send: [email] }'] });
    const page = await openBasketPage(plain.page('shop/basket'), { storage: storageWith([line('wax')]) });
    assert.equal(page.document.querySelector('[name="allergic"]'), null);
    await page.send('email');
    assert.match(page.window.location.href, /^mailto:/);
  });
});
