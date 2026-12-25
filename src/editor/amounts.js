/**
 * The text of an `amounts` value in a form: one `name: number` per line. The
 * last colon of a line divides them, so a name may have colons. A name without
 * a number has nothing after its colon.
 */

/** A name with its number; null without one, and a text that is no number as typed. @typedef {[name: string, amount: unknown]} Amount */

/** @param {readonly Amount[]} amounts */
export const amountsText = (amounts) => amounts.map(([name, amount]) => (amount === null ? `${name}:` : `${name}: ${amount}`)).join('\n');

/**
 * Reads the lines of the text. No text is lost: what is not a number stays as
 * the amount, for the check of the field to report.
 *
 * @param {string} text
 * @returns {Amount[]}
 */
export function readAmounts(text) {
  return text
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => {
      const colon = line.lastIndexOf(':');
      if (colon === -1) return [line, null];
      const written = line.slice(colon + 1).trim();
      const number = Number(written);
      return [line.slice(0, colon).trim(), written === '' ? null : Number.isFinite(number) ? number : written];
    });
}

/** Whether the text of the amounts reads back as the same amounts. @param {readonly Amount[]} amounts */
export function fitsAmountsText(amounts) {
  const read = readAmounts(amountsText(amounts));
  return read.length === amounts.length && amounts.every(([name, amount], index) => read[index][0] === name && read[index][1] === amount);
}

/** The names that are there more than once. @param {readonly Amount[]} amounts @returns {string[]} */
export function repeatedNames(amounts) {
  const names = amounts.map(([name]) => name);
  return [...new Set(names.filter((name, index) => names.indexOf(name) !== index))];
}

/** @param {string} name */
export const repeatedNameMessage = (name) => `the name "${name}" is there more than once`;
