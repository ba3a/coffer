/** Field specs: what the fields of a document are (specs/plugins.md, section 10.3). */

/** The types of a field. */
export const FIELD_TYPES = Object.freeze(
  /** @type {const} */ (['string', 'text', 'markdown', 'date', 'datetime', 'number', 'boolean', 'url', 'image', 'file', 'enum', 'list']),
);

/**
 * @typedef {object} FieldSpec
 * @property {string} key `[a-zA-Z][a-zA-Z0-9_]*`.
 * @property {typeof FIELD_TYPES[number]} type
 * @property {boolean} [required]
 * @property {unknown} [default]
 * @property {string[]} [values] The values of an `enum`.
 * @property {typeof FIELD_TYPES[number]} [of] The type of the items of a `list`; not `list`, `markdown` or `image`.
 * @property {string} [label] A UI string key; without it the editor shows `key`.
 */
