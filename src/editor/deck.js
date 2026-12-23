import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import sharp from 'sharp';
import { LineCounter, isMap, parseDocument } from 'yaml';

import { readFrontMatter } from '../core/front-matter.js';
import { isApng, readApngInfo } from '../images/apng.js';
import { IMAGE_EXTENSIONS, SHARP_IMAGE_FORMATS } from '../images/defaults.js';
import { decodeHeic, isHeic } from '../images/decode.js';
import { readOriginalMetadata } from '../images/metadata.js';
import { createPolicyResolver, normalizeImageKey } from '../images/policy.js';
import { MarkdownError, renderMarkdown } from '../markdown/render.js';
import { resolveVideoRules } from '../video/rules.js';
import { localPath } from './local-path.js';
import { namesOf } from './media-references.js';
import { VIDEO_EXTENSIONS } from './names.js';

export { localPath };

/**
 * The deck of a document: the image files in its media folder, with what the
 * engine says about their use. Nothing is stored; the folder is the only state.
 */

/** Formats of sharp that the build accepts. */
const FORMATS = new Set(SHARP_IMAGE_FORMATS);

/**
 * @typedef {object} DeckCard
 * @property {string} name Path below the folder of the document's file, with `/` as separator.
 * @property {number} bytes
 * @property {number} width Upright width.
 * @property {number} height Upright height.
 * @property {number[]} used 1-based lines of the post file that refer to the image, ascending; empty when unused.
 * @property {boolean} cover Whether the image is the cover of the post.
 * @property {boolean} gps Whether the original holds a position.
 * @property {boolean} animated Whether the original is an animation: a GIF, APNG or WebP of more than one frame.
 * @property {{ location: string, camera: string } | null} policy The metadata policy that applies; null when the policy settings are wrong.
 * @property {true} [noCover] Set when the kind of the document has no cover.
 */

/**
 * @typedef {object} Deck
 * @property {DeckCard[]} images Unused first, then by name.
 * @property {DeckVideo[]} videos `.mp4` and `.webm` files, by name; they are not cards.
 * @property {string[]} [files] The other files, by name, for the picker of a `file` field. Only with such a field.
 */

/**
 * @typedef {object} DeckVideo
 * @property {string} name Path below the post folder, with `/` as separator.
 * @property {number} bytes
 * @property {number[]} used 1-based lines of the post file whose `::video` or `:::video` plays the file, ascending; empty when unused.
 */

/**
 * @typedef {object} DeckSite
 * @property {string} [timezone]
 * @property {{ default: string, camera: string }} [location] The site's metadata policy (default: strip).
 * @property {import('../video/rules.js').SiteVideoConfig} [video]
 */

/** What is read from a file once, kept while its size and time stay the same. */
const facts = new Map();

/** @typedef {{ width: number, height: number, gps: boolean, animated: boolean }} FileFacts */

/**
 * The upright size of one frame of an APNG and whether it has more than one
 * frame. libvips reads an APNG as a still, so its chunks are read here. A
 * damaged APNG is still taken as an animation: it has an `acTL` chunk.
 *
 * @param {Buffer} bytes
 * @returns {{ width: number, height: number, animated: boolean } | null} Null when the chunks cannot be read.
 */
function apngFacts(bytes) {
  try {
    const info = readApngInfo(bytes);
    return { width: info.width, height: info.height, animated: info.frames > 1 };
  } catch {
    return null;
  }
}

/**
 * Reads what the deck needs of an image file, judged by content like the build:
 * HEIC by its `ftyp` box, an APNG by its chunks, the rest by sharp. Undefined
 * for any other file.
 *
 * @param {string} file
 * @param {number} size
 * @param {number} mtimeMs
 * @returns {Promise<FileFacts | undefined>}
 */
async function readFacts(file, size, mtimeMs) {
  const key = `${file}\n${size}\n${mtimeMs}`;
  if (facts.has(key)) return facts.get(key);
  const bytes = readFileSync(file);
  /** @type {FileFacts | undefined} */
  let found;
  try {
    if (isHeic(bytes)) {
      const decoded = await decodeHeic(bytes);
      found = { width: decoded.width, height: decoded.height, gps: false, animated: false };
    } else {
      const metadata = await sharp(bytes).metadata();
      if (metadata.format !== undefined && FORMATS.has(metadata.format) && metadata.width && metadata.height) {
        const turned = (metadata.orientation ?? 1) >= 5;
        found = {
          width: turned ? metadata.height : metadata.width,
          height: turned ? metadata.width : metadata.height,
          gps: false,
          // sharp counts the frames of a GIF and a WebP, but not of an APNG.
          animated: (metadata.pages ?? 1) > 1,
        };
        if (isApng(bytes)) found = { ...found, animated: true, ...apngFacts(bytes) };
      }
    }
    if (found !== undefined) found.gps = (await readOriginalMetadata(bytes)).gps !== null;
  } catch {
    found = undefined;
  }
  if (facts.size > 2000) facts.clear();
  facts.set(key, found);
  return found;
}

