import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

import { readWebpInfo } from '../src/images/animation.js';
import { createImagePipeline } from '../src/images/pipeline.js';
import { encodeArguments, frameName, LIST, OUTPUT } from '../src/video/ffmpeg.js';
import { readWebm } from '../src/video/webm.js';
import { geotaggedTiff } from './helpers/images.js';
import { animatedWebpBytes, apngBytes, gifBytes, vp9WebmBytes, webpWithChunks } from './helpers/media.js';

// A large animation becomes a VP9 WebM video in the image pipeline (specs/media-parity.md, section 4.7).

const WIDTH = 8;
const HEIGHT = 6;
const DELAYS = [40, 10, 250];

/**
 * @param {readonly number[]} color Red, green and blue.
 * @param {{ clear?: boolean }} [options] Whether the first pixel is transparent.
 * @returns {Buffer}
 */
function frameOf(color, { clear = false } = {}) {
  const pixels = Buffer.alloc(WIDTH * HEIGHT * 4);
  for (let at = 0; at < pixels.length; at += 4) pixels.set([...color, 255], at);
  if (clear) pixels.fill(0, 0, 4);
  return pixels;
}

/**
 * @param {{ plays?: number, clear?: boolean }} [options]
 * @returns {import('./helpers/media.js').Animation}
 */
function animationOf({ plays = 0, clear = false } = {}) {
  return {
    width: WIDTH,
    height: HEIGHT,
    frames: [frameOf([220, 20, 20], { clear }), frameOf([20, 160, 40]), frameOf([30, 50, 200])],
    delays: DELAYS,
    plays,
  };
}

/** The originals of every animated format, opaque, playing for ever. */
const FORMATS = /** @type {const} */ ([
  ['WebP', 'spin.webp', () => animatedWebpBytes(animationOf())],
  ['GIF', 'spin.gif', async () => gifBytes(animationOf())],
  ['APNG', 'spin.png', async () => apngBytes(animationOf())],
]);

/**
 * A fake ffmpeg. It answers the probe and writes a WebM file with the size of
 * the frames and the delays of the list it is given.
 *
 * @param {{ version?: string, vp9?: boolean, absent?: boolean, fail?: boolean }} [options]
 */
