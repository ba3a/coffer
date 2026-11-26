/**
 * Slugs for file and post names. No Node modules: the editor page imports this file too.
 */

/** Latin spelling of the Russian and Ukrainian letters, for URL-friendly slugs. */
const CYRILLIC = new Map(
  Object.entries({
    а: 'a',
    б: 'b',
    в: 'v',
    г: 'g',
    ґ: 'g',
    д: 'd',
    е: 'e',
    ё: 'e',
    є: 'ye',
    ж: 'zh',
    з: 'z',
    и: 'i',
    і: 'i',
    ї: 'yi',
    й: 'y',
    к: 'k',
    л: 'l',
    м: 'm',
    н: 'n',
    о: 'o',
    п: 'p',
    р: 'r',
    с: 's',
    т: 't',
    у: 'u',
    ф: 'f',
    х: 'kh',
    ц: 'ts',
    ч: 'ch',
    ш: 'sh',
    щ: 'shch',
    ъ: '',
    ы: 'y',
    ь: '',
    э: 'e',
    ю: 'yu',
    я: 'ya',
  }),
);

/**
 * Makes a slug from a title: lowercase Latin letters and digits separated by
 * single hyphens. Cyrillic letters are transliterated, accented Latin letters
 * lose their accents, everything else separates words.
 *
 * @param {string} title
 * @returns {string} The slug; empty when the title has no usable letters.
 */
export function slugify(title) {
  let latin = '';
  for (const char of title.toLowerCase().normalize('NFC')) {
    latin += CYRILLIC.get(char) ?? char;
  }
  return latin
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