/**
 * Lists the files below a folder, without dot names and links.
 *
 * @param {string} folder
 * @param {string} [prefix]
 * @returns {{ name: string, path: string, bytes: number, mtimeMs: number }[]}
 */
function walk(folder, prefix = '') {
  /** @type {{ name: string, path: string, bytes: number, mtimeMs: number }[]} */
  const found = [];
  for (const entry of readdirSync(folder)) {
    if (entry.startsWith('.')) continue;
    const path = join(folder, entry);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) found.push(...walk(path, `${prefix}${entry}/`));
    else if (stat.isFile()) found.push({ name: `${prefix}${entry}`, path, bytes: stat.size, mtimeMs: stat.mtimeMs });
  }
  return found;
}

/**
 * @param {string} text
 * @returns {string} The text as a literal in a regular expression.
 */
const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * @param {string[]} head The lines of the front matter, with its two `---` lines.
 * @returns {Map<string, number>} The 1-based line of each entry of the `images:` map, by its normalized key.
 */
function imageKeyLines(head) {
  const close = head.findIndex((line, index) => index > 0 && /^(?:---|\.\.\.)\s*$/.test(line));
  const lineCounter = new LineCounter();
  const images = parseDocument(head.slice(1, close).join('\n'), { lineCounter, uniqueKeys: false }).get('images', true);
  /** @type {Map<string, number>} */
  const lines = new Map();
  if (!isMap(images)) return lines;
  for (const { key } of /** @type {any} */ (images).items) {
    // One more line for the opening `---`.
    lines.set(normalizeImageKey(String(key.value)), lineCounter.linePos(key.range[0]).line + 1);
  }
  return lines;
}

/**
 * The references of a document text, as the engine reads them: its body, the
 * fields that name a file, the cover and the `images:` map.
 *
 * @param {import('./media-document.js').MediaDocument} document
 * @param {string} text
 * @param {import('../plugins/api.js').EditorPolicy} policy
 * @param {import('../video/rules.js').SiteVideoConfig | undefined} video The site's video settings.
 * @returns {Promise<{ cover: string | null, refs: { path: string, line: number }[] }>}
 */
async function referencesOf(document, text, policy, video) {
  const parts = readFrontMatter(document.file, text, []);
  if (parts === undefined) return { cover: null, refs: [] };
  const { data, body, bodyLine } = parts;
  /** @type {{ path: string, line: number }[]} */
  const refs = [];
  /**
   * @param {string} address
   * @param {number} line
   */
  const add = (address, line) => {
    const path = localPath(address, document.file);
    if (path !== null) refs.push({ path, line });
  };
  /**
   * @param {string} markdown
   * @param {number} startLine
   */
  const read = async (markdown, startLine) => {
    try {
      const rendered = await renderMarkdown(markdown, {
        file: document.file,
        startLine,
        // A local video is taken as present: only the references matter here.
        video: { locateFile: (src) => src, ...(video === undefined ? {} : { rules: resolveVideoRules(video) }) },
      });
      for (const link of rendered.links) if (link.kind === 'image') add(link.url, link.line);
      for (const found of rendered.videos) {
        if (found.poster !== null) add(found.poster, found.line);
        if (found.provider === 'file') add(found.src, found.line);
      }
    } catch (error) {
      if (!(error instanceof MarkdownError)) throw error;
    }
  };
  await read(body, bodyLine);

  const head = text.split('\n').slice(0, Math.max(0, bodyLine - 1));
  /**
   * @param {string} key
   * @returns {number}
   */
  const lineOf = (key) => {
    const pattern = new RegExp(`^${literal(key)}\\s*:`);
    const at = head.findIndex((line) => pattern.test(line));
    return at < 0 ? 1 : at + 1;
  };
  const value = document.coverField === null ? undefined : data[document.coverField];
  const cover = typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
  if (cover !== null) add(cover, lineOf(/** @type {string} */ (document.coverField)));
  for (const { key, type } of document.fields) {
    const written = data[key];
    if (type === 'markdown') {
      if (typeof written === 'string') await read(written, lineOf(key));
      continue;
    }
    for (const address of Array.isArray(written) ? written : [written]) {
      if (typeof address === 'string' && key !== document.coverField) add(address, lineOf(key));
    }
  }
  const imagesLine = lineOf('images');
  const imageLines = imageKeyLines(head);
  const { owners } = namesOf(document.file, text, document.mediaDir, policy.images);
  for (const [key, { location, camera }] of policy.images) {
    // An entry that sets nothing only keeps a bare key away from a file, and one that applies to several files
    // stays when one of them goes: neither is a use.
    const [owner, ...others] = owners.get(key) ?? [];
    if ((location === null && camera === null) || owner === undefined || others.length > 0) continue;
    refs.push({ path: owner, line: imageLines.get(key) ?? imagesLine });
  }
  return { cover, refs };
}

