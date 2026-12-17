/**
 * The phase `prepare` of the CV (specs/plugins.md, section 14.3): renders every text of `cv.yaml` so that the link check covers it,
 * and publishes the service `person`.
 */

import { dirname, relative, sep } from 'node:path';

import { PluginError } from '../api.js';
import { CV_SECTIONS } from './cv.js';
import { formatCvDate, formatLocation, formatPeriod } from './format.js';
import { personJsonLd } from './person.js';
import { stateOf } from './state.js';

/** @typedef {import('./cv.js').CvEntry} CvEntry */

/** @param {any} ctx */
export async function prepare(ctx) {
  const state = stateOf(ctx);
  if (state === undefined) return;
  const { cv, url, shown, downloads } = state;

  const page = ctx.images.pageImagesOf(cv.file, null);
  const media = ctx.media.forText('cv-page', { lookup: ctx.media.contentLookup(cv.file), pageUrl: url, page });
  const options = (/** @type {string} */ field) => ({ file: cv.file, field, anchors: CV_SECTIONS });
  // The first pass renders a field, reports its findings and hands it to the link check.
  const renderField = async (/** @type {string} */ source, /** @type {string} */ field) => {
    const rendered = await ctx.media.renderText('cv-page', source, media, { ...options(field), finish: false });
    // The loader of cv.yaml refuses a video in a field; a video here would be a bug of the loader.
    if (rendered.videos.length > 0) ctx.report.error(shown, `${field}: a video is not allowed in a CV text`);
    return rendered.html;
  };
  // The second pass takes the rendering of the first, with the links as the link check resolved them.
  const finishField = async (/** @type {string} */ source, /** @type {string} */ field) =>
    (await ctx.media.renderText('cv-page', source, media, { ...options(field), linkCheck: false })).html;

  state.make = async (render) => {
    const { lang, baseUrl } = ctx.site;
    const optional = async (/** @type {string | undefined} */ source, /** @type {string} */ field) => (source ? render(source, field) : '');
    // A highlight is one line of a list, so its paragraph is taken off.
    const inline = async (/** @type {string} */ source, /** @type {string} */ field) => (await render(source, field)).trim().replace(/^<p>((?:(?!<\/?p>)[\s\S])*)<\/p>$/, '$1');
    const entries = (/** @type {string} */ key, /** @type {CvEntry[]} */ list) =>
      Promise.all(
        list.map(async (entry, index) => ({
          ...entry,
          period: formatPeriod(entry, lang, ctx.t('cv.present')),
          dateText: entry.date ? formatCvDate(entry.date, lang) : '',
          rolesText: [entry.roles?.join(', '), entry.type].filter(Boolean).join(' · '),
          summaryHtml: await optional(entry.summary, `${key}[${index}].summary`),
          descriptionHtml: await optional(entry.description, `${key}[${index}].description`),
          highlightsHtml: await Promise.all((entry.highlights ?? []).map((item, at) => inline(item, `${key}[${index}].highlights[${at}]`))),
        })),
      );

    // The photo goes through the image pipeline, like a picture of a text.
    const photo = cv.imageFile
      ? await render(`![${cv.basics.name.replace(/[\[\]\\]/g, '\\$&')}](<${relative(dirname(cv.file), cv.imageFile).split(sep).join('/')}>)`, 'basics.image')
      : '';
    const photoSource = /<img\b[^>]*?\ssrc="([^"]+)"/.exec(photo)?.[1] ?? null;
    const view = {
      url,
      name: cv.basics.name,
      label: cv.basics.label ?? '',
      photo: photo.trim().replace(/^<p>|<\/p>$/g, ''),
      email: cv.basics.email ?? '',
      phone: cv.basics.phone ?? '',
      website: cv.basics.url ?? '',
      profiles: cv.basics.profiles ?? [],
      location: formatLocation(cv.basics.location, lang),
      availability: cv.basics.availability ?? '',
      summaryHtml: await optional(cv.basics.summary, 'basics.summary'),
      work: await entries('work', cv.work),
      projects: await entries('projects', cv.projects),
      education: await entries('education', cv.education),
      skills: cv.skills,
      languages: cv.languages,
      certificates: await entries('certificates', cv.certificates),
      downloads,
    };
    const jsonLd = personJsonLd(cv, {
      baseUrl,
      // The address of the person: the front page, or the CV where the site has none.
      page: ctx.urls.isClaimed('/') ? '/' : url,
      image: photoSource ? new URL(photoSource, baseUrl).href : null,
    });
    return { view, jsonLd };
  };
  await state.make(renderField);
  state.render = finishField;

  /** The page of the person is made in "pages", once the link check has resolved its links. */
  const profile = () => state.profile ?? fail();
  const fail = () => {
    throw new PluginError('plugin "cv": the service "person" has its view and its JSON-LD once "pages" has made the CV page');
  };
  ctx.services.provide('person', {
    url,
    get view() {
      return profile().view;
    },
    get jsonLd() {
      return profile().jsonLd;
    },
  });
}
