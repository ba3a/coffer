/**
 * The front matter form of an editing page, made from the fields of the kind
 * (specs/plugins.md, section 11.6). `assets/front-matter-dom.js` fills it.
 */

import { escapeHtml } from '../plugins/api.js';
import { controlValue, fieldSet } from './front-matter.js';
import { MULTILINE_TYPES } from './kinds.js';

/** @typedef {import('../plugins/api.js').EditorField} EditorField */

/**
 * What the controls need beside their fields.
 *
 * @typedef {object} FormOptions
 * @property {import('./kinds.js').Suggestions} [suggestions] By field.
 * @property {string | null} [coverField] The field of the cover: it offers the pictures of the deck.
 * @property {string} [id] The id of the document, when it can be renamed.
 */

/**
 * @param {string} id
 * @param {readonly { value: string, label?: string }[]} items
 */
function datalist(id, items) {
  const options = items.map(({ value, label }) => `<option value="${escapeHtml(value)}">${label === undefined ? '' : escapeHtml(label)}</option>`);
  return `<datalist id="${escapeHtml(id)}">${options.join('')}</datalist>`;
}

/**
 * The text beside the control of a field.
 *
 * @param {Pick<EditorField, 'key' | 'name' | 'label'>} field
 * @param {import('../render/i18n.js').Translator} words
 */
export const labelOf = ({ key, name, label }, words) => name ?? (label === undefined ? key : words.t(label));

/**
 * What an empty control shows: the hint of the field, or how its value is written.
 *
 * @param {Omit<EditorField, 'fields'>} field
 */
export const hintOf = ({ type, placeholder }) => placeholder ?? (type === 'amounts' ? 'name: number' : undefined);

/** @param {readonly string[]} values */
const optionsOf = (values) => ['', ...values].map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join('');

/**
 * @param {Omit<EditorField, 'fields'>} field
 * @param {FormOptions} options
 * @param {string} [group] The key of the group that has the field.
 * @returns {string} The control, without its label.
 */
function control(field, { suggestions = {}, coverField }, group) {
  const { type, key } = field;
  const path = group === undefined ? key : `${group}.${key}`;
  const data = `data-field="${escapeHtml(group ?? key)}"${group === undefined ? '' : ` data-sub="${escapeHtml(key)}"`}`;
  // In a group an absent key is not the same as `false`.
  if (type === 'boolean' && group !== undefined) return `<select ${data} disabled>${optionsOf(['true', 'false'])}</select>`;
  if (type === 'boolean') return `<input type="checkbox" ${data} disabled>`;
  if (type === 'enum') return `<select ${data} disabled>${optionsOf(field.values ?? [])}</select>`;
  if (type === 'image' || type === 'file') return `<select ${data} data-media="${type}" disabled>${optionsOf([])}</select>`;
  // A list of fixed values says which they are.
  const hint = hintOf(field) ?? (type === 'list' && field.of === 'enum' ? field.values?.join(', ') : undefined);
  const placeholder = hint === undefined ? '' : ` placeholder="${escapeHtml(hint)}"`;
  if (MULTILINE_TYPES.has(type)) return `<textarea ${data}${placeholder} rows="3" autocomplete="off" disabled></textarea>`;
  // A date with a placeholder is typed; without one the browser's picker gives it.
  if ((type === 'date' || type === 'datetime') && field.placeholder === undefined) {
    const picker = type === 'date' ? 'date' : 'datetime-local';
    const input = `<input type="${picker}" data-picker="${picker}" ${data} autocomplete="off" disabled>`;
    return type === 'date' ? input : `<span class="fm-row">${input}<button type="button" data-time-toggle hidden></button></span>`;
  }
  const number = type === 'number' ? ' inputmode="decimal"' : '';
  const isCover = type === 'string' && path === coverField;
  const offered = type === 'string' ? suggestions[path] ?? (isCover ? [] : undefined) : undefined;
  const id = `fm-offers-${path}`;
  const list = offered === undefined ? '' : ` list="${escapeHtml(id)}"${isCover ? ' data-offers="image"' : ''}`;
  const input = `<input type="${type === 'url' ? 'url' : 'text'}" ${data}${number}${placeholder}${list} autocomplete="off" disabled>`;
  return offered === undefined ? input : `${input}${datalist(id, offered)}`;
}

/**
 * The places for the errors and the warnings of a field.
 *
 * @param {string} key Of the field, or `more`.
 */
const problemBoxes = (key) =>
  `<span class="fm-error" data-error-for="${escapeHtml(key)}" hidden></span><span class="fm-warning" data-warning-for="${escapeHtml(key)}" hidden></span>`;

/**
 * The attributes of the element around the input of a list, which
 * `assets/token-picker-dom.js` makes a picker of.
 *
 * @param {Omit<EditorField, 'fields'>} field
 * @param {string} label
 * @param {readonly { value: string, label?: string }[] | undefined} offered
 * @returns {string}
 */
