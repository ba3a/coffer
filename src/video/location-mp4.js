import {
  COARSE_DECIMALS,
  publishedPosition,
  roundCoordinate,
} from "../images/metadata.js";

/** @typedef {import('../images/metadata.js').Position} Position */
/** @typedef {import('../images/metadata.js').PublishedPosition} PublishedPosition */

/**
 * @typedef {object} Patch
 * @property {number} offset
 * @property {Buffer} data
 */

/**
 * @typedef {object} Box
 * @property {string} type Four characters, one per byte (latin1).
 * @property {number} start Offset of the box header.
 * @property {number} header Header size in bytes (8 or 16).
 * @property {number} end Offset after the box.
 */

/**
 * One place in the file that holds a position.
 *
 * @typedef {object} Carrier
 * @property {string} kind
 * @property {Position | null} gps The position, or null when it cannot be read.
 * @property {() => Patch[]} strip
 * @property {() => Patch[]} coarse Throws when the carrier cannot be rewritten.
 */

/**
 * @typedef {object} LocationResult
 * @property {Uint8Array} bytes The input itself when nothing changed.
 * @property {Position | null} original The first position found in the file.
 * @property {PublishedPosition | null} position What the policy lets through of it.
 */

/** Fails when a file cannot be read or its location data cannot be changed. */
export class Mp4LocationError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "Mp4LocationError";
  }
}

const XYZ = "©xyz";
const XMP_UUID = "be7acfcb97a942e89c71999491e3afac";
const LOCATION_KEY_PREFIX = "com.apple.quicktime.location.";
const ISO_KEY = "com.apple.quicktime.location.ISO6709";
const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl", "udta"]);
const TIMED_ENTRIES = new Set(["mebx", "gpmd"]);
const ISO6709 =
  /^([+-]\d{2}(?:\.\d+)?)([+-]\d{3}(?:\.\d+)?)([+-]\d+(?:\.\d+)?)?(CRS[A-Za-z0-9_]+)?(\/?)$/;

/**
 * Reads a 32-bit field and fails with a reason when it lies outside `[pos, end)`.
 *
 * @param {Buffer} buf
 * @param {number} pos
 * @param {number} end
 * @param {string} what For messages.
 * @returns {number}
 */
function readU32(buf, pos, end, what) {
  if (pos < 0 || pos + 4 > end || pos + 4 > buf.length) {
    throw new Mp4LocationError(`truncated file: ${what} ends too early`);
  }
  return buf.readUInt32BE(pos);
}

/**
 * Runs `fn`. A read past the end of the buffer that no check caught becomes a reasoned error.
 *
 * @template T
 * @param {() => T} fn
 * @returns {T}
 */
function guard(fn) {
  try {
    return fn();
  } catch (error) {
    if (error instanceof RangeError) {
      throw new Mp4LocationError(
        `truncated file: a box ends too early (${error.message})`,
      );
    }
    throw error;
  }
}

/**
 * Applies a location policy to an MP4 or MOV file, in place: the size stays and no media data moves.
 *
 * @param {Uint8Array} bytes
 * @param {'strip' | 'coarse' | 'keep'} policy
 * @returns {LocationResult}
 * @throws {Mp4LocationError} When the file cannot be parsed or a position cannot be changed, for `strip` and `coarse`.
 */
export function applyPolicy(bytes, policy) {
  if (policy !== "strip" && policy !== "coarse" && policy !== "keep") {
    throw new Mp4LocationError(`unknown location policy "${String(policy)}"`);
  }
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  /** @type {Carrier[]} */
  let carriers;
  try {
    carriers = guard(() => findCarriers(buf));
  } catch (error) {
    if (policy === "keep") return { bytes, original: null, position: null };
    throw error;
  }
  const first = carriers.find((carrier) => carrier.gps !== null);
  const original = first?.gps ?? null;
  const position = publishedPosition(original, policy);
  if (policy === "keep" || carriers.length === 0)
    return { bytes, original, position };

  /** @type {Patch[]} */
  const patches = [];
  for (const carrier of carriers) {
    patches.push(
      ...guard(() => (policy === "strip" ? carrier.strip() : carrier.coarse())),
    );
  }
  if (
    patches.every((patch) =>
      buf
        .subarray(patch.offset, patch.offset + patch.data.length)
        .equals(patch.data),
    )
  ) {
    return { bytes, original, position };
  }
  const out = Buffer.from(buf);
  for (const patch of patches) patch.data.copy(out, patch.offset);
  return { bytes: out, original, position };
}

