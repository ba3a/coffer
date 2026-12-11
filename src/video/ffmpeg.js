/**
 * Encodes the frames of an animation as a VP9 WebM video with ffmpeg. ffmpeg
 * is optional: {@link probe} says whether it can be used. ffmpeg gets only the
 * decoded frames as PNG files, never the original.
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import sharp from 'sharp';

import { findExecutable } from '../docs/sources.js';
import { readWebm } from './webm.js';

/** The encoder that ffmpeg must have. */
export const VP9_ENCODER = 'libvpx-vp9';

/** VP9 quality: lower is better, 0 to 63. */
const CRF = 30;

/** Most bytes of output kept from a run of ffmpeg, for a message. */
const OUTPUT_LIMIT = 64 * 1024;

/** Fails when ffmpeg fails or writes a video that differs from the animation. */
export class FfmpegError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'FfmpegError';
  }
}

/**
 * @typedef {object} FfmpegResult
 * @property {number} code Exit code; -1 when ffmpeg could not be started.
 * @property {string} stdout
 * @property {string} stderr
 * @property {string} [error] Why ffmpeg did not start.
 */

/**
 * Runs ffmpeg with these arguments, without a shell.
 *
 * @typedef {(args: string[], options: { cwd: string }) => Promise<FfmpegResult>} FfmpegRunner
 */

/**
 * Runs the ffmpeg of the `PATH`, by its absolute path, without a shell.
 *
 * @type {FfmpegRunner}
 */
export function runFfmpeg(args, { cwd }) {
  return new Promise((resolve) => {
    const command = findExecutable('ffmpeg', pathOf(process.env));
    if (command === null) {
      resolve({ code: -1, stdout: '', stderr: '', error: 'ffmpeg was not found on the PATH' });
      return;
    }
    let stdout = '';
    let stderr = '';
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout = (stdout + chunk).slice(-OUTPUT_LIMIT)));
    child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr = (stderr + chunk).slice(-OUTPUT_LIMIT)));
    child.on('error', (error) => resolve({ code: -1, stdout, stderr, error: error.message }));
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @returns {string} The value of `PATH`, whatever the case of its name.
 */
function pathOf(env) {
  const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH');
  return key === undefined ? '' : (env[key] ?? '');
}

/**
 * @typedef {object} FfmpegProbe
 * @property {boolean} present Whether ffmpeg runs and has the VP9 encoder.
 * @property {string | null} version The version ffmpeg states, or null when it does not run.
 * @property {string | null} reason Why ffmpeg cannot be used; null when it can.
 */

/**
 * Finds out whether ffmpeg can encode VP9 video.
 *
 * @param {FfmpegRunner} [runner]
 * @returns {Promise<FfmpegProbe>}
 */
export async function probe(runner = runFfmpeg) {
  const cwd = tmpdir();
  const about = await runner(['-hide_banner', '-nostdin', '-version'], { cwd });
  if (about.code !== 0) {
    return { present: false, version: null, reason: `ffmpeg does not run: ${failureOf(about)}` };
  }
  const version = /^ffmpeg version (\S+)/m.exec(about.stdout)?.[1] ?? null;
  if (version === null) return { present: false, version: null, reason: 'the program called ffmpeg does not state an ffmpeg version' };
  const encoders = await runner(['-hide_banner', '-nostdin', '-encoders'], { cwd });
  if (encoders.code !== 0) return { present: false, version, reason: `ffmpeg cannot list its encoders: ${failureOf(encoders)}` };
  if (!new RegExp(`^\\s*V\\S*\\s+${VP9_ENCODER}\\s`, 'm').test(encoders.stdout)) {
    return { present: false, version, reason: `ffmpeg ${version} has no ${VP9_ENCODER} encoder` };
  }
  return { present: true, version, reason: null };
}

/**
 * @param {FfmpegResult} result
 * @returns {string} The reason of a failed run, in one line.
 */
