import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';

import { isApng, readApng } from '../src/images/apng.js';
import { ImageError } from '../src/images/errors.js';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * @param {string} type
 * @param {Buffer} data
 * @param {{ badCrc?: boolean }} [options]
 * @returns {Buffer}
 */
function chunk(type, data, { badCrc = false } = {}) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE((crc32(out.subarray(4, 8 + data.length)) ^ (badCrc ? 1 : 0)) >>> 0, 8 + data.length);
  return out;
}

/** @param {...number} numbers @returns {Buffer} */
const u32 = (...numbers) => {
  const out = Buffer.alloc(numbers.length * 4);
  numbers.forEach((number, at) => out.writeUInt32BE(number, at * 4));
  return out;
};

const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/**
 * Compressed picture data from samples of 8 bits, row by row.
 *
 * @param {number[]} samples
 * @param {number} width
 * @param {number} height
 * @param {number} colourType
 * @returns {Buffer}
 */
function picture(samples, width, height, colourType) {
  const row = width * CHANNELS[/** @type {keyof typeof CHANNELS} */ (colourType)];
  const raw = Buffer.alloc((row + 1) * height);
  for (let y = 0; y < height; y += 1) Buffer.from(samples.slice(y * row, (y + 1) * row)).copy(raw, y * (row + 1) + 1);
  return deflateSync(raw);
}

/** @param {number} width @param {number} height @param {number[]} rgba @returns {number[]} */
const solid = (width, height, rgba) => Array.from({ length: width * height }, () => rgba).flat();

/**
 * @typedef {object} FrameSpec
 * @property {number[]} samples
 * @property {number} [w]
 * @property {number} [h]
 * @property {number} [x]
 * @property {number} [y]
 * @property {number} [dispose]
 * @property {number} [blend]
 * @property {number} [num]
 * @property {number} [den]
 */

/**
 * @param {object} options
 * @param {number} [options.width]
 * @param {number} [options.height]
 * @param {number} [options.colourType]
 * @param {number} [options.depth]
 * @param {Buffer[]} [options.extra] Chunks after IHDR (PLTE, tRNS, eXIf).
 * @param {FrameSpec[]} options.frames
 * @param {number[] | null} [options.defaultImage] Samples of a default image that is not a frame.
 * @param {number} [options.plays]
 * @param {number} [options.declared] Frame count in acTL.
 * @param {(chunks: Buffer[]) => Buffer[]} [options.mutate] Changes the chunk list.
 * @returns {Buffer}
 */
function apng({ width = 4, height = 4, colourType = 6, depth = 8, extra = [], frames, defaultImage = null, plays = 0, declared = frames.length, mutate = (c) => c }) {
  const ihdr = Buffer.concat([u32(width, height), Buffer.from([depth, colourType, 0, 0, 0])]);
  /** @type {Buffer[]} */
  const parts = [chunk('IHDR', ihdr), chunk('acTL', u32(declared, plays)), ...extra];
  let sequence = 0;
  /** @param {FrameSpec} frame */
  const fctl = (frame) => {
    const out = Buffer.alloc(26);
    out.writeUInt32BE(sequence, 0);
    sequence += 1;
    out.writeUInt32BE(frame.w ?? width, 4);
    out.writeUInt32BE(frame.h ?? height, 8);
    out.writeUInt32BE(frame.x ?? 0, 12);
    out.writeUInt32BE(frame.y ?? 0, 16);
    out.writeUInt16BE(frame.num ?? 1, 20);
    out.writeUInt16BE(frame.den ?? 10, 22);
    out[24] = frame.dispose ?? 0;
    out[25] = frame.blend ?? 0;
    return chunk('fcTL', out);
  };
  const first = /** @type {FrameSpec} */ (frames[0]);
  if (defaultImage) {
    parts.push(chunk('IDAT', picture(defaultImage, width, height, colourType)));
  } else {
    parts.push(fctl(first), chunk('IDAT', picture(first.samples, first.w ?? width, first.h ?? height, colourType)));
  }
  for (const frame of defaultImage ? frames : frames.slice(1)) {
    parts.push(fctl(frame));
    const data = picture(frame.samples, frame.w ?? width, frame.h ?? height, colourType);
    parts.push(chunk('fdAT', Buffer.concat([u32(sequence), data])));
    sequence += 1;
  }
  parts.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat([SIGNATURE, ...mutate(parts)]);
}

const RED = [255, 0, 0, 255];
const GREEN = [0, 255, 0, 255];
const BLUE = [0, 0, 255, 255];
const CLEAR = [0, 0, 0, 0];

/**
 * RGBA pixels of a 4x4 canvas where a rectangle has a colour and the rest another.
 *
 * @param {number[]} base
 * @param {number[]} patch
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @returns {number[]}
 */
