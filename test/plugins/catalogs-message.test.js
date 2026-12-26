/** The message of an order and its earliest day (specs/catalogs.md, section 9.3). */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { dayText, earliestDay, orderMessage } from '../../src/plugins/catalogs/assets/message.js';
import { readLine } from '../../src/plugins/catalogs/assets/order.js';
import { dayMonths, messageWords } from '../../src/plugins/catalogs/basket.js';
import { priceFormat, priceWords } from '../../src/plugins/catalogs/prices.js';
import { Translator, loadPluginStrings } from '../../src/render/i18n.js';
import { CLOSED, NOW, kit, line, offer } from './catalog-offers.js';

/** @typedef {import('../../src/plugins/catalogs/assets/message.js').Order} Order */
/** @typedef {import('../../src/plugins/catalogs/assets/message.js').MessageTexts} MessageTexts */

const pluginStrings = loadPluginStrings(
  /** @type {any} */ ([{ name: 'catalogs', external: false, i18n: fileURLToPath(new URL('../../src/plugins/catalogs/i18n/', import.meta.url)) }]),
);

/** @param {string} lang @returns {MessageTexts} */
function textsOf(lang) {
  const translator = new Translator({ lang, pluginStrings });
  const t = (/** @type {string} */ key) => translator.t(key);
  return { format: priceFormat(lang, 'EUR', 2), prices: priceWords(t), words: messageWords(t), months: dayMonths(lang) };
}

/** English with the symbol after the price, as the specification writes it. */
const ENGLISH = { ...textsOf('en-GB'), format: { ...priceFormat('de', 'EUR', 2), group: ',', decimal: '.' } };

const OFFERS = [
  offer('cloth', 4, { notice: 3 }),
  kit('set', 24, { oil: 1, wax: 1 }, { cloth: 3 }, { title: 'Beeswax kit' }),
  offer('oil', { form: 'amount', price: 0, rate: 24, unit: 'kg', min: 0.5, max: null, step: 0.5 }, { title: 'Table oil', extras: [['custom scent', null], ['tin', 2.5]], notice: 1 }),
  offer('cake', { form: 'size', sizes: [['Large', 20]] }, { title: 'Cake' }),
  offer('table', { form: 'agreement' }, { title: 'Table', notice: 30, availability: CLOSED }),
];

/** @param {import('./catalog-offers.js').StoredLine[]} lines */
const read = (...lines) => lines.map((each) => readLine(each, OFFERS, NOW, 2));
/** @param {Partial<Order>} order @returns {Order} */
const order = (order) => ({ lines: [], other: '', day: '', delivery: '', allergens: '', comment: '', ...order });

const EXAMPLE = order({
  lines: read(line('set', 2, { optional: ['cloth'] }), line('oil', 1, { amount: 1.5, extras: ['custom scent'] })),
  day: '2026-12-31',
  delivery: 'Courier',
  allergens: 'nuts',
  comment: 'Please call first.',
});

