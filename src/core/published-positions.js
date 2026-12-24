/**
 * The last check of a build: no published file holds a position that the
 * site's `location.default` does not allow.
 *
 * The image and video pipelines apply the location policy to what they write.
 * Every other file is copied as it is: theme and plugin assets, brand files,
 * fonts, documentation references, SVG files and what a plugin writes itself.
 * This check reads those files, so a new way to publish a file cannot skip it.
 * It fails the build and changes nothing, because a silent removal would lose
 * data of the file.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import exifr from 'exifr';

import { isCoarse, readOriginalMetadata } from '../images/metadata.js';
import { isPictureFtyp, mediaKindOf } from '../media-content.js';
import { startsAsMp4, startsAsWebm } from '../video/content.js';
import { applyVideoLocationPolicy, isVideoLocationError } from '../video/location.js';

/** @typedef {'strip' | 'coarse' | 'keep'} LocationPolicy */

/** Text files that can hold a picture as a `data:` address. */
const DOCUMENTS = new Set(['.css', '.htm', '.html', '.svg']);

/** A position in XMP, the text form of metadata that any format can hold. */
const XMP_POSITION = /\bGPS(?:Dest)?(?:Latitude|Longitude)\s*(?:=\s*["']|>)\s*[-+]?\d/;

/** A picture or a video inside a text file. */
const DATA_ADDRESS = /data:(?:image|video)\/[\w.+-]+((?:;[\w-]+=[\w.-]+)*)(;base64)?,([^"'()<>]*)/gi;

/** How deep a picture inside a picture is followed. */
const MAX_DEPTH = 3;

const HOLDS = 'holds a location';
const UNREADABLE = 'has metadata that cannot be read, so it may hold a location';

/**
 * @param {Buffer} bytes A picture.
 * @param {Exclude<LocationPolicy, 'keep'>} policy
 * @returns {Promise<string | null>}
 */
async function pictureProblem(bytes, policy) {
  const { gps, damagedExif } = await readOriginalMetadata(bytes);
  // A position in XMP is not rounded by any tool of coarse, so it never passes.
  if (XMP_POSITION.test(bytes.toString('latin1'))) return HOLDS;
  if (gps !== null) return policy === 'coarse' && isCoarse(gps) ? null : HOLDS;
  // exifr reads XMP and formats that the reader above leaves out.
  const tags = await exifr.parse(bytes, { gps: true, xmp: true, mergeOutput: true }).catch(() => null);
  if (tags?.GPSLatitude !== undefined || tags?.latitude !== undefined) return HOLDS;
  return damagedExif ? UNREADABLE : null;
}

/**
 * @param {Buffer} bytes An MP4, QuickTime or WebM file.
 * @param {Exclude<LocationPolicy, 'keep'>} policy
 * @returns {string | null}
 */
function videoProblem(bytes, policy) {
  try {
    const result = applyVideoLocationPolicy(bytes, startsAsWebm(bytes) ? 'file.webm' : 'file.mp4', policy);
    // Bytes that the policy would change hold more than it allows.
    return Buffer.from(result.bytes).equals(bytes) ? null : HOLDS;
  } catch (error) {
    if (!isVideoLocationError(error)) throw error;
    return UNREADABLE;
  }
}

/**
 * @param {Buffer} bytes A file, or a picture or video inside one.
 * @param {string} extension Extension of the file, with the dot.
 * @param {Exclude<LocationPolicy, 'keep'>} policy
 * @param {number} [depth]
 * @returns {Promise<string | null>} What is wrong with the file, in words for a message.
 */
export async function positionProblem(bytes, extension, policy, depth = 0) {
  const lower = extension.toLowerCase();
  if (DOCUMENTS.has(lower)) {
    const text = bytes.toString('utf8');
    if (lower === '.svg' && XMP_POSITION.test(text)) return HOLDS;
    if (depth >= MAX_DEPTH) return null;
    for (const [, , base64, payload] of text.matchAll(DATA_ADDRESS)) {
      let inner;
      try {
        // Line breaks, written as they are or as references, may split the data.
        inner = base64
          ? Buffer.from(/** @type {string} */ (payload).replace(/&#(?:x[0-9a-f]+|\d+);/gi, ''), 'base64')
          : Buffer.from(decodeURIComponent(/** @type {string} */ (payload)));
      } catch {
        continue;
      }
      const isSvg = inner.subarray(0, 512).includes('<svg');
      const problem = await positionProblem(inner, isSvg ? '.svg' : '', policy, depth + 1);
      if (problem !== null) return `holds a picture that ${problem}`;
    }
    return null;
  }
  if (mediaKindOf(bytes, lower) === null) return null;
  if (startsAsWebm(bytes) || (startsAsMp4(bytes) && !isPictureFtyp(bytes))) return videoProblem(bytes, policy);
  // A damaged file makes a reader throw: the build then names the file.
  return pictureProblem(bytes, policy).catch(() => UNREADABLE);
}

/**
 * @param {object} options
 * @param {string} options.outDir Output directory of one site.
 * @param {LocationPolicy} options.policy The site's `location.default`.
 * @param {(file: string) => boolean} options.applied Whether a pipeline that applies the location policy wrote the file.
 * @returns {Promise<{ file: string, message: string }[]>} `file` is relative to `outDir`, with `/`.
 */
export async function checkPublishedPositions({ outDir, policy, applied }) {
  if (policy === 'keep') return [];
  /** @type {{ file: string, message: string }[]} */
  const issues = [];
  const entries = readdirSync(outDir, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    if (applied(path)) continue;
    const problem = await positionProblem(readFileSync(path), extname(entry.name), policy);
    if (problem === null) continue;
    const file = path.slice(outDir.length).split(/[\\/]/).filter(Boolean).join('/');
    issues.push({
      file,
      message: `this published file ${problem}. coffer copies it as it is: remove the location from its source (or replace a damaged file), or set location: { default: keep } on the site`,
    });
  }
  return issues.sort((a, b) => (a.file < b.file ? -1 : 1));
}
