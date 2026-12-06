import { test } from "node:test";
import assert from "node:assert/strict";
import { crc32 } from "node:zlib";

import { applyPolicy, WebmLocationError } from "../src/video/location-webm.js";
import { readWebm, voidElement, WebmError } from "../src/video/webm.js";

/**
 * An EBML element with the shortest size field.
 *
 * @param {number} id
 * @param {...Buffer} content
 * @returns {Buffer}
 */
function el(id, ...content) {
  const data = Buffer.concat(content);
  const hex = id.toString(16);
  const size = Buffer.alloc(2);
  size.writeUInt16BE(0x4000 | data.length);
  return Buffer.concat([
    Buffer.from(hex.length % 2 ? `0${hex}` : hex, "hex"),
    data.length < 127 ? Buffer.from([0x80 | data.length]) : size,
    data,
  ]);
}

/**
 * @param {number} id
 * @param {number} value
 */
function uint(id, value) {
  return el(id, Buffer.from([value]));
}

/** @param {string} text */
function text(text) {
  return Buffer.from(text, "utf8");
}

/**
 * @param {string} name
 * @param {string | Buffer} value
 * @param {...Buffer} nested
 */
function simpleTag(name, value, ...nested) {
  return el(
    0x67c8,
    el(0x45a3, text(name)),
    typeof value === "string" ? el(0x4487, text(value)) : el(0x4485, value),
    ...nested,
  );
}

/**
 * @param {Buffer[]} simple
 * @param {number[]} [trackUids]
 * @param {boolean} [withCrc]
 */
function tags(simple, trackUids = [], withCrc = false) {
  const targets = el(0x63c0, ...trackUids.map((uid) => uint(0x63c5, uid)));
  const body = Buffer.concat([el(0x7373, targets, ...simple)]);
  if (!withCrc) return el(0x1254c367, body);
  const sum = Buffer.alloc(4);
  sum.writeUInt32LE(crc32(body));
  return el(0x1254c367, el(0xbf, sum), body);
}

const CLUSTER_A = el(
  0x1f43b675,
  uint(0xe7, 0),
  el(0xa3, Buffer.from([0x81, 0, 0, 0x80]), text("frame-one")),
  el(0xa3, Buffer.from([0x81, 0, 40, 0]), text("frame-two")),
);
const CLUSTER_B = el(
  0x1f43b675,
  uint(0xe7, 80),
  el(0xa3, Buffer.from([0x81, 0, 0, 0x80]), text("frame-three")),
);

/**
 * @param {object} [parts]
 * @param {Buffer[]} [parts.before] Elements between Info and Tracks, such as Tags.
 * @param {Buffer[]} [parts.tracks] Extra TrackEntry elements.
 * @param {Buffer[]} [parts.after] Elements after the clusters.
 */
function webm({ before = [], tracks = [], after = [] } = {}) {
  const duration = Buffer.alloc(8);
  duration.writeDoubleBE(120);
  const header = el(0x1a45dfa3, el(0x4282, text("webm")));
  const info = el(
    0x1549a966,
    el(0x2ad7b1, Buffer.from([0x0f, 0x42, 0x40])),
    el(0x4489, duration),
  );
  const video = el(
    0xae,
    uint(0xd7, 1),
    uint(0x73c5, 77),
    uint(0x83, 1),
    el(0x86, text("V_VP9")),
    el(
      0xe0,
      el(0xb0, Buffer.from([0x01, 0x40])),
      el(0xba, Buffer.from([0xf0])),
    ),
  );
  return Buffer.concat([
    header,
    el(
      0x18538067,
      info,
      ...before,
      el(0x1654ae6b, video, ...tracks),
      CLUSTER_A,
      CLUSTER_B,
      ...after,
    ),
  ]);
}

const ISO = "+27.5916+086.5640+8850.000/";

/** @param {Buffer} file */
function clusterBytes(file) {
  return file.subarray(
    file.indexOf(CLUSTER_A),
    file.indexOf(CLUSTER_B) + CLUSTER_B.length,
  );
}