/**
 * Lists the deck of a document.
 *
 * A flat document has no folder of its own, so its deck is empty.
 *
 * @param {object} options
 * @param {import('./media-document.js').MediaDocument} options.document
 * @param {DeckSite} [options.site]
 * @param {string} [options.root] Folder that the file name in policy messages is shown relative to.
 * @returns {Promise<Deck>}
 */
export async function listDeck({ document, site = {}, root = document.mediaDir }) {
  if (document.flat || !existsSync(document.mediaDir)) return { images: [], videos: [] };
  const text = readFileSync(document.file, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const context = document.policy(text);
  const { cover: coverAddress, refs } = context === null ? { cover: null, refs: [] } : await referencesOf(document, text, context, site.video);

  const files = walk(document.mediaDir, document.prefix).filter((file) => file.name !== `${document.prefix}index.md`);
  /** @type {DeckVideo[]} */
  const videos = files
    .filter((file) => VIDEO_EXTENSIONS.includes(posix.extname(file.name).toLowerCase()))
    .map((file) => ({
      name: file.name,
      bytes: file.bytes,
      used: [...new Set(refs.filter((ref) => ref.path === file.name).map((ref) => ref.line))].sort((a, b) => a - b),
    }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  /** @type {((post: import('../images/policy.js').PolicyPost, image?: string) => import('../images/policy.js').ImagePolicy) | null} */
  let resolve = null;
  if (context !== null) {
    try {
      resolve = createPolicyResolver({ site: site.location ?? { default: 'strip', camera: 'strip' }, tags: context.tagPolicies });
    } catch {
      resolve = null;
    }
  }
  const shownFile = relative(root, document.file).split(sep).join('/');

  /** @type {DeckCard[]} */
  const images = [];
  for (const file of files) {
    const extension = posix.extname(file.name).toLowerCase();
    if (!IMAGE_EXTENSIONS.includes(extension)) continue;
    const found = await readFacts(file.path, file.bytes, file.mtimeMs);
    if (found === undefined) continue;
    const used = [
      ...new Set(
        refs
          .filter((ref) => ref.path === file.name || normalizeImageKey(ref.path) === file.name)
          .map((ref) => ref.line),
      ),
    ].sort((a, b) => a - b);
    const cover = coverAddress !== null && localPath(coverAddress, document.file) === file.name;
    /** @type {DeckCard['policy']} */
    let policy = null;
    if (context !== null && resolve !== null) {
      try {
        const decided = resolve({ file: shownFile, tags: context.tags, location: context.location, camera: context.camera, images: context.images }, file.name);
        policy = { location: decided.location.value, camera: decided.camera.value };
      } catch {
        policy = null;
      }
    }
    images.push({
      name: file.name,
      bytes: file.bytes,
      width: found.width,
      height: found.height,
      used,
      cover,
      gps: found.gps,
      animated: found.animated,
      policy,
      ...(document.coverField === null ? { noCover: /** @type {const} */ (true) } : {}),
    });
  }
  images.sort((a, b) => Number(a.used.length > 0) - Number(b.used.length > 0) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  if (!document.fields.some(({ type }) => type === 'file')) return { images, videos };
  // A download such as a PDF: the editor uploads none, but a field can name one that was copied here.
  const media = [...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS, '.md'];
  const others = files
    .map(({ name }) => name)
    .filter((name) => !media.includes(posix.extname(name).toLowerCase()))
    .sort();
  return { images, videos, files: others };
}
