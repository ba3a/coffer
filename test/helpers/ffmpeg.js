import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

import { frameName, LIST, OUTPUT } from '../../src/video/ffmpeg.js';
import { vp9WebmBytes } from './media.js';

/**
 * A fake ffmpeg, so that no test depends on the ffmpeg of the machine. It
 * answers the probe and writes a WebM file with the size of the frames and the
 * delays of the list it is given.
 *
 * @param {{ version?: string, vp9?: boolean, absent?: boolean, fail?: boolean }} [options] `absent`: ffmpeg does not run; `vp9`: it has the VP9 encoder; `fail`: an encoding fails.
 */
export function fakeFfmpeg({ version = '7.1.1', vp9 = true, absent = false, fail = false } = {}) {
  /** @type {{ args: string[], files: string[], delays: number[] }[]} */
  const encodes = [];
  const calls = { probes: 0, encodes };
  /** @type {import('../../src/video/ffmpeg.js').FfmpegRunner} */
  const runner = async (args, { cwd }) => {
    if (absent) return { code: -1, stdout: '', stderr: '', error: 'ffmpeg was not found on the PATH' };
    if (args.includes('-version')) {
      calls.probes += 1;
      return { code: 0, stdout: `ffmpeg version ${version} Copyright (c) 2000-2025\n`, stderr: '' };
    }
    if (args.includes('-encoders')) {
      return { code: 0, stdout: `Encoders:\n${vp9 ? ' V....D libvpx-vp9           libvpx VP9 (codec vp9)\n' : ''}`, stderr: '' };
    }
    const list = readFileSync(join(cwd, LIST), 'utf8');
    const delays = [...list.matchAll(/^duration (\d+)\.(\d{3})$/gm)].map((match) => Number(match[1]) * 1000 + Number(match[2]));
    calls.encodes.push({ args, files: readdirSync(cwd).sort(), delays });
    if (fail) return { code: 1, stdout: '', stderr: 'Conversion failed!\n' };
    const { width = 0, height = 0 } = await sharp(join(cwd, frameName(0))).metadata();
    writeFileSync(join(cwd, OUTPUT), vp9WebmBytes({ width, height, delays }));
    return { code: 0, stdout: '', stderr: '' };
  };
  return { runner, calls };
}
