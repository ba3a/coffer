import { test } from "node:test";
import assert from "node:assert/strict";

import { applyPolicy, Mp4LocationError } from "../src/video/location-mp4.js";

/**
 * @param {string} type
 * @param {...(Buffer | Buffer[])} parts
 * @returns {Buffer}
 */
function box(type, ...parts) {
  const body = Buffer.concat(parts.flat());
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, body]);
}

/** @param {number} n */
function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

const MEDIA = Buffer.from("MEDIA-DATA-0123456789abcdef", "latin1");
const ISO = "+27.5916+086.5640+8850.000/";

/**
 * A file: ftyp, moov with the given children, mdat.
 *
 * @param {Buffer[]} moovChildren
 * @param {Buffer} [mdat]
 */
function file(moovChildren, mdat = MEDIA) {
  return Buffer.concat([
    box("ftyp", Buffer.from("isom"), u32(0)),
    box(
      "moov",
      box("mvhd", Buffer.alloc(100)),
      box("trak", box("tkhd", Buffer.alloc(84))),
      ...moovChildren,
    ),
    box("mdat", mdat),
  ]);
}

/** @param {string} text */
function xyz(text) {
  const t = Buffer.from(text, "latin1");
  const len = Buffer.alloc(4);
  len.writeUInt16BE(t.length, 0);
  len.writeUInt16BE(0x15c7, 2);
  return box("©xyz", len, t);
}

/**
 * @param {number} lat
 * @param {number} lon
 * @param {number} alt
 */
function loci(lat, lon, alt) {
  const nums = Buffer.alloc(12);
  nums.writeInt32BE(Math.round(lon * 65536), 0);
  nums.writeInt32BE(Math.round(lat * 65536), 4);
  nums.writeInt32BE(Math.round(alt * 65536), 8);
  return box(
    "loci",
    u32(0),
    Buffer.from([0x15, 0xc7]),
    Buffer.from("Secret Home\0"),
    Buffer.from([0]),
    nums,
    Buffer.from("Earth\0"),
    Buffer.from("Note here\0"),
  );
}

/** @param {string} value */
function keysMeta(value) {
  /** @param {string} name */
  const key = (name) => box("mdta", Buffer.from(name));
  const keys = box(
    "keys",
    u32(0),
    u32(2),
    key("com.apple.quicktime.location.ISO6709"),
    key("com.apple.quicktime.make"),
  );
  /**
   * @param {number} index
   * @param {string} text
   */
  const item = (index, text) =>
    Buffer.concat([
      u32(8 + 16 + text.length),
      Buffer.from(String.fromCharCode(0, 0, 0, index), "latin1"),
      u32(8 + 8 + text.length),
      Buffer.from("data"),
      u32(1),
      u32(0),
      Buffer.from(text),
    ]);
  const ilst = box("ilst", item(1, value), item(2, "Acme"));
  return box("meta", box("hdlr", Buffer.alloc(24)), keys, ilst);
}

/** @param {string} xml */
function xmp(xml) {
  return box(
    "uuid",
    Buffer.from("be7acfcb97a942e89c71999491e3afac", "hex"),
    Buffer.from(xml, "latin1"),
  );
}

const XMP_XML =
  '<x:xmpmeta><rdf:Description xmlns:exif="e" dc:title="Trip" exif:GPSVersionID="2.3.0.0" exif:GPSLatitude="27,35.496N" exif:GPSLongitude="86,33.840E">' +
  "<exif:GPSAltitude>8850/1</exif:GPSAltitude></rdf:Description></x:xmpmeta>";

/**
 * Everything outside the moov box (ftyp, media data) is identical, and so is the moov header and size.
 *
 * @param {Buffer} out
 * @param {Buffer} input
 */
function assertMediaAndSize(out, input) {
  assert.equal(out.length, input.length);
  const moov = input.indexOf("moov") - 4;
  const moovEnd = moov + input.readUInt32BE(moov);
  assert.deepEqual(
    out.subarray(0, moov + 8),
    input.subarray(0, moov + 8),
    "ftyp and the moov header are unchanged",
  );
  assert.deepEqual(
    out.subarray(moovEnd),
    input.subarray(moovEnd),
    "media data is unchanged",
  );
  assert.equal(out.subarray(out.length - MEDIA.length).equals(MEDIA), true);
}