function paint(base, patch, x, y, w, h) {
  const out = [];
  for (let row = 0; row < 4; row += 1) {
    for (let column = 0; column < 4; column += 1) {
      const inside = column >= x && column < x + w && row >= y && row < y + h;
      out.push(...(inside ? patch : base));
    }
  }
  return out;
}

/** @param {number[][]} expected @param {Buffer[]} actual */
function assertFrames(expected, actual) {
  assert.equal(actual.length, expected.length);
  expected.forEach((pixels, number) => assert.deepEqual([...(/** @type {Buffer} */ (actual[number]))], pixels, `frame ${number + 1}`));
}

const FULL = (/** @type {number[]} */ color) => solid(4, 4, color);

test('detects an APNG by its acTL chunk', () => {
  const file = apng({ frames: [{ samples: FULL(RED) }, { samples: FULL(GREEN) }] });
  assert.equal(isApng(file), true);
  assert.equal(isApng(Buffer.from('not a png')), false);
  const still = Buffer.concat([SIGNATURE, chunk('IHDR', Buffer.concat([u32(1, 1), Buffer.from([8, 6, 0, 0, 0])])), chunk('IDAT', picture([1, 2, 3, 4], 1, 1, 6)), chunk('IEND', Buffer.alloc(0))]);
  assert.equal(isApng(still), false);
});

test('dispose_op none keeps the frame under the next one', async () => {
  const model = await readApng(
    apng({ frames: [{ samples: FULL(RED) }, { samples: solid(2, 2, GREEN), w: 2, h: 2, x: 1, y: 1, dispose: 0 }, { samples: solid(1, 1, BLUE), w: 1, h: 1, x: 0, y: 0 }] }),
  );
  const second = paint(RED, GREEN, 1, 1, 2, 2);
  const third = [...second];
  third.splice(0, 4, ...BLUE);
  assertFrames([FULL(RED), second, third], model.frames);
  assert.equal(model.width, 4);
  assert.equal(model.height, 4);
});

test('dispose_op background clears the region of the frame', async () => {
  const model = await readApng(
    apng({ frames: [{ samples: FULL(RED), dispose: 1 }, { samples: solid(2, 2, GREEN), w: 2, h: 2, x: 1, y: 1, dispose: 1 }, { samples: solid(1, 1, BLUE), w: 1, h: 1 }] }),
  );
  const second = paint(CLEAR, GREEN, 1, 1, 2, 2);
  assertFrames([FULL(RED), second, paint(CLEAR, BLUE, 0, 0, 1, 1)], model.frames);
  assert.equal(model.alpha, true);
});

test('dispose_op previous restores the canvas before the frame', async () => {
  const model = await readApng(
    apng({ frames: [{ samples: FULL(RED) }, { samples: solid(2, 2, GREEN), w: 2, h: 2, x: 1, y: 1, dispose: 2 }, { samples: solid(1, 1, BLUE), w: 1, h: 1, x: 3, y: 3 }] }),
  );
  assertFrames([FULL(RED), paint(RED, GREEN, 1, 1, 2, 2), paint(RED, BLUE, 3, 3, 1, 1)], model.frames);
});

test('dispose_op previous on the first frame acts as background', async () => {
  const model = await readApng(apng({ frames: [{ samples: solid(2, 2, RED), w: 2, h: 2, dispose: 2 }, { samples: solid(1, 1, GREEN), w: 1, h: 1, x: 3, y: 3 }] }));
  assertFrames([paint(CLEAR, RED, 0, 0, 2, 2), paint(CLEAR, GREEN, 3, 3, 1, 1)], model.frames);
});

test('blend_op source replaces the pixels under the frame, transparent ones included', async () => {
  const model = await readApng(
    apng({ frames: [{ samples: FULL(RED) }, { samples: [...solid(1, 1, [0, 0, 255, 128]), ...solid(1, 1, CLEAR)], w: 2, h: 1, blend: 0 }] }),
  );
  const expected = paint(RED, CLEAR, 1, 0, 1, 1);
  expected.splice(0, 4, 0, 0, 255, 128);
  assertFrames([FULL(RED), expected], model.frames);
});

test('blend_op over composites by alpha', async () => {
  const model = await readApng(
    apng({
      frames: [{ samples: FULL(RED) }, { samples: [...[0, 0, 255, 128], ...CLEAR, ...[0, 255, 0, 255]], w: 3, h: 1, blend: 1 }],
    }),
  );
  const second = FULL(RED);
  // Blue at alpha 128 over opaque red: (0 * 128 + 255 * 127) / 255 = 127 for red, 128 for blue.
  second.splice(0, 4, 127, 0, 128, 255);
  second.splice(8, 4, ...GREEN);
  assertFrames([FULL(RED), second], model.frames);
});

