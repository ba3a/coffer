/* The page of the basket. It sends nothing itself: a button opens a chat or a
   letter with the message. Only the lines are kept; what the buyer writes is
   gone when the page is left. */

import { contactUrl } from './contact-url.js';
import { applyKitOffer, kitOffers } from './kit-offers.js';
import { dayText, earliestDay, lineTexts, orderMessage } from './message.js';
import { amountText, fill, moneyText, readLine, sumText, totalOf } from './order.js';
import { openPage } from './page.js';

/** An element with its texts and elements. */
function make(name, className, ...content) {
  const element = document.createElement(name);
  if (className) element.className = className;
  element.append(...content);
  return element;
}

/** A button of a list. Its label names the line, because the buttons all have the same text. */
function listButton(text, label, onClick) {
  const button = make('button', '', text);
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.addEventListener('click', onClick);
  return button;
}

/** Today in the time zone of the site, as `YYYY-MM-DD`. */
function todayIn(timeZone) {
  const parts = new Intl.DateTimeFormat('en', { timeZone, calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(Date.now());
  return ['year', 'month', 'day'].map((type) => parts.find((part) => part.type === type).value).join('-');
}

/** A text that a screen reader hears only when it changes. */
function say(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

async function copyText(text, element) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // An old browser, or a page without https: the browser copies what is selected.
    window.getSelection().selectAllChildren(element);
    return document.execCommand('copy');
  }
}

openPage(({ data, basket, update }) => {
  const { offers, format, prices, basketWords: words } = data;
  const texts = { format, prices, words: data.message, months: data.months };
  const { decimals } = format;
  const root = document.querySelector('.catalog-basket');
  const part = (selector) => root.querySelector(selector);
  const [heading, empty, list, total] = ['h2', '.catalog-basket-empty', '.catalog-basket-lines', '.catalog-basket-total'].map(part);
  const kits = part('.catalog-basket-kits');
  const kitList = kits.querySelector('ul');
  const form = part('.catalog-basket-details');
  // A site can have no ways of delivery, and no question about allergens.
  const { other, day, delivery, allergic, allergens, comment } = form.elements;
  const messageArea = part('.catalog-basket-message');
  const message = messageArea.querySelector('pre');
  const status = part('.catalog-status');

  const readLines = () => basket.lines().map((line) => readLine(line, offers, Date.now(), decimals));
  const orderOf = (lines) => ({
    lines,
    other: other.value,
    day: day.value,
    delivery: delivery?.value ?? '',
    allergens: allergic?.checked ? allergens.value : '',
    comment: comment.value,
  });

  function change(next) {
    status.textContent = '';
    basket.change(next);
    update();
  }

  /** Fills a list. The focus stays at the same place of it, or goes to the heading when the list has no buttons left. */
  function fillList(element, items) {
    const at = [...element.querySelectorAll('button')].indexOf(document.activeElement);
    element.replaceChildren(...items);
    if (at === -1) return;
    const buttons = element.querySelectorAll('button');
    (buttons[Math.min(at, buttons.length - 1)] ?? heading).focus();
  }

  const removeLine = (line) => {
    const removed = JSON.stringify(line);
    change((lines) => {
      const index = lines.findIndex((each) => JSON.stringify(each) === removed);
      return lines.filter((_, at) => at !== index);
    });
  };

  /** The choices of a line that is not available, as far as they are known. */
  function oldChoices({ amount, size, extras, optional, count }) {
    const titles = optional.map((slug) => offers.find((offer) => offer.slug === slug)?.title ?? slug);
    const amounts = Number.isFinite(amount) && amount >= 0 ? [amountText(amount, format)] : [];
    const counts = Number.isSafeInteger(count) && count > 1 ? [`× ${amountText(count, format)}`] : [];
    return [...amounts, ...(size === undefined ? [] : [size]), ...extras, ...titles, ...counts].join(', ');
  }

  function lineItem(read) {
    const { line, offer, available } = read;
    const title = offer?.title ?? line.slug;
    const { choice, price, additions } = available ? lineTexts(read, texts) : { choice: '', price: words.gone, additions: oldChoices(line) };
    let name = title;
    if (offer !== null) {
      name = make('a', '', title);
      name.href = offer.url;
    }
    return make(
      'li',
      available ? '' : 'catalog-basket-gone',
      make('div', '', name, choice, ...(additions === '' ? [] : [make('span', 'catalog-basket-additions', ` (${additions})`)])),
      make('span', 'catalog-price', price),
      listButton(words.remove, fill(words.removeLine, { title: `${title}${choice}` }), () => removeLine(line)),
    );
  }

  function kitItem({ slug, title, n, saving, optional }) {
    const text = fill(n > 1 ? words.kits : words.kit, { title, n: amountText(n, format), saving: moneyText(saving, format) });
    const added = optional.length > 0 ? ` ${fill(words.kitWith, { names: optional.map((each) => each.title).join(', ') })}` : '';
    const take = () =>
      change((lines) => {
        // The lines, or the state of an offer, can have changed since the page was shown.
        const chosen = kitOffers(lines, offers, Date.now(), decimals).find((each) => each.slug === slug);
        return chosen ? applyKitOffer(lines, chosen, offers, Date.now(), decimals) : [...lines];
      });
    return make('li', '', make('span', '', `${text}${added}`), listButton(words.take, fill(words.takeKit, { title }), take));
  }

  /** What is wrong with a field, or an empty text. */
  const problemOf = {
    day: (lines) => {
      // The browser gives no value for a day that is not complete or does not exist.
      if (day.validity.badInput) return words.dayIncomplete;
      const earliest = earliestDay(todayIn(data.timezone), lines);
      return day.value !== '' && day.value < earliest ? fill(words.dayEarly, { day: dayText(earliest, texts) }) : '';
    },
    allergens: () => (allergic?.checked && allergens.value.trim() === '' ? words.allergensMissing : ''),
  };

  /** Shows the problems of the fields. Without `all`, it only takes away those that are gone. */
  function showProblems(lines, all) {
    const wrong = [];
    for (const field of [day, allergens]) {
      if (!field) continue;
      const place = document.getElementById(`basket-${field.name}-problem`);
      const problem = problemOf[field.name](lines);
      if (problem !== '') wrong.push(field);
      if (problem === '') field.removeAttribute('aria-invalid');
      else if (all) field.setAttribute('aria-invalid', 'true');
      if (all || problem === '' || place.textContent !== '') say(place, problem);
    }
    return wrong;
  }

  /** Shows what depends on the fields too. */
  function showOrder(lines) {
    if (allergic) part('.catalog-basket-allergens').hidden = !allergic.checked;
    const earliest = earliestDay(todayIn(data.timezone), lines);
    // Only when it changes: Chrome then empties a date that is not complete.
    if (day.min !== earliest) day.min = earliest;
    showProblems(lines, false);
    const text = orderMessage(orderOf(lines), texts);
    messageArea.hidden = text === '';
    say(message, text);
    say(total, text === '' ? '' : fill(data.message.total, { price: sumText(totalOf(lines, other.value), format, prices) }));
  }

  let shown = '';
  function show() {
    const lines = readLines();
    // A list is made again only when it changes, so that the focus and the reader stay where they are.
    const state = JSON.stringify(lines.map(({ line, available }) => [line, available]));
    const found = kitOffers(basket.lines(), offers, Date.now(), decimals);
    const next = `${state}${found.map(({ slug }) => slug)}`;
    if (next !== shown) {
      shown = next;
      empty.hidden = lines.length > 0;
      fillList(list, lines.map(lineItem));
      fillList(kitList, found.map(kitItem));
      kits.hidden = found.length === 0;
    }
    showOrder(lines);
  }

  /** The message, when the buyer saw it and nothing is wrong. */
  function readyMessage() {
    const seen = message.textContent;
    // The orders of an offer can have closed since the page was shown.
    update();
    status.textContent = '';
    if (message.textContent !== seen) {
      status.textContent = words.changed;
      return null;
    }
    const [wrong] = showProblems(readLines(), true);
    wrong?.focus();
    return wrong ? null : seen;
  }

  form.addEventListener('input', () => {
    status.textContent = '';
    showOrder(readLines());
  });
  form.addEventListener('submit', (event) => event.preventDefault());

  for (const button of messageArea.querySelectorAll('[data-send]')) {
    button.addEventListener('click', () => {
      const text = readyMessage();
      if (text === null) return;
      const kind = button.dataset.send;
      const url = contactUrl(kind, data.send[kind], { title: data.title, text });
      // A letter does not leave the page. A chat opens beside it, because what the buyer wrote is not kept.
      if (kind === 'email') window.location.href = url;
      else window.open(url, '_blank', 'noopener');
    });
  }
  part('.catalog-copy').addEventListener('click', async () => {
    const text = readyMessage();
    if (text !== null) status.textContent = (await copyText(text, message)) ? words.copied : words.copyFailed;
  });
  part('.catalog-basket-clear').addEventListener('click', () => {
    other.value = '';
    change(() => []);
    heading.focus();
  });

  document.querySelector('.catalog-basket-off').hidden = true;
  root.hidden = false;
  return show;
});
