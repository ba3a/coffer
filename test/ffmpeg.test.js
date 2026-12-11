import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import test from 'node:test';

import sharp from 'sharp';

import { encode, encodeArguments, FfmpegError, frameName, LIST, notConvertible, OUTPUT, probe, VP9_ENCODER } from '../src/video/ffmpeg.js';
import { readWebm } from '../src/video/webm.js';

/**
 * @param {number} id
 * @param {Buffer} data
 * @returns {Buffer} The element with an 8-byte size.
 */
function sized(id, data) {
  const hex = id.toString(16);
  const size = Buffer.alloc(8);
  size.writeBigUInt64BE(BigInt(data.length));
  size[0] = 0x01;
  return Buffer.concat([Buffer.from(hex.length % 2 ? `0${hex}` : hex, 'hex'), size, data]);
}

/**
 * @param {number} id
 * @param {number} value
 * @param {number} [bytes]
 * @returns {Buffer}
 */
function uint(id, value, bytes = 4) {
  const data = Buffer.alloc(bytes);
  data.writeUIntBE(value, 0, Math.min(bytes, 6));
  return sized(id, data);
}

/**
 * A WebM file as ffmpeg writes it: an 8-byte track UID and one block per frame.
 *
 * @param {{ width: number, height: number, delays: number[], codec?: string }} video
 * @returns {Buffer}
 */
function webmOf({ width, height, delays, codec = 'V_VP9' }) {
  const duration = Buffer.alloc(8);
  duration.writeDoubleBE(delays.reduce((sum, delay) => sum + delay, 0));
  /** @type {Buffer[]} */
  const blocks = [];
  let time = 0;
  for (const delay of delays) {
    const header = Buffer.from([0x81, 0, 0, 0x80]);
    header.writeInt16BE(time, 1);
    blocks.push(sized(0xa3, Buffer.concat([header, Buffer.from('frame')])));
    time += delay;
  }
  return Buffer.concat([
    sized(0x1a45dfa3, sized(0x4282, Buffer.from('webm'))),
    sized(
      0x18538067,
      Buffer.concat([
        sized(0x1549a966, Buffer.concat([uint(0x2ad7b1, 1_000_000), sized(0x4489, duration)])),
        sized(
          0x1654ae6b,
          sized(
            0xae,
            Buffer.concat([
              uint(0xd7, 1, 1),
              sized(0x73c5, Buffer.from('f0e1d2c3b4a59687', 'hex')),
              uint(0x83, 1, 1),
              sized(0x86, Buffer.from(codec)),
              sized(0xe0, Buffer.concat([uint(0xb0, width, 2), uint(0xba, height, 2)])),
            ]),
          ),
        ),
        sized(0x1f43b675, Buffer.concat([uint(0xe7, 0, 1), ...blocks])),
      ]),
    ),
  ]);
}

/**
 * @param {object} [options]
 * @param {number} [options.width]
 * @param {number} [options.height]
 * @param {number[]} [options.delays]
 * @param {number} [options.loop]
 * @param {boolean} [options.alpha]
 * @returns {import('../src/images/animation.js').AnimationModel}
 */
function modelOf({ width = 5, height = 3, delays = [40, 10, 1, 250], loop = 0, alpha = false } = {}) {
  const frames = delays.map((_, number) => {
    const pixels = Buffer.alloc(width * height * 4);
    for (let at = 0; at < pixels.length; at += 4) {
      pixels[at] = number * 40;
      pixels[at + 1] = (at / 4) % 256;
      pixels[at + 2] = 200;
      pixels[at + 3] = alpha && at === 0 ? 128 : 255;
    }
    return pixels;
  });
  return { width, height, frames, delays, loop, alpha };
}

test('readWebm reads an 8-byte track UID and the timestamp of each frame', () => {
  const info = readWebm(webmOf({ width: 7, height: 3, delays: [40, 10, 1] }));
  assert.equal(info.tracks[0]?.uid, 'f0e1d2c3b4a59687');
  assert.deepEqual(info.frameTimesMs, [0, 40, 50]);
  assert.equal(info.durationMs, 51);
  assert.equal(info.frameCount, 3);
});