const CARRIERS = {
  "©xyz": () => file([box("udta", xyz(ISO))]),
  loci: () => file([box("udta", loci(27.5916, 86.564, 8850))]),
  "meta keys": () => file([keysMeta("+27.5916+086.5640+8850.000/")]),
  XMP: () => file([box("udta", xmp(XMP_XML))]),
};

for (const [name, make] of Object.entries(CARRIERS)) {
  test(`strip removes the ${name} position and nothing else`, () => {
    const input = make();
    const { bytes, position } = applyPolicy(input, "strip");
    assertMediaAndSize(Buffer.from(bytes), input);
    assert.equal(position, null);
    assert.notDeepEqual(Buffer.from(bytes), input);
    assert.equal(Buffer.from(bytes).includes("27.59"), false);
    assert.equal(Buffer.from(bytes).includes("Secret"), false);
    assert.equal(applyPolicy(bytes, "keep").original, null);
    assert.equal(
      applyPolicy(bytes, "strip").bytes,
      bytes,
      "stripping twice changes nothing",
    );
  });

  test(`coarse rounds the ${name} position and drops the altitude`, () => {
    const input = make();
    const { bytes, position } = applyPolicy(input, "coarse");
    assertMediaAndSize(Buffer.from(bytes), input);
    assert.deepEqual(position, {
      latitude: 27.59,
      longitude: 86.56,
      precision: "coarse",
    });
    const again = applyPolicy(bytes, "keep").original;
    assert.ok(again !== null);
    assert.ok(
      Math.abs(again.latitude - 27.59) < 1e-4 &&
        Math.abs(again.longitude - 86.56) < 1e-4,
    );
    const text = Buffer.from(bytes).toString("latin1");
    assert.equal(text.includes("8850"), false);
    assert.equal(text.includes("Secret"), false);
    assert.equal(
      applyPolicy(bytes, "coarse").bytes,
      bytes,
      "coarsening twice changes nothing",
    );
  });

  test(`keep leaves the ${name} file alone and reports the exact position`, () => {
    const input = make();
    const result = applyPolicy(input, "keep");
    assert.equal(result.bytes, input);
    assert.deepEqual(result.position?.precision, "exact");
    assert.ok(Math.abs((result.position?.latitude ?? 0) - 27.5916) < 1e-4);
  });
}

test("the other boxes of udta stay when a position is stripped", () => {
  const input = file([box("udta", box("name", Buffer.from("Clip")), xyz(ISO))]);
  const out = Buffer.from(applyPolicy(input, "strip").bytes);
  assert.ok(out.includes("Clip"));
  assert.ok(out.includes("free"));
});

test("strip and coarse keep the other meta keys", () => {
  for (const policy of /** @type {const} */ (["strip", "coarse"])) {
    const out = Buffer.from(
      applyPolicy(file([keysMeta("+27.5916+086.5640/")]), policy).bytes,
    );
    assert.ok(out.includes("Acme"), policy);
  }
});

/**
 * A file with one timed metadata track whose single sample sits at the end of mdat.
 *
 * @param {Buffer} entry The sample entry box.
 * @param {Buffer} sample
 */
function timedFile(entry, sample) {
  const mdat = Buffer.concat([MEDIA, sample]);
  const stsd = box("stsd", u32(0), u32(1), entry);
  const stsz = box("stsz", u32(0), u32(0), u32(1), u32(sample.length));
  const stsc = box("stsc", u32(0), u32(1), u32(1), u32(1), u32(1));
  /** @param {number} offset */
  const trak = (offset) =>
    box(
      "trak",
      box(
        "mdia",
        box(
          "minf",
          box(
            "stbl",
            stsd,
            stsz,
            stsc,
            box("stco", u32(0), u32(1), u32(offset)),
          ),
        ),
      ),
    );
  // two passes: the offset depends on the size of the moov box
  /** @param {number} offset */
  const build = (offset) =>
    Buffer.concat([
      box("ftyp", Buffer.from("isom"), u32(0)),
      box("moov", trak(offset)),
      box("mdat", mdat),
    ]);
  return build(build(0).length - sample.length);
}

/** @param {string[]} names */
function mebxEntry(names) {
  const keys = box(
    "keys",
    names.map((name, i) =>
      box(
        String.fromCharCode(0, 0, 0, i + 1),
        box("keyd", Buffer.from("mdta"), Buffer.from(name)),
      ),
    ),
  );
  return box("mebx", Buffer.alloc(8), keys);
}

