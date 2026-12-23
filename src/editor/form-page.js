/**
 * The front matter form of an editing page, made from the fields of the kind
 * (specs/plugins.md, section 11.6). `assets/front-matter-dom.js` fills it.
 */

import { escapeHtml } from '../plugins/api.js';
import { fieldSet } from './front-matter.js';
import { MULTILINE_TYPES } from './kinds.js';

/** @typedef {import('../plugins/api.js').EditorField} EditorField */

/**
 * @param {EditorField} field
 * @returns {string} The control, without its label.
 */
function control(field) {
  const { type } = field;
  const data = `data-field="${escapeHtml(field.key)}"`;
  if (type === 'boolean') return `<input type="checkbox" ${data} disabled>`;
  if (type === 'enum' || type === 'image' || type === 'file') {
    const media = type === 'enum' ? '' : ` data-media="${type}"`;
    const options = ['', ...(type === 'enum' ? field.values ?? [] : [])]
      .map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`)
      .join('');
    return `<select ${data}${media} disabled>${options}</select>`;
  }
  // A list of fixed values says which they are.
  const hint = field.placeholder ?? (type === 'list' && field.of === 'enum' ? field.values?.join(', ') : undefined);
  const placeholder = hint === undefined ? '' : ` placeholder="${escapeHtml(hint)}"`;
  if (MULTILINE_TYPES.has(type)) return `<textarea ${data}${placeholder} rows="3" autocomplete="off" disabled></textarea>`;
  // A date with a placeholder is typed; without one the browser's picker gives it.
  if ((type === 'date' || type === 'datetime') && field.placeholder === undefined) {
    const picker = type === 'date' ? 'date' : 'datetime-local';
    return `<input type="${picker}" data-picker="${picker}" ${data} autocomplete="off" disabled>`;
  }
  const number = type === 'number' ? ' inputmode="decimal"' : '';
  return `<input type="${type === 'url' ? 'url' : 'text'}" ${data}${number}${placeholder} autocomplete="off" disabled>`;
}

/**
 * @param {EditorField} field
 * @param {import('../render/i18n.js').Translator} words
 * @returns {string}
 */
function labelled(field, words) {
  const key = escapeHtml(field.key);
  const label = escapeHtml(field.label === undefined ? field.key : words.t(field.label));
  const error = `<span class="fm-error" data-error-for="${key}" hidden></span>`;
  if (field.type === 'boolean') return `<label class="fm-check">${control(field)} ${label}${error}</label>`;
  const wide = field.key === 'title' || field.key === 'summary' ? ` fm-${field.key}` : MULTILINE_TYPES.has(field.type) ? ' fm-wide' : '';
  const typeset =
    field.key === 'title' && field.type === 'string'
      ? '<span class="fm-typeset" data-typeset-title aria-label="Title as the page shows it" hidden></span>'
      : '';
  return `<label class="fm-field${wide}">${label} ${control(field)}${typeset}${error}</label>`;
}

/**
 * The form, or nothing for a kind without fields.
 *
 * @param {EditorField[]} fields
 * @param {import('../render/i18n.js').Translator} words
 * @returns {string}
 */
export function frontMatterForm(fields, words) {
  if (fields.length === 0) return '';
  return `<section id="front-matter" class="front-matter" aria-label="Front matter" data-fields="${escapeHtml(fieldSet(fields))}">
<ul data-fm-errors class="fm-errors" role="alert" aria-label="Problems of the front matter" hidden></ul>
<div class="fm-fields">
${fields.map((field) => labelled(field, words)).join('\n')}
</div>
<details data-fm-more class="fm-more">
<summary>More front matter (YAML)</summary>
<textarea data-more rows="6" spellcheck="false" aria-label="More front matter, as YAML" disabled></textarea>
<span class="fm-error" data-error-for="more" hidden></span>
</details>
</section>
`;
}
