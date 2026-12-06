import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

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
 * Reads back each local video file the manifest lists (`videoFiles`): it must
 * exist, match the recorded hash and start as MP4 or WebM.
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
    }
  }
  return { checked: listed.length, findings };
}