function failureOf({ code, stderr, error }) {
  if (error !== undefined) return error;
  const last = stderr.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' ');
  return `exit code ${code}${last ? `: ${last}` : ''}`;
}

/**
 * Why an animation cannot become a video without losing a property that must stay.
 *
 * @param {import('../images/animation.js').AnimationModel} model
 * @returns {string | null} The reason, or null when it can.
 */
export function notConvertible({ alpha, loop, delays, profile }) {
  if (alpha) return 'it has transparency, and transparent VP9 video does not play in every browser';
  if (loop !== 0 && loop !== 1) return `it plays ${loop} times, and a video plays once or for ever`;
  if (delays.some((delay) => delay === 0)) {
    return 'a frame has a delay of 0 ms, and video frames must follow each other by at least 1 ms';
  }
  if (profile) return 'its pixel values have a colour profile, and the video would show other colours';
  return null;
}

/**
 * @typedef {object} EncodedVideo
 * @property {Buffer} bytes The WebM file.
 * @property {number} width Of one frame.
 * @property {number} height
 * @property {number} frames
 * @property {number} durationMs
 * @property {boolean} loop Whether the video plays for ever (the page gives it `loop`); else it plays once.
 */

/**
 * Encodes an animation as a VP9 WebM video, 4:2:0, with every frame, delay and
 * the size of one frame. The video is read back and compared to the animation.
 *
 * @param {import('../images/animation.js').AnimationModel} model Upright, opaque frames.
 * @param {object} [options]
 * @param {FfmpegRunner} [options.runner]
 * @returns {Promise<EncodedVideo>}
 * @throws {FfmpegError} When the animation cannot become a video, ffmpeg fails or the video differs.
 */
