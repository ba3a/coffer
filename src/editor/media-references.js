/**
 * The one check of every operation that changes the text of a document or moves
 * a file of it: whatever applied to a file before applies to the same file
 * after. It reads both texts as the build reads them (the front matter parser,
 * the Markdown parser, the key resolution of `images:`), so it does not depend
 * on the forms that a rewrite knows.
 *
 * `folderize.js` imports this, so only modules that are safe in an import cycle
 * may be imported here.
 */

import { existsSync, lstatSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import remarkDirective from 'remark-directive';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { SKIP, visit } from 'unist-util-visit';
import { isMap, isScalar, stringify } from 'yaml';

import { addressPath, referencedFile } from '../core/address.js';
import { readFrontMatter } from '../core/front-matter.js';
import { namesImage } from '../geo/map.js';
import { IMAGE_EXTENSIONS } from '../images/defaults.js';
import { listHtmlUrls } from '../html-urls.js';
import { findImageOverride, normalizeImageKey, readImageOverrides } from '../images/policy.js';
import { editFrontMatter } from './front-matter.js';
import { onDisk } from './local-path.js';
import { VIDEO_EXTENSIONS } from './names.js';

const MEDIA_EXTENSIONS = new Set([...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS]);
const UNREADABLE = 'The front matter has errors. Fix them first.';
const BAD_IMAGES = 'The "images:" settings in the front matter have errors. Fix them first.';

/**
 * @typedef {object} Reference
 * @property {string} address As the build reads it.
 * @property {string} where For messages.
 * @property {boolean} sure Whether it is an address for certain: of a link, an image or a video. Any other
 *   directive attribute is one only when it names a file.
 */

/**
 * @typedef {object} Text
 * @property {Record<string, unknown>} data The parsed front matter.
 * @property {Reference[]} addresses
 * @property {{ name: string, map: number }[]} photos The names in the `photos` lists of the maps.
 * @property {string[]} images The addresses of the images of the body.
 * @property {Map<string, import('../images/policy.js').ImageOverride> | null} overrides Null when `images:` has errors.
 */

const markdown = unified().use(remarkParse).use(remarkGfm).use(remarkDirective);

/**
 * Collects the addresses of a Markdown text. Code and `:::verbatim` blocks are
 * text, not references.
 *
 * @param {string} source
 * @param {string} where
 * @param {Text} into
 */
function readMarkdown(source, where, into) {
  visit(markdown.parse(source), (/** @type {any} */ node) => {
    if (node.type === 'containerDirective' && node.name === 'verbatim') return SKIP;
    if (node.type === 'link' || node.type === 'image' || node.type === 'definition') {
      into.addresses.push({ address: node.url, where, sure: true });
      if (node.type !== 'link') into.images.push(node.url);
    } else if (node.type === 'html') {
      const html = String(node.value).replace(/<!--[\s\S]*?(?:-->|$)/g, '');
      const objects = [...html.matchAll(/\sdata\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi)].map((match) => match[1] ?? match[2] ?? match[3] ?? '');
      for (const address of [...listHtmlUrls(html).map(({ url }) => url), ...objects]) into.addresses.push({ address, where, sure: true });
    } else if (/Directive$/.test(node.type)) {
      for (const [name, value] of Object.entries(node.attributes ?? {})) {
        if (typeof value !== 'string') continue;
        if (node.name === 'map' && name === 'photos') {
          const map = into.photos.length;
          for (const item of value.split(',')) into.photos.push({ name: item.trim(), map });
        } else {
          into.addresses.push({ address: value, where, sure: name === 'src' || name === 'poster' });
        }
      }
    }
    return undefined;
  });
}

/**
 * Every value of the front matter but `images:`, each with its place. A string
 * may name a file, and may hold Markdown.
 *
 * @param {unknown} value
 * @param {string[]} path
 * @param {Set<unknown>} open Collections above this one, as an alias may make a cycle.
 * @param {{ path: string[], value: unknown }[]} out
 */
function values(value, path, open, out) {
  if (typeof value !== 'object' || value === null || value instanceof Date) {
    out.push({ path, value });
    return;
  }
  if (open.has(value)) return;
  open.add(value);
  for (const [key, item] of Object.entries(value)) {
    if (path.length > 0 || key !== 'images') values(item, [...path, key], open, out);
  }
  open.delete(value);
}

/**
 * @param {string} file
 * @param {string} text
 * @returns {Text | null} Null when the front matter cannot be read.
 */
function read(file, text) {
  /** @type {string[]} */
  const errors = [];
  const parts = readFrontMatter(file, text, errors);
  if (parts === undefined && !errors.every((error) => error.includes(': front matter: missing'))) return null;
  let invalid = false;
  const overrides = readImageOverrides(parts?.data.images, () => {
    invalid = true;
  });
  /** @type {Text} */
  const found = { data: parts?.data ?? {}, addresses: [], photos: [], images: [], overrides: invalid ? null : overrides };
  readMarkdown(parts?.body ?? text, 'the text', found);
  return found;
}

/**
 * The file an address points at, as the build resolves it.
 *
 * @param {string} address
 * @param {string} file The document that holds it.
 * @returns {string | null}
 */
const pointsAt = (address, file) => referencedFile(file, address.trim());

/** @param {string | null} path */
function isFile(path) {
  if (path === null) return false;
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * @param {string} folder
 * @returns {string[]} The image and video files below the folder, without dot names and links. An `images:`
 *   entry applies to both.
 */
function mediaFiles(folder) {
  if (!existsSync(folder)) return [];
  return readdirSync(folder).flatMap((entry) => {
    if (entry.startsWith('.')) return [];
    const path = join(folder, entry);
    const stat = lstatSync(path);
    if (stat.isDirectory()) return mediaFiles(path);
    return stat.isFile() && MEDIA_EXTENSIONS.has(extname(entry).toLowerCase()) ? [path] : [];
  });
}

/** @param {string} folder @param {string} file */
const addressOf = (folder, file) => relative(folder, file).split(sep).join('/');

/**
 * The entry of `images:` that applies, looked up as the build does.
 *
 * @param {ReadonlyMap<string, import('../images/policy.js').ImageOverride>} images
 * @param {string} lookup The address without its query and fragment, or the path of a file.
 */
const settingsFor = (images, lookup) => findImageOverride(images, lookup)?.override ?? { location: null, camera: null };

/**
 * The addresses of a text: of its body and of every value of its front matter.
 *
 * @param {Text} found
 * @returns {Reference[]}
 */
function allAddresses(found) {
  /** @type {{ path: string[], value: unknown }[]} */
  const fields = [];
  values(found.data, [], new Set(), fields);
  const all = { ...found, addresses: [...found.addresses], photos: [...found.photos], images: [...found.images] };
  for (const { path, value } of fields) {
    if (typeof value !== 'string') continue;
    const where = `the field "${path[0]}"`;
    all.addresses.push({ address: value, where, sure: false });
    readMarkdown(value, where, all);
  }
  return all.addresses;
}

/**
 * What `images:` is looked up by, for each image and video of the document: the
 * files of the media folder, the files that a key names and the files that an
 * address points at.
 *
 * @param {string} file The document.
 * @param {Text} found Its text.
 * @param {string} [media] Folder of the media.
 * @returns {Map<string, Set<string>>} By the path of the file.
 */
function lookupsOf(file, found, media) {
  const folder = onDisk(dirname(file));
  /** @type {Map<string, Set<string>>} */
  const lookups = new Map();
  const add = (/** @type {string} */ path, /** @type {string} */ lookup) => lookups.set(path, (lookups.get(path) ?? new Set()).add(lookup));
  const named = [...(found.overrides?.keys() ?? [])].map((key) => resolve(folder, key)).filter(isFile);
  for (const path of [...(media === undefined ? [] : mediaFiles(media)), ...named].map(onDisk)) add(path, addressOf(folder, path));
  for (const { address } of allAddresses(found)) {
    const path = pointsAt(address, file);
    if (path !== null && isFile(path) && MEDIA_EXTENSIONS.has(extname(path).toLowerCase())) add(onDisk(path), addressPath(address.trim()));
  }
  return lookups;
}

/**
 * @param {ReadonlyMap<string, import('../images/policy.js').ImageOverride>} images
 * @param {Map<string, Set<string>>} lookups
 * @param {string} folder
 * @returns {Map<string, Set<string>>} For each key that the build applies to a file, the names of those files.
 */
function ownersIn(images, lookups, folder) {
  /** @type {Map<string, Set<string>>} */
  const owners = new Map();
  for (const [path, names] of lookups) {
    for (const name of names) {
      const key = findImageOverride(images, name)?.key;
      if (key !== undefined) owners.set(key, (owners.get(key) ?? new Set()).add(addressOf(folder, path)));
    }
  }
  return owners;
}

/**
 * What the names of a text apply to: the keys of `images:` and the `photos`
 * lists of the maps.
 *
 * @param {string} file The document.
 * @param {string} text Its text.
 * @param {string} [media] Folder of the media.
 * @param {ReadonlyMap<string, import('../images/policy.js').ImageOverride>} [entries] The `images:` entries, when they are
 *   not those of the front matter.
 * @returns {{ owners: Map<string, Set<string>>, files: string[], images: string[] }} `owners` has the files of each
 *   key, `files` all files, and `images` the addresses of the images of the body.
 */
export function namesOf(file, text, media, entries) {
  const found = read(file, text);
  if (found === null) return { owners: new Map(), files: [], images: [] };
  const folder = onDisk(dirname(file));
  const lookups = lookupsOf(file, found, media);
  return {
    owners: ownersIn(entries ?? found.overrides ?? new Map(), lookups, folder),
    files: [...lookups.keys()].map((path) => addressOf(folder, path)),
    images: found.images,
  };
}

/** @typedef {{ location?: string, camera?: string }} Settings */
/** @typedef {Map<string, Settings>} Entries The entries of `images:` to write, by key. */

/**
 * @param {import('../images/policy.js').ImageOverride} override
 * @returns {Settings}
 */
const settingsOf = ({ location, camera }) => ({ ...(location === null ? {} : { location }), ...(camera === null ? {} : { camera }) });

/** @param {Entries} entries @param {string} lookup @param {Settings} settings */
const need = (entries, lookup, settings) => entries.set(normalizeImageKey(lookup), settings);

/**
 * The text with entries written and others removed, as the author would do by hand.
 *
 * @param {string} text
 * @param {Entries} entries
 * @param {string[]} removed
 * @returns {string | null} Null when `images:` cannot be edited.
 */
function withEntries(text, entries, removed) {
  let possible = true;
  const next = editFrontMatter(text, (document) => {
    let images = /** @type {any} */ (document.get('images', true));
    if (images === undefined || (isScalar(images) && images.value === null)) {
      document.set('images', document.createNode({}));
      images = document.get('images', true);
    }
    if (!isMap(images)) {
      possible = false;
      return;
    }
    const keyOf = (/** @type {any} */ pair) => normalizeImageKey(String(isScalar(pair.key) ? pair.key.value : pair.key));
    images.items = images.items.filter((pair) => !removed.includes(keyOf(pair)));
    for (const [key, settings] of entries) {
      const pair = images.items.find((item) => keyOf(item) === key);
      if (pair === undefined) images.add(document.createPair(key, settings));
      else pair.value = document.createNode(settings);
    }
  });
  return possible ? next : null;
}

/**
 * @param {string} text
 * @returns {string | null} The text with `images:` written one entry on each line; null when it is so already.
 */
function inBlock(text) {
  let flow = false;
  const next = editFrontMatter(text, (document) => {
    const images = /** @type {any} */ (document.get('images', true));
    if (isMap(images) && images.flow === true) {
      images.flow = false;
      flow = true;
    }
  });
  return flow ? next : null;
}

/**
 * The entries that make an operation pass without changing what applies to any
 * other file. Nothing is advised that was not tried.
 *
 * @param {object} options
 * @param {string} options.file
 * @param {string} options.text
 * @param {string} [options.media]
 * @param {(base: string) => Entries | null} options.check What the operation needs when it starts from `base`: empty
 *   when it passes; null when no entry helps.
 * @param {string[]} [options.removed] Keys of no file, to be removed.
 * @returns {Entries | null}
 */
function entriesFor({ file, text, media, check, removed = [] }) {
  const original = read(file, text);
  if (original === null || original.overrides === null) return null;
  const lookups = lookupsOf(file, original, media);
  /** @type {Entries} */
  const entries = new Map();
  for (let round = 0; round < 4; round += 1) {
    const base = entries.size === 0 && removed.length === 0 ? text : withEntries(text, entries, removed);
    if (base === null) return null;
    const found = read(file, base);
    if (found === null || found.overrides === null) return null;
    const needs = check(base);
    if (needs === null) return null;
    let more = false;
    // An entry that is written must not reach another file.
    for (const names of lookups.values()) {
      for (const name of names) {
        const was = settingsFor(original.overrides, name);
        if (!entries.has(normalizeImageKey(name)) && !isDeepStrictEqual(was, settingsFor(found.overrides, name))) {
          need(entries, name, settingsOf(was));
          more = true;
        }
      }
    }
    if (!more && needs.size === 0) return entries;
    for (const [key, settings] of needs) {
      if (isDeepStrictEqual(entries.get(key), settings)) continue;
      entries.set(key, settings);
      more = true;
    }
    if (!more) return null;
  }
  return null;
}

/** @param {Entries} entries */
const shown = (entries) =>
  [...entries]
    .map(([key, settings]) => {
      const values = Object.entries(settings).map(([name, value]) => `${name}: ${value}`);
      return `"${stringify(key, { lineWidth: 0 }).trim()}: {${values.join(', ')}}"`;
    })
    .join(' and ');

/**
 * What the author can do so that the operation passes.
 *
 * @param {object} options
 * @param {string} options.file
 * @param {string} options.text
 * @param {string} [options.media]
 * @param {(base: string) => Entries | null} options.check As for {@link entriesFor}.
 * @param {string[]} [options.taken] Names that a file gets, which a key of no file would reach.
 * @returns {string | null}
 */
function adviceFor({ file, text, media, check, taken = [] }) {
  const block = inBlock(text);
  if (block !== null) {
    return entriesFor({ file, text: block, media, check }) === null ? null : 'Write "images:" with one entry on each line first, then try again.';
  }
  const { owners } = namesOf(file, text, media);
  const overrides = read(file, text)?.overrides;
  const removed = [...new Set(taken)].filter((key) => overrides?.has(key) === true && !owners.has(key));
  const entries = entriesFor({ file, text, media, check, removed });
  if (entries === null) return null;
  const steps = [];
  if (removed.length > 0) steps.push(`Remove from "images:" first: ${removed.map((key) => `"${key}"`).join(' and ')} (no file takes it).`);
  if (entries.size > 0) steps.push(`Write under "images:" first: ${shown(entries)}.`);
  return steps.length === 0 ? null : `${steps.join(' ')} Then try again.`;
}

/**
 * What a change of a document would break.
 *
 * @param {object} options
 * @param {string} options.file The document now.
 * @param {string} options.text Its text now.
 * @param {string} options.next The text after the change.
 * @param {string} [options.nextFile] The document after the change, when it moves.
 * @param {[string, string][]} [options.moves] The files that move, from and to.
 * @param {string} [options.media] Folder whose images must keep their settings, also the unused ones.
 * @param {(text: string) => import('../plugins/api.js').EditorPolicy | null} [options.policy] The policy of the kind.
 * @param {string} [options.except] The field of the front matter that the change is meant to write.
 * @param {(text: string) => string} [options.redo] Makes `next` from another `text`, to find what the author can do.
 * @returns {string | null} Why the change is refused; null when nothing that applies to a file changes.
 */
export function changeProblem(options) {
  const { file, text, nextFile = file, moves = [], media, redo } = options;
  const problem = difference(options);
  if (problem === null) return null;
  const { message, needs } = problem;
  const advice =
    redo === undefined
      ? null
      : adviceFor({
          file,
          text,
          media,
          check: (base) => {
            const left = difference({ ...options, text: base, next: redo(base) });
            return left === null ? new Map() : left.needs;
          },
          taken: moves.flatMap(([, to]) => [addressOf(dirname(file), to), basename(to)]),
        });
  if (needs === null) return advice === null ? message : `${message} ${advice}`;
  const hand = nextFile !== file ? 'Convert the document by hand.' : moves.length > 0 ? 'Change the front matter by hand, or pick another name.' : 'Change the front matter by hand first.';
  return `${message} ${advice ?? hand}`;
}

/**
 * @param {Parameters<typeof changeProblem>[0]} options
 * @returns {{ message: string, needs: Entries | null } | null} `needs` has the settings that would change, as they are
 *   now; null when the problem is another one.
 */
function difference({ file, text, next, nextFile = file, moves = [], media, policy, except }) {
  const refused = (/** @type {string} */ message) => ({ message, needs: null });
  const before = read(file, text);
  if (before === null) return refused(UNREADABLE);
  if (before.overrides === null) return refused(BAD_IMAGES);
  const after = read(nextFile, next);
  const hand = 'The editor cannot rewrite this form. Change it by hand first.';
  if (after === null || after.overrides === null) return refused(`The editor cannot rewrite the front matter of this document. ${hand}`);

  const folder = dirname(file);
  const nextFolder = dirname(nextFile);
  /** A path that a move makes: its own name counts, not that of a file that is there now. */
  const made = (/** @type {string} */ path) => join(onDisk(dirname(path)), basename(path));
  const moved = new Map([[file, nextFile], ...moves].map(([from, to]) => [onDisk(from), made(to)]));
  const destinations = new Set(moved.values());
  const afterMove = (/** @type {string} */ path) => moved.get(path) ?? path;

  /**
   * Whether an address after the change means what one before it meant.
   *
   * @param {string} was
   * @param {string} is
   */
  const same = (was, is, sure = false) => {
    const from = pointsAt(was, file);
    const to = pointsAt(is, nextFile);
    if (from !== null && to !== null && (destinations.has(made(to)) ? made(to) : onDisk(to)) === afterMove(onDisk(from))) return true;
    return was === is && (from === null || (!sure && !isFile(from)));
  };
  const stale = (/** @type {string} */ what, /** @type {string} */ where) =>
    `"${what}" in ${where} would not point at the same file after this change. The editor cannot rewrite it there. ${
      nextFile === file ? 'Change it by hand first.' : /\.gpx$/i.test(what) ? 'Move the track and convert the document by hand.' : 'Convert the document by hand.'
    }`;

  /** @type {[{ path: string[], value: unknown }[], { path: string[], value: unknown }[]]} */
  const lists = [[], []];
  values(before.data, [], new Set(), lists[0]);
  values(after.data, [], new Set(), lists[1]);
  const [old, fresh] = lists.map((list) => list.filter(({ path }) => path[0] !== except));
  const changed = 'The editor cannot rewrite the front matter without changing its meaning. Change it by hand first.';
  if (old === undefined || fresh === undefined || old.length !== fresh.length) return refused(changed);
  /** @type {[string, string][]} Each way an image or a video is referred to, before and after. */
  const references = [];
  for (const [index, { path, value }] of old.entries()) {
    const other = /** @type {{ path: string[], value: unknown }} */ (fresh[index]);
    if (!isDeepStrictEqual(path, other.path)) return refused(changed);
    const where = `the field "${path[0]}"`;
    if (typeof value !== 'string' || typeof other.value !== 'string') {
      if (!isDeepStrictEqual(value, other.value)) return refused(changed);
      continue;
    }
    // A value is an address as a whole, or a Markdown text that holds addresses.
    const held = [before, after].map((side, at) => {
      /** @type {Text} */
      const found = { ...side, addresses: [], photos: [], images: [] };
      readMarkdown(at === 0 ? value : /** @type {string} */ (other.value), where, found);
      return found;
    });
    const [was, is] = /** @type {[Text, Text]} */ (held);
    if (was.addresses.length === 0 && is.addresses.length === 0) {
      if (!same(value, other.value)) return refused(stale(value.trim(), where));
      // The cover, and other fields, take the settings of `images:` too.
      references.push([addressPath(value.trim()), addressPath(other.value.trim())]);
      continue;
    }
    before.addresses.push(...was.addresses);
    after.addresses.push(...is.addresses);
  }

  if (before.addresses.length !== after.addresses.length) return refused(changed);
  for (const [index, { address, where, sure }] of before.addresses.entries()) {
    const other = /** @type {Reference} */ (after.addresses[index]).address;
    if (!same(address, other, sure)) return refused(stale(address, where));
    references.push([addressPath(address), addressPath(other)]);
  }

  // A `photos` list of a map names images by their address or file name. The map shows what its names choose together.
  const maps = (/** @type {Text} */ side) => [...new Set(side.photos.map(({ map }) => map))];
  const chosen = (/** @type {Text} */ side, /** @type {number | undefined} */ map) =>
    side.images.flatMap((address, index) => (side.photos.some((photo) => photo.map === map && namesImage(photo.name, address)) ? [index] : []));
  const [mapsBefore, mapsAfter] = [maps(before), maps(after)];
  if (mapsBefore.length !== mapsAfter.length) return refused(changed);
  for (const [index, map] of mapsBefore.entries()) {
    const was = chosen(before, map);
    if (was.length > 0 && !isDeepStrictEqual(was, chosen(after, mapsAfter[index]))) {
      const names = before.photos.filter((photo) => photo.map === map).map(({ name }) => name);
      return refused(stale(names.join(', '), 'the "photos" list of a map'));
    }
  }

  const files = new Set(media === undefined ? [] : mediaFiles(media));
  for (const key of before.overrides.keys()) {
    // A key is a path, not an address.
    const named = resolve(folder, key);
    if (isFile(named)) files.add(named);
  }
  for (const path of files) {
    const real = onDisk(path);
    references.push([addressOf(folder, path), moved.has(real) ? addressOf(onDisk(nextFolder), afterMove(real)) : addressOf(nextFolder, path)]);
  }

  /** @typedef {ReadonlyMap<string, import('../images/policy.js').ImageOverride>} Overrides */
  /** @type {[Overrides, Overrides][]} The `images:` entries before and after, from each place they are read. */
  const sources = [[before.overrides, after.overrides]];
  const was = policy?.(text) ?? null;
  if (was !== null) {
    const is = policy?.(next) ?? null;
    const page = (/** @type {import('../plugins/api.js').EditorPolicy} */ { tags, location, camera }) => ({ tags, location, camera });
    if (is === null || !isDeepStrictEqual(page(was), page(is))) return refused(changed);
    sources.push([was.images, is.images]);
  }
  /** @type {Entries} */
  const needs = new Map();
  let first = null;
  for (const [old, fresh] of sources) {
    for (const [from, to] of references) {
      if (!isDeepStrictEqual(settingsFor(old, from), settingsFor(fresh, to))) {
        first ??= from;
        need(needs, from, settingsOf(settingsFor(before.overrides, from)));
      }
    }
  }
  if (first === null) return null;
  return { message: `The location and camera settings of "${first}" would change, as the editor cannot rewrite its "images:" entry.`, needs };
}

/**
 * Whether the setting of one image can be written: it must reach that image,
 * under every address the text gives it, and change no other file.
 *
 * @param {object} options
 * @param {string} options.file The document.
 * @param {string} options.text Its text now.
 * @param {(text: string) => string | null} options.apply Writes the setting into a text.
 * @param {string} options.media Folder of the media.
 * @param {string} options.target The image.
 * @param {'location' | 'camera'} options.setting
 * @param {string | null} options.value
 * @param {(text: string) => import('../plugins/api.js').EditorPolicy | null} options.policy The policy of the kind.
 * @returns {string | null} Why the change is refused.
 */
export function settingProblem({ file, text, apply, media, target, setting, value, policy }) {
  const before = read(file, text);
  if (before === null) return UNREADABLE;
  if (before.overrides === null) return BAD_IMAGES;
  const folder = onDisk(dirname(file));
  const wanted = onDisk(target);
  const other = setting === 'location' ? 'camera' : 'location';
  const unwritable = 'The editor cannot rewrite the front matter of this document. Change it by hand.';

  /**
   * What the setting would do wrong from `base`.
   *
   * @param {string} base
   * @returns {{ message: string, needs: Entries } | string | null}
   */
  const difference = (base) => {
    const next = apply(base);
    const from = read(file, base);
    const after = next === null ? null : read(file, next);
    const was = policy(base);
    const is = next === null ? null : policy(next);
    const images = from?.overrides;
    if (from === null || images === null || images === undefined || after === null || after.overrides === null || was === null || is === null) return unwritable;
    const lookups = lookupsOf(file, from, media);
    if (!lookups.has(wanted)) lookups.set(wanted, new Set([addressOf(folder, wanted)]));
    /** @type {Entries} */
    const needs = new Map();
    let message = null;
    for (const [path, names] of lookups) {
      for (const name of names) {
        const own = addressOf(folder, path);
        if (path !== wanted) {
          const same = isDeepStrictEqual(settingsFor(images, name), settingsFor(after.overrides, name)) && isDeepStrictEqual(settingsFor(was.images, name), settingsFor(is.images, name));
          if (same) continue;
          message ??= `This would also change the settings of "${own}".`;
          need(needs, name, settingsOf(settingsFor(images, name)));
        } else if (settingsFor(is.images, name)[setting] !== value || settingsFor(was.images, name)[other] !== settingsFor(is.images, name)[other]) {
          message ??= `The text refers to "${own}" as "${name}", and the "images:" entry does not work for that.`;
          need(needs, name, settingsOf({ ...settingsFor(images, name), [setting]: value }));
        }
      }
    }
    return message === null ? null : { message, needs };
  };

  const problem = difference(text);
  if (problem === null || typeof problem === 'string') return problem;
  const advice = adviceFor({
    file,
    text,
    media,
    check: (base) => {
      const left = difference(base);
      if (typeof left === 'string') return null;
      return left === null ? new Map() : left.needs;
    },
  });
  return `${problem.message} ${advice ?? 'Change the front matter by hand.'}`;
}

/**
 * What still uses a file that is to be deleted.
 *
 * @param {string} file The document.
 * @param {string} text Its text.
 * @param {string} target The file to delete.
 * @param {string} [media] Folder of the media.
 * @returns {{ message: string, entry: boolean } | null} Why the deletion is refused; `entry` when only an
 *   `images:` entry holds the file. An entry that applies to another file too is that file's to keep, so it does
 *   not hold this one.
 */
export function useProblem(file, text, target, media) {
  const refuse = (/** @type {string} */ message) => ({ message, entry: false });
  const found = read(file, text);
  if (found === null) return refuse(UNREADABLE);
  if (found.overrides === null) return refuse(BAD_IMAGES);
  const wanted = onDisk(target);
  // By its path below the document: a file name alone may be that of another file too.
  const address = addressOf(onDisk(dirname(file)), wanted);
  const used = allAddresses(found).find(({ address }) => {
    const path = pointsAt(address, file);
    return path !== null && onDisk(path) === wanted;
  });
  if (used !== undefined) return refuse(`"${address}" is used in ${used.where}. Remove the references first.`);
  // A name of a `photos` list chooses among the images of the text. One that chooses none is for the file of
  // that path, or else for a file of that name.
  const meant = (/** @type {string} */ photo) =>
    !found.images.some((image) => namesImage(photo, image)) &&
    namesImage(photo, address) &&
    (normalizeImageKey(photo) === address || !isFile(resolve(dirname(file), photo)));
  if (found.photos.some((photo) => meant(photo.name))) return refuse(`"${address}" is used in a map. Remove the references first.`);
  const entry = findImageOverride(found.overrides, address);
  if (entry === null || (entry.override.location === null && entry.override.camera === null)) return null;
  const owners = ownersIn(found.overrides, lookupsOf(file, found, media), onDisk(dirname(file))).get(entry.key);
  if ([...(owners ?? [])].some((owner) => owner !== address)) return null;
  return {
    entry: true,
    message:
      entry.key === address
        ? `"${address}" has an "images:" entry in the front matter. Remove it first.`
        : `"${address}" has the "images:" entry "${entry.key}" in the front matter. Remove it first.`,
  };
}
