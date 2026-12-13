import remarkParse from 'remark-parse';
import { unified } from 'unified';

import { absoluteUrl } from '../feeds.js';

/** @param {any} node @returns {string} */
const plain = (node) =>
  node.value ?? (node.children ?? []).map(plain).join(node.type === 'root' || node.type === 'list' ? ' ' : '');

/**
 * The schema.org `Person` of a CV, as the text of a JSON-LD script element.
 *
 * @param {import('../content/cv.js').Cv} cv
 * @param {{ baseUrl: string, image: string | null, page?: string }} options `image` is the absolute address of the published photo;
 *   `page` is the site-relative address of the page about the person (default `/`).
 * @returns {string}
 */
export function personJsonLd(cv, { baseUrl, image, page = '/' }) {
  const { basics } = cv;
  const location = basics.location;
  const unique = (/** @type {(string | undefined)[]} */ values) => [...new Set(values.filter(Boolean))];
  const organization = (/** @type {string} */ type, /** @type {string | undefined} */ name) => ({ '@type': type, name });
  const person = {
    '@context': 'https://schema.org',
    '@type': 'Person',
    name: basics.name,
    jobTitle: basics.label,
    description: basics.summary ? plain(unified().use(remarkParse).parse(basics.summary)).replace(/\s+/g, ' ').trim() : undefined,
    url: absoluteUrl(baseUrl, page),
    image: image ?? undefined,
    email: basics.email ? `mailto:${basics.email}` : undefined,
    telephone: basics.phone,
    address: location
      ? { '@type': 'PostalAddress', addressLocality: location.city, addressRegion: location.region, addressCountry: location.countryCode }
      : undefined,
    sameAs: basics.profiles?.map((profile) => profile.url),
    worksFor: cv.work.filter((job) => !job.endDate).map((job) => organization('Organization', job.name)),
    alumniOf: cv.education.map((school) => organization('EducationalOrganization', school.institution)),
    knowsAbout: unique(cv.skills.flatMap((skill) => skill.keywords ?? [])),
    knowsLanguage: unique(cv.languages.map((entry) => entry.language)),
  };
  const filled = Object.fromEntries(Object.entries(person).filter(([, value]) => value !== undefined && !(Array.isArray(value) && value.length === 0)));
  // "<" is escaped so that no text can close the script element.
  return JSON.stringify(filled).replaceAll('<', '\\u003c');
}
