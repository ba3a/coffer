/**
 * Field specs: what the fields of a document are (specs/plugins.md, section
 * 10.3), and the checks of a spec, of a value and of the front matter of one
 * document.
 */

import { isMapping, isValidLinkUrl } from './config-helpers.js';
import { parseDateValue } from './dates.js';

/** The types of a field. */
export const FIELD_TYPES = Object.freeze(
  /** @type {const} */ (['string', 'text', 'markdown', 'date', 'datetime', 'number', 'boolean', 'url', 'image', 'file', 'enum', 'list', 'amounts']),
);

/**
 * @typedef {object} FieldSpec
 * @property {string} key `[a-zA-Z][a-zA-Z0-9_]*`.
 * @property {typeof FIELD_TYPES[number]} type
 * @property {boolean} [required]
 * @property {unknown} [default] The value of a document that has none.
 * @property {string[]} [values] The values of an `enum`, or of a `list` of `enum`.
 * @property {typeof FIELD_TYPES[number]} [of] The type of the items of a `list`, `string` without it; not one of {@link NOT_ITEMS}.
 * @property {string} [name] The label as plain text. It wins over `label`.
 * @property {string} [label] A UI string key; without it and without `name` the editor shows `key`.
 */

const MEMBERS = ['key', 'type', 'required', 'default', 'values', 'of', 'name', 'label'];

/** The types that a list cannot hold. */
export const NOT_ITEMS = Object.freeze(['list', 'markdown', 'image', 'amounts']);

/** The keys that a document may always have, with or without a field spec. */
const ALWAYS_ALLOWED = ['draft', 'slug'];

/** @param {unknown} type */
const isType = (type) => /** @type {readonly unknown[]} */ (FIELD_TYPES).includes(type);

/**
 * What is wrong with a value of one type, apart from a list and from amounts.
 *
 * @param {string} type
 * @param {unknown} value
 * @param {string[] | undefined} values
 * @param {string} timezone
 * @returns {string | undefined}
 */
function scalarProblem(type, value, values, timezone) {
  const text = typeof value === 'string';
  switch (type) {
    case 'number':
      return Number.isFinite(value) ? undefined : 'must be a number';
    case 'boolean':
      return typeof value === 'boolean' ? undefined : 'must be true or false';
    case 'date':
    case 'datetime': {
      const parsed = parseDateValue(value, timezone);
      if (type === 'datetime') return 'error' in parsed ? parsed.error : undefined;
      // A string of the right shape keeps the message about a day that no calendar has.
      if ('error' in parsed) return text && /^\s*\d{4}-\d{2}-\d{2}\s*$/.test(value) ? parsed.error : 'must be a date (YYYY-MM-DD)';
      return parsed.dateOnly ? undefined : 'must be a date (YYYY-MM-DD), without a time';
    }
    case 'url':
      return text && isValidLinkUrl(value) ? undefined : 'must be an address that starts with "https://", "http://", "mailto:" or "/"';
    case 'image':
    case 'file':
      // A scheme, which a drive letter looks like too, or a leading slash is not a path beside the document.
      return text && value.trim() !== '' && !/^(?:[a-z][a-z0-9+.-]*:|[/\\])/i.test(value.trim()) ? undefined : 'must be a relative path of a file';
    case 'enum':
      return text && values?.includes(value) === true ? undefined : `must be one of ${(values ?? []).map((one) => `"${one}"`).join(', ')}`;
    default:
      return text ? undefined : 'must be a string';
  }
}

/**
 * What is wrong with a map of names to numbers. A name without a number has
 * the value `null`.
 *
 * @param {unknown} value
 * @returns {string[]}
 */
function amountsProblems(value) {
  if (!isMapping(value)) return ['must be a map of names to numbers, such as { Lid: 3 }'];
  return Object.entries(value).flatMap(([name, amount]) => {
    if (name.trim() === '') return ['a name must not be empty'];
    // JavaScript moves the keys that are whole numbers to the front.
    if (/^\d+$/.test(name)) return [`the name "${name}" must have a character that is not a digit`];
    return amount === null || Number.isFinite(amount) ? [] : [`the value of "${name}" must be a number or empty`];
  });
}

/**
 * Whether a value of a field is none for a required field: an empty text, list
 * or map of amounts.
 *
 * @param {Pick<FieldSpec, 'type'>} spec
 * @param {unknown} value
 */
export function isBlankValue({ type }, value) {
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  return type === 'amounts' && isMapping(value) && Object.keys(value).length === 0;
}

/**
 * What is wrong with a value of a field. A missing value is not a value: see
 * {@link validateFields}.
 *
 * @param {Pick<FieldSpec, 'type' | 'of' | 'values'>} spec A spec that {@link checkFieldSpec} accepts.
 * @param {unknown} value
 * @param {{ timezone?: string }} [options] The time zone of a date without one.
 * @returns {string[]} Each message is `{problem}`, or `[{index}]: {problem}` for an item of a list.
 */
