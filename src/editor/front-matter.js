import { isMap, isScalar, parseDocument, stringify, visit } from 'yaml';

import { authorFlowList, authorFlowMap } from '../core/author-yaml.js';
import { amountsText, fitsAmountsText, readAmounts, repeatedNameMessage, repeatedNames } from './amounts.js';

/**
 * The front matter form of the editor. The fields come from the kind of the
 * document; the rest of the YAML (**More front matter**) is kept as typed, so
 * its comments and key order survive.
 *
 * A field with `first` is taken out of the YAML and put back before the other
 * keys, in field order and in a fixed format. Every other field stays where it
 * is, and its text changes only when its value does.
 */

/** @typedef {import('../plugins/api.js').EditorField} EditorField */

/** The value of each control: a checkbox gives a boolean, a group a text for each of its fields, every other control a text. @typedef {Record<string, any>} FrontMatterForm */

/**
 * @typedef {object} SplitText
 * @property {string} open The opening `---` line, with its line end.
 * @property {string} yaml The text between the two `---` lines.
 * @property {string} close The closing line, with its line end.
 * @property {string} body Everything after the closing line.
 */

/**
 * Splits a text at its front matter, like the build does.
 *
 * @param {string} text
 * @returns {SplitText | undefined} Undefined when there is no front matter.
 */
function split(text) {
  const bom = text.startsWith('﻿') ? '﻿' : '';
  const source = text.slice(bom.length);
  const open = /^---[ \t]*\r?\n/.exec(source);
  if (open === null) return undefined;
  const rest = source.slice(open[0].length);
  const close = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(rest);
  if (close === null) return undefined;
  return {
    open: bom + open[0],
    yaml: rest.slice(0, close.index),
    close: close[0],
    body: rest.slice(close.index + close[0].length),
  };
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function asText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

const DATE_TIME_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})$/;
const DATE_TIME_SECONDS_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2}):00$/;

/**
 * The fixed format of the form for a date: `YYYY-MM-DD HH:mm`. A date without a
 * time stays a date. A value that carries more (seconds, a time zone) or that
 * is not a date at all is kept as typed, so nothing is lost and the build's
 * own message names the problem.
 *
 * @param {string} value
 * @returns {string}
 */
export function formatDate(value) {
  const text = value.trim();
  const match = DATE_TIME_RE.exec(text) ?? DATE_TIME_SECONDS_RE.exec(text);
  return match === null ? text : `${match[1]} ${match[2]}:${match[3]}`;
}

/**
 * @param {string} text Tags as typed, separated by commas.
 * @returns {string[]}
 */
export function splitTags(text) {
  return text
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag !== '');
}

/**
 * @param {string} tag
 * @returns {string} The tag as an item of a YAML flow list.
 */
function flowItem(tag) {
  const plain = stringify(tag, { lineWidth: 0 }).trimEnd();
  if (/[,[\]{}]/.test(tag) || plain.includes('\n')) return JSON.stringify(tag);
  // As a list of one, so that a text that needs quotes in a list gets them.
  return authorFlowList([tag]).slice(1, -1);
}

/**
 * @param {string} key
 * @param {string | number | boolean} value
 * @returns {string} One `key: value` entry, quoted where YAML needs it; may take several lines for a long text.
 */
function entry(key, value) {
  return stringify({ [key]: value }, { lineWidth: 0 }).trimEnd();
}

/** @param {string} type @param {string} item A list item as typed. @returns {string} It as an item of a YAML flow list. */
function listItem(type, item) {
  if (type === 'number' && Number.isFinite(Number(item))) return String(Number(item));
  if (type === 'boolean' && (item === 'true' || item === 'false')) return item;
  return flowItem(item);
}

/**
 * @param {import('../plugins/api.js').CreateField} field A field of a group.
 * @param {unknown} value
 * @returns {string[]} Its `key: value` in a flow mapping; none for an empty control.
 */
function groupItem({ key, type, of }, value) {
  const text = asText(value).trim();
  if (type === 'list') {
    const items = splitTags(text);
    return items.length === 0 ? [] : [`${key}: [${items.map((item) => listItem(of ?? 'string', item)).join(', ')}]`];
  }
  return text === '' ? [] : [`${key}: ${listItem(type, text)}`];
}

/**
 * The YAML of one field in the fixed format. A field with no value is left out
 * (an empty title then fails the build's check, which is shown under the field).
 *
 * @param {EditorField} field
 * @param {unknown} value The value of the control.
 * @returns {string} Empty, or the entry with its line end.
 */