export function pickerData({ of, values, repeat }, label, offered) {
  const fixed = of === 'enum';
  const items = fixed ? (values ?? []).map((value) => ({ value })) : of === 'boolean' ? [{ value: 'true' }, { value: 'false' }] : offered ?? [];
  const files = of === 'file' ? ' data-offers="file"' : '';
  return ` data-picker-label="${escapeHtml(label)}" data-suggestions="${escapeHtml(JSON.stringify(items))}"${fixed ? ' data-fixed' : ''}${repeat === true ? ' data-repeat' : ''}${files}`;
}

/**
 * @param {EditorField} field
 * @param {import('../render/i18n.js').Translator} words
 * @param {FormOptions} options
 * @param {string} [group]
 * @returns {string}
 */
function labelled(field, words, options, group) {
  const text = labelOf(field, words);
  const label = escapeHtml(text);
  // The problems of a group are under the group.
  const problems = group === undefined ? problemBoxes(field.key) : '';
  if (field.type === 'group') {
    const inner = (field.fields ?? []).map((one) => labelled(one, words, options, field.key)).join('\n');
    return `<fieldset class="fm-group"><legend>${label}</legend>\n<div class="fm-fields">\n${inner}\n</div>${problems}</fieldset>`;
  }
  const input = control(field, options, group);
  if (field.type === 'boolean' && group === undefined) return `<label class="fm-check">${input} ${label}${problems}</label>`;
  // No label element: it would send a click on a chip to the first button in it.
  if (field.type === 'list') {
    const offered = options.suggestions?.[group === undefined ? field.key : `${group}.${field.key}`];
    return `<div class="fm-field"${pickerData(field, text, offered)}><span>${label}</span> ${input}${problems}</div>`;
  }
  const main = group === undefined && (field.key === 'title' || field.key === 'summary');
  const wide = main ? ` fm-${field.key}` : MULTILINE_TYPES.has(field.type) ? ' fm-wide' : '';
  const typeset =
    main && field.key === 'title' && field.type === 'string'
      ? '<span class="fm-typeset" data-typeset-title aria-label="Title as the page shows it" hidden></span>'
      : '';
  return `<label class="fm-field${wide}">${label} ${input}${typeset}${problems}</label>`;
}

/**
 * The control of the id of a document. It is not a key of the front matter, so
 * it writes nothing until its button is pressed.
 *
 * @param {string} id
 * @param {import('../render/i18n.js').Translator} words
 */
function idControl(id, words) {
  return `<div class="fm-field" data-rename><label for="fm-id">${escapeHtml(words.t('editor.field.slug'))}</label>
<span class="fm-row"><input type="text" id="fm-id" value="${escapeHtml(id)}" list="fm-id-offers" autocomplete="off" autocapitalize="none" spellcheck="false"><button type="button" hidden>Rename</button></span>
<datalist id="fm-id-offers"></datalist><span class="fm-error" role="alert" hidden></span></div>`;
}

/**
 * The form, or nothing for a kind without fields whose documents keep their id.
 *
 * @param {EditorField[]} fields
 * @param {import('../render/i18n.js').Translator} words
 * @param {FormOptions} [options]
 * @returns {string}
 */
export function frontMatterForm(fields, words, options = {}) {
  if (fields.length === 0 && options.id === undefined) return '';
  const shown = fields.filter((field) => field.extra !== true).map((field) => labelled(field, words, options));
  if (options.id !== undefined) shown.splice(1, 0, idControl(options.id, words));
  const folds = fields.filter((field) => field.extra === true);
  const extra = folds.map((field) => labelled(field, words, options));
  // The script names the fields that the document sets; `unset` is the value of a field that it does not set.
  const setNames = Object.fromEntries(
    folds.map((field) => [field.key, { label: labelOf(field, words), unset: field.type === 'group' ? '' : controlValue(field, field.default) }]),
  );
  const folded =
    extra.length === 0
      ? ''
      : `<details data-fm-extra="${escapeHtml(JSON.stringify(setNames))}" class="fm-more">
<summary>More fields<span data-fm-extra-set></span></summary>
<div class="fm-fields">
${extra.join('\n')}
</div>
</details>
`;
  return `<section id="front-matter" class="front-matter" aria-label="Front matter" data-fields="${escapeHtml(fieldSet(fields))}">
<ul data-fm-errors class="fm-errors" role="alert" aria-label="Problems of the front matter" hidden></ul>
<ul data-fm-warnings class="fm-warnings" role="status" aria-label="Warnings about the front matter" hidden></ul>
<div class="fm-fields">
${shown.join('\n')}
</div>
${folded}<details data-fm-more class="fm-more">
<summary>More front matter (YAML)</summary>
<textarea data-more rows="6" spellcheck="false" aria-label="More front matter, as YAML" disabled></textarea>
${problemBoxes('more')}
</details>
</section>
`;
}
