/**
 * The phase `pages` of the CV (specs/plugins.md, section 14.3): the page, the
 * DOCX file and the manifest key `cv`.
 */

import { renderCvDocx } from './docx.js';
import { stateOf } from './state.js';

/** @param {any} ctx */
export async function pages(ctx) {
  const state = stateOf(ctx);
  if (state === undefined) return;
  const { cv, url, shown, downloads } = state;
  const { view, jsonLd } = await /** @type {NonNullable<typeof state.make>} */ (state.make)(/** @type {NonNullable<typeof state.render>} */ (state.render));
  // `finish` prints the page, and its slot `head` gives the JSON-LD to the page that is written now.
  state.profile = { view, jsonLd };
  state.basePath = ctx.templates.basePath;

  const title = ctx.t('cv.title');
  ctx.output.page({
    url,
    type: 'cv',
    template: 'cv.njk',
    // What the page loads is nothing: a CV text has no script, style or viewer.
    assets: false,
    meta: {
      title,
      description: [cv.basics.name, cv.basics.label].filter(Boolean).join(', '),
      image: ctx.output.card(url, { title: cv.basics.name }),
    },
    data: { cv: view, page: { title, heading: title, description: '', content: '' } },
  });
  const docx = downloads.find((download) => download.format === 'docx');
  if (docx) {
    ctx.output.file(docx.url, await renderCvDocx(cv, { lang: ctx.site.lang, baseUrl: ctx.site.baseUrl, t: ctx.t }));
  }
  ctx.manifest.set('cv', { url, file: `${url.slice(1)}index.html`, source: shown, downloads });
}