test("a gpmd track with positions is erased by strip", () => {
  const sample = Buffer.from("xxGPS5yyyy-secret-points");
  const input = timedFile(box("gpmd", Buffer.alloc(8)), sample);
  assert.equal(
    input.subarray(input.length - sample.length).equals(sample),
    true,
  );
  const out = Buffer.from(applyPolicy(input, "strip").bytes);
  assert.equal(out.length, input.length);
  assert.equal(out.includes("GPS5"), false);
  assert.equal(out.includes("secret"), false);
  assert.equal(
    out
      .subarray(
        out.length - sample.length - MEDIA.length,
        out.length - sample.length,
      )
      .equals(MEDIA),
    true,
  );
  assert.throws(
    () => applyPolicy(input, "coarse"),
    (e) =>
      e instanceof Mp4LocationError && /cannot be rewritten/.test(e.message),
  );
  assert.equal(applyPolicy(input, "keep").bytes, input);
});

test("a mebx track of location keys is erased by strip", () => {
  const sample = Buffer.from("secret-sample-+27.5916");
  const input = timedFile(
    mebxEntry(["com.apple.quicktime.location.ISO6709"]),
    sample,
  );
  const out = Buffer.from(applyPolicy(input, "strip").bytes);
  assert.equal(out.length, input.length);
  assert.equal(out.includes("location"), false);
  assert.equal(out.includes("secret"), false);
  assert.equal(
    out
      .subarray(
        out.length - sample.length - MEDIA.length,
        out.length - sample.length,
      )
      .equals(MEDIA),
    true,
  );
  assert.throws(() => applyPolicy(input, "coarse"), /cannot be rewritten/);
});

test("a mebx track that also carries other keys throws instead of losing them", () => {
  const input = timedFile(
    mebxEntry([
      "com.apple.quicktime.location.ISO6709",
      "com.example.heart-rate",
    ]),
    Buffer.from("sample"),
  );
  assert.throws(
    () => applyPolicy(input, "strip"),
    (e) => e instanceof Mp4LocationError && /heart-rate/.test(e.message),
  );
  assert.throws(
    () => applyPolicy(input, "coarse"),
    (e) =>
      e instanceof Mp4LocationError && /cannot be rewritten/.test(e.message),
  );
  assert.equal(applyPolicy(input, "keep").bytes, input);
});

test("a file without location data is returned unchanged under every policy", () => {
  const input = file([box("udta", box("name", Buffer.from("Clip")))]);
  for (const policy of /** @type {const} */ (["strip", "coarse", "keep"])) {
    const result = applyPolicy(input, policy);
    assert.equal(result.bytes, input);
    assert.equal(result.position, null);
  }
});

test("a position that is already coarse is returned unchanged by coarse", () => {
  const input = file([box("udta", xyz("+27.59+086.56/"))]);
  assert.equal(applyPolicy(input, "coarse").bytes, input);
});

test("a truncated file throws with a reason under strip and coarse", () => {
  const input = file([box("udta", xyz(ISO))]);
  for (const policy of /** @type {const} */ (["strip", "coarse"])) {
    assert.throws(
      () => applyPolicy(input.subarray(0, input.length - 5), policy),
      (e) =>
        e instanceof Mp4LocationError &&
        /truncated file: box "mdat"/.test(e.message),
    );
  }
  assert.throws(
    () => applyPolicy(input.subarray(0, 12), "strip"),
    /truncated|no moov/,
  );
  assert.equal(
    applyPolicy(input.subarray(0, input.length - 5), "keep").position,
    null,
  );
});

test("a position that is already coarse without decimals is returned unchanged", () => {
  const input = file([box("udta", xyz("+28+087/"))]);
  assert.equal(applyPolicy(input, "coarse").bytes, input);
  const withAltitude = file([box("udta", xyz("+28+087+8850/"))]);
  const out = applyPolicy(withAltitude, "coarse");
  assert.equal(Buffer.from(out.bytes).includes("8850"), false);
  assert.deepEqual(out.position, {
    latitude: 28,
    longitude: 87,
    precision: "coarse",
  });
  assert.equal(applyPolicy(out.bytes, "coarse").bytes, out.bytes);
});