test("readWebm reads duration, size, frames, tags and attachments", () => {
  const file = webm({
    before: [tags([simpleTag("TITLE", "demo")])],
    after: [
      el(
        0x1941a469,
        el(
          0x61a7,
          el(0x466e, text("a.txt")),
          el(0x4660, text("text/plain")),
          el(0x465c, text("hello")),
        ),
      ),
    ],
  });
  const info = readWebm(file);
  assert.equal(info.docType, "webm");
  assert.equal(info.durationMs, 120);
  assert.equal(info.frameCount, 3);
  assert.equal(info.clusters, 2);
  assert.equal(info.width, 320);
  assert.equal(info.height, 240);
  assert.deepEqual(
    info.tags.map((tag) => [tag.name, tag.string]),
    [["TITLE", "demo"]],
  );
  assert.deepEqual(info.attachments, [
    { name: "a.txt", mime: "text/plain", size: 5 },
  ]);
});

test("readWebm throws for a file that is not WebM or is cut off", () => {
  assert.throws(() => readWebm(Buffer.from("not a video at all")), WebmError);
  assert.throws(() => readWebm(webm().subarray(0, 90)), /truncated/);
  assert.throws(() => readWebm(Buffer.alloc(0)), /empty/);
});

test("voidElement has exactly the asked size", () => {
  for (const size of [2, 3, 50, 128, 129, 200, 16_385, 20_000]) {
    const out = voidElement(size);
    assert.equal(out.length, size);
    assert.equal(out[0], 0xec);
    const first = out[1] ?? 0;
    const length = Math.clz32(first) - 23;
    let value = first & (0xff >> length);
    for (let index = 1; index < length; index += 1)
      value = value * 256 + (out[1 + index] ?? 0);
    assert.equal(1 + length + value, size);
  }
});

test("strip turns location tags, nested and track-level ones too, into Void elements", () => {
  const file = webm({
    before: [
      tags([
        simpleTag("TITLE", "demo"),
        simpleTag("LOCATION", ISO),
        simpleTag(
          "ARTIST",
          "me",
          simpleTag("com.apple.quicktime.location.ISO6709", ISO),
        ),
      ]),
      tags([simpleTag("GPS_COORDINATES", "27.5916,86.5640,8850")], [77]),
    ],
  });
  const result = applyPolicy(file, "strip");
  assert.notEqual(result.bytes, file);
  assert.equal(result.bytes.length, file.length);
  assert.deepEqual(result.original, { latitude: 27.5916, longitude: 86.564 });
  assert.equal(result.position, null);
  assert.ok(clusterBytes(Buffer.from(result.bytes)).equals(clusterBytes(file)));
  const info = readWebm(result.bytes);
  assert.deepEqual(
    info.tags.map((tag) => tag.name),
    ["TITLE", "ARTIST"],
  );
  assert.equal(info.frameCount, 3);
  assert.ok(!Buffer.from(result.bytes).includes("8850"));
  assert.ok(!Buffer.from(result.bytes).includes("27.59"));
});

test("coarse rounds the value to the same length and keeps the clusters", () => {
  const file = webm({
    before: [
      tags([simpleTag("LOCATION", ISO), simpleTag("TITLE", "demo")]),
      tags([simpleTag("GPS", "27.5916, 86.5640, 8850")], [77]),
    ],
  });
  const result = applyPolicy(file, "coarse");
  assert.equal(result.bytes.length, file.length);
  assert.deepEqual(result.position, {
    latitude: 27.59,
    longitude: 86.56,
    precision: "coarse",
  });
  assert.ok(clusterBytes(Buffer.from(result.bytes)).equals(clusterBytes(file)));
  const values = readWebm(result.bytes).tags.map((tag) => tag.string);
  assert.match(values[0] ?? "", /^\+27\.59\+086\.56\d*\/$/);
  assert.equal(values[1], "demo");
  assert.equal(values[2], "27.59, 86.56");
  assert.equal(Buffer.from(result.bytes).includes("8850"), false);
  assert.equal(Buffer.from(result.bytes).includes("5916"), false);
});

test("a position that is already coarse is returned unchanged", () => {
  const file = webm({
    before: [tags([simpleTag("LOCATION", "+27.59+086.56/")])],
  });
  const result = applyPolicy(file, "coarse");
  assert.equal(result.bytes, file);
  assert.deepEqual(result.position, {
    latitude: 27.59,
    longitude: 86.56,
    precision: "coarse",
  });
});

