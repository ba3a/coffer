/**
 * The fields of an item on its page: the rendered texts, and what the templates see.
 *
 * `src/plugins/api.js` exports this, so only modules that are safe in an import
 * cycle may be imported here.
 */

import { shiftViewerIndexes } from '../viewer.js';
import { parseDateValue } from './dates.js';
import { isBlankValue } from './fields.js';

/** @typedef {import('./fields.js').FieldSpec} FieldSpec */
/** A rendered text, with its form for feeds. @typedef {import('../markdown/render.js').RenderResult & { feedHtml: string }} RenderedText */

/**
 * The texts of one item.
 *
 * @typedef {object} ItemTexts
 * @property {Map<string, RenderedText>} fields The rendered `markdown` and `image` fields, by key.
 * @property {RenderedText | null} body
 * @property {RenderedText[]} shown The texts in the order of the page.
 */

/** A path of a file as the destination of a Markdown image. @param {string} path */
const destination = (path) => path.split(/[\\/]/).map(encodeURIComponent).join('/');

/**
 * Renders the `markdown` and `image` fields and the body of an item. A picture of a field is a Markdown image, so it is
 * published like a picture of the body.
 *
 * @param {import('./items.js').FolderItem} item
 * @param {readonly FieldSpec[]} fields
 * @param {object} options
 * @param {(source: string, options: Record<string, unknown>) => Promise<RenderedText>} options.render Calls
 *   `ctx.media.renderText` with the surface and the media of the plugin.
 * @param {(key: string | null) => string} options.idPrefix What the ids of a field, or of the body (null), start with:
 *   the ids of two texts of one page must differ.
 * @param {boolean} [options.bodyFirst] Whether the page shows the body before the fields.
 * @returns {Promise<ItemTexts>}
 */
export async function renderItemTexts(item, fields, { render, idPrefix, bodyFirst = false }) {
  /** @type {ItemTexts} */
  const texts = { fields: new Map(), body: null, shown: [] };
  const renderBody = async () => {
    if (item.body.trim() === '') return;
    const prefix = idPrefix(null);
    texts.body = await render(item.body, { file: item.file, startLine: item.bodyLine, ...(prefix !== '' && { idPrefix: prefix }) });
    texts.shown.push(texts.body);
  };
  if (bodyFirst) await renderBody();
  for (const { key, type } of fields) {
    const value = /** @type {string | undefined} */ (item.values[key]);
    if ((type !== 'markdown' && type !== 'image') || value === undefined || value.trim() === '') continue;
    const alt = item.title.replace(/\s+/g, ' ').replace(/[[\]\\]/g, '\\$&');
    const source = type === 'markdown' ? value : `![${alt}](<${destination(value)}>)`;
    const rendered = await render(source, { file: item.file, field: key, idPrefix: idPrefix(key) });
    texts.fields.set(key, rendered);
    texts.shown.push(rendered);
  }
  if (!bodyFirst) await renderBody();
  return texts;
}

/**
 * The HTML of the texts of the items of one page. Each text numbers its images for the viewer from the first, and the
 * page has one viewer.
 *
 * @param {readonly ItemTexts[]} items In the order of the page.
 * @returns {{ fields: Map<string, string>, body: string }[]} For each item.
 */
export function itemTextsOnPage(items) {
  let offset = 0;
  return items.map((texts) => {
    /** @type {Map<RenderedText, string>} */
    const html = new Map();
    for (const rendered of texts.shown) {
      html.set(rendered, shiftViewerIndexes(rendered.html, offset));
      offset += rendered.viewerImages.length;
    }
    return {
      fields: new Map([...texts.fields].map(([key, rendered]) => [key, html.get(rendered) ?? ''])),
      body: texts.body === null ? '' : (html.get(texts.body) ?? ''),
    };
  });
}

/** A word such as a key of a field with its first letter in capitals. @param {string} key */
const capitalized = (key) => `${key.charAt(0).toUpperCase()}${key.slice(1)}`;

/**
 * @typedef {object} FieldView
 * @property {string} key
 * @property {string} type
 * @property {string} label
 * @property {any} [value] A `Date` for a date or date-time, lines of paragraphs for `text`, `{ url, name }` for a file, a list of
 *   `{ name, number }` for `amounts`, with null for no number.
 * @property {string} [html] The rendered text of a `markdown` or `image` field.
 * @property {FieldView[]} [items] The items of a list.
 */

/**
 * The fields of one item in field order, without the title and without those that have no value.
 *
 * @param {object} options
 * @param {readonly FieldSpec[]} options.fields
 * @param {Record<string, unknown>} options.values
 * @param {Map<string, string>} options.html The HTML of the `markdown` and `image` fields.
 * @param {(field: string, value: string) => Promise<{ url: string, name: string }>} options.publish
 * @param {(key: string) => string} options.t
 * @param {string} options.timezone
 * @returns {Promise<FieldView[]>}
 */
export async function fieldViews({ fields, values, html, publish, t, timezone }) {
  /**
   * @param {string} key
   * @param {string} type
   * @param {any} value
   * @returns {Promise<Omit<FieldView, 'key' | 'label'>>}
   */
  const viewOf = async (key, type, value) => {
    if (type === 'date' || type === 'datetime') {
      const parsed = parseDateValue(value, timezone);
      return { type, value: 'error' in parsed ? value : parsed.date };
    }
    if (type === 'file') return { type, value: await publish(key, value) };
    if (type === 'text') {
      const paragraphs = String(value).replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/);
      return { type, value: paragraphs.filter((text) => text.trim() !== '').map((text) => text.trim().split('\n')) };
    }
    if (type === 'amounts') return { type, value: Object.entries(value).map(([name, number]) => ({ name, number })) };
    return { type, value };
  };

  /** @type {FieldView[]} */
  const views = [];
  for (const spec of fields) {
    const { key, type, of, label } = spec;
    const value = values[key];
    if (key === 'title' || value === undefined) continue;
    const name = spec.name ?? (label === undefined ? capitalized(key) : t(label));
    if (type === 'markdown' || type === 'image') {
      const found = html.get(key);
      if (found !== undefined) views.push({ key, type, label: name, html: found });
      continue;
    }
    if (type !== 'list') {
      if (value !== '' && !(type === 'amounts' && isBlankValue(spec, value))) views.push({ key, label: name, ...(await viewOf(key, type, value)) });
      continue;
    }
    /** @type {FieldView[]} */
    const items = [];
    for (const item of /** @type {unknown[]} */ (value)) items.push({ key, label: name, ...(await viewOf(key, of ?? 'string', item)) });
    if (items.length > 0) views.push({ key, type, label: name, items });
  }
  return views;
}