function fieldLine({ key, type, of, fields = [], default: fallback }, value) {
  let line = '';
  if (type === 'boolean') {
    if (value === true) line = `${key}: true`;
    else if (fallback === true) line = `${key}: false`;
  } else if (type === 'group') {
    const given = /** @type {Record<string, unknown>} */ (Object(value));
    const items = fields.flatMap((field) => groupItem(field, given[field.key]));
    if (items.length > 0) line = `${key}: { ${items.join(', ')} }`;
  } else if (type === 'list') {
    const items = splitTags(asText(value));
    if (items.length > 0) line = `${key}: [${items.map((item) => listItem(of ?? 'string', item)).join(', ')}]`;
  } else if (type === 'amounts') {
    const amounts = readAmounts(asText(value));
    if (amounts.length > 0) line = `${key}: ${authorFlowMap(amounts)}`;
  } else {
    let text = asText(value);
    if (type === 'date' || type === 'datetime') text = formatDate(text);
    else if (type === 'text' || type === 'markdown') text = text.replace(/\r\n/g, '\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd();
    else text = text.trim();
    if (text !== '') line = entry(key, type === 'number' && Number.isFinite(Number(text)) ? Number(text) : text);
  }
  return line === '' ? '' : `${line}\n`;
}

/**
 * The YAML lines of the fields that are written first, in field order.
 *
 * @param {Partial<FrontMatterForm>} form
 * @param {readonly EditorField[]} fields
 * @returns {string}
 */
export function formLines(form, fields) {
  return fields
    .filter((field) => field.first === true)
    .map((field) => fieldLine(field, form[field.key]))
    .join('');
}

/**
 * @param {string} more The YAML typed under **More front matter**.
 * @returns {string} The same text without blank lines around it, ending in a line end when it has content.
 */
function tidyMore(more) {
  const text = more.replace(/\r\n/g, '\n').replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '');
  return text === '' ? '' : `${text}\n`;
}

/** @param {unknown} value @returns {string} The items of a list with commas, or the text of another value. */
const listText = (value) => (Array.isArray(value) ? value.map(asText).join(', ') : asText(value));

/**
 * @param {EditorField} field
 * @param {unknown} value A value of the YAML, or a default. Amounts of the YAML are as {@link amountsOf} gives them.
 * @returns {any} The value of the control.
 */
export function controlValue({ type, fields = [] }, value) {
  if (type === 'amounts') return amountsText(Array.isArray(value) ? value : Object.entries(value ?? {}));
  if (type === 'group') return Object.fromEntries(fields.map(({ key }) => [key, listText(Object(value)[key])]));
  if (type === 'boolean') return value === true;
  if (Array.isArray(value)) return listText(value);
  if (type === 'date' || type === 'datetime') return formatDate(asText(value));
  const text = asText(value);
  return type === 'text' || type === 'markdown' ? text.replace(/\n+$/, '') : text;
}

/**
 * Whether the control of a field shows a value without a loss. A value that it
 * cannot show stays in **More front matter**.
 *
 * @param {EditorField} field
 * @param {unknown} value
 * @returns {boolean}
 */
function fitsControl({ type, fields = [] }, value) {
  if (value === null) return true;
  if (type === 'group') {
    if (typeof value !== 'object' || Array.isArray(value)) return false;
    return Object.entries(value).every(([key, one]) => {
      const field = fields.find((other) => other.key === key);
      // An empty control writes no key, so it cannot show a key without a value.
      return field !== undefined && one !== null && asText(one) !== '' && fitsControl(field, one);
    });
  }
  if (type === 'boolean') return typeof value === 'boolean';
  if (type === 'amounts') return Array.isArray(value) && fitsAmountsText(value);
  if (type !== 'list') return typeof value !== 'object';
  return (
    Array.isArray(value) &&
    value.every((item) => item !== null && typeof item !== 'object' && !(typeof item === 'string' && (item === '' || item !== item.trim() || /[,\r\n]/.test(item))))
  );
}

/**
 * The amounts of a YAML map in the order of the text, a repeated name too: an
 * object would lose both.
 *
 * @param {any} node
 * @returns {import('./amounts.js').Amount[] | false} False when the node is not a map of plain values.
 */
function amountsOf(node) {
  const plain = (/** @type {any} */ part) => part === null || part === undefined || (isScalar(part) && part.anchor === undefined);
  if (!isMap(node) || !node.items.every(({ key, value }) => plain(key) && plain(value))) return false;
  return node.items.map((/** @type {any} */ { key, value }) => [String(key?.value ?? ''), value?.value ?? null]);
}