export function validateFieldValue({ type, of, values }, value, { timezone = 'UTC' } = {}) {
  if (type === 'amounts') return amountsProblems(value);
  if (type !== 'list') {
    const problem = scalarProblem(type, value, values, timezone);
    return problem === undefined ? [] : [problem];
  }
  if (!Array.isArray(value)) return ['must be a list'];
  return Array.from(value).flatMap((item, index) => {
    const problem = scalarProblem(of ?? 'string', item, values, timezone);
    return problem === undefined ? [] : [`[${index}]: ${problem}`];
  });
}

/**
 * What is wrong with a field spec.
 *
 * @param {unknown} spec
 * @returns {{ member: string, message: string } | undefined} `member` is the member of the spec that is wrong, empty for
 *   the spec itself; the message names it.
 */
export function checkFieldSpec(spec) {
  const wrong = (/** @type {string} */ member, /** @type {string} */ message) => ({ member, message });
  if (!isMapping(spec)) return wrong('', 'the field must be an object');
  const unknown = Object.keys(spec).find((member) => !MEMBERS.includes(member));
  if (unknown !== undefined) return wrong(unknown, `unknown field "${unknown}"`);
  const { key, type, required, values, of, name, label, default: fallback } = spec;
  if (typeof key !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key)) return wrong('key', '"key" must match [a-zA-Z][a-zA-Z0-9_]*');
  if (typeof type !== 'string' || !isType(type)) return wrong('type', `"type" of "${key}" must be one of ${FIELD_TYPES.join(', ')}`);
  if (of !== undefined && (type !== 'list' || typeof of !== 'string' || !isType(of) || NOT_ITEMS.includes(of))) {
    return wrong('of', `"of" of "${key}" is for a list, and names a type that is not list, markdown, image or amounts`);
  }
  if (type === 'enum' || of === 'enum') {
    if (!Array.isArray(values) || values.length === 0 || !values.every((one) => typeof one === 'string' && one !== '')) {
      return wrong('values', `"values" of "${key}" must be a list of non-empty strings`);
    }
  } else if (values !== undefined) return wrong('values', `"values" of "${key}" is for an enum only`);
  if (required !== undefined && typeof required !== 'boolean') return wrong('required', `"required" of "${key}" must be true or false`);
  if (name !== undefined && (typeof name !== 'string' || name.trim() === '')) return wrong('name', `"name" of "${key}" must be a non-empty string`);
  if (label !== undefined && (typeof label !== 'string' || label === '')) return wrong('label', `"label" of "${key}" must be a non-empty string`);
  if (fallback !== undefined) {
    const [problem] = validateFieldValue(/** @type {FieldSpec} */ (spec), fallback);
    if (problem !== undefined) return wrong('default', `"default" of "${key}" is not a value of the field: ${problem}`);
  }
  return undefined;
}

/**
 * A problem of a field as it is reported after the file: `key: problem`, or
 * `key[0]: problem` for a message that names a place inside the value.
 *
 * @param {string} key
 * @param {string} problem
 */
export function fieldMessage(key, problem) {
  return problem.startsWith('[') ? `${key}${problem}` : `${key}: ${problem}`;
}

/**
 * The warning for a front-matter key that no field spec has.
 *
 * @param {string} key
 */
export function unknownFieldMessage(key) {
  return `${key}: unknown front-matter key; it is ignored`;
}

/**
 * The keys of the front matter that no field has; `draft` and `slug` are always allowed.
 *
 * @param {readonly string[]} known The keys of the field specs.
 * @param {Readonly<Record<string, unknown>>} data
 * @returns {string[]}
 */
export function unknownFieldKeys(known, data) {
  return Object.keys(data).filter((key) => !known.includes(key) && !ALWAYS_ALLOWED.includes(key));
}

/**
 * Checks the front matter of one document against its field specs.
 *
 * A field without a value (absent or `null`) takes its `default`. A required
 * field must have one, see {@link isBlankValue}.
 *
 * @param {readonly FieldSpec[]} fields
 * @param {Readonly<Record<string, unknown>>} data The front matter.
 * @param {{ timezone?: string }} [options]
 * @returns {{ values: Record<string, unknown>, problems: { key: string, message: string }[], unknown: string[] }} `values` has
 *   the value of each field that has a right one. Each message names its key; the caller adds the file.
 */
export function validateFields(fields, data, options) {
  /** @type {Record<string, unknown>} */
  const values = {};
  /** @type {{ key: string, message: string }[]} */
  const problems = [];
  /** @type {readonly FieldSpec[]} */
  const specs = fields.some(({ key }) => key === 'draft') ? fields : [...fields, { key: 'draft', type: 'boolean' }];
  for (const spec of specs) {
    const { key } = spec;
    const written = Object.hasOwn(data, key) ? data[key] : undefined;
    const value = written ?? spec.default;
    if (value === undefined || value === null || (spec.required === true && isBlankValue(spec, value))) {
      if (spec.required === true) problems.push({ key, message: fieldMessage(key, 'is required') });
      continue;
    }
    const found = validateFieldValue(spec, value, options);
    if (found.length === 0) values[key] = structuredClone(value);
    else problems.push(...found.map((problem) => ({ key, message: fieldMessage(key, problem) })));
  }
  return { values, problems, unknown: unknownFieldKeys(fields.map(({ key }) => key), data) };
}
