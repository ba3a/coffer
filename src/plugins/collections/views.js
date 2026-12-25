/** What the templates of a collection see of the fields of an item. */

import { isBlankValue, parseDateValue } from '../api.js';

/** @typedef {import('../api.js').FieldSpec} FieldSpec */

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