/** @param {any} node @returns {boolean} Whether a comment is inside a value, which a new value would lose. */
function hasComment(node) {
  let found = false;
  visit(node, {
    Node: (_key, inner) => {
      if (inner.comment || inner.commentBefore) found = true;
    },
  });
  return found;
}

/**
 * One entry of a field that stays in its place.
 *
 * @typedef {object} Placed
 * @property {EditorField} field
 * @property {number} at Where it was, in `rest`.
 * @property {number} fullAt Where it is, in `full`.
 * @property {string} text Its own lines.
 * @property {any} value The value of its control.
 */

/**
 * @typedef {object} Cut
 * @property {boolean} parsed
 * @property {Record<string, any>} values The values of the fields that the YAML has.
 * @property {string[]} locked The fields whose entry stays in the YAML, because their control cannot show it.
 * @property {string} full The YAML without the fields that are written first.
 * @property {string} rest `full` without the entries of the other fields.
 * @property {Placed[]} placed By position.
 */

/**
 * Takes the entries of the fields out of the YAML.
 *
 * @param {string} yaml
 * @param {readonly EditorField[]} fields
 * @returns {Cut}
 */
function cutFields(yaml, fields) {
  // Repeated keys are the build's error to report, not a reason to lock the form.
  const document = parseDocument(yaml, { uniqueKeys: false });
  const contents = document.contents;
  if (document.errors.length > 0 || !isMap(contents) || contents.flow === true) {
    // An empty block has no contents: nothing to read, nothing to keep.
    const empty = document.errors.length === 0 && contents === null;
    const kept = empty ? '' : yaml;
    return { parsed: empty, values: {}, locked: [], full: kept, rest: kept, placed: [] };
  }

  const byKey = new Map(fields.map((field) => [field.key, field]));
  const nameOf = (/** @type {any} */ key) => (key !== null && typeof key === 'object' && 'value' in key ? String(key.value) : undefined);
  /** @type {Record<string, number>} */
  const count = Object.create(null);
  for (const pair of contents.items) {
    const name = nameOf(pair.key);
    if (name !== undefined) count[name] = (count[name] ?? 0) + 1;
  }
  /** @type {Record<string, any>} */
  const values = {};
  /** @type {Set<string>} */
  const locked = new Set();
  /** @type {{ from: number, to: number, field?: EditorField, value?: any }[]} */
  const cuts = [];
  for (const pair of contents.items) {
    const key = /** @type {any} */ (pair.key);
    const field = byKey.get(nameOf(key) ?? '');
    if (field === undefined) continue;
    const first = field.first === true;
    const node = /** @type {any} */ (pair.value);
    const read = node === null || node === undefined ? null : node.toJS?.(document) ?? null;
    const js = field.type === 'amounts' && read !== null ? amountsOf(node) : read;
    // Two entries of a key, or one that another place refers to, stay as they are.
    if (!first && (count[field.key] !== 1 || node?.anchor !== undefined || !fitsControl(field, js) || (['group', 'amounts'].includes(field.type) && hasComment(node)))) {
      locked.add(field.key);
      continue;
    }
    const keyRange = /** @type {[number, number, number]} */ (key.range);
    const valueRange = node?.range;
    const from = yaml.lastIndexOf('\n', keyRange[0] - 1) + 1;
    // An entry that stays in place ends with its value: the comment lines below it are not its own.
    let to = valueRange === undefined ? keyRange[2] : valueRange[first ? 2 : 1];
    if (to > 0 && yaml[to - 1] !== '\n') {
      const next = yaml.indexOf('\n', to);
      to = next === -1 ? yaml.length : next + 1;
    }
    values[field.key] = controlValue(field, js);
    cuts.push(first ? { from, to } : { from, to, field, value: values[field.key] });
  }

  let full = '';
  let rest = '';
  let at = 0;
  /** @type {Placed[]} */
  const placed = [];
  for (const { from, to, field, value } of cuts.sort((a, b) => a.from - b.from)) {
    const kept = yaml.slice(at, from);
    full += kept;
    rest += kept;
    if (field !== undefined) {
      const text = yaml.slice(from, to);
      placed.push({ field, at: rest.length, fullAt: full.length, text, value });
      full += text;
    }
    at = Math.max(at, to);
  }
  full += yaml.slice(at);
  rest += yaml.slice(at);
  return { parsed: true, values, locked: [...locked], full, rest, placed };
}

/**
 * The text of an entry after the form: its own lines when the value is the same
 * or the form does not give it.
 *
 * @param {Placed} placed
 * @param {Partial<FrontMatterForm>} form
 */
