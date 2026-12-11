import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { isCoarse, samePosition } from '../images/metadata.js';
import { LOCATION_POLICIES } from '../images/policy.js';
import { applyVideoLocationPolicy, isVideoLocationError } from '../video/location.js';

/**
 * Whether the bytes start as an MP4 file (an `ftyp` box) or a WebM file (an
 * EBML header). The extension alone is not enough.
 *
 * @param {Buffer} bytes
 * @returns {boolean}
 */
function startsAsVideo(bytes) {
  const mp4 = bytes.length >= 8 && bytes.toString('latin1', 4, 8) === 'ftyp';
  const webm = bytes.length >= 4 && bytes.readUInt32BE(0) === 0x1a45dfa3;
  return mp4 || webm;
}

/**
 * Why the location data of a published video do not match its location
 * policy and the position the manifest records, or null when they match. The
 * reason never names coordinates.
 *
 * @param {Buffer} bytes The published file.
 * @param {import('../text-media.js').PublishedVideoFile} entry
 * @returns {string | null}
 */
function locationProblem(bytes, entry) {
  const policy = entry.policy.location.value;
  if (!LOCATION_POLICIES.includes(policy)) return `the manifest gives the unknown location policy "${String(policy)}"`;
  const claimed = entry.gps ?? null;
  if (policy === 'strip' && claimed !== null) return 'the manifest lists a position, but the location policy is "strip"';
  if (policy === 'coarse' && claimed !== null && (claimed.precision !== 'coarse' || !isCoarse(claimed))) {
    return 'the manifest lists a position that is not rounded, but the location policy is "coarse"';
  }
  /** @type {import('../video/location-mp4.js').LocationResult} */
  let result;
  try {
    result = applyVideoLocationPolicy(bytes, entry.file, policy);
  } catch (error) {
    if (!isVideoLocationError(error)) throw error;
    return `its location data cannot be read under the location policy "${policy}": ${error.message}`;
  }
  // The policy applied again changes nothing in a file that already follows it.
  if (result.bytes !== bytes) return `it carries more location data than the location policy "${policy}" allows`;
  const found = result.original;
  if (found === null) return claimed === null ? null : `it has no position, but the manifest lists one under the location policy "${policy}"`;
  if (claimed === null) return `it carries a position, but the manifest lists none under the location policy "${policy}"`;
  return samePosition(found, claimed) ? null : `its position is not the one the manifest records under the location policy "${policy}"`;
}

/**
 * Reads back each local video file the manifest lists (`videoFiles`): it must
 * exist, match the recorded hash and start as MP4 or WebM, and its location
 * data must be what its location policy allows and what the manifest records.
 * A manifest entry without a policy (a build made by an older coffer) is not
 * checked for location data.
 *
 * @param {string} outDir Output directory of the site.
 * @param {{ videoFiles?: readonly import('../text-media.js').PublishedVideoFile[] }} manifest
 * @returns {{ checked: number, findings: { file: string, message: string }[] }}
 */
export function checkVideoFiles(outDir, manifest) {
  /** @type {{ file: string, message: string }[]} */
  const findings = [];
  const listed = Array.isArray(manifest.videoFiles) ? manifest.videoFiles : [];
  for (const entry of listed) {
    const path = join(outDir, ...entry.file.split('/'));
    if (!existsSync(path)) {
      findings.push({ file: entry.file, message: `the manifest lists the video ${entry.url} (page ${entry.page}), but the file is missing` });
      continue;
    }
    const bytes = readFileSync(path);
    if (createHash('sha256').update(bytes).digest('hex') !== entry.sha256) {
      findings.push({ file: entry.file, message: `the video ${entry.url} (page ${entry.page}) is not the file the build published: its hash differs from the manifest` });
    } else if (!startsAsVideo(bytes)) {
      findings.push({ file: entry.file, message: `the video ${entry.url} (page ${entry.page}) does not start as an MP4 or WebM file` });
    } else if (entry.policy?.location) {
      const problem = locationProblem(bytes, entry);
      if (problem !== null) findings.push({ file: entry.file, message: `the video ${entry.url} (page ${entry.page}): ${problem}` });
    }
  }
  return { checked: listed.length, findings };
}
