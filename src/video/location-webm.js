import { crc32 } from "node:zlib";

import {
  COARSE_DECIMALS,
  publishedPosition,
  roundCoordinate,
} from "../images/metadata.js";
import { coarseIsoText, IsoError, parseIso, readIsoText } from "./iso6709.js";
import {
  children,
  ID,
  readElement,
  stringOf,
  topLevel,
  TRACK_TYPE_METADATA,
  uintOf,
  voidElement,
  WebmError,
} from "./webm.js";

/** @typedef {import('../images/metadata.js').Position} Position */
/** @typedef {import('../images/metadata.js').PublishedPosition} PublishedPosition */
/** @typedef {import('./webm.js').Element} Element */

/**
 * A change of bytes. `parents` are the master elements that hold the changed bytes, outermost
 * first: their CRC-32 elements must be fixed.
 *
 * @typedef {object} Patch
 * @property {number} offset
 * @property {Buffer} data
 * @property {Element[]} parents
 */

/**
 * One place in the file that holds a position.
 *
 * @typedef {object} Carrier
 * @property {string} kind
 * @property {Position | null} gps The position, or null when it cannot be read.
 * @property {{ name: 'latitude' | 'longitude', value: number } | null} [axis] One coordinate of a
 *   position that is split over a LATITUDE and a LONGITUDE tag.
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
export class WebmLocationError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "WebmLocationError";
  }
}

/** Parts of a tag name (upper case, letters and digits only) that mark location data. */
const NAME_PARTS = [
  "LOCATION",
  "GPS",
  "ISO6709",
  "LATITUDE",
  "LONGITUDE",
  "COORDINATE",
  "ALTITUDE",
  "ELEVATION",
];
const ALTITUDE_PARTS = ["ALTITUDE", "ELEVATION"];
const XMP_POSITION =
  /GPS(?:Latitude|Longitude|Altitude|Position|Coordinates)|geo:(?:lat|long)|ISO6709/i;
const NUMBER = String.raw`-?\d+(?:\.\d+)?`;
const LONE = new RegExp(`^(${NUMBER})$`);
const PAIR = new RegExp(
  `^(${NUMBER})([,; ]\\s*)(${NUMBER})(?:\\s*[,; ]\\s*(${NUMBER}))?$`,
);

/**
 * @param {string} name
 * @returns {string}
 */
