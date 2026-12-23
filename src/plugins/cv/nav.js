/**
 * What the CV adds to the navigation and to the head of its page
 * (specs/plugins.md, section 9.2).
 */

import { stateOf } from './state.js';

/**
 * The entry of the CV page.
 *
 * @param {unknown} _data
 * @param {any} ctx
 */
export function navEntries(_data, ctx) {
  return [{ rank: 40, key: 'nav.cv', url: `/${ctx.site.urls.cv}/` }];
}

/**
 * The JSON-LD of the `Person` in the head of the CV page and of no other page.
 * `data.url` is the canonical address of the page that `base.njk` renders.
 *
 * @param {{ url?: unknown } | undefined} data
 * @param {any} ctx
 */
export function headJsonLd(data, ctx) {
  const state = stateOf(ctx);
  if (state?.profile === undefined || data?.url !== state.canonical) return '';
  // The text cannot close the element: personJsonLd escapes "<".
  return `<script type="application/ld+json">${state.profile.jsonLd}</script>\n`;
}
