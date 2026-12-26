/**
 * The values of a list field, chosen one at a time. The logic only, so that
 * node tests can use it; the browser code is in `token-picker-dom.js`. The
 * text of the field stays what the server takes: the values with commas.
 */

/** @typedef {{ value: string, label?: string }} Offer A value that the list can have. */

/**
 * @param {string} text
 * @returns {string[]}
 */
export function splitTokens(text) {
  return text
    .split(',')
    .map((token) => token.trim())
    .filter((token) => token !== '');
}

/** @param {readonly string[]} tokens */
export const joinTokens = (tokens) => tokens.join(', ');

/** @param {string} text */
const folded = (text) => text.trim().toLowerCase();

/**
 * Adds what was typed or chosen. A value that is offered or chosen already is
 * taken as it is written there, so `Joinery` does not become a second `joinery`.
 *
 * @param {readonly string[]} chosen
 * @param {string} typed One value, or several with commas.
 * @param {readonly Offer[]} offers
 * @param {boolean} [fixed] Whether only the offered values can be in the list.
 * @param {boolean} [repeat] Whether a value can be in the list more than once.
 * @returns {{ tokens: string[], refused: string[] }} `refused` has the values that a fixed list does not know.
 */
export function addTokens(chosen, typed, offers, fixed = false, repeat = false) {
  const tokens = [...chosen];
  /** @type {string[]} */
  const refused = [];
  for (const token of splitTokens(typed)) {
    const known = offers.find(({ value }) => value === token) ?? offers.find(({ value }) => folded(value) === folded(token));
    if (known === undefined && fixed) refused.push(token);
    else {
      const earlier = tokens.find((one) => folded(one) === folded(token));
      if (earlier === undefined || repeat) tokens.push(known?.value ?? earlier ?? token);
    }
  }
  return { tokens, refused };
}

/**
 * The offers for what is typed, best first: those that start with it, then
 * those where a part of a path or a word does, then the others that have it.
 * Values that are chosen already are left out, unless the list can repeat them.
 *
 * @param {readonly Offer[]} offers
 * @param {readonly string[]} chosen
 * @param {string} query
 * @param {boolean} [repeat]
 * @returns {Offer[]}
 */
export function matchingOffers(offers, chosen, query, repeat = false) {
  const taken = new Set(repeat ? [] : chosen.map(folded));
  const words = folded(query).split(/\s+/).filter(Boolean);
  /** @param {Offer} offer */
  const rank = ({ value, label = '' }) => {
    const name = folded(value);
    const text = `${name} ${folded(label)}`;
    if (!words.every((word) => text.includes(word))) return -1;
    const whole = words.join(' ');
    if (name.startsWith(whole)) return 0;
    return text.split(/[\s/_-]+/).some((part) => part.startsWith(words[0])) ? 1 : 2;
  };
  return offers
    .filter(({ value }) => !taken.has(folded(value)))
    .map((offer) => ({ offer, place: words.length === 0 ? 0 : rank(offer) }))
    .filter(({ place }) => place >= 0)
    .sort((a, b) => a.place - b.place)
    .map(({ offer }) => offer);
}

/**
 * Whether what is typed can be added as a value of its own.
 *
 * @param {string} typed
 * @param {readonly Offer[]} offers
 * @param {readonly string[]} chosen
 * @param {boolean} [repeat]
 */
export function isNew(typed, offers, chosen, repeat = false) {
  const name = folded(typed);
  return name !== '' && !offers.some(({ value }) => folded(value) === name) && (repeat || !chosen.some((token) => folded(token) === name));
}