test("malformed boxes throw with a reason, not a RangeError", () => {
  const shapes = {
    "short meta": box("meta", Buffer.alloc(2)),
    "short keys": box(
      "meta",
      u32(0),
      box("keys", Buffer.alloc(2)),
      box("ilst"),
    ),
    "keys entry cut": box(
      "meta",
      u32(0),
      box("keys", u32(0), u32(3), u32(12), Buffer.from("mdta")),
      box("ilst"),
    ),
  };
  const shortData = box(
    "meta",
    u32(0),
    box(
      "keys",
      u32(0),
      u32(1),
      box("mdta", Buffer.from("com.apple.quicktime.location.ISO6709")),
    ),
    box(
      "ilst",
      box(String.fromCharCode(0, 0, 0, 1), box("data", Buffer.alloc(2))),
    ),
  );
  assert.throws(
    () => applyPolicy(file([shortData]), "coarse"),
    (e) => e instanceof Mp4LocationError,
  );
  for (const [name, meta] of Object.entries(shapes)) {
    for (const policy of /** @type {const} */ (["strip", "coarse"])) {
      assert.throws(
        () => applyPolicy(file([meta]), policy),
        (e) =>
          e instanceof Mp4LocationError && /truncated file/.test(e.message),
        `${name} under ${policy}`,
      );
    }
    assert.doesNotThrow(() => applyPolicy(file([meta]), "keep"), name);
  }
  const sample = Buffer.from("GPS5");
  /**
   * @param {Buffer} stsz
   * @param {Buffer} stsc
   * @param {Buffer} stco
   */
  const gpmd = (stsz, stsc, stco) =>
    Buffer.concat([
      box("ftyp", Buffer.from("isom"), u32(0)),
      box(
        "moov",
        box(
          "trak",
          box(
            "mdia",
            box(
              "minf",
              box(
                "stbl",
                box("stsd", u32(0), u32(1), box("gpmd", Buffer.alloc(8))),
                stsz,
                stsc,
                stco,
              ),
            ),
          ),
        ),
      ),
      box("mdat", sample),
    ]);
  const okStsc = box("stsc", u32(0), u32(1), u32(1), u32(1), u32(1));
  const okStco = box("stco", u32(0), u32(1), u32(0));
  const okStsz = box("stsz", u32(0), u32(0), u32(1), u32(4));
  const tables = {
    "short stsz": gpmd(box("stsz", Buffer.alloc(2)), okStsc, okStco),
    "short stsc": gpmd(okStsz, box("stsc", Buffer.alloc(2)), okStco),
    "short stco": gpmd(okStsz, okStsc, box("stco", Buffer.alloc(2))),
  };
  for (const [name, input] of Object.entries(tables)) {
    for (const policy of /** @type {const} */ (["strip", "coarse"])) {
      assert.throws(
        () => applyPolicy(input, policy),
        (e) => e instanceof Mp4LocationError,
        `${name} under ${policy}`,
      );
    }
  }
  const shortStsd = Buffer.concat([
    box("ftyp", Buffer.from("isom"), u32(0)),
    box(
      "moov",
      box(
        "trak",
        box("mdia", box("minf", box("stbl", box("stsd", Buffer.alloc(3))))),
      ),
    ),
  ]);
  assert.throws(
    () => applyPolicy(shortStsd, "strip"),
    (e) => e instanceof Mp4LocationError,
  );
});

test("a carrier that cannot be rewritten throws with a reason", () => {
  const noRoom = file([box("udta", xyz("+27+086/"))]);
  assert.equal(
    applyPolicy(noRoom, "coarse").bytes,
    noRoom,
    "an integer position is already coarse",
  );
  assert.ok(applyPolicy(noRoom, "strip").bytes !== noRoom);

  const odd = file([box("udta", xyz("+2735.5+08633.8/"))]);
  assert.throws(() => applyPolicy(odd, "coarse"), /cannot read the position/);

  const badXmp = file([
    box("udta", xmp('<a exif:GPSLatitude="north" exif:GPSLongitude="east"/>')),
  ]);
  assert.throws(() => applyPolicy(badXmp, "coarse"), /XMP/);

  const badLoci = file([
    box(
      "udta",
      box("loci", u32(0), Buffer.from([0, 0]), Buffer.from("no end")),
    ),
  ]);
  assert.throws(
    () => applyPolicy(badLoci, "coarse"),
    (e) => e instanceof Mp4LocationError,
  );
});

test("an unknown policy throws", () => {
  assert.throws(
    () => applyPolicy(file([]), /** @type {any} */ ("blur")),
    /unknown location policy/,
  );
});
