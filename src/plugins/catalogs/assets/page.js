/* What the scripts of every page of a catalog with a basket share: the data of
   the page, the basket, and the link with the number of lines. */

import { openBasket } from './basket-state.js';
import { amountText, fill } from './order.js';

/**
 * Shows the basket now and after each change, also one in another tab.
 *
 * @param {(page: { data: any, basket: ReturnType<typeof openBasket>, update: () => void }) => () => void} start Gives
 *   what shows the rest of the page. `update` shows all of it again.
 */
export function openPage(start) {
  const data = JSON.parse(document.querySelector('.catalog-data').textContent);
  const basket = openBasket(() => window.localStorage, data.key);

  const update = () => {
    for (const place of document.querySelectorAll('.catalog-basket-link')) {
      place.querySelector('a').textContent = fill(data.words.link, { n: amountText(basket.lines().length, data.format) });
      place.hidden = false;
    }
    for (const notice of document.querySelectorAll('.catalog-basket-blocked')) notice.hidden = !basket.isBlocked();
    show();
  };
  const reload = () => {
    basket.reload();
    update();
  };
  const show = start({ data, basket, update });

  // An event without a key is that of an emptied storage.
  window.addEventListener('storage', ({ key }) => {
    if (key === null || key === data.key) reload();
  });
  // The page can come back after a day, when the orders of an offer have closed.
  window.addEventListener('pageshow', reload);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) reload();
  });
  update();
}
