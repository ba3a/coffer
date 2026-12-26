/**
 * The lines of a basket in the storage of the browser (specs/catalogs.md, section 9.3).
 *
 * It keeps slugs, choices and counts only: no prices, and nothing that the buyer writes. The module has no DOM.
 */

/** @typedef {import('./order.js').StoredLine} StoredLine */

/** @param {unknown} value @returns {value is string[]} */
const isTexts = (value) => Array.isArray(value) && value.every((each) => typeof each === 'string');

/**
 * One line, with the keys of a line only.
 *
 * @param {any} value
 * @returns {StoredLine[]} None for a value that is no line. A line with a wrong count or amount is one: it is not
 *   available, and the buyer can remove it.
 */
function readStoredLine(value) {
  const { slug, amount, size, extras, optional, count } = value ?? {};
  if (typeof slug !== 'string' || typeof count !== 'number' || !isTexts(extras) || !isTexts(optional)) return [];
  if (!['undefined', 'number'].includes(typeof amount) || !['undefined', 'string'].includes(typeof size)) return [];
  return [{ slug, ...(amount !== undefined && { amount }), ...(size !== undefined && { size }), extras: [...extras], optional: [...optional], count }];
}

/** The lines in a stored text. Data of another shape gives none. @param {string | null} text @returns {StoredLine[]} */
export function readStored(text) {
  try {
    const value = JSON.parse(text ?? '[]');
    return Array.isArray(value) ? value.flatMap(readStoredLine) : [];
  } catch {
    return [];
  }
}

/** A part of the `Storage` of a browser. @typedef {{ getItem: (key: string) => string | null, setItem: (key: string, value: string) => void }} KeptTexts */

/**
 * The basket of a catalog. When the storage is blocked or full, the basket lasts until the page is left.
 *
 * @param {() => KeptTexts} storageOf It throws when the browser blocks the storage.
 * @param {string} key
 */
export function openBasket(storageOf, key) {
  /** @type {StoredLine[]} */
  let lines = [];
  let blocked = false;

  /** Reads the lines again: another tab can have changed them. */
  const reload = () => {
    if (blocked) return;
    try {
      lines = readStored(storageOf().getItem(key));
    } catch {
      blocked = true;
    }
  };
  reload();

  return {
    reload,
    lines: () => lines,
    /** Whether the lines are lost when the page is left. */
    isBlocked: () => blocked,
    /** @param {(lines: readonly StoredLine[]) => StoredLine[]} next Gets the newest lines, and does not change them. */
    change: (next) => {
      reload();
      lines = next(lines).flatMap(readStoredLine);
      if (blocked) return;
      try {
        storageOf().setItem(key, JSON.stringify(lines));
      } catch {
        blocked = true;
      }
    },
  };
}
