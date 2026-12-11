import { posix } from 'node:path';

import { IMAGE_EXTENSIONS } from '../images/defaults.js';

/** Image formats the editor accepts, as the build does. */
export const ACCEPTED_FORMATS = 'JPEG, PNG, APNG, WebP, GIF and HEIC';

/** Video formats the editor accepts, as the build does for a local video. */
export const ACCEPTED_VIDEO_FORMATS = 'MP4 and WebM';

/** Extensions of the local videos of the build. A video file is never renamed, deleted or a cover. */
export const VIDEO_EXTENSIONS = Object.freeze(['.mp4', '.webm']);

/** Media types of the accepted formats, for the `accept` attribute of a file picker. */
const ACCEPTED_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/apng', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'video/mp4', 'video/webm']);

/** The `accept` attribute of the file picker of the deck: the media types and the extensions of the build. */
export const ACCEPT_ATTRIBUTE = [...ACCEPTED_TYPES, ...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS].join(',');

/**
 * Makes a file name safe: only the last path segment, lower case, anything but
 * letters, digits, `.`, `-` and `_` becomes `-`, no leading dot.
 *
 * @param {string} name As sent by the browser.
 * @returns {string} The safe name; empty when nothing is left.
 */
export function sanitizeName(name) {
  const last = name.split(/[/\\]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  return last.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}._-]/gu, '-').replace(/^\.+/, '');
}

/**
 * The name of an image pasted without a name.
 *
 * @param {Date} date
 * @param {string} [extension] With the dot.
 * @returns {string} `pasted-YYYYMMDD-HHmmss.png`
 */
export function pastedName(date, extension = '.png') {
  const two = (/** @type {number} */ n) => String(n).padStart(2, '0');
  const day = `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}`;
  const time = `${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
  return `pasted-${day}-${time}${extension}`;
}

/**
 * Gives a name an image extension when it has none the build knows.
 *
 * @param {string} name A safe name.
 * @param {string} extension Extension of the detected format, with the dot.
 * @returns {string}
 */
export function withImageExtension(name, extension) {
  return IMAGE_EXTENSIONS.includes(posix.extname(name)) ? name : `${name}${extension}`;
}

/**
 * The name with `-2`, `-3`, ... before the extension until it is free.
 *
 * @param {string} name
 * @param {(candidate: string) => boolean} taken
 * @returns {string}
 */
export function freeName(name, taken) {
  if (!taken(name)) return name;
  const extension = posix.extname(name);
  const stem = name.slice(0, name.length - extension.length);
  for (let n = 2; ; n += 1) {
    const candidate = `${stem}-${n}${extension}`;
    if (!taken(candidate)) return candidate;
  }
}
