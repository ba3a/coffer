import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, posix, relative, sep } from 'node:path';
import sharp from 'sharp';

import { PostError, parsePostSource } from '../plugins/blogs/posts.js';
import { loadTagMeta } from '../plugins/blogs/tags.js';
import { isApng, readApngInfo } from '../images/apng.js';
import { IMAGE_EXTENSIONS, SHARP_IMAGE_FORMATS } from '../images/defaults.js';
import { decodeHeic, isHeic } from '../images/decode.js';
import { readOriginalMetadata } from '../images/metadata.js';
import { createPolicyResolver, findImageOverride, normalizeImageKey } from '../images/policy.js';
import { MarkdownError, renderMarkdown } from '../markdown/render.js';
import { resolveVideoRules } from '../video/rules.js';
import { VIDEO_EXTENSIONS } from './names.js';

/**
 * The deck of a post: the image files in its folder, with what the engine says
 * about their use. Nothing is stored; the folder is the only state.
 */

/** Formats of sharp that the build accepts. */
const FORMATS = new Set(SHARP_IMAGE_FORMATS);

/**
 * @typedef {object} DeckCard
 * @property {string} name Path below the post folder, with `/` as separator.
 * @property {number} bytes
 * @property {number} width Upright width.
 * @property {number} height Upright height.
 * @property {number[]} used 1-based lines of the post file that refer to the image, ascending; empty when unused.
 * @property {boolean} cover Whether the image is the cover of the post.
 * @property {boolean} gps Whether the original holds a position.
 * @property {boolean} animated Whether the original is an animation: a GIF, APNG or WebP of more than one frame.
 * @property {{ location: string, camera: string } | null} policy The metadata policy that applies; null when the policy settings are wrong.
 */

/**
 * @typedef {object} Deck
 * @property {DeckCard[]} images Unused first, then by name.
 * @property {DeckVideo[]} videos `.mp4` and `.webm` files, by name; they are not cards.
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
 * The file below the post folder that an address in the post points at.
 *
 * @param {string} address As written in the post.
 * @returns {string | null} Path below the post folder with `/`, or null for a remote or outside address.
 */
export function localPath(address) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(address) || address.startsWith('/') || address.startsWith('//')) return null;
  const cut = address.search(/[?#]/);
  let path = cut < 0 ? address : address.slice(0, cut);
  try {
    path = decodeURIComponent(path);
  } catch {
    // Keep the address as written.
  }
  const normal = posix.normalize(path.replaceAll('\\', '/'));
  if (normal === '' || normal === '.' || normal.startsWith('../') || normal === '..') return null;
  return normal;
}

/**
 * The references of a post text, as the engine reads them.
 *
 * @param {{ file: string, text: string, slug: string, kind: 'folder' | 'file', dir: string }} source
 * @param {string | undefined} timezone
 * @param {import('../video/rules.js').SiteVideoConfig | undefined} video The site's video settings.
 * @returns {Promise<{ post: import('../plugins/blogs/posts.js').Post | null, refs: { path: string, line: number }[] }>}
 */
async function referencesOf(source, timezone, video) {
  /** @type {import('../plugins/blogs/posts.js').Post | null} */
  let post = null;
  try {
    post = parsePostSource(source, { timezone });
  } catch (error) {
    if (!(error instanceof PostError)) throw error;
    return { post: null, refs: [] };
  }
  /** @type {{ path: string, line: number }[]} */
  const refs = [];
  /**
   * @param {string} address
   * @param {number} line
   */
  const add = (address, line) => {
    const path = localPath(address);
    if (path !== null) refs.push({ path, line });
  };

  try {
    const rendered = await renderMarkdown(post.body, {
      file: source.file,
      startLine: post.bodyLine,
      // A local video is taken as present: only the references matter here.
      video: { locateFile: (src) => src, ...(video === undefined ? {} : { rules: resolveVideoRules(video) }) },
    });
    for (const link of rendered.links) if (link.kind === 'image') add(link.url, link.line);
    for (const video of rendered.videos) {
      if (video.poster !== null) add(video.poster, video.line);
      if (video.provider === 'file') add(video.src, video.line);
    }
  } catch (error) {
    if (!(error instanceof MarkdownError)) throw error;
  }

  const lines = source.text.split('\n');
  const head = lines.slice(0, Math.max(0, post.bodyLine - 1));
  /**
   * @param {RegExp} pattern
   * @param {number} [fallback]
   * @returns {number}
   */
  const lineOf = (pattern, fallback = 1) => {
    const at = head.findIndex((line) => pattern.test(line));
    return at < 0 ? fallback : at + 1;
  };
  if (post.cover !== null) add(post.cover, lineOf(/^cover\s*:/));
  const imagesLine = lineOf(/^images\s*:/);
  for (const key of post.images.keys()) {
    const at = head.findIndex((line, index) => index + 1 > imagesLine - 1 && line.includes(key.slice(key.lastIndexOf('/') + 1)));
    refs.push({ path: key, line: at < 0 ? imagesLine : at + 1 });
  }
  return { post, refs };
}

/**
 * Lists the deck of a post.
 *
 * A flat post has no folder of its own, so its deck is empty.
 *
 * @param {object} options
 * @param {{ file: string, slug: string, kind: 'folder' | 'file', dir: string }} options.source The post.
 * @param {DeckSite} [options.site]
 * @param {string} [options.blogDir] Folder of the blog, where `tags.yaml` lives.
 * @param {string} [options.root] Folder that the file name in policy messages is shown relative to.
 * @returns {Promise<Deck>}
 */
export async function listDeck({ source, site = {}, blogDir = dirname(source.dir), root = source.dir }) {
  if (source.kind !== 'folder') return { images: [], videos: [] };
  const text = readFileSync(source.file, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const { post, refs } = await referencesOf({ ...source, text }, site.timezone, site.video);

  const files = walk(source.dir).filter((file) => file.name !== 'index.md');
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
  if (post !== null) {
    let tags = new Map();
    try {
      tags = loadTagMeta(blogDir).meta;
    } catch {
      // A broken tags.yaml is the build's to report.
    }
    try {
      resolve = createPolicyResolver({ site: site.location ?? { default: 'strip', camera: 'strip' }, tags });
    } catch {
      resolve = null;
    }
  }
  const shownFile = relative(root, source.file).split(sep).join('/');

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
    // A key of `images:` may be a bare name that also stands for a file in a subfolder.
    if (post !== null && post.images.size > 0) {
      const override = findImageOverride(post.images, file.name);
      if (override !== null) {
        for (const ref of refs) {
          if (ref.path === override.key && !used.includes(ref.line)) used.push(ref.line);
        }
        used.sort((a, b) => a - b);
      }
    }
    const cover = post?.cover != null && localPath(post.cover) === file.name;
    /** @type {DeckCard['policy']} */
    let policy = null;
    if (post !== null && resolve !== null) {
      try {
        const decided = resolve({ file: shownFile, tags: post.tags, location: post.location, camera: post.camera, images: post.images }, file.name);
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
    });
  }
  images.sort((a, b) => Number(a.used.length > 0) - Number(b.used.length > 0) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { images, videos };
}