test('blend_op over onto transparent pixels keeps the colour and alpha of the frame', async () => {
  const model = await readApng(apng({ frames: [{ samples: FULL(CLEAR), dispose: 1 }, { samples: [0, 0, 255, 128], w: 1, h: 1, blend: 1 }] }));
  const second = FULL(CLEAR);
  second.splice(0, 4, 0, 0, 255, 128);
  assertFrames([FULL(CLEAR), second], model.frames);
});

test('a default image that is not a frame is skipped', async () => {
  const model = await readApng(apng({ defaultImage: FULL(BLUE), frames: [{ samples: FULL(RED) }, { samples: solid(1, 1, GREEN), w: 1, h: 1 }] }));
  assertFrames([FULL(RED), paint(RED, GREEN, 0, 0, 1, 1)], model.frames);
  assert.equal(model.delays.length, 2);
});

test('palette APNGs decode', async () => {
  const plte = chunk('PLTE', Buffer.from([255, 0, 0, 0, 255, 0, 0, 0, 255]));
  const trns = chunk('tRNS', Buffer.from([255, 255, 255]));
  const model = await readApng(
    apng({ colourType: 3, extra: [plte, trns], frames: [{ samples: Array(16).fill(0) }, { samples: [2, 1], w: 2, h: 1, x: 1, y: 3 }] }),
  );
  const second = FULL(RED);
  second.splice((3 * 4 + 1) * 4, 8, ...BLUE, ...GREEN);
  assertFrames([FULL(RED), second], model.frames);
});

test('a palette entry with a tRNS alpha is transparent', async () => {
  const plte = chunk('PLTE', Buffer.from([255, 0, 0, 0, 255, 0]));
  const trns = chunk('tRNS', Buffer.from([255, 0]));
  const model = await readApng(apng({ colourType: 3, extra: [plte, trns], frames: [{ samples: Array(16).fill(0) }, { samples: Array(16).fill(1) }] }));
  assert.equal(model.frames[1]?.[3], 0);
  assert.equal(model.alpha, true);
});

test('grey APNGs decode', async () => {
  const model = await readApng(apng({ colourType: 0, frames: [{ samples: Array(16).fill(10) }, { samples: [200], w: 1, h: 1, x: 2, y: 2 }] }));
  assertFrames([FULL([10, 10, 10, 255]), paint([10, 10, 10, 255], [200, 200, 200, 255], 2, 2, 1, 1)], model.frames);
  assert.equal(model.alpha, false);
});

test('grey with alpha APNGs decode', async () => {
  const model = await readApng(apng({ colourType: 4, frames: [{ samples: Array(16).fill([50, 255]).flat() }, { samples: [90, 0], w: 1, h: 1 }] }));
  assert.deepEqual([...(model.frames[0]?.subarray(0, 4) ?? [])], [50, 50, 50, 255]);
  assert.deepEqual([...(model.frames[1]?.subarray(0, 4) ?? [])], [90, 90, 90, 0]);
});

test('RGB APNGs decode as opaque', async () => {
  const model = await readApng(apng({ colourType: 2, frames: [{ samples: Array(16).fill([1, 2, 3]).flat() }, { samples: [9, 8, 7], w: 1, h: 1 }] }));
  assert.deepEqual([...(model.frames[1]?.subarray(0, 4) ?? [])], [9, 8, 7, 255]);
  assert.equal(model.alpha, false);
});

test('delays are whole milliseconds and the total stays within 1 ms', async () => {
  const model = await readApng(
    apng({
      plays: 3,
      frames: [
        { samples: FULL(RED), num: 1, den: 3 },
        { samples: FULL(RED), num: 1, den: 3 },
        { samples: FULL(RED), num: 1, den: 3 },
        { samples: FULL(RED), num: 7, den: 0 },
        { samples: FULL(RED), num: 0, den: 5 },
      ],
    }),
  );
  assert.deepEqual(model.delays, [333, 334, 333, 70, 0]);
  assert.ok(Math.abs(model.delays.reduce((a, b) => a + b, 0) - (1000 + 70)) < 1);
  assert.equal(model.loop, 3);
});

const EXIF_6 = Buffer.concat([Buffer.from('MM'), Buffer.from([0, 42]), u32(8), Buffer.from([0, 1, 0x01, 0x12, 0, 3]), u32(1), Buffer.from([0, 6, 0, 0]), u32(0)]);
const SIX = [RED, GREEN, BLUE, [255, 255, 0, 255], [0, 255, 255, 255], [255, 0, 255, 255]];