/**
 * @param {Buffer} buf
 * @returns {Carrier[]}
 */
function findCarriers(buf) {
  const top = readBoxes(buf, 0, buf.length);
  if (!top.some((box) => box.type === "moov")) {
    throw new Mp4LocationError("not a readable MP4 file: it has no moov box");
  }
  const fragmented = top.some((box) => box.type === "moof");
  /** @type {Carrier[]} */
  const carriers = [];
  /** @type {(boxes: Box[]) => void} */
  const walk = (boxes) => {
    for (const box of boxes) {
      if (box.type === XYZ) carriers.push(xyzCarrier(buf, box));
      else if (box.type === "loci") carriers.push(lociCarrier(buf, box));
      else if (box.type === "uuid") carriers.push(...xmpCarriers(buf, box));
      else if (box.type === "meta") carriers.push(...metaCarriers(buf, box));
      else if (box.type === "trak")
        carriers.push(...timedCarriers(buf, box, fragmented));
      if (CONTAINERS.has(box.type))
        walk(readBoxes(buf, box.start + box.header, box.end));
    }
  };
  walk(top);
  return carriers;
}

/**
 * @param {Buffer} buf
 * @param {number} start
 * @param {number} end
 * @returns {Box[]}
 */
function readBoxes(buf, start, end) {
  /** @type {Box[]} */
  const boxes = [];
  if (start > end)
    throw new Mp4LocationError(
      `truncated file: a box ends before byte ${start}`,
    );
  let pos = start;
  while (pos < end) {
    if (end - pos < 8)
      throw new Mp4LocationError(
        `truncated file: incomplete box header at byte ${pos}`,
      );
    let size = buf.readUInt32BE(pos);
    const type = buf.toString("latin1", pos + 4, pos + 8);
    let header = 8;
    if (size === 1) {
      if (end - pos < 16)
        throw new Mp4LocationError(
          `truncated file: incomplete box header at byte ${pos}`,
        );
      size = Number(buf.readBigUInt64BE(pos + 8));
      header = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < header)
      throw new Mp4LocationError(
        `box "${type}" at byte ${pos} has an invalid size ${size}`,
      );
    if (pos + size > end) {
      throw new Mp4LocationError(
        `truncated file: box "${type}" at byte ${pos} needs ${size} bytes, only ${end - pos} remain`,
      );
    }
    boxes.push({ type, start: pos, header, end: pos + size });
    pos += size;
  }
  return boxes;
}

/**
 * @param {Box} box
 * @returns {number} Offset of the payload.
 */
function payload(box) {
  return box.start + box.header;
}

/**
 * Turns a box into free space, same size: new type, zeroed payload.
 *
 * @param {Box} box
 * @returns {Patch[]}
 */
function freeBox(box) {
  return [
    { offset: box.start + 4, data: Buffer.from("free", "latin1") },
    { offset: payload(box), data: Buffer.alloc(box.end - payload(box)) },
  ];
}

/**
 * @param {Buffer} buf
 * @param {number} from
 * @param {number} to
 * @returns {number}
 */
function indexOfNul(buf, from, to) {
  const at = buf.indexOf(0, from);
  return at === -1 || at >= to ? to : at;
}

/**
 * @param {string} text
 * @returns {{ lat: number, lon: number, latText: string, lonText: string, altitude: boolean, tail: string } | null}
 */
function parseIso(text) {
  const match = ISO6709.exec(text);
  if (match === null) return null;
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return null;
  return {
    lat,
    lon,
    latText: match[1],
    lonText: match[2],
    altitude: match[3] !== undefined,
    tail: `${match[4] ?? ""}${match[5]}`,
  };
}