function placedText({ field, text, value }, form) {
  if (!Object.hasOwn(form, field.key)) return text;
  const line = fieldLine(field, form[field.key]);
  if (line === fieldLine(field, value)) return text;
  // An unchecked box stays as `false`: the key was written.
  if (line !== '') return line;
  if (field.type === 'boolean') return `${field.key}: false\n`;
  return field.keepEmpty === true ? `${field.key}: []\n` : '';
}

/**
 * The YAML after the fields that are written first: the other keys as typed,
 * with the fields that stay in place.
 *
 * @param {Cut} cut Of the current text.
 * @param {Partial<FrontMatterForm>} form
 * @param {string} more
 * @param {readonly EditorField[]} fields
 * @returns {string}
 */
function otherKeys(cut, form, more, fields) {
  const box = tidyMore(more);
  /** @type {string} */
  let text;
  if (box === tidyMore(cut.rest)) {
    // The box was not edited: the YAML of the file is the base, and no line moves.
    text = cut.full;
    let at = 0;
    let found = '';
    for (const placed of cut.placed) {
      found += text.slice(at, placed.fullAt) + placedText(placed, form);
      at = placed.fullAt + placed.text.length;
    }
    text = tidyMore(found + text.slice(at));
  } else {
    text = box;
    for (const placed of [...cut.placed].reverse()) {
      const added = placedText(placed, form);
      if (added === '') continue;
      // Back to its place when the lines around it are still there, else to the end.
      const before = tidyMore(cut.rest.slice(0, placed.at));
      const after = tidyMore(cut.rest.slice(placed.at));
      // The lines after count only as whole lines: `surname: X` does not end with the line `name: X`.
      const tail = text.length - after.length;
      const followed = after !== '' && text.endsWith(after) && (tail === 0 || text[tail - 1] === '\n');
      let at = text.startsWith(before) ? before.length : followed ? tail : text.length;
      if (/^[ \t]/.test(text.slice(at))) at = text.length;
      text = `${text.slice(0, at)}${added.replace(/\n?$/, '\n')}${text.slice(at)}`;
    }
  }
  const present = new Set(cut.placed.map(({ field }) => field.key));
  for (const field of fields) {
    if (field.first === true || present.has(field.key) || !Object.hasOwn(form, field.key)) continue;
    const line = fieldLine(field, form[field.key]);
    // The control of an absent key shows the default, which needs no entry.
    if (line !== fieldLine(field, field.default === undefined ? undefined : controlValue(field, field.default))) text += line;
  }
  return text;
}

/**
 * What a form and a merge must agree on: the fields and how each is cut out of
 * the YAML and written back. A page sends it with every request, because a merge
 * with other fields would drop a key or write it twice.
 *
 * @param {readonly EditorField[]} fields
 * @returns {string}
 */
export function fieldSet(fields) {
  return JSON.stringify(
    fields.map(({ key, type, of, fields: inner, first, keepEmpty, default: fallback }) => [
      key,
      type,
      of ?? null,
      first === true,
      fallback ?? null,
      ...(keepEmpty === true ? ['keepEmpty'] : []),
      ...(inner === undefined ? [] : [fieldSet(inner)]),
    ]),
  );
}

/**
 * Builds the file text from the form values, the YAML of the other keys and
 * the body of `text`.
 *
 * @param {string} text The current text of the file; its body is kept as it is.
 * @param {Partial<FrontMatterForm>} form
 * @param {string} more
 * @param {readonly EditorField[]} fields
 * @returns {string}
 */
export function mergeFrontMatter(text, form, more, fields) {
  const parts = split(text);
  const open = parts?.open ?? '---\n';
  const close = parts?.close ?? '---\n';
  const body = parts === undefined ? text : parts.body;
  const others = otherKeys(cutFields(parts?.yaml ?? '', fields), form, more, fields);
  return `${open}${formLines(form, fields)}${others}${close}${body}`;
}

/**
 * @typedef {object} FrontMatterRead
 * @property {boolean} parsed False when the YAML cannot be read as a mapping, so the form has nothing to show; the whole YAML is then in `more`.
 * @property {FrontMatterForm} form A value for each field.
 * @property {string} more The YAML of every key the form does not show, as it is in the file.
 * @property {string[]} locked The fields whose value only `more` can show.
 */

/**
 * Reads the form values out of a text and cuts the fields' keys from the
 * YAML. What is left is `more`: other keys with their comments and order.
 *
 * @param {string} text
 * @param {readonly EditorField[]} fields
 * @returns {FrontMatterRead}
 */