function fakeFfmpeg({ version = '7.1.1', vp9 = true, absent = false, fail = false } = {}) {
  /** @type {{ args: string[], files: string[], delays: number[] }[]} */
  const encodes = [];
  const calls = { probes: 0, encodes };
  /** @type {import('../src/video/ffmpeg.js').FfmpegRunner} */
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

/**
 * @template T
 * @param {(root: string) => Promise<T>} body
 * @returns {Promise<T>}
 */
async function inTemp(body) {
  const root = mkdtempSync(join(tmpdir(), 'coffer-animation-video-'));
  try {
    return await body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

for (const [format, file, make] of FORMATS) {
  test(`a large animated ${format} becomes a WebM video in place of the variant and the viewer, with ffmpeg`, async () => {
    await inTemp(async (root) => {
      writeFileSync(join(root, file), await make());
      const ffmpeg = fakeFfmpeg();
      const pipeline = createImagePipeline({ cacheDir: join(root, 'cache'), animationToVideoBytes: 1, ffmpeg: ffmpeg.runner });
      const image = await pipeline.process(join(root, file), { location: 'keep' });

      assert.ok(image.video, 'the image has a video');
      assert.equal(image.video.file, 'spin.webm');
      assert.deepEqual([image.video.width, image.video.height], [WIDTH, HEIGHT]);
      assert.deepEqual(image.variants, [image.video]);
      assert.deepEqual(image.viewer, image.video);
      assert.equal(image.conversion?.reason, null);
      assert.equal(image.conversion?.threshold, 1);
      assert.ok((image.conversion?.bytes ?? 0) > 1, 'the size of the animated WebP variant is given');
      assert.deepEqual(image.animation, { frames: 3, durationMs: 300, loop: 0 });

      // ffmpeg got the decoded frames with their delays, and nothing else.
      assert.equal(ffmpeg.calls.encodes.length, 1);
      const [run] = ffmpeg.calls.encodes;
      assert.deepEqual(run?.args, encodeArguments(3, 250));
      assert.deepEqual(run?.files, [LIST, frameName(0), frameName(1), frameName(2)].sort());
      assert.deepEqual(run?.delays, DELAYS);

      const video = readWebm(readFileSync(join(image.dir, 'spin.webm')));
      assert.equal(video.frameCount, 3);
      assert.equal(video.durationMs, 300);
      assert.equal(statSync(join(image.dir, 'spin.webm')).size, image.video.bytes);

      // The still stays; no animated WebP is published.
      assert.equal(image.still?.file, 'spin-still.webp');
      assert.equal(readWebpInfo(readFileSync(join(image.dir, 'spin-still.webp'))).frames, 1);
      assert.deepEqual(readdirSync(image.dir).sort(), ['info.json', 'spin-still.webp', 'spin.webm']);
      const out = join(root, 'out');
      pipeline.publish(image, out);
      assert.deepEqual(readdirSync(join(out, 'img', image.key)).sort(), ['spin-still.webp', 'spin.webm']);

      // The download is not changed by the conversion.
      const download = await pipeline.download(join(root, file));
      assert.equal(download.frames, 3);
      assert.equal(download.durationMs, 300);
    });
  });
}

test('an animation whose variant is not larger than the threshold stays an animated WebP', async () => {
  await inTemp(async (root) => {
    writeFileSync(join(root, 'spin.webp'), await animatedWebpBytes(animationOf()));
    const ffmpeg = fakeFfmpeg();
    const image = await createImagePipeline({ cacheDir: join(root, 'cache'), animationToVideoBytes: 1_000_000, ffmpeg: ffmpeg.runner }).process(
      join(root, 'spin.webp'),
    );
    assert.equal(image.video, undefined);
    assert.equal(image.conversion, undefined);
    assert.equal(image.variants[0]?.file, `spin-${WIDTH}.webp`);
    assert.equal(image.viewer.file, 'spin-full.webp');
    assert.equal(ffmpeg.calls.encodes.length, 0);

    // The variant at exactly the threshold is not larger than it.
    const exact = await createImagePipeline({
      cacheDir: join(root, 'cache'),
      animationToVideoBytes: /** @type {import('../src/images/pipeline.js').ImageFile} */ (image.variants[0]).bytes,
      ffmpeg: ffmpeg.runner,
    }).process(join(root, 'spin.webp'));
    assert.equal(exact.video, undefined);
    assert.equal(exact.conversion, undefined);
  });
});

for (const [label, given, reason] of /** @type {const} */ ([
  ['ffmpeg is absent', { absent: true }, /ffmpeg does not run: ffmpeg was not found on the PATH/],
  ['ffmpeg has no VP9 encoder', { vp9: false }, /ffmpeg 7\.1\.1 has no libvpx-vp9 encoder/],
])) {
  test(`a large animation stays an animated WebP with the size, threshold and reason when ${label}`, async () => {
    await inTemp(async (root) => {
      writeFileSync(join(root, 'spin.webp'), await animatedWebpBytes(animationOf()));
      const ffmpeg = fakeFfmpeg(given);
      const image = await createImagePipeline({ cacheDir: join(root, 'cache'), animationToVideoBytes: 1, ffmpeg: ffmpeg.runner }).process(
        join(root, 'spin.webp'),
      );
      assert.equal(image.video, undefined);
      assert.equal(image.variants[0]?.file, `spin-${WIDTH}.webp`);
      assert.equal(image.viewer.file, 'spin-full.webp');
      assert.equal(image.conversion?.threshold, 1);
      assert.equal(image.conversion?.bytes, image.variants[0]?.bytes);
      assert.match(image.conversion?.reason ?? '', reason);
      assert.equal(ffmpeg.calls.encodes.length, 0);
    });
  });
}

for (const [label, animation, reason] of /** @type {const} */ ([
  ['has transparency', animationOf({ clear: true }), /transparency/],
  ['plays three times', animationOf({ plays: 3 }), /plays 3 times/],
])) {
  test(`a large animation that ${label} is not convertible and stays an animated WebP with the reason`, async () => {
    await inTemp(async (root) => {
      writeFileSync(join(root, 'spin.webp'), await animatedWebpBytes(animation));
      const ffmpeg = fakeFfmpeg();
      const image = await createImagePipeline({ cacheDir: join(root, 'cache'), animationToVideoBytes: 1, ffmpeg: ffmpeg.runner }).process(
        join(root, 'spin.webp'),
      );
      assert.equal(image.video, undefined);
      assert.equal(image.variants[0]?.file, `spin-${WIDTH}.webp`);
      assert.match(image.conversion?.reason ?? '', reason);
      assert.equal(ffmpeg.calls.encodes.length, 0);
    });
  });
}

test('an animation that plays once is convertible', async () => {
  await inTemp(async (root) => {
    writeFileSync(join(root, 'spin.webp'), await animatedWebpBytes(animationOf({ plays: 1 })));
    const ffmpeg = fakeFfmpeg();
    const image = await createImagePipeline({ cacheDir: join(root, 'cache'), animationToVideoBytes: 1, ffmpeg: ffmpeg.runner }).process(
      join(root, 'spin.webp'),
    );
    assert.equal(image.video?.file, 'spin.webm');
    assert.equal(image.animation?.loop, 1);
  });
});

test('an animated WebP with a colour profile is decoded to sRGB and converted', async () => {
  await inTemp(async (root) => {
    const { icc } = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#808080' } })
      .withIccProfile('p3')
      .png()
      .toBuffer()
      .then((png) => sharp(png).metadata());
    assert.ok(icc);
    writeFileSync(join(root, 'spin.webp'), webpWithChunks(await animatedWebpBytes(animationOf()), { profile: icc }));
    const ffmpeg = fakeFfmpeg();
    const image = await createImagePipeline({ cacheDir: join(root, 'cache'), animationToVideoBytes: 1, ffmpeg: ffmpeg.runner }).process(
      join(root, 'spin.webp'),
    );
    assert.equal(image.conversion?.reason, null);
    assert.equal(image.video?.file, 'spin.webm');
  });
});

test('a caller can mark a use as not convertible, with its own reason', async () => {
  await inTemp(async (root) => {
    writeFileSync(join(root, 'spin.webp'), await animatedWebpBytes(animationOf()));
    const ffmpeg = fakeFfmpeg();
    const pipeline = createImagePipeline({ cacheDir: join(root, 'cache'), animationToVideoBytes: 1, ffmpeg: ffmpeg.runner });
    const linked = await pipeline.process(join(root, 'spin.webp'), {}, { notConvertible: 'it is inside a link' });
    assert.equal(linked.video, undefined);
    assert.equal(linked.variants[0]?.file, `spin-${WIDTH}.webp`);
    assert.equal(linked.conversion?.reason, 'it is inside a link');
    assert.equal(ffmpeg.calls.encodes.length, 0);

    // Another reason gets the same files, with its own wording.
    const card = await pipeline.process(join(root, 'spin.webp'), {}, { notConvertible: 'it is a project card' });
    assert.equal(card.key, linked.key);
    assert.equal(card.conversion?.reason, 'it is a project card');

    // The same file where a video can be shown is converted, in another folder.
    const body = await pipeline.process(join(root, 'spin.webp'));
    assert.equal(body.video?.file, 'spin.webm');
    assert.notEqual(body.key, linked.key);

    assert.throws(() => pipeline.process(join(root, 'spin.webp'), {}, { notConvertible: ' ' }), TypeError);
  });
});

test('a converted animation claims no position or camera fields, which the video does not carry', async () => {
  await inTemp(async (root) => {
    writeFileSync(join(root, 'spin.webp'), webpWithChunks(await animatedWebpBytes(animationOf()), { exif: await geotaggedTiff(1) }));
    const pipeline = createImagePipeline({ cacheDir: join(root, 'cache'), animationToVideoBytes: 1, ffmpeg: fakeFfmpeg().runner });
    const keep = /** @type {const} */ ({ location: 'keep', camera: 'keep' });

    // Not converted: the animated WebP viewer carries what the policy keeps.
    const kept = await pipeline.process(join(root, 'spin.webp'), keep, { notConvertible: 'it is inside a link' });
    assert.equal(kept.video, undefined);
    assert.ok(kept.gps, 'the viewer of an unconverted animation keeps the position');
    assert.ok(kept.camera, 'the viewer of an unconverted animation keeps the camera fields');

    // Converted: the video is the viewer and carries neither.
    const converted = await pipeline.process(join(root, 'spin.webp'), keep);
    assert.equal(converted.video?.file, 'spin.webm');
    assert.equal(converted.gps, null);
    assert.equal(converted.camera, null);
    const again = createImagePipeline({ cacheDir: join(root, 'cache'), animationToVideoBytes: 1, ffmpeg: fakeFfmpeg().runner });
    const cached = await again.process(join(root, 'spin.webp'), keep);
    assert.equal(cached.key, converted.key);
    assert.equal(cached.gps, null);
    assert.equal(cached.camera, null);

    // The download is not converted and still carries the position.
    const download = await pipeline.download(join(root, 'spin.webp'), keep);
    assert.ok(download.gps, 'the download keeps the position');
  });
});

test('a failed ffmpeg run fails and leaves no cache entry', async () => {
  await inTemp(async (root) => {
    writeFileSync(join(root, 'spin.webp'), await animatedWebpBytes(animationOf()));
    const cacheDir = join(root, 'cache');
    const ffmpeg = fakeFfmpeg({ fail: true });
    await assert.rejects(
      createImagePipeline({ cacheDir, animationToVideoBytes: 1, ffmpeg: ffmpeg.runner }).process(join(root, 'spin.webp')),
      /ffmpeg failed to encode the animation: exit code 1: Conversion failed!/,
    );
    assert.equal(ffmpeg.calls.encodes.length, 1);
    assert.deepEqual(existsSync(cacheDir) ? readdirSync(cacheDir) : [], []);
  });
});

test('the threshold, whether ffmpeg is usable and its version are part of the cache key', async () => {
  await inTemp(async (root) => {
    const source = join(root, 'spin.webp');
    writeFileSync(source, await animatedWebpBytes(animationOf()));
    const cacheDir = join(root, 'cache');
    /**
     * @param {number | null} threshold
     * @param {Parameters<typeof fakeFfmpeg>[0]} [given]
     */
    const keyOf = async (threshold, given) =>
      (await createImagePipeline({ cacheDir, animationToVideoBytes: threshold, ffmpeg: fakeFfmpeg(given).runner }).process(source)).key;

    const base = await keyOf(1);
    assert.equal(await keyOf(1), base, 'the same options give the same key');
    assert.notEqual(await keyOf(2), base, 'another threshold');
    assert.notEqual(await keyOf(1, { absent: true }), base, 'ffmpeg absent');
    assert.notEqual(await keyOf(1, { vp9: false }), base, 'ffmpeg without the VP9 encoder');
    assert.notEqual(await keyOf(1, { version: '8.0' }), base, 'another ffmpeg version');

    // Turned off, the key is that of a pipeline without the options, and ffmpeg is never asked.
    const off = fakeFfmpeg();
    const offKey = (await createImagePipeline({ cacheDir, animationToVideoBytes: null, ffmpeg: off.runner }).process(source)).key;
    assert.equal(offKey, (await createImagePipeline({ cacheDir }).process(source)).key);
    assert.notEqual(offKey, base);
    assert.equal(off.calls.probes, 0);
  });
});

test('a still image keeps its key and never asks ffmpeg', async () => {
  await inTemp(async (root) => {
    const source = join(root, 'still.png');
    await sharp({ create: { width: 20, height: 10, channels: 3, background: '#336699' } }).png().toFile(source);
    const cacheDir = join(root, 'cache');
    const ffmpeg = fakeFfmpeg();
    const image = await createImagePipeline({ cacheDir, animationToVideoBytes: 1, ffmpeg: ffmpeg.runner }).process(source);
    assert.equal(image.key, (await createImagePipeline({ cacheDir }).process(source)).key);
    assert.equal(image.video, undefined);
    assert.equal(image.conversion, undefined);
    assert.equal(ffmpeg.calls.probes, 0);
  });
});

test('ffmpeg is probed once per pipeline', async () => {
  await inTemp(async (root) => {
    writeFileSync(join(root, 'a.webp'), await animatedWebpBytes(animationOf()));
    writeFileSync(join(root, 'b.gif'), gifBytes(animationOf()));
    const ffmpeg = fakeFfmpeg();
    const pipeline = createImagePipeline({ cacheDir: join(root, 'cache'), animationToVideoBytes: 1, ffmpeg: ffmpeg.runner });
    await Promise.all([pipeline.process(join(root, 'a.webp')), pipeline.process(join(root, 'b.gif'))]);
    assert.equal(ffmpeg.calls.probes, 1);
    assert.equal(pipeline.options.animationToVideoBytes, 1);
  });
});

test('a converted animation is found in the cache, and a damaged video is made again', async () => {
  await inTemp(async (root) => {
    const source = join(root, 'spin.webp');
    writeFileSync(source, await animatedWebpBytes(animationOf()));
    const cacheDir = join(root, 'cache');
    const first = fakeFfmpeg();
    const made = await createImagePipeline({ cacheDir, animationToVideoBytes: 1, ffmpeg: first.runner }).process(source);
    assert.equal(made.cached, false);

    const second = fakeFfmpeg();
    const found = await createImagePipeline({ cacheDir, animationToVideoBytes: 1, ffmpeg: second.runner }).process(source);
    assert.equal(found.cached, true);
    assert.deepEqual(found.video, made.video);
    assert.deepEqual(found.conversion, made.conversion);
    assert.deepEqual(found.variants, [made.video]);
    assert.equal(second.calls.encodes.length, 0);

    writeFileSync(join(made.dir, 'spin.webm'), 'cut');
    const third = fakeFfmpeg();
    const again = await createImagePipeline({ cacheDir, animationToVideoBytes: 1, ffmpeg: third.runner }).process(source);
    assert.equal(again.cached, false);
    assert.equal(third.calls.encodes.length, 1);

    // An entry that says it was converted but has no video is not used.
    const info = JSON.parse(readFileSync(join(made.dir, 'info.json'), 'utf8'));
    delete info.video;
    writeFileSync(join(made.dir, 'info.json'), JSON.stringify(info));
    const fourth = fakeFfmpeg();
    assert.equal((await createImagePipeline({ cacheDir, animationToVideoBytes: 1, ffmpeg: fourth.runner }).process(source)).cached, false);
  });
});

test('animationToVideoBytes must be a whole number of bytes or null', () => {
  assert.throws(() => createImagePipeline({ cacheDir: tmpdir(), animationToVideoBytes: -1 }), TypeError);
  assert.throws(() => createImagePipeline({ cacheDir: tmpdir(), animationToVideoBytes: 1.5 }), TypeError);
  assert.equal(createImagePipeline({ cacheDir: tmpdir() }).options.animationToVideoBytes, null);
});