/**
 * Formats a degree value as ISO 6709, with the integer part padded to `width`.
 *
 * @param {number} value
 * @param {number} width
 * @returns {string}
 */
function isoDegrees(value, width) {
  const text = Math.abs(value).toFixed(COARSE_DECIMALS);
  const integer = text.indexOf(".");
  return `${value < 0 ? "-" : "+"}${text.padStart(text.length + width - integer, "0")}`;
}

/**
 * Patches for a coarse ISO 6709 string at `[from, to)`. The text keeps its length: the rounded
 * longitude gets trailing zero decimals, which do not change its value.
 *
 * @param {Buffer} buf
 * @param {number} from
 * @param {number} to
 * @param {string} what For messages.
 * @returns {Patch[]}
 */
function coarseIso(buf, from, to, what) {
  const textEnd = indexOfNul(buf, from, to);
  const text = buf.toString("latin1", from, textEnd);
  const parsed = parseIso(text);
  if (parsed === null)
    throw new Mp4LocationError(`${what}: cannot read the position "${text}"`);
  const roundedLat = roundCoordinate(parsed.lat);
  const roundedLon = roundCoordinate(parsed.lon);
  const unchanged = roundedLat === parsed.lat && roundedLon === parsed.lon;
  if (unchanged && !parsed.altitude) return [];
  // A value that does not change keeps its own text, which may be shorter than the formatted one.
  const lat = unchanged ? parsed.latText : isoDegrees(roundedLat, 2);
  const lon = unchanged ? parsed.lonText : isoDegrees(roundedLon, 3);
  const room = textEnd - from - (lat.length + lon.length + parsed.tail.length);
  if (room < 0)
    throw new Mp4LocationError(
      `${what}: the rounded position does not fit in the ${textEnd - from} bytes of "${text}"`,
    );
  // Zero decimals keep the value. Without a decimal point the rest of the region stays empty (NUL).
  const zeros = lon.includes(".") ? "0".repeat(room) : "";
  const text2 = `${lat}${lon}${zeros}${parsed.tail}`;
  return [
    {
      offset: from,
      data: Buffer.concat([
        Buffer.from(text2, "latin1"),
        Buffer.alloc(textEnd - from - text2.length),
      ]),
    },
  ];
}

/**
 * @param {Buffer} buf
 * @param {number} from
 * @param {number} to
 * @returns {Position | null}
 */
function readIso(buf, from, to) {
  const parsed = parseIso(
    buf.toString("latin1", from, indexOfNul(buf, from, to)),
  );
  return parsed === null
    ? null
    : { latitude: parsed.lat, longitude: parsed.lon };
}

/**
 * `udta/©xyz`: a length, a language, then an ISO 6709 string. Also the `data` form in `ilst`.
 *
 * @param {Buffer} buf
 * @param {Box} box
 * @returns {Carrier}
 */
function xyzCarrier(buf, box) {
  const body = payload(box);
  const size = box.end - body;
  /** @type {{ from: number, to: number } | null} */
  let region = null;
  if (
    size >= 12 &&
    buf.readUInt32BE(body) === size &&
    buf.toString("latin1", body + 4, body + 8) === "data"
  ) {
    region = { from: body + 16, to: box.end };
  } else if (size >= 4) {
    const length = buf.readUInt16BE(body);
    if (4 + length <= size) region = { from: body + 4, to: body + 4 + length };
  }
  return {
    kind: "udta ©xyz",
    gps: region === null ? null : readIso(buf, region.from, region.to),
    strip: () => freeBox(box),
    coarse: () => {
      if (region === null)
        throw new Mp4LocationError("©xyz box: its length does not fit the box");
      return coarseIso(buf, region.from, region.to, "©xyz box");
    },
  };
}

/**
 * Reads a zero-terminated string of a 3GPP box. UTF-16 strings start with a byte order mark.
 *
 * @param {Buffer} buf
 * @param {number} pos
 * @param {number} end
 * @returns {{ blank: Patch | null, next: number }}
 */