test('transparency, other loop counts, a delay of 0 and a colour profile are not convertible', () => {
  assert.equal(notConvertible(modelOf()), null);
  assert.equal(notConvertible(modelOf({ loop: 1 })), null);
  assert.match(notConvertible(modelOf({ alpha: true })) ?? '', /transparency/);
  assert.match(notConvertible(modelOf({ loop: 2 })) ?? '', /plays 2 times/);
  assert.match(notConvertible(modelOf({ loop: 3 })) ?? '', /once or for ever/);
  assert.match(notConvertible(modelOf({ delays: [40, 0, 40] })) ?? '', /delay of 0 ms/);
  assert.match(notConvertible({ ...modelOf(), profile: Buffer.from('icc') }) ?? '', /colour profile/);
});

test('encode refuses a model that is not convertible and does not run ffmpeg', async () => {
  let runs = 0;
  /** @type {import('../src/video/ffmpeg.js').FfmpegRunner} */
  const runner = async () => {
    runs += 1;
    return { code: 0, stdout: '', stderr: '' };
  };
  await assert.rejects(encode(modelOf({ alpha: true }), { runner }), (error) => error instanceof FfmpegError && /transparency/.test(error.message));
  await assert.rejects(encode(modelOf({ loop: 5 }), { runner }), /plays 5 times/);
  assert.equal(runs, 0);
});

test('encode gives ffmpeg the frames as PNG files with their delays, and nothing else', async () => {
  const model = modelOf({ width: 5, height: 3, delays: [40, 10, 1, 250, 1500], loop: 1 });
  /** @type {string[][]} */
  const calls = [];
  let folder = '';
  /** @type {import('../src/video/ffmpeg.js').FfmpegRunner} */
  const runner = async (args, { cwd }) => {
    calls.push(args);
    folder = cwd;
    assert.deepEqual(readdirSync(cwd).sort(), [LIST, ...model.frames.map((_, number) => frameName(number))].sort());
    const list = readFileSync(join(cwd, LIST), 'utf8');
    assert.equal(
      list,
      [
        'ffconcat version 1.0',
        ...model.delays.flatMap((delay, number) => [`file '${frameName(number)}'`, 'option framerate 1000', `duration ${(delay / 1000).toFixed(3)}`]),
        '',
      ].join('\n'),
    );
    for (const [number, pixels] of model.frames.entries()) {
      const { data, info } = await sharp(join(cwd, frameName(number))).raw().toBuffer({ resolveWithObject: true });
      assert.deepEqual([info.width, info.height, info.channels], [5, 3, 3]);
      const rgb = Buffer.from(pixels.filter((_, at) => at % 4 !== 3));
      assert.ok(data.equals(rgb), `frame ${number + 1} has its own pixels`);
    }
    writeFileSync(join(cwd, OUTPUT), webmOf({ width: 5, height: 3, delays: model.delays }));
    return { code: 0, stdout: '', stderr: '' };
  };
  const video = await encode(model, { runner });

  assert.equal(calls.length, 1);
  const args = /** @type {string[]} */ (calls[0]);
  assert.deepEqual(args, encodeArguments(5, 1500));
  assert.equal(args[args.indexOf('-i') + 1], LIST);
  assert.equal(args[args.indexOf('-c:v') + 1], VP9_ENCODER);
  assert.equal(args[args.indexOf('-pix_fmt') + 1], 'yuv420p');
  assert.equal(args[args.indexOf('-fps_mode') + 1], 'passthrough');
  assert.equal(args[args.indexOf('-bsf:v') + 1], 'setts=duration=if(eq(N\\,4)\\,1500\\,DURATION)');
  assert.equal(args.at(-1), OUTPUT);
  assert.ok(args.every((arg) => !isAbsolute(arg)), 'ffmpeg reads only files in its temporary folder');

  assert.deepEqual(
    { width: video.width, height: video.height, frames: video.frames, durationMs: video.durationMs, loop: video.loop },
    { width: 5, height: 3, frames: 5, durationMs: 1801, loop: false },
  );
  assert.equal(readWebm(video.bytes).frameCount, 5);
  assert.equal(existsSync(folder), false, 'the temporary files are removed');

  const forever = await encode(modelOf({ delays: [40, 10, 1, 250, 1500] }), { runner });
  assert.equal(forever.loop, true);
});