/** Orientation 6 turns a 3x2 image (a b c / d e f) clockwise into 2x3 (d a / e b / f c). */
const TURNED = [3, 0, 4, 1, 5, 2].flatMap((at) => /** @type {number[]} */ (SIX[at]));

for (const after of [false, true]) {
  test(`an eXIf orientation is applied${after ? ' when the chunk follows IDAT' : ''}`, async () => {
    const samples = SIX.flat();
    const exif = chunk('eXIf', EXIF_6);
    const model = await readApng(
      apng({
        width: 3,
        height: 2,
        extra: after ? [] : [exif],
        mutate: after ? (c) => [...c.slice(0, -1), exif, /** @type {Buffer} */ (c.at(-1))] : undefined,
        frames: [{ samples }, { samples }],
      }),
    );
    assert.equal(model.width, 2);
    assert.equal(model.height, 3);
    assertFrames([TURNED, TURNED], model.frames);
  });
}

/**
 * @param {string} name
 * @param {Buffer} file
 * @param {RegExp} reason
 */
function rejects(name, file, reason) {
  test(`rejects ${name}`, async () => {
    await assert.rejects(readApng(file), (error) => error instanceof ImageError && reason.test(error.message));
  });
}

const TWO = [{ samples: FULL(RED) }, { samples: FULL(GREEN) }];

rejects('a bad CRC', apng({ frames: TWO, mutate: (c) => c.map((part, at) => (at === 1 ? chunk('acTL', u32(2, 0), { badCrc: true }) : part)) }), /wrong CRC/);
rejects(
  'a wrong sequence number',
  apng({
    frames: TWO,
    mutate: (c) => c.map((part) => (part.toString('latin1', 4, 8) === 'fdAT' ? chunk('fdAT', Buffer.concat([u32(7), part.subarray(12, part.length - 4)])) : part)),
  }),
  /sequence number/,
);
rejects('a frame outside the canvas', apng({ frames: [{ samples: FULL(RED) }, { samples: solid(2, 2, RED), w: 2, h: 2, x: 3, y: 0 }] }), /outside the 4x4 canvas/);
rejects('missing frames', apng({ frames: TWO, declared: 3 }), /says 3 frames, but 2/);
rejects('a cut-off file', apng({ frames: TWO, mutate: (c) => c.slice(0, -1) }), /no IEND/);
rejects('a truncated chunk', apng({ frames: TWO }).subarray(0, 60), /cut off/);
rejects('16-bit depth', apng({ depth: 16, frames: TWO }), /bit depth of 16/);
rejects('an unknown dispose_op', apng({ frames: [{ samples: FULL(RED), dispose: 3 }, ...TWO] }), /dispose_op 3/);
rejects('an unknown blend_op', apng({ frames: [{ samples: FULL(RED), blend: 2 }, ...TWO] }), /blend_op 2/);
rejects('a frame without picture data', apng({ frames: TWO, mutate: (c) => c.filter((part) => part.toString('latin1', 4, 8) !== 'fdAT') }), /no picture data/);
rejects(
  'picture data that cannot be decoded',
  apng({
    frames: TWO,
    mutate: (c) => c.map((part) => (part.toString('latin1', 4, 8) === 'fdAT' ? chunk('fdAT', Buffer.concat([u32(2), Buffer.from('not zlib data')])) : part)),
  }),
  /frame 2 cannot be decoded/,
);
rejects('a file without acTL', Buffer.from('plain'), /no acTL/);
rejects('an acTL chunk after the picture data', apng({ frames: TWO, mutate: (c) => [c[0], c[2], c[3], c[1], ...c.slice(4)].filter(Boolean).map((x) => /** @type {Buffer} */ (x)) }), /acTL chunk is missing before the picture data/);
rejects(
  'a huge canvas',
  apng({ frames: TWO, mutate: (c) => c.map((part, at) => (at === 0 ? chunk('IHDR', Buffer.concat([u32(0xffffffff, 0xffffffff), Buffer.from([8, 6, 0, 0, 0])])) : part)) }),
  /over the limit/,
);
rejects(
  'too many pixels in all frames',
  apng({ width: 4, height: 4, frames: TWO, mutate: (c) => c.map((part, at) => (at === 0 ? chunk('IHDR', Buffer.concat([u32(12_000, 10_000), Buffer.from([8, 6, 0, 0, 0])])) : part)) }),
  /frames of 12000x10000 pixels are over the limit/,
);

test('an acTL chunk in a file cut off before IDAT is still detected', () => {
  const file = apng({ frames: TWO });
  assert.equal(isApng(file.subarray(0, 8 + 25 + 20)), true);
});