export function readFrontMatter(text, fields) {
  const parts = split(text);
  const cut = parts === undefined ? undefined : cutFields(parts.yaml, fields);
  const form = Object.fromEntries(
    fields.map((field) => [
      field.key,
      cut !== undefined && Object.hasOwn(cut.values, field.key) ? cut.values[field.key] : controlValue(field, field.default),
    ]),
  );
  if (cut === undefined) return { parsed: false, form, more: '', locked: [] };
  return { parsed: cut.parsed, form, locked: cut.locked, more: cut.parsed ? tidyMore(cut.rest) : cut.rest };
}

/**
 * @typedef {object} FieldProblem
 * @property {string | null} field A field key, `more` for any other key or the YAML as a whole, or null for a problem of the file as a whole.
 * @property {string} message
 */

/**
 * Sorts the problems of a text (`title: is required`, `tags[1]: …`) under the
 * field they concern.
 *
 * @param {string[]} problems
 * @param {readonly EditorField[]} fields
 * @returns {FieldProblem[]}
 */
export function fieldProblems(problems, fields) {
  const keys = new Set(fields.map((field) => field.key));
  return problems.map((message) => {
    // A YAML error is the text's of the YAML block; a missing block belongs to no field.
    if (message.startsWith('front matter: ') && !message.startsWith('front matter: missing')) return { field: 'more', message };
    const match = /^([A-Za-z][\w-]*)(?:\[\d+\]|\.[\w-]+)*: /.exec(message);
    if (match === null) return { field: null, message };
    const name = /** @type {string} */ (match[1]);
    if (keys.has(name)) return { field: name, message };
    // The build's own words for the YAML as a whole.
    return { field: 'more', message };
  });
}

/**
 * The names that a field of amounts has more than once. The build reports them
 * as an error of the YAML as a whole.
 *
 * @param {string} text
 * @param {readonly EditorField[]} fields
 * @returns {FieldProblem[]}
 */
export function repeatedAmounts(text, fields) {
  const { form } = readFrontMatter(text, fields);
  return fields
    .filter(({ type }) => type === 'amounts')
    .flatMap(({ key }) => repeatedNames(readAmounts(form[key])).map((name) => ({ field: key, message: `${key}: ${repeatedNameMessage(name)}` })));
}

/**
 * Sets or removes one top-level key of the front matter, keeping the rest of
 * the YAML (comments, order) and the line ends of the text.
 *
 * @param {string} text
 * @param {string} key
 * @param {string | null} value The new value; null removes the key.
 * @returns {string | null} The new text; null when the YAML is not a mapping that can be edited.
 */
export function setFrontMatterKey(text, key, value) {
  const parts = split(text);
  if (parts === undefined) return null;
  const document = parseDocument(parts.yaml, { uniqueKeys: false });
  const contents = document.contents;
  if (document.errors.length > 0 || (contents !== null && (!isMap(contents) || contents.flow === true))) return null;
  if (value === null) {
    if (contents === null) return text;
    document.delete(key);
  } else {
    document.set(key, value);
  }
  let yaml = document.contents === null || (isMap(document.contents) && document.contents.items.length === 0) ? '' : document.toString({ lineWidth: 0 });
  if (yaml !== '' && !yaml.endsWith('\n')) yaml += '\n';
  if (parts.open.includes('\r\n')) yaml = yaml.replace(/\r?\n/g, '\r\n');
  return `${parts.open}${yaml}${parts.close}${parts.body}`;
}

/**
 * Edits the front matter through its parsed YAML document, keeping comments,
 * key order and the line ends of the text.
 *
 * @param {string} text
 * @param {(document: import('yaml').Document) => void} change Edits the document in place.
 * @returns {string | null} The new text; null when the YAML is not a mapping that can be edited.
 */
export function editFrontMatter(text, change) {
  const parts = split(text);
  if (parts === undefined) return null;
  const document = parseDocument(parts.yaml, { uniqueKeys: false });
  const contents = document.contents;
  if (document.errors.length > 0 || (contents !== null && (!isMap(contents) || contents.flow === true))) return null;
  change(document);
  let yaml = document.contents === null || (isMap(document.contents) && document.contents.items.length === 0) ? '' : document.toString({ lineWidth: 0, flowCollectionPadding: false });
  if (yaml !== '' && !yaml.endsWith('\n')) yaml += '\n';
  if (parts.open.includes('\r\n')) yaml = yaml.replace(/\r?\n/g, '\r\n');
  return `${parts.open}${yaml}${parts.close}${parts.body}`;
}