function normalize(name) {
  return name.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * @param {string} name
 * @param {readonly string[]} parts
 * @returns {boolean}
 */
function nameHas(name, parts) {
  const key = normalize(name);
  return parts.some((part) => key.includes(part));
}

/**
 * Applies a location policy to a WebM file, in place: the size stays and no cluster changes.
 * Removed elements become Void elements of the same size, and CRC-32 elements that cover changed
 * data are recomputed.
 *
 * @param {Uint8Array} bytes
 * @param {'strip' | 'coarse' | 'keep'} policy
 * @returns {LocationResult}
 * @throws {WebmLocationError} When the file cannot be parsed or a position cannot be changed, for `strip` and `coarse`.
 */
export function applyPolicy(bytes, policy) {
  if (policy !== "strip" && policy !== "coarse" && policy !== "keep") {
    throw new WebmLocationError(`unknown location policy "${String(policy)}"`);
  }
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  /** @type {Carrier[]} */
  let carriers;
  try {
    carriers = findCarriers(buf);
  } catch (error) {
    if (policy === "keep") return { bytes, original: null, position: null };
    if (error instanceof WebmError) throw new WebmLocationError(error.message);
    throw error;
  }
  const original = originalPosition(carriers);
  const position = publishedPosition(original, policy);
  if (policy === "keep" || carriers.length === 0) {
    return { bytes, original, position };
  }

  /** @type {Patch[]} */
  const patches = [];
  for (const carrier of carriers) {
    patches.push(...(policy === "strip" ? carrier.strip() : carrier.coarse()));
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
  fixChecksums(out, patches);
  return { bytes: out, original, position };
}

/**
 * Recomputes the CRC-32 of each master element that holds changed bytes, innermost first. A CRC-32
 * element that cannot be recomputed becomes a Void element.
 *
 * @param {Buffer} out
 * @param {Patch[]} patches
 */
function fixChecksums(out, patches) {
  /** @type {Map<number, { element: Element, depth: number }>} */
  const masters = new Map();
  for (const patch of patches) {
    patch.parents.forEach((element, depth) => {
      masters.set(element.start, { element, depth });
    });
  }
  const ordered = [...masters.values()].sort((a, b) => b.depth - a.depth);
  for (const { element } of ordered) {
    if (element.dataEnd - element.dataStart < 2) continue;
    if (out[element.dataStart] !== ID.CRC32) continue;
    /** @type {Element} */
    let crc;
    try {
      crc = readElement(out, element.dataStart, element.dataEnd);
    } catch (error) {
      if (error instanceof WebmError) throw new WebmLocationError(error.message);
      throw error;
    }
    if (crc.end >= element.dataEnd) {
      throw new WebmLocationError(
        `the CRC-32 element at ${crc.start} has an unusable size and cannot be fixed`,
      );
    }
    if (crc.dataEnd - crc.dataStart === 4) {
      out.writeUInt32LE(crc32(out.subarray(crc.end, element.dataEnd)), crc.dataStart);
    } else {
      // Not a 4-byte checksum: any size field of it is void now, so a reader skips it.
      voidElement(crc.end - crc.start).copy(out, crc.start);
    }
  }
}

/**
 * @param {Buffer} buf
 * @returns {Carrier[]}
 * @throws {WebmError}
 */
function findCarriers(buf) {
  /** @type {Carrier[]} */
  const carriers = [];
  for (const segment of topLevel(buf)) {
    if (segment.id !== ID.Segment) continue;
    for (const part of children(buf, segment)) {
      if (part.id === ID.Tags) {
        for (const tag of children(buf, part)) {
          if (tag.id !== ID.Tag) continue;
          for (const simple of children(buf, tag)) {
            if (simple.id === ID.SimpleTag) {
              collectTag(buf, simple, [segment, part, tag], carriers);
            }
          }
        }
      } else if (part.id === ID.Tracks) {
        for (const entry of children(buf, part)) {
          if (entry.id === ID.TrackEntry) timedCarrier(buf, entry, carriers);
        }
      } else if (part.id === ID.Attachments) {
        for (const file of children(buf, part)) {
          if (file.id === ID.AttachedFile) xmpCarrier(buf, file, carriers);
        }
      }
    }
  }
  return carriers;
}

/**
 * @param {string} reason
 * @returns {() => never}
 */
function cannotRewrite(reason) {
  return () => {
    throw new WebmLocationError(reason);
  };
}

/**
 * A track of timed metadata may hold positions that change with time. coffer cannot tell which
 * bytes, so such a track cannot be rewritten.
 *
 * @param {Buffer} buf
 * @param {Element} entry
 * @param {Carrier[]} carriers
 */
function timedCarrier(buf, entry, carriers) {
  const parts = children(buf, entry);
  const type = uintOf(
    buf,
    parts.find((e) => e.id === ID.TrackType),
  );
  const codec = stringOf(
    buf,
    parts.find((e) => e.id === ID.CodecID),
  );
  if (type !== TRACK_TYPE_METADATA && !/METADATA/i.test(codec)) return;
  const reason = `a timed metadata track (${codec || "no codec id"}) can carry positions and cannot be rewritten`;
  carriers.push({
    kind: "timed metadata",
    gps: null,
    strip: cannotRewrite(reason),
    coarse: cannotRewrite(reason),
  });
}

/**
 * An XMP attachment that holds a position cannot be rewritten.
 *
 * @param {Buffer} buf
 * @param {Element} file
 * @param {Carrier[]} carriers
 */
function xmpCarrier(buf, file, carriers) {
  const parts = children(buf, file);
  const name = stringOf(
    buf,
    parts.find((e) => e.id === ID.FileName),
  );
  const mime = stringOf(
    buf,
    parts.find((e) => e.id === ID.FileMimeType),
  );
  const data = parts.find((e) => e.id === ID.FileData);
  if (data === undefined) return;
  const text = buf.toString("latin1", data.dataStart, data.dataEnd);
  const isXmp =
    /\.xmp$/i.test(name) ||
    /rdf\+xml|xmp/i.test(mime) ||
    text.includes("xmpmeta");
  if (!isXmp || !XMP_POSITION.test(text)) return;
  const reason = `the XMP attachment "${name}" holds a position and cannot be rewritten`;
  carriers.push({
    kind: "xmp attachment",
    gps: null,
    strip: cannotRewrite(reason),
    coarse: cannotRewrite(reason),
  });
}

/**
 * @typedef {object} TagString
 * @property {Element} element
 * @property {string} name
 * @property {Element[]} parents Master elements that hold the string, outermost first.
 */

/**
 * Finds the outermost location SimpleTags under `simple`, which may be nested.
 *
 * @param {Buffer} buf
 * @param {Element} simple
 * @param {Element[]} parents
 * @param {Carrier[]} carriers
 */
function collectTag(buf, simple, parents, carriers) {
  const parts = children(buf, simple);
  const name = stringOf(
    buf,
    parts.find((e) => e.id === ID.TagName),
  );
  if (!nameHas(name, NAME_PARTS)) {
    for (const nested of parts) {
      if (nested.id === ID.SimpleTag) {
        collectTag(buf, nested, [...parents, simple], carriers);
      }
    }
    return;
  }
  carriers.push(tagCarrier(buf, simple, name, parents));
}

/**
 * @param {Buffer} buf
 * @param {Element} simple
 * @param {string} name
 * @param {Element[]} parents
 * @returns {Carrier}
 */
function tagCarrier(buf, simple, name, parents) {
  /** @type {TagString[]} */
  const strings = [];
  let binary = false;
  /**
   * @param {Element} tag
   * @param {string} tagName
   * @param {Element[]} chain
   */
  const gather = (tag, tagName, chain) => {
    for (const part of children(buf, tag)) {
      if (part.id === ID.TagString)
        strings.push({ element: part, name: tagName, parents: chain });
      else if (part.id === ID.TagBinary) binary = true;
      else if (part.id === ID.SimpleTag) {
        const parts = children(buf, part);
        gather(
          part,
          stringOf(
            buf,
            parts.find((e) => e.id === ID.TagName),
          ),
          [...chain, part],
        );
      }
    }
  };
  gather(simple, name, [...parents, simple]);

  const size = simple.end - simple.start;
  const strip = () => [
    { offset: simple.start, data: voidElement(size), parents },
  ];
  const kind = `tag ${name}`;
  if (nameHas(name, ALTITUDE_PARTS)) {
    // An altitude has no coarse form: coarse removes it, as it does for ISO 6709 positions.
    return { kind, gps: null, strip, coarse: strip };
  }
  const coarse = () => {
    if (binary) {
      throw new WebmLocationError(
        `the binary value of tag "${name}" holds a position and cannot be rewritten`,
      );
    }
    /** @type {Patch[]} */
    const patches = [];
    for (const { element, name: tagName, parents: holders } of strings) {
      const length = element.dataEnd - element.dataStart;
      const text = buf.toString("utf8", element.dataStart, element.dataEnd);
      const textEnd = text.indexOf("\0");
      const value = textEnd === -1 ? text : text.slice(0, textEnd);
      if (value === "") continue;
      const used = Buffer.byteLength(value);
      if (textEnd === -1 && used !== length) {
        throw new WebmLocationError(
          `the value of tag "${tagName}" is not valid text`,
        );
      }
      const rounded = coarseValue(value, length, tagName);
      if (rounded === null) continue;
      patches.push({
        offset: element.dataStart,
        data: Buffer.concat([
          Buffer.from(rounded, "utf8"),
          Buffer.alloc(length - Buffer.byteLength(rounded)),
        ]),
        parents: holders,
      });
    }
    return patches;
  };
  /** @type {Carrier['axis']} */
  let axis = null;
  const only = strings.length === 1 ? strings[0] : undefined;
  if (only !== undefined) {
    const key = normalize(name);
    const value = stringOf(buf, only.element);
    const isLat = key.includes("LATITUDE");
    const isLon = key.includes("LONGITUDE");
    if (isLat !== isLon && LONE.test(value)) {
      axis = { name: isLat ? "latitude" : "longitude", value: Number(value) };
    }
  }
  return { kind, gps: readTagPosition(buf, strings), axis, strip, coarse };
}

/**
 * The position of the first carrier that holds one, or else of separate latitude and longitude
 * tags.
 *
 * @param {Carrier[]} carriers
 * @returns {Position | null}
 */
function originalPosition(carriers) {
  const first = carriers.find((carrier) => carrier.gps !== null);
  if (first?.gps) return first.gps;
  const latitude = carriers.find((c) => c.axis?.name === "latitude")?.axis;
  const longitude = carriers.find((c) => c.axis?.name === "longitude")?.axis;
  if (
    latitude &&
    longitude &&
    Math.abs(latitude.value) <= 90 &&
    Math.abs(longitude.value) <= 180
  ) {
    return { latitude: latitude.value, longitude: longitude.value };
  }
  return null;
}

/**
 * @param {Buffer} buf
 * @param {TagString[]} strings
 * @returns {Position | null}
 */
function readTagPosition(buf, strings) {
  const values = strings.map(({ element, name }) => ({
    name,
    value: stringOf(buf, element),
  }));
  for (const { value } of values) {
    const position = readText(value);
    if (position !== null) return position;
  }
  const latitude = values.find((v) => normalize(v.name).includes("LATITUDE"));
  const longitude = values.find((v) => normalize(v.name).includes("LONGITUDE"));
  if (latitude !== undefined && longitude !== undefined) {
    const lat = LONE.test(latitude.value) ? Number(latitude.value) : NaN;
    const lon = LONE.test(longitude.value) ? Number(longitude.value) : NaN;
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      return { latitude: lat, longitude: lon };
    }
  }
  return null;
}

/**
 * @param {string} text
 * @returns {Position | null}
 */
function readText(text) {
  const iso = readIsoText(text);
  if (iso !== null) return iso;
  const pair = PAIR.exec(text);
  if (pair === null) return null;
  const lat = Number(pair[1]);
  const lon = Number(pair[3]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180
    ? { latitude: lat, longitude: lon }
    : null;
}

/**
 * @param {string} text A number.
 * @returns {string} Rounded to the coarse grid, or the text itself when it is on the grid.
 */
function roundNumber(text) {
  const value = Number(text);
  return roundCoordinate(value) === value
    ? text
    : roundCoordinate(value).toFixed(COARSE_DECIMALS);
}

/**
 * The coarse text of a position value, never longer than `length` bytes.
 *
 * @param {string} text
 * @param {number} length Bytes available.
 * @param {string} name For messages.
 * @returns {string | null} Null when the value needs no change.
 * @throws {WebmLocationError}
 */
function coarseValue(text, length, name) {
  /** @type {string} */
  let rounded;
  if (parseIso(text) !== null) {
    try {
      const iso = coarseIsoText(text, length);
      if (iso === null) return null;
      rounded = iso;
    } catch (error) {
      if (error instanceof IsoError)
        throw new WebmLocationError(`tag "${name}": ${error.message}`);
      throw error;
    }
  } else {
    const pair = PAIR.exec(text);
    const lone = LONE.exec(text);
    if (pair !== null && readText(text) !== null) {
      rounded = `${roundNumber(pair[1] ?? "")}${pair[2]}${roundNumber(pair[3] ?? "")}`;
    } else if (lone !== null) {
      rounded = roundNumber(text);
    } else {
      throw new WebmLocationError(
        `tag "${name}": the value is not a position that can be rounded`,
      );
    }
    if (rounded === text) return null;
  }
  if (Buffer.byteLength(rounded) > length) {
    throw new WebmLocationError(
      `tag "${name}": the rounded position does not fit in the ${length} bytes of the value`,
    );
  }
  return rounded;
}
