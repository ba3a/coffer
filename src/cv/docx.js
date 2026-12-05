import { Bookmark, Document, ExternalHyperlink, HeadingLevel, InternalHyperlink, Packer, Paragraph, TextRun } from 'docx';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

import { absoluteUrl } from '../feeds.js';
import { formatCvDate, formatLocation, formatPeriod } from './format.js';

/**
 * @typedef {object} DocxOptions
 * @property {string} lang
 * @property {string} baseUrl Links that start with "/" are made absolute with it.
 * @property {(key: string) => string} t UI strings.
 */

/**
 * Builds the DOCX file of a CV. It uses the built-in heading and list styles, so
 * that programs that read CVs find the structure. The photo is not included.
 *
 * @param {import('../content/cv.js').Cv} cv
 * @param {DocxOptions} options
 * @returns {Promise<Buffer>}
 */
export async function renderCvDocx(cv, { lang, baseUrl, t }) {
  const href = (/** @type {string} */ url) => (url.startsWith('/') ? absoluteUrl(baseUrl, url) : url);
  const link = (/** @type {string} */ url, /** @type {string} */ label) =>
    new ExternalHyperlink({ link: href(url), children: [new TextRun({ text: label, style: 'Hyperlink' })] });

  /**
   * @param {any} node
   * @param {{ bold?: boolean, italics?: boolean, style?: string }} format
   * @returns {any[]}
   */
  const runs = (node, format = {}) => {
    switch (node.type) {
      case 'text':
        return [new TextRun({ ...format, text: node.value.replaceAll('\n', ' ') })];
      case 'inlineCode':
        return [new TextRun({ ...format, text: node.value, font: 'Consolas' })];
      case 'break':
        return [new TextRun({ break: 1 })];
      case 'strong':
        return node.children.flatMap((/** @type {any} */ child) => runs(child, { ...format, bold: true }));
      case 'emphasis':
        return node.children.flatMap((/** @type {any} */ child) => runs(child, { ...format, italics: true }));
      case 'link':
      {
        const children = node.children.flatMap((/** @type {any} */ child) => runs(child, { ...format, style: 'Hyperlink' }));
        return [node.url.startsWith('#') ? new InternalHyperlink({ anchor: node.url.slice(1), children }) : new ExternalHyperlink({ link: href(node.url), children })];
      }
      default:
        throw new Error(`a CV text cannot hold ${node.type}`);
    }
  };

  /**
   * @param {any} node A block of a CV text.
   * @param {number | null} level Level of the list the block is in, or null.
   * @returns {Paragraph[]}
   */
  const blocks = (node, level = null) => {
    if (node.type === 'paragraph') {
      return [new Paragraph({ children: node.children.flatMap((/** @type {any} */ child) => runs(child)), ...(level === null ? {} : { bullet: { level } }) })];
    }
    const next = node.type === 'list' ? (level === null ? 0 : level + 1) : level;
    return node.children.flatMap((/** @type {any} */ child) => blocks(child, next));
  };
  const markdown = (/** @type {string | undefined} */ source) => (source ? blocks(unified().use(remarkParse).parse(source)) : []);
  const bullets = (/** @type {string[] | undefined} */ items) =>
    (items ?? []).flatMap((item) => blocks(unified().use(remarkParse).parse(item), 0));
  const line = (/** @type {string} */ value) => (value === '' ? [] : [new Paragraph(value)]);
  const heading = (/** @type {string} */ value, /** @type {any} */ level, /** @type {string | undefined} */ url = undefined) =>
    new Paragraph({ heading: level, children: url ? [link(url, value)] : [new TextRun(value)] });
  const join = (/** @type {(string | undefined)[]} */ parts, separator = ' · ') => parts.filter(Boolean).join(separator);

  const { basics } = cv;
  /** @type {any[][]} */
  const contacts = [
    ...(basics.email ? [[link(`mailto:${basics.email}`, basics.email)]] : []),
    ...(basics.phone ? [[new TextRun(basics.phone)]] : []),
    ...(basics.url ? [[link(basics.url, href(basics.url))]] : []),
    ...(basics.profiles ?? []).map((profile) => [link(profile.url, href(profile.url))]),
  ];

  /**
   * @template T
   * @param {string} key
   * @param {T[]} entries
   * @param {(entry: T) => Paragraph[]} render
   */
  const section = (key, entries, render) =>
    entries.length === 0
      ? []
      : [new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new Bookmark({ id: key, children: [new TextRun(t(`cv.${key}`))] })] }), ...entries.flatMap(render)];

  const children = [
    new Paragraph({ heading: HeadingLevel.TITLE, text: basics.name }),
    ...line(basics.label ?? ''),
    ...line(join([formatLocation(basics.location, lang), basics.availability])),
    ...contacts.map((parts) => new Paragraph({ children: parts })),
    ...markdown(basics.summary),
    ...section('experience', cv.work, (job) => [
      heading(`${job.position}, ${job.name}`, HeadingLevel.HEADING_2, job.url),
      ...line(join([formatPeriod(job, lang, t('cv.present')), job.location])),
      ...markdown(job.description),
      ...markdown(job.summary),
      ...bullets(job.highlights),
      ...line((job.keywords ?? []).join(', ')),
    ]),
    ...section('projects', cv.projects, (project) => [
      heading(project.name ?? '', HeadingLevel.HEADING_2, project.url),
      ...line(join([project.roles?.join(', '), project.type, formatPeriod(project, lang, t('cv.present'))])),
      ...markdown(project.description),
      ...bullets(project.highlights),
      ...line((project.keywords ?? []).join(', ')),
    ]),
    ...section('education', cv.education, (school) => [
      heading(school.institution ?? '', HeadingLevel.HEADING_2, school.url),
      ...line(join([join([school.studyType, school.area], ', '), formatPeriod(school, lang, t('cv.present'))])),
    ]),
    ...section('skills', cv.skills, (skill) => [
      new Paragraph({ children: [new TextRun({ text: skill.keywords ? `${skill.name}: ` : skill.name, bold: true }), new TextRun((skill.keywords ?? []).join(', '))] }),
    ]),
    ...section('languages', cv.languages, (entry) => line(join([entry.language, entry.fluency], ': '))),
    ...section('certificates', cv.certificates, (entry) => [
      new Paragraph({
        children: [
          entry.url ? link(entry.url, entry.name ?? '') : new TextRun(entry.name ?? ''),
          new TextRun([entry.issuer, entry.date ? formatCvDate(entry.date, lang) : ''].filter(Boolean).map((part) => ` · ${part}`).join('')),
        ],
      }),
    ]),
  ];

  const document = new Document({
    title: `${basics.name} – CV`,
    creator: basics.name,
    styles: { default: { document: { run: { font: 'Calibri', size: 21 } } } },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1000, right: 1000, bottom: 1000, left: 1000 } } }, children }],
  });
  return Packer.toBuffer(document);
}