export async function encode(model, { runner = runFfmpeg } = {}) {
  const reason = notConvertible(model);
  if (reason !== null) throw new FfmpegError(`cannot convert the animation to video: ${reason}`);
  const { width, height, frames, delays } = model;
  if (frames.length === 0 || delays.length !== frames.length) {
    throw new FfmpegError(`cannot convert the animation to video: it has ${frames.length} frames and ${delays.length} delays`);
  }
  for (const delay of delays) {
    if (!Number.isInteger(delay) || delay < 1) throw new FfmpegError(`cannot convert the animation to video: the delay ${delay} ms is not a whole number of milliseconds`);
  }
  if (frames.some((pixels) => pixels.length !== width * height * 4)) {
    throw new FfmpegError(`cannot convert the animation to video: a frame does not have the frame size ${width}x${height}`);
  }

  const folder = mkdtempSync(join(tmpdir(), 'coffer-ffmpeg-'));
  try {
    const list = ['ffconcat version 1.0'];
    for (const [number, pixels] of frames.entries()) {
      const name = frameName(number);
      const png = await sharp(pixels, { raw: { width, height, channels: 4 }, limitInputPixels: false })
        .removeAlpha()
        .png({ compressionLevel: 1 })
        .toBuffer();
      writeFileSync(join(folder, name), png);
      // Each picture is read at 1000 frames per second, so its timestamp is in whole milliseconds.
      list.push(`file '${name}'`, 'option framerate 1000', `duration ${seconds(delays[number] ?? 0)}`);
    }
    writeFileSync(join(folder, LIST), `${list.join('\n')}\n`);

    const result = await runner(encodeArguments(frames.length, delays.at(-1) ?? 0), { cwd: folder });
    if (result.code !== 0) throw new FfmpegError(`ffmpeg failed to encode the animation: ${failureOf(result)}`);
    let bytes;
    try {
      bytes = readFileSync(join(folder, OUTPUT));
    } catch {
      throw new FfmpegError('ffmpeg reported success but wrote no video');
    }
    const durationMs = delays.reduce((sum, delay) => sum + delay, 0);
    verify(bytes, { width, height, delays, durationMs });
    return { bytes, width, height, frames: frames.length, durationMs, loop: model.loop === 0 };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Name of the list of frames in the temporary folder. */
export const LIST = 'frames.ffconcat';

/** Name of the video in the temporary folder. */
export const OUTPUT = 'video.webm';

/**
 * @param {number} number From 0.
 * @returns {string} The PNG file of a frame in the temporary folder.
 */
export function frameName(number) {
  return `frame-${String(number + 1).padStart(6, '0')}.png`;
}

/**
 * @param {number} ms
 * @returns {string} Seconds with three decimals: exact for whole milliseconds.
 */
function seconds(ms) {
  return `${Math.floor(ms / 1000)}.${String(ms % 1000).padStart(3, '0')}`;
}

/**
 * The arguments of ffmpeg, run in the temporary folder. The concat demuxer
 * places each frame at its timestamp; no frame is added or dropped
 * (`-fps_mode passthrough`). A demuxer gives the last frame no length, so the
 * `setts` filter sets the duration of the last packet.
 *
 * @param {number} frames
 * @param {number} lastDelay Milliseconds.
 * @returns {string[]}
 */
export function encodeArguments(frames, lastDelay) {
  return [
    '-hide_banner',
    '-nostdin',
    '-loglevel', 'error',
    '-f', 'concat',
    // The list names only frames that coffer wrote; the safe mode would refuse the `option` lines.
    '-safe', '0',
    '-i', LIST,
    '-map', '0:v:0',
    '-an', '-sn', '-dn',
    '-map_metadata', '-1',
    '-fps_mode', 'passthrough',
    '-enc_time_base', '1:1000',
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
    '-c:v', VP9_ENCODER,
    '-pix_fmt', 'yuv420p',
    '-colorspace', 'bt709',
    '-color_primaries', 'bt709',
    '-color_trc', 'iec61966-2-1',
    '-color_range', 'tv',
    '-crf', String(CRF),
    '-b:v', '0',
    '-row-mt', '1',
    '-bsf:v', `setts=duration=if(eq(N\\,${frames - 1})\\,${lastDelay}\\,DURATION)`,
    '-f', 'webm',
    '-y', OUTPUT,
  ];
}

/**
 * @param {Buffer} bytes
 * @param {{ width: number, height: number, delays: number[], durationMs: number }} expected
 * @throws {FfmpegError} When the video differs from the animation.
 */
function verify(bytes, expected) {
  let info;
  try {
    info = readWebm(bytes);
  } catch (error) {
    throw new FfmpegError(`ffmpeg wrote a video that cannot be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  const video = info.tracks.find((track) => track.type === 1);
  /** @type {string[]} */
  const differences = [];
  if (video?.codec !== 'V_VP9') differences.push(`the codec is ${video?.codec || 'missing'}, not V_VP9`);
  const frames = expected.delays.length;
  if (info.frameCount !== frames || info.frameTimesMs.length !== frames) {
    differences.push(`it has ${info.frameCount} frames, not ${frames}`);
  } else {
    const shown = info.frameTimesMs.map((time, number) => (info.frameTimesMs[number + 1] ?? info.durationMs) - time);
    const wrong = shown.findIndex((ms, number) => Math.abs(ms - (expected.delays[number] ?? 0)) >= 0.5);
    if (wrong !== -1) differences.push(`frame ${wrong + 1} is shown for ${shown[wrong]} ms, not ${expected.delays[wrong]} ms`);
  }
  if (info.width !== expected.width || info.height !== expected.height) {
    differences.push(`its size is ${info.width}x${info.height}, not ${expected.width}x${expected.height}`);
  }
  if (Math.abs(info.durationMs - expected.durationMs) >= 0.5) differences.push(`it lasts ${info.durationMs} ms, not ${expected.durationMs} ms`);
  if (differences.length > 0) throw new FfmpegError(`ffmpeg wrote a video that differs from the animation: ${differences.join('; ')}`);
}