function lociString(buf, pos, end) {
  if (pos + 2 <= end && buf[pos] === 0xfe && buf[pos + 1] === 0xff) {
    for (let at = pos + 2; at + 1 < end; at += 2) {
      if (buf[at] === 0 && buf[at + 1] === 0) {
        const data = Buffer.alloc(at - pos - 2);
        for (let i = 1; i < data.length; i += 2) data[i] = 0x20;
        return { blank: { offset: pos + 2, data }, next: at + 2 };
      }
    }
  } else {
    const at = buf.indexOf(0, pos);
    if (at !== -1 && at < end)
      return {
        blank: { offset: pos, data: Buffer.alloc(at - pos, 0x20) },
        next: at + 1,
      };
  }
  throw new Mp4LocationError("loci box: a string has no end");
}

/**
 * 3GPP `loci` in `udta`: place name, then 16.16 fixed longitude, latitude and altitude.
 *
 * @param {Buffer} buf
 * @param {Box} box
 * @returns {Carrier}
 */
function lociCarrier(buf, box) {
  /** @type {Patch[] | null} */
  let blanks = null;
  /** @type {number | null} */
  let fields = null;
  /** @type {Position | null} */
  let gps = null;
  /** @type {string | null} */
  let problem = null;
  try {
    const name = lociString(buf, payload(box) + 6, box.end);
    fields = name.next + 1;
    if (fields + 12 > box.end)
      throw new Mp4LocationError("loci box: truncated");
    const body = lociString(buf, fields + 12, box.end);
    const notes = lociString(buf, body.next, box.end);
    blanks = [name.blank, body.blank, notes.blank].filter(
      (patch) => patch !== null,
    );
    gps = {
      latitude: buf.readInt32BE(fields + 4) / 65536,
      longitude: buf.readInt32BE(fields) / 65536,
    };
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
  return {
    kind: "3GPP loci",
    gps,
    strip: () => freeBox(box),
    coarse: () => {
      if (blanks === null || fields === null || gps === null) {
        throw new Mp4LocationError(problem ?? "loci box: cannot be read");
      }
      const numbers = Buffer.alloc(12);
      numbers.writeInt32BE(
        Math.round(roundCoordinate(gps.longitude) * 65536),
        0,
      );
      numbers.writeInt32BE(
        Math.round(roundCoordinate(gps.latitude) * 65536),
        4,
      );
      return [...blanks, { offset: fields, data: numbers }];
    },
  };
}

/**
 * `meta` with `keys` and `ilst`: the `com.apple.quicktime.location.*` values, and `©xyz` items.
 *
 * @param {Buffer} buf
 * @param {Box} box
 * @returns {Carrier[]}
 */
function metaCarriers(buf, box) {
  const body = payload(box);
  const children = readBoxes(
    buf,
    readU32(buf, body, box.end, "the meta box") === 0 ? body + 4 : body,
    box.end,
  );
  const keysBox = children.find((child) => child.type === "keys");
  const ilst = children.find((child) => child.type === "ilst");
  if (ilst === undefined) return [];
  /** @type {string[]} */
  const names = [];
  if (keysBox !== undefined) {
    const count = readU32(
      buf,
      payload(keysBox) + 4,
      keysBox.end,
      "the keys box",
    );
    let pos = payload(keysBox) + 8;
    for (let i = 0; i < count; i++) {
      if (pos + 8 > keysBox.end)
        throw new Mp4LocationError(
          "truncated file: the keys box ends inside an entry",
        );
      const size = readU32(buf, pos, keysBox.end, "the keys box");
      if (size < 8 || pos + size > keysBox.end)
        throw new Mp4LocationError(
          "truncated file: the keys box ends inside an entry",
        );
      names.push(buf.toString("utf8", pos + 8, pos + size));
      pos += size;
    }
  }
  /** @type {Carrier[]} */
  const carriers = [];
  for (const item of readBoxes(buf, payload(ilst), ilst.end)) {
    if (item.type === XYZ) {
      carriers.push(xyzCarrier(buf, item));
      continue;
    }
    const name =
      names[readU32(buf, item.start + 4, item.end, "a meta item") - 1];
    if (name === undefined || !name.startsWith(LOCATION_KEY_PREFIX)) continue;
    const data = readBoxes(buf, payload(item), item.end).find(
      (child) => child.type === "data",
    );
    const isPosition = name === ISO_KEY;
    const from = data === undefined ? 0 : payload(data) + 8;
    const utf8 =
      data !== undefined &&
      data.end >= from &&
      readU32(buf, payload(data), data.end, "a meta data box") === 1;
    carriers.push({
      kind: name,
      gps:
        isPosition && data !== undefined && utf8
          ? readIso(buf, from, data.end)
          : null,
      strip: () => freeBox(item),
      coarse: () => {
        if (!isPosition) return freeBox(item); // a place name or note names the place
        if (data === undefined || !utf8)
          throw new Mp4LocationError(`${name}: the value is not UTF-8 text`);
        return coarseIso(buf, from, data.end, name);
      },
    });
  }
  return carriers;
}

/**
 * Parses an XMP GPS coordinate such as `27,35.496N`.
 *
 * @param {string} text
 * @returns {number | null}
 */
function parseXmpCoordinate(text) {
  const match = /^(\d+),(\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?))?([NSEW])$/.exec(
    text.trim(),
  );
  if (match === null) return null;
  const value =
    Number(match[1]) + Number(match[2]) / 60 + Number(match[3] ?? 0) / 3600;
  return match[4] === "S" || match[4] === "W" ? -value : value;
}

