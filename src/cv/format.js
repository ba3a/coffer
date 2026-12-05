/**
 * Texts of a CV that the page and the DOCX file share.
 */

/**
 * @param {string} value `YYYY`, `YYYY-MM` or `YYYY-MM-DD`.
 * @param {string} lang
 * @returns {string} The year, or the month and the year.
 */
export function formatCvDate(value, lang) {
  const [year, month] = value.split('-');
  if (month === undefined) return year;
  return new Intl.DateTimeFormat(lang, { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(Number(year), Number(month) - 1, 1));
}

/**
 * The period of an entry. An entry with a start and no end is still running.
 *
 * @param {{ startDate?: string, endDate?: string }} entry
 * @param {string} lang
 * @param {string} present
 * @returns {string} Empty when the entry has no dates.
 */
export function formatPeriod(entry, lang, present) {
  const { startDate, endDate } = entry;
  if (!startDate) return endDate ? formatCvDate(endDate, lang) : '';
  return `${formatCvDate(startDate, lang)} – ${endDate ? formatCvDate(endDate, lang) : present}`;
}

/**
 * @param {{ city?: string, region?: string, countryCode?: string } | undefined} location
 * @param {string} lang
 * @returns {string}
 */
export function formatLocation(location, lang) {
  if (!location) return '';
  let country = location.countryCode ?? '';
  if (/^[A-Za-z]{2}$/.test(country)) country = new Intl.DisplayNames([lang], { type: 'region' }).of(country.toUpperCase()) ?? country;
  // A region such as "Bavaria, Germany (UTC+1)" already names the country.
  if (country !== '' && location.region?.includes(country)) country = '';
  return [location.city, location.region, country].filter(Boolean).join(', ');
}

/**
 * Name of the downloaded files, without the extension.
 *
 * @param {string} name
 * @returns {string}
 */
export function cvFileStem(name) {
  const slug = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug === '' ? 'cv' : `${slug}-cv`;
}
