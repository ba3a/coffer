/* The controls that add an offer to the basket, and the link to the basket.

   The build writes the controls hidden, for the offers that were open then. This
   script shows them, and hides them again when the orders have closed since. */

import { addLine, fill, orderState, readLine, sumOf, sumText } from './order.js';
import { openPage } from './page.js';

openPage(({ data, basket, update }) => {
  const { offers, format, prices, words } = data;
  const forms = [...document.querySelectorAll('.catalog-add')];

  const isOpen = (slug) => {
    const offer = offers.find((each) => each.slug === slug);
    return offer !== undefined && orderState(offer.availability, Date.now()) === 'open';
  };
  // The checkboxes of the kits are outside the form, and belong to it.
  const boxesOf = (form, name) => [...form.elements].filter((element) => element.name === name);
  const chosen = (form, name) => boxesOf(form, name).filter((box) => box.checked);

  /** What the control adds: the item, and the other components that are ticked. */
  function linesOf(form) {
    const { amount, size, count } = form.elements;
    const line = { slug: form.dataset.offer, extras: chosen(form, 'extra').map((box) => box.value), optional: chosen(form, 'optional').map((box) => box.value), count: Number(count.value) };
    if (amount) line.amount = amount.value === '' ? NaN : Number(amount.value);
    if (size) line.size = size.value;
    // Two kits can have the same component: it is added once, with the larger count.
    const others = new Map();
    for (const { value, dataset } of chosen(form, 'other')) others.set(value, Math.max(others.get(value) ?? 0, Number(dataset.count)));
    return [line, ...[...others].map(([slug, pieces]) => ({ slug, extras: [], optional: [], count: pieces }))];
  }

  function showForm(form) {
    const open = isOpen(form.dataset.offer);
    form.hidden = !open;
    form.nextElementSibling.hidden = open;
    for (const box of [...boxesOf(form, 'optional'), ...boxesOf(form, 'other')]) {
      const offered = open && isOpen(box.value);
      box.closest('label').hidden = !offered;
      if (!offered) box.checked = false;
    }
    const reads = linesOf(form).map((line) => readLine(line, offers, Date.now(), format.decimals));
    const complete = reads.every((read) => read.available);
    form.querySelector('button').textContent = complete ? fill(words.addPrice, { price: sumText(sumOf(reads.map((read) => read.sum)), format, prices) }) : words.add;
    return complete;
  }

  for (const form of forms) {
    const status = form.querySelector('.catalog-status');
    for (const place of [form, ...boxesOf(form, 'other')]) {
      place.addEventListener('input', () => {
        status.textContent = '';
        showForm(form);
      });
    }
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      // The orders can have closed since the page was shown.
      if (!showForm(form)) return;
      basket.change((lines) => linesOf(form).reduce(addLine, lines));
      update();
      status.textContent = words.added;
    });
  }

  return () => forms.forEach(showForm);
});
