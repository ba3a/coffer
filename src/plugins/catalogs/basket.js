/** What the build gives the scripts of the basket (specs/catalogs.md, section 9.3). */

/** @param {(key: string) => string} t @returns {import('./assets/message.js').MessageWords} */
export const messageWords = (t) => ({
  greeting: t('catalogs.message_greeting'),
  optional: t('catalogs.message_optional'),
  total: t('catalogs.message_total'),
  day: t('catalogs.message_day'),
  delivery: t('catalogs.message_delivery'),
  allergens: t('catalogs.message_allergens'),
  comment: t('catalogs.message_comment'),
});

/**
 * How a language writes a date in each month, with `{day}` and `{year}`. The words around a month can depend on it.
 *
 * @param {string} lang
 * @returns {string[]} From January.
 */
export function dayMonths(lang) {
  // A date field of a browser has the Gregorian calendar.
  const formatter = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', year: 'numeric', calendar: 'gregory', timeZone: 'UTC' });
  return Array.from({ length: 12 }, (_, month) =>
    formatter
      .formatToParts(Date.UTC(2026, month, 1))
      .map(({ type, value }) => (type === 'day' || type === 'year' ? `{${type}}` : value))
      .join(''),
  );
}
