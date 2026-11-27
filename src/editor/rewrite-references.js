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
 * What a rewrite does to the addresses of a post.
 *
 * @typedef {object} Mapper
 * @property {(address: string, definition: boolean) => string | null} address The new address, or null to keep it.
 * @property {(written: string) => string | null} key The new key of the `images:` map, or null to keep it.
 * @property {string[]} attributes Directive attributes that hold an address.
 * @property {boolean} [links] Whether the addresses of links, not only of images, are mapped.
 */

/**
 * @param {string} line
 * @param {Mapper} mapper
 * @returns {string}
 */
function rewriteImages(line, mapper) {
  const inline = /(!\[(?:\\.|[^\]\\])*\]\(\s*)(<[^>\n]*>|[^\s)]+)/g;
  const definition = /^(\s{0,3}\[(?!\^)(?:\\.|[^\]\\])+\]:\s*)(<[^>\n]*>|\S+)/;
  // A link may hold an image as its label; the image is mapped on its own.
  const link = /((?<!!)\[(?:!\[(?:\\.|[^\]\\])*\]\([^)\s]*\)|\\.|[^\]\\])*\]\(\s*)(<[^>\n]*>|[^\s)]+)/g;
  const swapWith = (/** @type {boolean} */ isDefinition) => (/** @type {string} */ _, /** @type {string} */ head, /** @type {string} */ target) => {
    const wrapped = target.startsWith('<');
    const next = mapper.address(wrapped ? target.slice(1, -1) : target, isDefinition);
    if (next === null) return `${head}${target}`;
    return `${head}${wrapped ? `<${next}>` : next}`;
  };
  const images = line.replace(inline, swapWith(false)).replace(definition, swapWith(true));
  return mapper.links === true ? images.replace(link, swapWith(false)) : images;
}

/**
 * @param {string} line
 * @param {Mapper} mapper
 * @returns {string}
 */
function rewriteAttributes(line, mapper) {
  const names = mapper.attributes.join('|');
  const pattern = new RegExp(String.raw`(\b(?:${names})\s*=\s*)("[^"]*"|'[^']*'|[^\s}"']+)`, 'g');
  return line.replace(pattern, (whole, head, value) => {
    const quote = value[0] === '"' || value[0] === "'" ? value[0] : '';
    const next = mapper.address(quote === '' ? value : value.slice(1, -1), false);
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
 * @param {Mapper} mapper
 * @returns {string[]}
 */
function rewriteFrontMatter(lines, mapper) {
  let inImages = false;
  let keyIndent = -1;
  return lines.map((line) => {
    const cover = /^(cover\s*:\s*)("[^"]*"|'[^']*'|[^\s#][^#]*?)(\s*(?:#.*)?)$/.exec(line);
    if (cover !== null) {
      inImages = false;
      const quote = quoteOf(cover[2]);
      const next = mapper.address(quote === '' ? cover[2] : cover[2].slice(1, -1), false);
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
    const next = mapper.key(written);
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
  const fromName = posix.basename(from);
  const toName = posix.basename(to);
  return rewriteWith(text, {
    address: (address) => retarget(address, from, to),
    key: (written) => {
      const next = normalizeImageKey(written) === from ? retarget(written, from, to) : null;
      // A bare file name also stands for the image in a sub-folder.
      if (next === null && !written.includes('/') && written === fromName && from !== fromName) return toName;
      return next;
    },
    attributes: ['poster'],
  });
}

/**
 * Whether an address is a path that is read from the post folder.
 *
 * @param {string} address
 * @returns {boolean}
 */
function isRelative(address) {
  return address !== '' && !/^[a-z][a-z0-9+.-]*:/i.test(address) && !/^[/#?\\]/.test(address);
}

/**
 * Moves the references of a flat post one folder down: every relative image
 * and link address, video `poster` and `src`, `cover` and key of `images:`
 * gets `../` in front, so it still points at the same file.
 *
 * @param {string} text Post text with LF line ends.
 * @returns {string}
 */
export function liftReferences(text) {
  const lift = (/** @type {string} */ address) => `../${address.replace(/^(?:\.\/)+/, '')}`;
  return rewriteWith(text, {
    address: (address) => (isRelative(address) ? lift(address) : null),
    key: (written) => (isRelative(written.trim()) ? lift(written.trim()) : null),
    attributes: ['poster', 'src'],
    links: true,
  });
}

/**
 * @param {string} text
 * @param {Mapper} mapper
 * @returns {string}
 */
function rewriteWith(text, mapper) {
  const lines = text.split('\n');
  let bodyAt = 0;
  if (lines[0] === '---') {
    const close = lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(line));
    if (close > 0) {
      bodyAt = close + 1;
      lines.splice(0, bodyAt, ...rewriteFrontMatter(lines.slice(0, bodyAt), mapper));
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
    let next = rewriteImages(line, mapper);
    if (/:{2,3}video\b/.test(next)) {
      next = rewriteAttributes(next, mapper);
      const open = next.lastIndexOf('{');
      videoOpen = open >= 0 && !next.includes('}', open);
    } else if (videoOpen) {
      // The attribute block of a directive may go on over several lines.
      next = rewriteAttributes(next, mapper);
      videoOpen = !next.includes('}');
    }
    lines[index] = next;
  }
  return lines.join('\n');
}
