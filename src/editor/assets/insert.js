/**
 * The insert of one image: the rules of the dialog and the Markdown it writes.
 * Pure functions, no DOM; `insert-dom.js` binds them to the page.
 */

import { bodyStart } from './front-matter.js';

/**
 * @typedef {object} ImageFields
 * @property {string} alt
 * @property {boolean} decorative Writes `![]`.
 * @property {string} file File name, as the post refers to it.
 * @property {string} [caption] Becomes the quoted title.
 */

/**
 * Why the fields cannot be inserted yet.
 *
 * @param {Pick<ImageFields, 'alt' | 'decorative'>} fields
 * @returns {string | null} A message, or null when the fields are fine.
 */
export function insertError({ alt, decorative }) {
  if (!decorative && alt.trim() === '') return 'Alt text is required. Tick Decorative for an image that needs none.';
  return null;
}

/** @param {string} text */
const oneLine = (text) => text.replace(/\s*[\r\n]+\s*/g, ' ').trim();

/**
 * The Markdown of one image: `![alt](file "caption")`. Alt text and caption are
 * written as typed. Only the characters that would end them are escaped.
 *
 * @param {ImageFields} fields
 * @returns {string}
 */
export function imageMarkdown({ alt, decorative, file, caption = '' }) {
  const text = decorative ? '' : oneLine(alt).replace(/([[\]\\])/g, '\\$1');
  const title = oneLine(caption).replace(/(["\\])/g, '\\$1');
  const target = /[\s()<>]/.test(file) ? `<${file}>` : file;
  return `![${text}](${target}${title === '' ? '' : ` "${title}"`})`;
}

/**
 * @param {string} text
 * @returns {string} The text of a directive label, with the characters that would end it escaped.
 */
const label = (text) => oneLine(text).replace(/([[\]\\])/g, '\\$1');

/**
 * The Markdown of several images. A carousel is a `:::carousel[name]` block with
 * each image as its own paragraph; separate images are one paragraph each.
 * The images are written in the order given.
 *
 * @param {object} options
 * @param {'carousel' | 'separate'} options.mode
 * @param {string} [options.name] Name of the carousel; left out when empty.
 * @param {ImageFields[]} options.images
 * @returns {string} Blocks separated by one blank line, no final line end.
 */
export function multiMarkdown({ mode, name = '', images }) {
  const paragraphs = images.map(imageMarkdown);
  const gap = '\n\n';
  if (mode === 'separate') return paragraphs.join(gap);
  const title = label(name);
  return [`:::carousel${title === '' ? '' : `[${title}]`}`, paragraphs.join(gap), ':::'].join('\n');
}

/**
 * A list with one item moved, for the reorder of rows.
 *
 * @template T
 * @param {T[]} list
 * @param {number} from Index of the item.
 * @param {number} to Index it gets; clamped to the list.
 * @returns {T[]} A new list.
 */
export function moveItem(list, from, to) {
  const target = Math.min(Math.max(to, 0), list.length - 1);
  if (from < 0 || from >= list.length || from === target) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(target, 0, /** @type {T} */ (item));
  return next;
}

/**
 * The change that puts a block at a position as its own paragraph: a blank line
 * before and after, where the text does not have one already. A position in the
 * front matter moves to the start of the body.
 *
 * @param {string} text The whole document, with `\n` line ends.
 * @param {number} requested Where the cursor is.
 * @param {string} block The Markdown to insert.
 * @returns {{ from: number, to: number, insert: string, cursor: number }} `cursor` is the position after the block.
 */
export function blockInsertion(text, requested, block) {
  const position = Math.max(requested, bodyStart(text));
  const before = text.slice(0, position);
  const after = text.slice(position);
  let head = '';
  if (before !== '' && !before.endsWith('\n\n')) head = before.endsWith('\n') ? '\n' : '\n\n';
  let tail = '\n\n';
  if (after === '' || after.startsWith('\n')) tail = after.startsWith('\n\n') ? '' : '\n';
  const insert = `${head}${block}${tail}`;
  const end = position + head.length + block.length;
  return { from: position, to: position, insert, cursor: end + (tail === '' ? 0 : tail.length) };
}

/**
 * Where an image is used, for the dialog.
 *
 * @param {{ used: number[] }} card Lines of the post file, ascending.
 * @returns {string | null} Null when the image is not used.
 */
export function usedWhere({ used }) {
  if (used.length === 0) return null;
  return used.length === 1
    ? 'Already used on line ' + used[0] + '.'
    : `Already used on lines ${used.slice(0, -1).join(', ')} and ${used[used.length - 1]}.`;
}

/**
 * The selection of cards after a click.
 *
 * @param {object} options
 * @param {string[]} options.selected Names selected now.
 * @param {string | null} options.anchor Name of the last plain or toggled click.
 * @param {string[]} options.order Names in the order they are shown.
 * @param {string} options.name The clicked card.
 * @param {boolean} [options.range] Shift: from the anchor to the card.
 * @param {boolean} [options.toggle] Ctrl, Cmd or a tap: add or remove the card.
 * @returns {{ selected: string[], anchor: string | null }}
 */
export function selectCard({ selected, anchor, order, name, range = false, toggle = false }) {
  if (range && anchor !== null && order.includes(anchor)) {
    const [from, to] = [order.indexOf(anchor), order.indexOf(name)].sort((a, b) => a - b);
    const span = order.slice(from, to + 1);
    return { selected: toggle ? [...new Set([...selected, ...span])] : span, anchor };
  }
  if (toggle) {
    const next = selected.includes(name) ? selected.filter((item) => item !== name) : [...selected, name];
    return { selected: next, anchor: name };
  }
  return { selected: [name], anchor: name };
}

/**
 * The file name without its folder and extension.
 *
 * @param {string} name Path below the post folder.
 * @returns {string}
 */
export function stemOf(name) {
  const base = name.slice(name.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

/**
 * Whether a file name is one a camera, a phone or a paste gave, not one a
 * person chose: `img-4021`, `dsc01234`, `pxl_20260101_120000`, `pasted-...`.
 *
 * @param {string} name With or without folder and extension.
 * @returns {boolean}
 */
export function looksLikeCameraName(name) {
  const stem = stemOf(name).toLowerCase();
  return (
    /^(img|dsc|dscn|dscf|dji|mvimg|gopr|pano|pxl)[-_ ]?\d/.test(stem) ||
    /^pxl[-_]/.test(stem) ||
    /^pasted-/.test(stem) ||
    /^\d{8}[-_]\d{6}/.test(stem)
  );
}

/**
 * The file name that Tab out of the alt text pre-fills: the alt text through
 * `slugify`, only when the current name looks like a camera name.
 *
 * @param {object} options
 * @param {string} options.current Current file name, with or without extension.
 * @param {string} options.alt
 * @param {(text: string) => string} options.slugify
 * @returns {string | null} The name without extension; null when nothing is pre-filled.
 */
export function prefillName({ current, alt, slugify }) {
  if (!looksLikeCameraName(current)) return null;
  const slug = slugify(alt);
  return slug === '' ? null : slug;
}
