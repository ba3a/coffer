/**
 * The content checks of a local video file, shared by the build, `coffer
 * check` and the editor upload. The extension alone is not enough.
 */

import { isPictureFtyp } from '../media-content.js';

/** How many bytes of a file the checks read. */
export const VIDEO_HEAD_BYTES = 64;

/** The first line of a Git LFS pointer file. */
const LFS_POINTER = 'version https://git-lfs.github.com/spec/';

/**
 * @param {Buffer} head The first bytes of a file.
 * @returns {boolean} Whether the file starts as an MP4 file: an `ftyp` box.
 */
export function startsAsMp4(head) {
  return head.length >= 8 && head.toString('latin1', 4, 8) === 'ftyp';
}

/**
 * @param {Buffer} head The first bytes of a file.
 * @returns {boolean} Whether the file starts as a WebM file: an EBML header.
 */
export function startsAsWebm(head) {
  return head.length >= 4 && head.readUInt32BE(0) === 0x1a45dfa3;
}

/**
 * @param {Buffer} head The first bytes of a file.
 * @returns {boolean} Whether the file is a Git LFS pointer, not the file it stands for.
 */
export function isLfsPointer(head) {
  return head.toString('latin1', 0, LFS_POINTER.length) === LFS_POINTER;
}

/**
 * Why a file with a video extension is not a video of that format.
 *
 * @param {Buffer} head The first {@link VIDEO_HEAD_BYTES} bytes of the file, or all of a shorter file.
 * @param {string} extension `.mp4` or `.webm`, in any case.
 * @returns {{ kind: 'lfs' } | { kind: 'content', reason: string } | null} Null when the content matches the extension.
 */
export function videoContentProblem(head, extension) {
  if (isLfsPointer(head)) return { kind: 'lfs' };
  if (extension.toLowerCase() === '.webm') {
    return startsAsWebm(head) ? null : { kind: 'content', reason: 'not a WebM file: its content does not start with an EBML header' };
  }
  // The location policy of a video does not clean the metadata of a picture.
  if (isPictureFtyp(head)) return { kind: 'content', reason: 'not an MP4 video: its content is a still picture' };
  return startsAsMp4(head) ? null : { kind: 'content', reason: 'not an MP4 file: its content does not start with an ftyp box' };
}
