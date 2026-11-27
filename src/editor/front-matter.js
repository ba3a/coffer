import { isMap, parseDocument, stringify } from 'yaml';

/**
 * The front matter form of the editor: the keys the form owns are taken out of
 * the YAML of a post and put back first, in the order of `docs/posts.md`. The
 * rest of the YAML (**More front matter**) is kept as typed, so its comments
 * and key order survive.
 */

/** The keys of the form, in the order of the table in `docs/posts.md`. */
export const FORM_KEYS = Object.freeze(['title', 'date', 'tags', 'summary', 'draft']);

/**
 * @typedef {object} FrontMatterForm
 * @property {string} title
 * @property {string} date As the form shows it: `YYYY-MM-DD HH:mm`, or the date alone.
 * @property {string} tags Comma separated.
 * @property {string} summary
 * @property {boolean} draft
 */

/**
 * @typedef {object} SplitText
 * @property {string} open The opening `---` line, with its line end.
 * @property {string} yaml The text between the two `---` lines.
 * @property {string} close The closing line, with its line end.
 * @property {string} body Everything after the closing line.
 */

/**
 * Splits a post text at its front matter, like the build does.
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
  return /[,[\]{}]/.test(tag) || plain.includes('\n') ? JSON.stringify(tag) : plain;
}

/**
 * @param {string} key
 * @param {string} value
 * @returns {string} One `key: value` entry, quoted where YAML needs it; may take several lines for a long text.
 */
function entry(key, value) {
  return stringify({ [key]: value }, { lineWidth: 0 }).trimEnd();
}

/**
 * The YAML lines of the form's keys, in the fixed order and format. A key with
 * no value is left out (an empty title then fails the build's check, which is
 * shown under the field).
 *
 * @param {Partial<FrontMatterForm>} form
 * @returns {string}
 */
export function formLines(form) {
  /** @type {string[]} */
  const lines = [];
  const title = (form.title ?? '').trim();
  if (title !== '') lines.push(entry('title', title));
  const date = formatDate(form.date ?? '');
  if (date !== '') lines.push(entry('date', date));
  const tags = splitTags(form.tags ?? '');
  if (tags.length > 0) lines.push(`tags: [${tags.map(flowItem).join(', ')}]`);
  const summary = (form.summary ?? '').trim();
  if (summary !== '') lines.push(entry('summary', summary));
  if (form.draft === true) lines.push('draft: true');
  return lines.map((line) => `${line}\n`).join('');
}

/**
 * @param {string} more The YAML typed under **More front matter**.
 * @returns {string} The same text without blank lines around it, ending in a line end when it has content.
 */
function tidyMore(more) {
  const text = more.replace(/\r\n/g, '\n').replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '');
  return text === '' ? '' : `${text}\n`;
}

/**
 * Builds the file text from the form values, the YAML of the other keys and
 * the body of `text`. The form keys come first, then the YAML as typed.
 *
 * @param {string} text The current text of the file; its body is kept as it is.
 * @param {Partial<FrontMatterForm>} form
 * @param {string} more
 * @returns {string}
 */
export function mergeFrontMatter(text, form, more) {
  const parts = split(text);
  const open = parts?.open ?? '---\n';
  const close = parts?.close ?? '---\n';
  const body = parts === undefined ? text : parts.body;
  return `${open}${formLines(form)}${tidyMore(more)}${close}${body}`;
}

/**
 * @typedef {object} FrontMatterRead
 * @property {boolean} parsed False when the YAML cannot be read as a mapping, so the form has nothing to show; the whole YAML is then in `more`.
 * @property {FrontMatterForm} form
 * @property {string} more The YAML of every key the form does not own, as it is in the file.
 */

/** @type {FrontMatterForm} */
const EMPTY_FORM = { title: '', date: '', tags: '', summary: '', draft: false };

/**
 * Reads the form values out of a post text and cuts the form's keys from the
 * YAML. What is left is `more`: other keys with their comments and order.
 *
 * @param {string} text
 * @returns {FrontMatterRead}
 */
export function readFrontMatter(text) {
  const parts = split(text);
  if (parts === undefined) return { parsed: false, form: { ...EMPTY_FORM }, more: '' };
  const { yaml } = parts;
  // Repeated keys are the build's error to report, not a reason to lock the form.
  const document = parseDocument(yaml, { uniqueKeys: false });
  const contents = document.contents;
  if (document.errors.length > 0 || !isMap(contents) || contents.flow === true) {
    // An empty block has no contents: nothing to read, nothing to keep.
    const empty = document.errors.length === 0 && contents === null;
    return { parsed: empty, form: { ...EMPTY_FORM }, more: empty ? '' : yaml };
  }

  const form = { ...EMPTY_FORM };
  /** @type {[number, number][]} */
  const cuts = [];
  for (const pair of contents.items) {
    const key = /** @type {any} */ (pair.key);
    const name = key !== null && typeof key === 'object' && 'value' in key ? String(key.value) : undefined;
    if (name === undefined || !FORM_KEYS.includes(name)) continue;
    const keyRange = /** @type {[number, number, number]} */ (key.range);
    const value = /** @type {any} */ (pair.value);
    const valueRange = value?.range;
    const from = yaml.lastIndexOf('\n', keyRange[0] - 1) + 1;
    let to = valueRange === undefined ? keyRange[2] : valueRange[2];
    if (to > 0 && yaml[to - 1] !== '\n') {
      const next = yaml.indexOf('\n', to);
      to = next === -1 ? yaml.length : next + 1;
    }
    cuts.push([from, to]);
    const js = pair.value === null || pair.value === undefined ? null : /** @type {any} */ (pair.value).toJS?.(document) ?? null;
    if (name === 'draft') form.draft = js === true;
    else if (name === 'tags') form.tags = Array.isArray(js) ? js.map(asText).join(', ') : asText(js);
    else if (name === 'date') form.date = formatDate(asText(js));
    else if (name === 'title') form.title = asText(js);
    else form.summary = asText(js);
  }
  let more = '';
  let at = 0;
  for (const [from, to] of cuts.sort((a, b) => a[0] - b[0])) {
    more += yaml.slice(at, from);
    at = Math.max(at, to);
  }
  more += yaml.slice(at);
  return { parsed: true, form, more: tidyMore(more) };
}

/**
 * @typedef {object} FieldProblem
 * @property {string | null} field A form key, `more` for any other key or the YAML as a whole, or null for a problem of the file as a whole.
 * @property {string} message
 */

/**
 * Sorts the problems of `parsePostSource` (`title: is required`, `tags[1]: …`)
 * under the field they concern.
 *
 * @param {string[]} problems
 * @returns {FieldProblem[]}
 */
export function fieldProblems(problems) {
  return problems.map((message) => {
    // A YAML error is the text's of the YAML block; a missing block belongs to no field.
    if (message.startsWith('front matter: ') && !message.startsWith('front matter: missing')) return { field: 'more', message };
    const match = /^([A-Za-z][\w-]*)(?:\[\d+\]|\.[\w-]+)*: /.exec(message);
    if (match === null) return { field: null, message };
    const name = /** @type {string} */ (match[1]);
    if (FORM_KEYS.includes(name)) return { field: name, message };
    // The build's own words for the YAML as a whole.
    return { field: 'more', message };
  });
}

/**
 * Sets or removes one top-level key of the front matter, keeping the rest of
 * the YAML (comments, order) and the line ends of the text.
 *
 * @param {string} text The post text.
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
 * @param {string} text The post text.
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
