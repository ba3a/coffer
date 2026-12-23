/**
 * Builds the sites of the same-output test (`specs/plugins.md` section 15.1)
 * and lists the output files with their SHA-256.
 */

import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

import { buildSites } from '../../src/build.js';
import { loadConfig } from '../../src/config.js';
import { readVersion } from '../../src/version.js';
import { fakeFfmpeg } from '../helpers/ffmpeg.js';
import { writeFixtures } from './fixtures.js';

/** The committed reference list. */
export const REFERENCE_FILE = fileURLToPath(new URL('../fixtures/same-output.json', import.meta.url));

/** The "now" of every build: what `--now 2026-06-01T12:00:00Z` gives. */
const NOW = '2026-06-01T12:00:00Z';

/** The clock of every build: the `builtAt` of `build-info.json`. */
const CLOCK = new Date('2026-06-02T00:00:00Z');

/** Extensions of the outputs that are the same text on every platform. */
export const TEXT = new Set(['', '.css', '.geojson', '.gpx', '.html', '.js', '.json', '.md', '.svg', '.txt', '.xml']);

/** Extensions of the outputs that may differ between platforms. A new extension goes into one of the two sets. */
export const BINARY = new Set(['.docx', '.ico', '.jpg', '.mp4', '.pagefind', '.pf_filter', '.pf_fragment', '.pf_index', '.pf_meta', '.png', '.ttf', '.webm', '.webp']);

/** The scripts and styles that Pagefind brings: its package for each platform has its own build of them. */
const PAGEFIND_ASSET = /\/pagefind\/pagefind-[^/]+\.(?:css|js)$/;

/**
 * Whether an output file may differ between platforms.
 *
 * @param {string} file
 * @returns {boolean}
 */
export function mayDiffer(file) {
  return BINARY.has(extname(file)) || PAGEFIND_ASSET.test(file);
}

/**
 * The entries of a ZIP file, by name.
 *
 * @param {Buffer} zip
 * @returns {[string, Buffer][]}
 */
function unzip(zip) {
  const end = zip.lastIndexOf('PK\x05\x06', undefined, 'latin1');
  /** @type {[string, Buffer][]} */
  const entries = [];
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left -= 1) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    entries.push([name, method === 0 ? data : inflateRawSync(data)]);
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return entries;
}

/**
 * The content of a DOCX file without what differs between two builds of one
 * CV: the times of the ZIP entries and of the document, and the random ids of
 * the relationships.
 *
 * @param {Buffer} docx
 * @returns {Buffer}
 */
function canonicalDocx(docx) {
  const entries = unzip(docx).sort(([a], [b]) => (a < b ? -1 : 1));
  /** @type {Map<string, string>} */
  const ids = new Map();
  const document = entries.find(([name]) => name === 'word/document.xml')?.[1].toString('utf8') ?? '';
  for (const [, id] of document.matchAll(/r:id="([^"]+)"/g)) {
    if (!ids.has(id)) ids.set(id, `link-${ids.size + 1}`);
  }
  return Buffer.concat(
    entries.map(([name, data]) => {
      let content = data;
      if (name.endsWith('.xml') || name.endsWith('.rels')) {
        const text = data
          .toString('utf8')
          .replace(/(<dcterms:(created|modified)[^>]*>)[^<]*/g, '$1')
          .replace(/(r:id|Id)="([^"]+)"/g, (all, key, id) => (ids.has(id) ? `${key}="${ids.get(id)}"` : all));
        content = Buffer.from(text);
      }
      return Buffer.concat([Buffer.from(`\n== ${name}\n`), content]);
    }),
  );
}

/**
 * The bytes of an output file as they are compared: without the version of the
 * engine and without the times of a DOCX file.
 *
 * @param {string} file Its name.
 * @param {Buffer} bytes
 * @param {string} [version] The version of the engine that built it.
 * @returns {Buffer}
 */
export function normalize(file, bytes, version = readVersion()) {
  const extension = extname(file);
  if (extension === '.docx') return canonicalDocx(bytes);
  if (extension !== '.json' && extension !== '.xml') return bytes;
  const text = bytes
    .toString('utf8')
    .replaceAll(`"version": "${version}"`, '"version": "0.0.0"')
    .replaceAll(`"engineVersion": "${version}"`, '"engineVersion": "0.0.0"')
    .replaceAll(`<generator version="${version}">`, '<generator version="0.0.0">');
  return Buffer.from(text);
}

/**
 * The SHA-256 of every file below a folder.
 *
 * @param {string} directory
 * @returns {Map<string, string>} By path, with `/`.
 */
export function hashTree(directory) {
  /** @type {Map<string, string>} */
  const hashes = new Map();
  const files = readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => join(entry.parentPath, entry.name));
  for (const file of files) {
    const name = relative(directory, file).split(sep).join('/');
    hashes.set(name, createHash('sha256').update(normalize(name, readFileSync(file))).digest('hex'));
  }
  return hashes;
}

/**
 * The preview of every remote video: the title and a committed picture, so that
 * no build uses the network.
 *
 * @type {typeof fetch}
 */
