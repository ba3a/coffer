/**
 * The phase `prepare` of the home page (specs/plugins.md, section 14.4): reads
 * `home.md` and renders its text, so that the link check covers it.
 */

import { loadHome } from './home.js';

/**
 * What `prepare` makes for `pages`.
 *
 * @typedef {object} HomeBuild
 * @property {import('./home.js').Home | null} home Null when the site has no `home.md`.
 * @property {{ html: string, viewerImages: unknown[] } | null} rendered The text as rendered for the page.
 */

/** @type {WeakMap<object, HomeBuild>} By the context of the instance. */
const prepared = new WeakMap();

/** What `prepare` of an instance made, for its `pages`. @param {object} ctx */
export const preparedBy = (ctx) => /** @type {HomeBuild} */ (prepared.get(ctx));

/** @param {any} ctx */
export async function prepare(ctx) {
  // An invalid file fails the build also when a blog has the address and the file is not used.
  const home = loadHome(ctx.paths.contentDir);
  /** @type {HomeBuild} */
  const built = { home, rendered: null };
  prepared.set(ctx, built);
  if (home === null || !ctx.urls.holds('/')) return;

  // The home page has no front matter for the metadata policy: the settings of the site apply to its images.
  const page = ctx.images.pageImagesOf(home.file, null);
  const media = ctx.media.forText('home-page', { lookup: ctx.media.contentLookup(home.file), pageUrl: '/', page });
  built.rendered = await ctx.media.renderText('home-page', home.body, media, {
    file: home.file,
    startLine: home.bodyLine,
    typography: ctx.site.resolvedTypography,
  });
}
