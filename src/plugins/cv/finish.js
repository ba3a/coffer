/**
 * The phase `finish` of the CV (specs/plugins.md, section 14.3): the PDF is a
 * print of the finished page, so it is made when every page is written.
 */

import { printPdf } from './pdf.js';
import { stateOf } from './state.js';

/** @param {any} ctx */
export async function finish(ctx) {
  const state = stateOf(ctx);
  const pdf = state?.downloads.find((download) => download.format === 'pdf');
  if (state === undefined || pdf === undefined) return;
  const bytes = await printPdf({
    outDir: ctx.paths.outDir,
    baseUrl: ctx.site.baseUrl,
    pageUrl: `${state.basePath ?? ''}${state.url}`,
    env: ctx.mode.env,
  });
  ctx.output.file(pdf.url, bytes);
}
