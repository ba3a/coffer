import { PostError, parsePostSource } from '../plugins/blogs/posts.js';
import { resolveTypography } from '../typography/settings.js';
import { typesetTitle } from '../typography/title.js';
import { readFrontMatter } from './front-matter.js';

/**
 * The title of a post as the page shows it, for the line under the title field
 * of the editor. It is the engine's own `typesetTitle` with the settings the
 * build uses for the post: post over blog over site. The text of the file is
 * never changed.
 */

/**
 * @typedef {object} TitleSite
 * @property {string} [lang]
 * @property {import('../typography/settings.js').TypographyInput} [typography]
 * @property {{ id: string, lang?: string, typography?: import('../typography/settings.js').TypographyInput }[]} [blogs]
 */

/**
 * @param {TitleSite} site
 * @param {string} blogId
 * @param {{ file: string, slug: string, kind: 'folder' | 'file', dir: string }} source
 * @param {string} text The post text.
 * @param {string} [timezone]
 * @returns {string} The typeset title; empty when the text has no title.
 */
export function typesetTitleOf(site, blogId, source, text, timezone) {
  const blog = (site.blogs ?? []).find((candidate) => candidate.id === blogId);
  /** @type {{ title: string, lang?: string, typography?: import('../typography/settings.js').TypographyInput }} */
  let post;
  try {
    const parsed = parsePostSource({ ...source, text }, { timezone });
    post = { title: parsed.title, lang: parsed.lang ?? undefined, typography: parsed.typography ?? undefined };
  } catch (error) {
    if (!(error instanceof PostError)) throw error;
    // The text has other errors (a bad date, say): the title still shows, with the settings of site and blog.
    post = { title: readFrontMatter(text).form.title.trim() };
  }
  if (post.title === '') return '';
  const settings = resolveTypography(
    { lang: site.lang ?? 'en', typography: site.typography },
    { lang: blog?.lang, typography: blog?.typography },
    { lang: post.lang, typography: post.typography },
  );
  return typesetTitle(post.title, settings);
}