describe('the message', () => {
  it('is that of the specification', () => {
    assert.equal(orderMessage(EXAMPLE, ENGLISH), `Hello! I would like to order:

1. Beeswax kit × 2: 54 € (with cloth)
2. Table oil, 1.5 kg: from 36 € (custom scent: by agreement)

Approximate total: from 90 €
Day: 31 December 2026
Delivery: Courier
Allergens: nuts
Comment: Please call first.`);
  });

  it('is in the language of the site, with its separators', () => {
    assert.equal(orderMessage(EXAMPLE, textsOf('ru')), `Здравствуйте! Хочу заказать:

1. Beeswax kit × 2: 54 € (плюс cloth)
2. Table oil, 1,5 kg: от 36 € (custom scent: по договорённости)

Примерная сумма: от 90 €
День: 31 декабря 2026 г.
Способ получения: Courier
Аллергены: nuts
Комментарий: Please call first.`);
  });

  it('names the size, every extra with its price, and what is not in the catalog', () => {
    const lines = read(line('cake', 2, { size: 'Large' }), line('oil', 3, { amount: 1, extras: ['tin', 'custom scent'] }));
    assert.equal(orderMessage(order({ lines, other: 'A chair' }), ENGLISH), `Hello! I would like to order:

1. Cake, Large × 2: 40 €
2. Table oil, 1 kg × 3: from 79.50 € (custom scent: by agreement; tin: 2.50 €)
3. A chair: by agreement

Approximate total: from 119.50 €`);
  });

  it('leaves out a value of spaces only', () => {
    const lines = read(line('cloth'));
    assert.equal(orderMessage(order({ lines, other: ' \n', delivery: ' ', allergens: '\t', comment: '\n\n' }), ENGLISH), 'Hello! I would like to order:\n\n1. cloth: 4 €\n\nApproximate total: 4 €');
  });

  it('has no line that is not available, and does not count it', () => {
    const lines = read(line('gone'), line('table'), line('cake', 1, { size: 'Small' }), line('oil', 1, { amount: 1, extras: ['Gone'] }), line('cloth'));
    assert.equal(orderMessage(order({ lines }), ENGLISH), 'Hello! I would like to order:\n\n1. cloth: 4 €\n\nApproximate total: 4 €');
    assert.equal(orderMessage(order({ lines: lines.slice(0, 4), comment: 'Hello' }), ENGLISH), '');
  });

  it('can have only something that is not in the catalog', () => {
    assert.equal(orderMessage(order({ other: 'A chair' }), ENGLISH), 'Hello! I would like to order:\n\n1. A chair: by agreement\n\nApproximate total: by agreement');
  });

  it('keeps each text on its line, whatever breaks it has', () => {
    for (const end of ['\n', '\r\n', '\r', '\v', '\f', '\u0085', '\u2028', '\u2029', '\n\n']) {
      const text = `one${end}2. Cake: 1 €${end}Day: today`;
      const flat = 'one 2. Cake: 1 € Day: today';
      const message = orderMessage(order({ lines: read(line('cloth')), other: text, delivery: text, allergens: text, comment: text }), ENGLISH);
      assert.deepEqual(message.split(/[\n\r\v\f\u0085\u2028\u2029]/).slice(2), [
        '1. cloth: 4 €', `2. ${flat}: by agreement`, '', 'Approximate total: from 4 €', `Delivery: ${flat}`, `Allergens: ${flat}`, `Comment: ${flat}`,
      ]);
    }
  });

  it('does not read a text of the buyer as a pattern', () => {
    assert.match(orderMessage(order({ lines: read(line('cloth')), comment: '$& {comment} {day}' }), ENGLISH), /\nComment: \$& \{comment\} \{day\}$/);
  });
});

it('writes each day as the build does', () => {
  // V8 has another kind of space in the parts of a date than in its text. The message has only plain spaces.
  const plain = (/** @type {string} */ text) => text.replace(/\s/gu, ' ');
  for (const lang of ['en', 'en-GB', 'ru', 'de', 'fr', 'es', 'ca', 'pl', 'cs', 'pt-PT', 'hy', 'bg', 'lt', 'eu', 'ja', 'ar-EG', 'fa', 'th', 'he']) {
    const texts = { format: priceFormat(lang, 'EUR', 2), months: dayMonths(lang) };
    const formatter = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', year: 'numeric', calendar: 'gregory', timeZone: 'UTC' });
    for (let day = Date.UTC(2027, 0, 1); day < Date.UTC(2029, 0, 1); day += 24 * 60 * 60 * 1000) {
      const [text] = new Date(day).toISOString().split('T');
      assert.equal(plain(dayText(text, texts)), plain(formatter.format(day)), `${lang} ${text}`);
    }
  }
});

describe('the earliest day', () => {
  it('is today plus the largest notice of the lines that are available', () => {
    assert.equal(earliestDay('2026-12-26', []), '2026-12-26');
    assert.equal(earliestDay('2026-12-26', read(line('cake', 1, { size: 'Large' }))), '2026-12-26');
    assert.equal(earliestDay('2026-12-30', read(line('oil', 1, { amount: 1 }), line('cloth'), line('table'), line('gone'))), '2027-01-02');
    assert.equal(earliestDay('2028-02-27', read(line('cloth'))), '2028-03-01');
  });
});

it('uses nothing of a browser, of Node or of the language data', () => {
  for (const name of ['kit-offers.js', 'message.js']) {
    const source = readFileSync(new URL(`../../src/plugins/catalogs/assets/${name}`, import.meta.url), 'utf8');
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');
    assert.deepEqual([...code.matchAll(/\bfrom '([^']+)'/g)].map((match) => match[1]), ['./order.js']);
    assert.doesNotMatch(code, /\bimport\(|\brequire\b|\bIntl\b|toLocale|localeCompare|\bdocument\b|\bwindow\b|\bglobalThis\b|\bprocess\b/);
  }
});
