import { resolveTypography } from '../typography/settings.js';
import { typesetTitle } from '../typography/title.js';
import { readFrontMatter } from './front-matter.js';

/**
 * The title of a document as the page shows it, for the line under the title
 * field of the editor. It is the engine's own `typesetTitle` with the settings
 * the build uses: the document over its instance over the site. The text of the
 * file is never changed.
 */

/** @typedef {{ lang?: string, typography?: import('../typography/settings.js').TypographyInput }} TitleLevel */

/**
 * What a document says about its title, from `titleSettings` of its kind.
 *
 * @typedef {TitleLevel & { title?: string }} OwnTitle
 */

/**
 * @param {TitleLevel} site
 * @param {TitleLevel | undefined} instance The options of the instance.
 * @param {string} text The text of the document.
 * @param {OwnTitle | null | undefined} own Without a `title`, that of the front matter is taken.
 * @returns {string} The typeset title; empty when the text has no title.
 */
export function typesetTitleOf(site, instance, text, own) {
  // A text with other errors (a bad date, say) still shows its title, with the settings of site and instance.
  const title = own?.title ?? String(readFrontMatter(text, [{ key: 'title', type: 'string', first: true }]).form.title).trim();
  if (title === '') return '';
  const settings = resolveTypography(
    { lang: site.lang ?? 'en', typography: site.typography },
    { lang: instance?.lang, typography: instance?.typography },
    { lang: own?.lang, typography: own?.typography },
  );
  return typesetTitle(title, settings);
}