test("keep never changes bytes", () => {
  const file = webm({ before: [tags([simpleTag("LOCATION", ISO)])] });
  const result = applyPolicy(file, "keep");
  assert.equal(result.bytes, file);
  assert.deepEqual(result.position, {
    latitude: 27.5916,
    longitude: 86.564,
    precision: "exact",
  });
});

test("a file without location data is returned byte for byte under every policy", () => {
  const file = webm({
    before: [tags([simpleTag("TITLE", "demo"), simpleTag("ARTIST", "me")])],
  });
  for (const policy of /** @type {const} */ (["strip", "coarse", "keep"])) {
    const result = applyPolicy(file, policy);
    assert.equal(result.bytes, file);
    assert.equal(result.original, null);
    assert.equal(result.position, null);
  }
  const plain = webm();
  assert.equal(applyPolicy(plain, "strip").bytes, plain);
});

test("a CRC-32 over changed tags is fixed", () => {
  const file = webm({
    before: [tags([simpleTag("LOCATION", ISO)], [], true)],
  });
  /** @param {Buffer} bytes */
  const checksums = (bytes) => {
    const at = bytes.indexOf(Buffer.from([0x12, 0x54, 0xc3, 0x67]));
    const dataStart = at + 5; // id (4 bytes) and a one-byte size
    assert.equal(bytes[dataStart], 0xbf);
    const dataEnd = dataStart + 1 + 1 + 4 + (bytes[at + 4] ?? 0) - 0x80 - 6;
    return {
      stored: bytes.readUInt32LE(dataStart + 2),
      actual: crc32(bytes.subarray(dataStart + 6, dataEnd)),
    };
  };
  const before = checksums(file);
  assert.equal(before.stored, before.actual);
  for (const policy of /** @type {const} */ (["strip", "coarse"])) {
    const after = checksums(Buffer.from(applyPolicy(file, policy).bytes));
    assert.equal(after.stored, after.actual);
    assert.notEqual(after.stored, before.stored);
  }
});

test("a CRC-32 of another size becomes a Void element", () => {
  const body = el(0x7373, el(0x63c0), simpleTag("LOCATION", ISO));
  const odd = el(0x1254c367, el(0xbf, Buffer.from([1, 2, 3])), body);
  const file = webm({ before: [odd] });
  const out = Buffer.from(applyPolicy(file, "strip").bytes);
  assert.equal(out.length, file.length);
  const at = out.indexOf(Buffer.from([0x12, 0x54, 0xc3, 0x67])) + 5;
  assert.equal(out[at], 0xec);
  assert.deepEqual([...out.subarray(at + 2, at + 5)], [0, 0, 0]);
  assert.doesNotThrow(() => readWebm(out));
});

test("a CRC-32 with a two-byte size field is fixed, not skipped", () => {
  const body = el(0x7373, el(0x63c0), simpleTag("LOCATION", ISO));
  const sum = Buffer.alloc(4);
  sum.writeUInt32LE(crc32(body));
  const crc = Buffer.concat([Buffer.from([0xbf, 0x40, 0x04]), sum]);
  const file = webm({ before: [el(0x1254c367, crc, body)] });
  const out = Buffer.from(applyPolicy(file, "strip").bytes);
  const at = out.indexOf(Buffer.from([0xbf, 0x40, 0x04]));
  assert.equal(
    out.readUInt32LE(at + 3),
    crc32(out.subarray(at + 7, at + 7 + body.length)),
  );
});

test("an element of unknown size that is not a Segment or Cluster throws", () => {
  const body = el(0x7373, el(0x63c0), simpleTag("LOCATION", ISO));
  const unknown = Buffer.from([0xbf, 0xff]);
  const file = webm({ before: [el(0x1254c367, unknown, body)] });
  assert.throws(() => applyPolicy(file, "strip"), /unknown size/);
  assert.equal(applyPolicy(file, "keep").bytes, file);
});