test('encode throws when ffmpeg fails, and removes its temporary files', async () => {
  let folder = '';
  /** @type {import('../src/video/ffmpeg.js').FfmpegRunner} */
  const runner = async (_, { cwd }) => {
    folder = cwd;
    return { code: 1, stdout: '', stderr: 'Unknown encoder\nConversion failed!\n' };
  };
  await assert.rejects(encode(modelOf(), { runner }), (error) => error instanceof FfmpegError && /exit code 1: Unknown encoder Conversion failed!/.test(error.message));
  assert.equal(existsSync(folder), false);

  await assert.rejects(encode(modelOf(), { runner: async () => ({ code: -1, stdout: '', stderr: '', error: 'ffmpeg was not found on the PATH' }) }), /not found/);
  await assert.rejects(encode(modelOf(), { runner: async () => ({ code: 0, stdout: '', stderr: '' }) }), /wrote no video/);
});

test('encode throws when the video differs from the animation', async () => {
  const model = modelOf({ width: 5, height: 3, delays: [40, 10, 1, 250] });
  /** @param {Buffer} video @returns {import('../src/video/ffmpeg.js').FfmpegRunner} */
  const writing = (video) => async (_, { cwd }) => {
    writeFileSync(join(cwd, OUTPUT), video);
    return { code: 0, stdout: '', stderr: '' };
  };
  await assert.rejects(encode(model, { runner: writing(webmOf({ width: 5, height: 3, delays: [40, 11, 250] })) }), /3 frames, not 4/);
  await assert.rejects(encode(model, { runner: writing(webmOf({ width: 5, height: 3, delays: [40, 10, 1, 250, 40] })) }), /5 frames, not 4/);
  await assert.rejects(encode(model, { runner: writing(webmOf({ width: 6, height: 3, delays: [40, 10, 1, 250] })) }), /size is 6x3, not 5x3/);
  await assert.rejects(encode(model, { runner: writing(webmOf({ width: 3, height: 5, delays: [40, 10, 1, 250] })) }), /size is 3x5, not 5x3/);
  await assert.rejects(encode(model, { runner: writing(webmOf({ width: 5, height: 3, delays: [40, 40, 1, 220] })) }), /frame 2 is shown for 40 ms, not 10 ms/);
  await assert.rejects(encode(model, { runner: writing(webmOf({ width: 5, height: 3, delays: [40, 10, 1, 40] })) }), /lasts 91 ms, not 301 ms/);
  await assert.rejects(encode(model, { runner: writing(webmOf({ width: 5, height: 3, delays: [40, 10, 1, 250], codec: 'V_VP8' })) }), /codec is V_VP8/);
  await assert.rejects(encode(model, { runner: writing(Buffer.from('not a video')) }), /cannot be read/);
});

test('probe finds ffmpeg only when it runs and has the VP9 encoder', async () => {
  /**
   * @param {string} encoders
   * @returns {import('../src/video/ffmpeg.js').FfmpegRunner}
   */
  const fake = (encoders) => async (args) =>
    args.includes('-version')
      ? { code: 0, stdout: 'ffmpeg version 7.1.1 Copyright (c) 2000-2025\n', stderr: '' }
      : { code: 0, stdout: `Encoders:\n V....D libvpx               libvpx VP8 (codec vp8)\n${encoders}`, stderr: '' };
  assert.deepEqual(await probe(fake(' V....D libvpx-vp9           libvpx VP9 (codec vp9)\n')), { present: true, version: '7.1.1', reason: null });
  assert.deepEqual(await probe(fake('')), { present: false, version: '7.1.1', reason: `ffmpeg 7.1.1 has no ${VP9_ENCODER} encoder` });
  const absent = await probe(async () => ({ code: -1, stdout: '', stderr: '', error: 'ffmpeg was not found on the PATH' }));
  assert.deepEqual(absent, { present: false, version: null, reason: 'ffmpeg does not run: ffmpeg was not found on the PATH' });
  const broken = await probe(async () => ({ code: 0, stdout: 'something else\n', stderr: '' }));
  assert.equal(broken.present, false);
});

const real = await probe();

test('the real ffmpeg keeps frames, delays, odd size and orientation', { skip: real.present ? false : `ffmpeg is not usable: ${real.reason}` }, async () => {
  const model = modelOf({ width: 17, height: 9, delays: [40, 10, 1, 250, 33] });
  const video = await encode(model);
  const info = readWebm(video.bytes);
  assert.equal(info.frameCount, 5);
  assert.deepEqual(info.frameTimesMs, [0, 40, 50, 51, 301]);
  assert.equal(info.durationMs, 334);
  assert.deepEqual([info.width, info.height], [17, 9]);
  assert.equal(video.loop, true);
});
