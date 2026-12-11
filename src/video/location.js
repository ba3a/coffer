import { extname } from 'node:path';

import { applyPolicy as applyMp4Policy, Mp4LocationError } from './location-mp4.js';
import { applyPolicy as applyWebmPolicy, WebmLocationError } from './location-webm.js';

/**
 * Applies a location policy to the bytes of a local video. Only location data
 * changes; the bytes themselves are returned when nothing needs to change.
 *
 * @param {Uint8Array} bytes
 * @param {string} file Path or address of the video; its extension tells WebM from MP4.
 * @param {'strip' | 'coarse' | 'keep'} policy
 * @returns {import('./location-mp4.js').LocationResult}
 * @throws {VideoLocationError} When the policy cannot be applied.
 */
export function applyVideoLocationPolicy(bytes, file, policy) {
  return extname(file).toLowerCase() === '.webm' ? applyWebmPolicy(bytes, policy) : applyMp4Policy(bytes, policy);
}

/**
 * Whether an error says that the location data of a video cannot be read or changed.
 *
 * @param {unknown} error
 * @returns {error is Mp4LocationError | WebmLocationError}
 */
export function isVideoLocationError(error) {
  return error instanceof Mp4LocationError || error instanceof WebmLocationError;
}

/** @typedef {Mp4LocationError | WebmLocationError} VideoLocationError */
