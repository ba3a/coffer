import { COARSE_DECIMALS, roundCoordinate } from "../images/metadata.js";

/** @typedef {import('../images/metadata.js').Position} Position */

/** Fails with a reason when a position text cannot be read or rounded. */
export class IsoError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "IsoError";
  }
}

const ISO6709 =
  /^([+-]\d{2}(?:\.\d+)?)([+-]\d{3}(?:\.\d+)?)([+-]\d+(?:\.\d+)?)?(CRS[A-Za-z0-9_]+)?(\/?)$/;

/**
 * @param {string} text
 * @returns {{ lat: number, lon: number, latText: string, lonText: string, altitude: boolean, tail: string } | null}
 */
export function parseIso(text) {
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
 * @param {string} text
 * @returns {Position | null}
 */
export function readIsoText(text) {
  const parsed = parseIso(text);
  return parsed === null
    ? null
    : { latitude: parsed.lat, longitude: parsed.lon };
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
 * The coarse form of an ISO 6709 text. It is never longer than `length`: the rounded longitude
 * gets trailing zero decimals, which do not change its value. The caller pads the rest.
 *
 * @param {string} text
 * @param {number} length Bytes available for the text.
 * @returns {string | null} Null when the text needs no change.
 * @throws {IsoError}
 */
export function coarseIsoText(text, length) {
  const parsed = parseIso(text);
  if (parsed === null) throw new IsoError(`cannot read the position "${text}"`);
  const roundedLat = roundCoordinate(parsed.lat);
  const roundedLon = roundCoordinate(parsed.lon);
  const unchanged = roundedLat === parsed.lat && roundedLon === parsed.lon;
  if (unchanged && !parsed.altitude) return null;
  // A value that does not change keeps its own text, which may be shorter than the formatted one.
  const lat = unchanged ? parsed.latText : isoDegrees(roundedLat, 2);
  const lon = unchanged ? parsed.lonText : isoDegrees(roundedLon, 3);
  const room = length - (lat.length + lon.length + parsed.tail.length);
  if (room < 0)
    throw new IsoError(
      `the rounded position does not fit in the ${length} bytes of "${text}"`,
    );
  // Zero decimals keep the value. Without a decimal point the rest of the region stays empty (NUL).
  const zeros = lon.includes(".") ? "0".repeat(room) : "";
  return `${lat}${lon}${zeros}${parsed.tail}`;
}
