import { posix } from 'node:path';

import { namesImage, normalizeAddress } from '../geo/map.js';
import { normalizeImageKey } from '../images/policy.js';
import { localPath } from './local-path.js';
import { namesOf } from './media-references.js';

/**
 * Rewrites every reference to one image file in a post text: Markdown images
 * (also in carousels), reference definitions, the `poster` of `::video` and
 * `:::video`, the fields of the front matter that name a file (`cover` of a
 * post), and the keys of `images:`.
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
 * @param {string} [file] The post file.
 * @returns {string | null} Null when the address points elsewhere.
 */
function retarget(address, from, to, file) {
  if (localPath(address, file) !== from) return null;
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
 * @property {(name: string) => string | null} photo What a name in the `photos` list of a map becomes, or null to keep it.
 * @property {string[]} attributes Directive attributes that hold an address.
 * @property {string[]} fields Front-matter keys whose value, or whose list items, are addresses.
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
 * The names in the `photos` list of a map.
 *
 * @param {string} line
 * @param {Mapper} mapper
 * @returns {string}
 */
function rewritePhotos(line, mapper) {
  return line.replace(/(\bphotos\s*=\s*)("[^"]*"|'[^']*')/g, (_, head, value) => {
    const names = value
      .slice(1, -1)
      .split(',')
      .map((/** @type {string} */ item) => {
        const name = item.trim();
        const next = name === '' ? null : mapper.photo(name);
        return next === null ? item : item.replace(name, () => next);
      });
    return `${head}${value[0]}${names.join(',')}${value[0]}`;
  });
}

/**
 * The quote character of a YAML scalar as written, or an empty string.
 *
 * @param {string} value
 * @returns {string}
 */
const quoteOf = (value) => (value[0] === '"' || value[0] === "'" ? value[0] : '');

/** A plain or quoted scalar, then the rest of its line. */
const SCALAR = /^("[^"]*"|'[^']*'|[^\s#[{|>&*-][^#]*?|-[^\s#][^#]*?)(\s*(?:#.*)?)$/;

/**
 * @param {string} written The scalar and the rest of its line.
 * @param {Mapper} mapper
 * @returns {string | null} The new text; null to keep it.
 */
function mapScalar(written, mapper) {
  const scalar = SCALAR.exec(written);
  if (scalar === null) return null;
  const quote = quoteOf(scalar[1]);
  // No address: YAML reads these as "no value".
  if (/^(?:null|~)$/i.test(scalar[1])) return null;
  const next = mapper.address(quote === '' ? scalar[1] : scalar[1].slice(1, -1), false);
  return next === null ? null : `${quote}${next}${quote}${scalar[2]}`;
}

/**
 * The value of a field: a scalar, or a flow list on one line.
 *
 * @param {string} value
 * @param {Mapper} mapper
 * @returns {string}
 */
function mapValue(value, mapper) {
  const list = /^\[(.*)\](\s*(?:#.*)?)$/.exec(value);
  if (list === null) return mapScalar(value, mapper) ?? value;
  const items = list[1].replace(/("[^"]*"|'[^']*'|[^,\s][^,]*?)(?=\s*(?:,|$))/g, (item) => mapScalar(item, mapper) ?? item);
  return `[${items}]${list[2]}`;
}

/**
 * @param {string[]} lines The lines of the front matter, with the dashes.
 * @param {Mapper} mapper
 * @returns {string[]}
 */
function rewriteFrontMatter(lines, mapper) {
  let inImages = false;
  let inList = false;
  let keyIndent = -1;
  return lines.map((line) => {
    const field = /^([^\s:#'"-][^:]*?)(\s*:)(\s.*|)$/.exec(line);
    if (field !== null) {
      inList = false;
      if (mapper.fields.includes(field[1])) {
        inImages = false;
        const [, space, value] = /** @type {RegExpExecArray} */ (/^(\s*)(.*)$/.exec(field[3]));
        inList = value === '' || value.startsWith('#');
        return inList ? line : `${field[1]}${field[2]}${space}${mapValue(value, mapper)}`;
      }
    }
    if (inList) {
      const item = /^(\s*-\s+)(.*)$/.exec(line);
      if (item !== null) return `${item[1]}${mapScalar(item[2], mapper) ?? item[2]}`;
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
 * @param {string[]} [fields] The front-matter keys that name a file.
 * @param {string} [file] The post file, so that an address is resolved as the build does from there. A key that
 *   names an image in a folder by its bare file name is only rewritten with it.
 * @param {string} [media] Folder of the media, whose files a key may apply to.
 * @returns {string} The text with every reference to `from` pointing at `to`.
 */
export function rewriteReferences(text, from, to, fields = ['cover'], file, media) {
  if (from === to) return text;
  const fromName = posix.basename(from);
  const toName = posix.basename(to);
  const { owners, files, images } = file === undefined ? { owners: new Map(), files: [], images: [] } : namesOf(file, text, media);
  const moved = images.map((address) => retarget(address, from, to, file) ?? address);
  const choice = (/** @type {string[]} */ addresses, /** @type {string} */ name) =>
    addresses.flatMap((address, index) => (namesImage(name, address) ? [index] : [])).join();
  return rewriteWith(text, {
    address: (address) => retarget(address, from, to, file),
    key: (written) => {
      const normal = normalizeImageKey(written);
      // A key is a path, not an address: it is compared as the build compares it.
      if (normal === from) return `${/^(?:\.\/)*/.exec(written)?.[0] ?? ''}${/%[0-9a-f]{2}/i.test(written) ? encodeURI(to) : to}`;
      // A bare file name also stands for the image in a sub-folder. It is rewritten when the build applies it to
      // that file and to no other. The new name must not take a file that has it already.
      const own = owners.get(normal);
      if (from === fromName || normal !== fromName || own?.size !== 1 || !own.has(from)) return null;
      const taken = files.some((other) => other !== from && posix.basename(other) === toName);
      return `${/^(?:\.\/)*/.exec(written)?.[0] ?? ''}${taken ? to : toName}`;
    },
    // A name of a map chooses images of the text, and it must choose the same ones after.
    photo: (name) => {
      const next = retarget(name, from, to, file);
      const chosen = choice(images, name);
      if (chosen === '') return next;
      for (const one of [next, name, name === fromName ? toName : null]) {
        if (one !== null && choice(moved, one) === chosen) return one === name ? null : one;
      }
      const all = chosen.split(',').map((index) => normalizeAddress(moved[Number(index)] ?? ''));
      return [...new Set(all)].join(', ');
    },
    attributes: ['poster'],
    fields,
    links: true,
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
 * @param {string[]} [fields] The front-matter keys that name a file.
 * @returns {string}
 */
export function liftReferences(text, fields = ['cover']) {
  const lift = (/** @type {string} */ address) => `../${address.replace(/^(?:\.\/)+/, '')}`;
  return rewriteWith(text, {
    address: (address) => (isRelative(address) ? lift(address) : null),
    key: (written) => (isRelative(written.trim()) ? lift(written.trim()) : null),
    // A bare name in a `photos` list still matches the image one folder up.
    photo: (name) => (name.includes('/') && isRelative(name) ? lift(name) : null),
    attributes: ['poster', 'src'],
    fields,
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
    if (/:{2,3}map\b/.test(next)) next = rewritePhotos(next, mapper);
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