test("separate LATITUDE and LONGITUDE tags form one position", () => {
  const file = webm({
    before: [
      tags([
        simpleTag("LATITUDE", "27.5916"),
        simpleTag("LONGITUDE", "86.5640"),
      ]),
    ],
  });
  const keep = applyPolicy(file, "keep");
  assert.deepEqual(keep.original, { latitude: 27.5916, longitude: 86.564 });
  assert.deepEqual(keep.position, {
    latitude: 27.5916,
    longitude: 86.564,
    precision: "exact",
  });
  const strip = applyPolicy(file, "strip");
  assert.deepEqual(strip.original, { latitude: 27.5916, longitude: 86.564 });
  assert.equal(strip.position, null);
  assert.deepEqual(readWebm(strip.bytes).tags, []);
  const coarse = applyPolicy(file, "coarse");
  assert.deepEqual(coarse.original, { latitude: 27.5916, longitude: 86.564 });
  assert.deepEqual(coarse.position, {
    latitude: 27.59,
    longitude: 86.56,
    precision: "coarse",
  });
  assert.deepEqual(
    readWebm(coarse.bytes).tags.map((tag) => tag.string),
    ["27.59", "86.56"],
  );
});

test("an unparsable file throws with a reason under strip and coarse", () => {
  for (const file of [
    Buffer.from("this is not a video"),
    Buffer.alloc(0),
    webm({ before: [tags([simpleTag("LOCATION", ISO)])] }).subarray(0, 120),
  ]) {
    for (const policy of /** @type {const} */ (["strip", "coarse"])) {
      assert.throws(
        () => applyPolicy(file, policy),
        (error) => {
          assert.ok(error instanceof WebmLocationError);
          assert.match(error.message, /file|truncated|WebM|ends/);
          return true;
        },
      );
    }
    assert.equal(applyPolicy(file, "keep").bytes, file);
  }
});

test("a carrier that cannot be rewritten throws with a reason", () => {
  const xmp = el(
    0x1941a469,
    el(
      0x61a7,
      el(0x466e, text("meta.xmp")),
      el(0x4660, text("application/rdf+xml")),
      el(
        0x465c,
        text(
          "<x:xmpmeta><exif:GPSLatitude>27,35.4N</exif:GPSLatitude></x:xmpmeta>",
        ),
      ),
    ),
  );
  const timed = el(
    0xae,
    uint(0xd7, 2),
    uint(0x73c5, 78),
    uint(0x83, 33),
    el(0x86, text("D_WEBVTT/METADATA")),
  );
  const binary = tags([simpleTag("LOCATION", Buffer.from([1, 2, 3, 4]))]);
  const badValue = tags([simpleTag("LOCATION", "Kathmandu")]);
  const cases = [
    [webm({ after: [xmp] }), /XMP attachment "meta.xmp"/, ["strip", "coarse"]],
    [webm({ tracks: [timed] }), /timed metadata track/, ["strip", "coarse"]],
    [webm({ before: [binary] }), /binary value/, ["coarse"]],
    [webm({ before: [badValue] }), /not a position/, ["coarse"]],
  ];
  for (const [
    file,
    reason,
    policies,
  ] of /** @type {[Buffer, RegExp, ("strip"|"coarse")[]][]} */ (cases)) {
    for (const policy of policies) {
      assert.throws(
        () => applyPolicy(file, policy),
        (error) => {
          assert.ok(error instanceof WebmLocationError);
          assert.match(error.message, reason);
          return true;
        },
      );
    }
    assert.equal(applyPolicy(file, "keep").bytes, file);
  }
});

test("an XMP attachment without a position does not block the policy", () => {
  const xmp = el(
    0x1941a469,
    el(
      0x61a7,
      el(0x466e, text("meta.xmp")),
      el(0x4660, text("application/rdf+xml")),
      el(0x465c, text("<x:xmpmeta><dc:title>demo</dc:title></x:xmpmeta>")),
    ),
  );
  const file = webm({ after: [xmp] });
  assert.equal(applyPolicy(file, "strip").bytes, file);
});

test("an unknown policy throws", () => {
  assert.throws(
    () => applyPolicy(webm(), /** @type {any} */ ("remove")),
    /unknown location policy/,
  );
});