/**
 * @param {number} value Degrees, already rounded.
 * @param {boolean} latitude
 * @param {number} length Length of the original text.
 * @returns {string | null} Null when the text does not fit.
 */
function formatXmpCoordinate(value, latitude, length) {
  const abs = Math.abs(value);
  const degrees = Math.floor(abs + 1e-9);
  const minutes = ((abs - degrees) * 60).toFixed(COARSE_DECIMALS - 1);
  const ref = latitude ? (value < 0 ? "S" : "N") : value < 0 ? "W" : "E";
  const base = `${degrees},${minutes}`;
  if (base.length + 1 > length) return null;
  return `${base}${"0".repeat(length - base.length - 1)}${ref}`;
}

/**
 * XMP packet in a `uuid` box: the `exif:GPS*` attributes and elements.
 *
 * @param {Buffer} buf
 * @param {Box} box
 * @returns {Carrier[]}
 */
function xmpCarriers(buf, box) {
  const body = payload(box);
  if (box.end - body < 16 || buf.toString("hex", body, body + 16) !== XMP_UUID)
    return [];
  const from = body + 16;
  const text = buf.toString("latin1", from, box.end);
  /** @type {{ name: string, start: number, end: number, valueStart: number, valueEnd: number, value: string }[]} */
  const fields = [];
  for (const match of text.matchAll(
    /(\s)exif:GPS(\w+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
  )) {
    const value = match[3] ?? match[4] ?? "";
    const end = match.index + match[0].length;
    fields.push({
      name: match[2],
      start: match.index,
      end,
      valueStart: end - 1 - value.length,
      valueEnd: end - 1,
      value,
    });
  }
  for (const match of text.matchAll(
    /<exif:GPS(\w+)(?:\s[^>]*)?>([\s\S]*?)<\/exif:GPS\1\s*>/g,
  )) {
    const valueStart = match.index + match[0].indexOf(">") + 1;
    fields.push({
      name: match[1],
      start: match.index,
      end: match.index + match[0].length,
      valueStart,
      valueEnd: valueStart + match[2].length,
      value: match[2],
    });
  }
  const relevant = fields.filter(
    (field) => field.name !== "VersionID" && field.name !== "MapDatum",
  );
  if (relevant.length === 0) return [];
  const lat = fields.find((field) => field.name === "Latitude");
  const lon = fields.find((field) => field.name === "Longitude");
  const latitude = lat === undefined ? null : parseXmpCoordinate(lat.value);
  const longitude = lon === undefined ? null : parseXmpCoordinate(lon.value);
  /** @param {{ start: number, end: number }} field */
  const blank = (field) => ({
    offset: from + field.start,
    data: Buffer.alloc(field.end - field.start, 0x20),
  });
  return [
    {
      kind: "XMP",
      gps:
        latitude !== null && longitude !== null
          ? { latitude, longitude }
          : null,
      strip: () => relevant.map(blank),
      coarse: () => {
        if (
          lat === undefined ||
          lon === undefined ||
          latitude === null ||
          longitude === null
        ) {
          throw new Mp4LocationError(
            "XMP: the GPS latitude or longitude is missing or cannot be read",
          );
        }
        const rewrite = /** @type {const} */ ([
          [
            lat,
            formatXmpCoordinate(
              roundCoordinate(latitude),
              true,
              lat.value.length,
            ),
          ],
          [
            lon,
            formatXmpCoordinate(
              roundCoordinate(longitude),
              false,
              lon.value.length,
            ),
          ],
        ]);
        /** @type {Patch[]} */
        const patches = [];
        for (const [field, value] of rewrite) {
          if (typeof value !== "string")
            throw new Mp4LocationError(
              "XMP: the rounded position does not fit its text",
            );
          patches.push({
            offset: from + field.valueStart,
            data: Buffer.from(value, "latin1"),
          });
        }
        for (const field of relevant)
          if (field !== lat && field !== lon) patches.push(blank(field));
        return patches;
      },
    },
  ];
}

/**
 * Descends a path of box types.
 *
 * @param {Buffer} buf
 * @param {Box} box
 * @param {string[]} path
 * @returns {Box | null}
 */
function findPath(buf, box, path) {
  /** @type {Box} */
  let current = box;
  for (const type of path) {
    const next = readBoxes(buf, payload(current), current.end).find(
      (child) => child.type === type,
    );
    if (next === undefined) return null;
    current = next;
  }
  return current;
}

/**
 * Byte ranges of every sample of a track, from `stsz`, `stsc` and `stco` or `co64`.
 *
 * @param {Buffer} buf
 * @param {Box} stbl
 * @returns {{ offset: number, length: number }[]}
 */
function sampleRanges(buf, stbl) {
  const boxes = readBoxes(buf, payload(stbl), stbl.end);
  const stsz = boxes.find((box) => box.type === "stsz");
  const stsc = boxes.find((box) => box.type === "stsc");
  const stco = boxes.find((box) => box.type === "stco" || box.type === "co64");
  if (stsz === undefined || stsc === undefined || stco === undefined) {
    throw new Mp4LocationError(
      "timed metadata track: the sample tables are incomplete",
    );
  }
  const fixed = readU32(buf, payload(stsz) + 4, stsz.end, "the stsz box");
  const count = readU32(buf, payload(stsz) + 8, stsz.end, "the stsz box");
  /** @param {number} index */
  const sizes = (index) =>
    fixed !== 0
      ? fixed
      : readU32(buf, payload(stsz) + 12 + index * 4, stsz.end, "the stsz box");
  const entries = readU32(buf, payload(stsc) + 4, stsc.end, "the stsc box");
  const chunks = readU32(
    buf,
    payload(stco) + 4,
    stco.end,
    `the ${stco.type} box`,
  );
  const wide = stco.type === "co64";
  if (
    (fixed === 0 && payload(stsz) + 12 + count * 4 > stsz.end) ||
    payload(stsc) + 8 + entries * 12 > stsc.end ||
    payload(stco) + 8 + chunks * (wide ? 8 : 4) > stco.end
  ) {
    throw new Mp4LocationError(
      "timed metadata track: a sample table is truncated",
    );
  }
  /** @type {{ offset: number, length: number }[]} */
  const ranges = [];
  let sample = 0;
  for (let chunk = 1; chunk <= chunks; chunk++) {
    let perChunk = 0;
    for (let i = 0; i < entries; i++) {
      const at = payload(stsc) + 8 + i * 12;
      if (readU32(buf, at, stsc.end, "the stsc box") <= chunk)
        perChunk = readU32(buf, at + 4, stsc.end, "the stsc box");
    }
    const at = payload(stco) + 8 + (chunk - 1) * (wide ? 8 : 4);
    let offset = wide
      ? Number(buf.readBigUInt64BE(at))
      : readU32(buf, at, stco.end, "the stco box");
    for (let i = 0; i < perChunk && sample < count; i++, sample++) {
      const length = sizes(sample);
      if (offset + length > buf.length) {
        throw new Mp4LocationError(
          "truncated file: a timed metadata sample lies outside the file",
        );
      }
      ranges.push({ offset, length });
      offset += length;
    }
  }
  if (sample !== count)
    throw new Mp4LocationError(
      "timed metadata track: the sample tables disagree",
    );
  return ranges;
}

/**
 * The key names of a `mebx` sample entry: `keys` holds one box per local key, each with a `keyd` box.
 *
 * @param {Buffer} buf
 * @param {Box} entry
 * @returns {string[]}
 */
function mebxKeyNames(buf, entry) {
  /** @type {string[]} */
  const names = [];
  const keys = readBoxes(buf, payload(entry) + 8, entry.end).filter(
    (box) => box.type === "keys",
  );
  for (const group of keys) {
    for (const local of readBoxes(buf, payload(group), group.end)) {
      for (const keyd of readBoxes(buf, payload(local), local.end)) {
        if (keyd.type !== "keyd") continue;
        if (keyd.end - payload(keyd) < 4)
          throw new Mp4LocationError(
            "truncated file: a mebx key is incomplete",
          );
        names.push(buf.toString("utf8", payload(keyd) + 4, keyd.end));
      }
    }
  }
  return names;
}

/**
 * A `mebx` or `gpmd` track that carries positions. Its samples live in `mdat`: `strip` zeroes them
 * and frees the track. Their text cannot be rewritten, so `coarse` fails. A `mebx` track that also
 * carries other keys cannot be erased without losing them, so `strip` fails for it too.
 *
 * @param {Buffer} buf
 * @param {Box} trak
 * @param {boolean} fragmented
 * @returns {Carrier[]}
 */
function timedCarriers(buf, trak, fragmented) {
  const stbl = findPath(buf, trak, ["mdia", "minf", "stbl"]);
  const stsd =
    stbl === null
      ? undefined
      : readBoxes(buf, payload(stbl), stbl.end).find(
          (box) => box.type === "stsd",
        );
  if (stbl === null || stsd === undefined) return [];
  const entry = readBoxes(buf, payload(stsd) + 8, stsd.end).find((box) =>
    TIMED_ENTRIES.has(box.type),
  );
  if (entry === undefined) return [];
  const kind = `${entry.type} track`;
  if (entry.type === "mebx") {
    if (!buf.subarray(entry.start, entry.end).includes(LOCATION_KEY_PREFIX))
      return [];
  } else if (!fragmented) {
    const found = sampleRanges(buf, stbl).some((range) =>
      /GPS[59]/.test(
        buf.toString("latin1", range.offset, range.offset + range.length),
      ),
    );
    if (!found) return [];
  }
  return [
    {
      kind,
      gps: null,
      strip: () => {
        if (fragmented)
          throw new Mp4LocationError(
            `${kind}: the file is fragmented, its samples cannot be erased`,
          );
        if (entry.type === "mebx") {
          const names = mebxKeyNames(buf, entry);
          const other = names.filter(
            (name) => !name.startsWith(LOCATION_KEY_PREFIX),
          );
          if (other.length > 0 || names.length === 0) {
            throw new Mp4LocationError(
              `${kind} also carries other data (${other.join(", ") || "keys that cannot be read"}) and cannot be rewritten without losing it`,
            );
          }
        }
        return [
          ...sampleRanges(buf, stbl).map((range) => ({
            offset: range.offset,
            data: Buffer.alloc(range.length),
          })),
          ...freeBox(trak),
        ];
      },
      coarse: () => {
        throw new Mp4LocationError(
          `${kind} carries positions in samples and cannot be rewritten to a coarse position`,
        );
      },
    },
  ];
}
