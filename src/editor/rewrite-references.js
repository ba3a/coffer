import { posix } from 'node:path';

import { normalizeImageKey } from '../images/policy.js';
import { localPath } from './deck.js';

/**
 * Rewrites every reference to one image file in a post text: Markdown images
 * (also in carousels), reference definitions, the `poster` of `::video` and
 * `:::video`, `cover`, and the keys of `images:` in the front matter.
 * References inside HTML comments are rewritten too, so a commented-out
 * paragraph still works when it is uncommented. Fenced code and
 * `:::verbatim` blocks are text, not references, and stay as they are.
 */

/**
 * The address with the file name changed, when it points at `from`.
 *
 * @param {string} address As written.
 * @param {string} from Path below the post folder.
 * @param {string} to New path below the post folder.
 * @returns {string | null} Null when the address points elsewhere.
 */
function retarget(address, from, to) {
  if (localPath(address) !== from) return null;
  const parts = /^((?:\.\/)*)([^?#]*)([?#].*)?$/s.exec(address);
  if (parts === null) return null;
  const encoded = /%[0-9a-f]{2}/i.test(parts[2]);
  return `${parts[1]}${encoded ? encodeURI(to) : to}${parts[3] ?? ''}`;
}

/**
 * @param {string} line
 * @param {string} from
 * @param {string} to
 * @returns {string}
 */
function rewriteImages(line, from, to) {
  const inline = /(!\[(?:\\.|[^\]\\])*\]\(\s*)(<[^>\n]*>|[^\s)]+)/g;
  const definition = /^(\s{0,3}\[(?:\\.|[^\]\\])+\]:\s*)(<[^>\n]*>|\S+)/;
  /**
   * @param {string} _
   * @param {string} head
   * @param {string} target
   */
  const swap = (_, head, target) => {
    const wrapped = target.startsWith('<');
    const next = retarget(wrapped ? target.slice(1, -1) : target, from, to);
    if (next === null) return `${head}${target}`;
    return `${head}${wrapped ? `<${next}>` : next}`;
  };
  return line.replace(inline, swap).replace(definition, swap);
}

/**
 * @param {string} line
 * @param {string} from
 * @param {string} to
 * @returns {string}
 */
function rewritePoster(line, from, to) {
  return line.replace(/(\bposter\s*=\s*)("[^"]*"|'[^']*'|[^\s}"']+)/g, (whole, head, value) => {
    const quote = value[0] === '"' || value[0] === "'" ? value[0] : '';
    const next = retarget(quote === '' ? value : value.slice(1, -1), from, to);
    return next === null ? whole : `${head}${quote}${next}${quote}`;
  });
}

/**
 * The quote character of a YAML scalar as written, or an empty string.
 *
 * @param {string} value
 * @returns {string}
 */
const quoteOf = (value) => (value[0] === '"' || value[0] === "'" ? value[0] : '');

/**
 * @param {string[]} lines The lines of the front matter, with the dashes.
 * @param {string} from
 * @param {string} to
 * @returns {string[]}
 */
function rewriteFrontMatter(lines, from, to) {
  const fromName = posix.basename(from);
  const toName = posix.basename(to);
  let inImages = false;
  let keyIndent = -1;
  return lines.map((line) => {
    const cover = /^(cover\s*:\s*)("[^"]*"|'[^']*'|[^\s#][^#]*?)(\s*(?:#.*)?)$/.exec(line);
    if (cover !== null) {
      inImages = false;
      const quote = quoteOf(cover[2]);
      const next = retarget(quote === '' ? cover[2] : cover[2].slice(1, -1), from, to);
      return next === null ? line : `${cover[1]}${quote}${next}${quote}${cover[3]}`;
    }
    if (/^images\s*:\s*(#.*)?$/.test(line)) {
      inImages = true;
      keyIndent = -1;
      return line;
    }
    if (!inImages) return line;
    if (/^\S/.test(line)) {
      inImages = false;
      return line;
    }
    const key = /^(\s+)("[^"]+"|'[^']+'|[^\s:'"#][^:#]*?)(\s*:(?:\s.*)?)$/.exec(line);
    if (key === null) return line;
    if (keyIndent < 0) keyIndent = key[1].length;
    if (key[1].length !== keyIndent) return line;
    const quote = quoteOf(key[2]);
    const written = quote === '' ? key[2] : key[2].slice(1, -1);
    let next = normalizeImageKey(written) === from ? retarget(written, from, to) : null;
    // A bare file name also stands for the image in a sub-folder.
    if (next === null && !written.includes('/') && written === fromName && from !== fromName) next = toName;
    return next === null ? line : `${key[1]}${quote}${next}${quote}${key[3]}`;
  });
}

/**
 * @param {string} text Post text with `\n` line ends.
 * @param {string} from Path of the image below the post folder, with `/`.
 * @param {string} to The new path below the post folder, with `/`.
 * @returns {string} The text with every reference to `from` pointing at `to`.
 */
export function rewriteReferences(text, from, to) {
  if (from === to) return text;
  const lines = text.split('\n');
  let bodyAt = 0;
  if (lines[0] === '---') {
    const close = lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(line));
    if (close > 0) {
      bodyAt = close + 1;
      lines.splice(0, bodyAt, ...rewriteFrontMatter(lines.slice(0, bodyAt), from, to));
    }
  }
  /** @type {string | null} */
  let fence = null;
  let verbatim = false;
  let videoOpen = false;
  for (let index = bodyAt; index < lines.length; index += 1) {
    const line = lines[index];
    if (fence !== null) {
      if (new RegExp(`^\\s{0,3}${fence[0]}{${fence.length},}\\s*$`).test(line)) fence = null;
      continue;
    }
    if (verbatim) {
      if (/^\s*:::\s*$/.test(line)) verbatim = false;
      continue;
    }
    const opening = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (opening !== null) {
      fence = opening[1];
      continue;
    }
    if (/^\s*:::verbatim\b/.test(line)) {
      verbatim = true;
      continue;
    }
    let next = rewriteImages(line, from, to);
    if (/:{2,3}video\b/.test(next)) {
      next = rewritePoster(next, from, to);
      const open = next.lastIndexOf('{');
      videoOpen = open >= 0 && !next.includes('}', open);
    } else if (videoOpen) {
      // The attribute block of a directive may go on over several lines.
      next = rewritePoster(next, from, to);
      videoOpen = !next.includes('}');
    }
    lines[index] = next;
  }
  return lines.join('\n');
}