const videoFetch = async (input) => {
  const url = String(input);
  if (url.startsWith('https://img.') || url.startsWith('https://thumbs.example/')) {
    const picture = readFileSync(new URL('../../example/content/journal/photos/ridge.jpg', import.meta.url));
    return new Response(picture, { headers: { 'content-type': 'image/jpeg' } });
  }
  return Response.json({ title: 'A film', thumbnail_url: 'https://thumbs.example/film.jpg' });
};

/**
 * Git that finds no repository. The folder of a docs source can be inside one
 * (the example's is inside this repository), and the output would then carry
 * its commit and whether it has changes.
 *
 * @type {import('../../src/core/sources.js').FetchOptions['exec']}
 */
const noRepository = async () => ({ code: 128, stdout: '', stderr: '', timedOut: false });

/**
 * Builds the example site and the fixture sites into a temporary directory,
 * passes it to `body` and removes it.
 *
 * @template T
 * @param {(out: string) => T} body `out` holds `{build}/{site}/...`.
 * @returns {Promise<T>}
 */
export async function withBuilds(body) {
  const work = mkdtempSync(join(tmpdir(), 'coffer-same-output-'));
  try {
    const out = join(work, 'out');
    for (const { id, configPath, drafts } of writeFixtures(join(work, 'sites'))) {
      await buildSites(loadConfig({ configPath }), {
        out: join(out, id),
        drafts,
        nowFlag: NOW,
        env: {},
        clock: () => CLOCK,
        cacheDir: join(work, 'cache', id),
        reportDir: join(work, 'report', id),
        videoFetch: { fetch: videoFetch },
        docsFetch: { exec: noRepository },
        // A fake, so that a machine with ffmpeg and one without agree.
        ffmpeg: fakeFfmpeg().runner,
      });
    }
    return body(out);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/**
 * The reference list. A hash that differs between platforms is an object with
 * one hash for each platform.
 *
 * @typedef {object} Reference
 * @property {string} platform The platform that made the single hashes.
 * @property {Record<string, string | Record<string, string>>} files By `{build}/{site}/{path}`.
 */

/**
 * @param {Reference} reference
 * @param {Map<string, string>} hashes
 * @param {string} [platform]
 * @returns {string[]} One line for each file that is not as listed, sorted.
 */
export function differences(reference, hashes, platform = process.platform) {
  const lines = [];
  for (const [file, entry] of Object.entries(reference.files)) {
    const hash = hashes.get(file);
    const expected = typeof entry === 'string' ? entry : entry[platform];
    if (hash === undefined) lines.push(`${file}: not written`);
    else if (expected === undefined) lines.push(`${file}: no hash for ${platform}`);
    else if (hash !== expected) lines.push(`${file}: changed`);
  }
  for (const file of hashes.keys()) {
    if (!Object.hasOwn(reference.files, file)) lines.push(`${file}: not in the list`);
  }
  return lines.sort();
}

/**
 * A new list from the hashes of one platform. The hashes of other platforms
 * stay for a file whose hash did not change.
 *
 * @param {Reference | undefined} previous The list so far.
 * @param {Map<string, string>} hashes
 * @param {string} platform
 * @returns {{ reference: Reference, dropped: string[] }} `dropped` has one line for each file that lost the hashes of other platforms.
 */
export function makeReference(previous, hashes, platform) {
  /** @type {Reference['files']} */
  const files = {};
  /** @type {string[]} */
  const dropped = [];
  const names = new Set([...hashes.keys(), ...Object.keys(previous?.files ?? {})]);
  for (const file of [...names].sort()) {
    const hash = hashes.get(file);
    const entry = previous?.files[file];
    const kept = typeof entry === 'object' && entry[platform] === hash;
    if (typeof entry === 'object' && !kept) {
      const others = Object.keys(entry).filter((name) => name !== platform);
      if (others.length > 0) dropped.push(`${file}: dropped the hashes of ${others.join(', ')}`);
    }
    if (hash !== undefined) files[file] = kept ? entry : hash;
  }
  return { reference: { platform, files }, dropped };
}

/**
 * Adds the hashes of another platform to a list. Only a binary file and an asset of Pagefind may differ.
 *
 * @param {Reference} reference
 * @param {Map<string, string>} hashes
 * @param {string} platform
 * @returns {Reference}
 * @throws {Error} When the platform made the list, the files are not the same, or a file differs that must not.
 */
export function addPlatform(reference, hashes, platform) {
  if (platform === reference.platform) {
    throw new Error(`${platform} made the list: run without --add-platform to replace its hashes`);
  }
  const wrong = differences(reference, hashes, platform).filter((line) => {
    const file = line.slice(0, line.lastIndexOf(': '));
    return !mayDiffer(file) || !hashes.has(file) || !Object.hasOwn(reference.files, file);
  });
  if (wrong.length > 0) throw new Error(`only binary files and assets of Pagefind may differ between platforms:\n${wrong.join('\n')}`);
  /** @type {Reference['files']} */
  const files = {};
  for (const [file, entry] of Object.entries(reference.files)) {
    const hash = /** @type {string} */ (hashes.get(file));
    if (typeof entry !== 'string') files[file] = { ...entry, [platform]: hash };
    else files[file] = entry === hash ? entry : { [reference.platform]: entry, [platform]: hash };
  }
  return { platform: reference.platform, files };
}
