/** Dates of front matter, and the "now" of a build, in the time zone of a site. */

const DATE_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?)?$/i;

/** @type {Map<string, Intl.DateTimeFormat>} */
const formatters = new Map();

/**
 * Offset of a time zone from UTC at an instant, in milliseconds.
 *
 * @param {number} instant Milliseconds since the epoch.
 * @param {string} timeZone
 * @returns {number}
 */
function zoneOffset(instant, timeZone) {
  let format = formatters.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, format);
  }
  /** @type {Record<string, number>} */
  const fields = {};
  for (const part of format.formatToParts(new Date(instant))) {
    fields[part.type] = Number(part.value);
  }
  const wall = Date.UTC(
    fields.year,
    fields.month - 1,
    fields.day,
    fields.hour,
    fields.minute,
    fields.second,
  );
  return wall - Math.floor(instant / 1000) * 1000;
}

/**
 * Turns a wall-clock time in a time zone into an instant. A time that the clock
 * skips is read with the offset before the change, so it is after the gap: a day
 * that starts with a gap starts where the gap ends.
 *
 * @param {number} wall The wall-clock time read as if it were UTC.
 * @param {string} timeZone
 * @returns {number}
 */
function wallToInstant(wall, timeZone) {
  const guess = wall - zoneOffset(wall, timeZone);
  const instant = wall - zoneOffset(guess, timeZone);
  return instant + zoneOffset(instant, timeZone) === wall ? instant : Math.max(guess, instant);
}

/**
 * Parses a front matter date: `YYYY-MM-DD`, or `YYYY-MM-DD` followed by `T` or
 * a space, `HH:MM[:SS[.fff]]` and an optional `Z` or `+HH:MM` offset. A date
 * without a time means 00:00, and a time without an offset is read in
 * `timezone`.
 *
 * @param {unknown} value
 * @param {string} [timezone] IANA time zone name; `UTC` by default.
 * @returns {{ date: Date, dateOnly: boolean } | { error: string }}
 */
export function parseDateValue(value, timezone = 'UTC') {
  const shape = 'must be a date (YYYY-MM-DD) or a date and time (YYYY-MM-DDTHH:MM)';
  if (typeof value !== 'string') return { error: shape };
  const match = DATE_RE.exec(value.trim());
  if (match === null) return { error: shape };
  const [, y, mo, d, h, mi, s, fraction, zone] = match;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = h === undefined ? 0 : Number(h);
  const minute = mi === undefined ? 0 : Number(mi);
  const second = s === undefined ? 0 : Number(s);
  const millis =
    fraction === undefined ? 0 : Math.floor(Number(`0.${fraction}`) * 1000);
  const wall = Date.UTC(year, month - 1, day, hour, minute, second, millis);
  const check = new Date(wall);
  if (
    month < 1 ||
    month > 12 ||
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return { error: `"${value.trim()}" is not a real date or time` };
  }
  const dateOnly = h === undefined;
  if (zone === undefined) {
    return { date: new Date(wallToInstant(wall, timezone)), dateOnly };
  }
  if (zone.toUpperCase() === 'Z') return { date: new Date(wall), dateOnly };
  const sign = zone.startsWith('-') ? -1 : 1;
  const digits = zone.slice(1).replace(':', '');
  const offsetHours = Number(digits.slice(0, 2));
  const offsetMinutes = digits.length > 2 ? Number(digits.slice(2)) : 0;
  if (offsetHours > 23 || offsetMinutes > 59) {
    return { error: `"${value.trim()}" has an invalid UTC offset` };
  }
  const offset = sign * (offsetHours * 60 + offsetMinutes) * 60000;
  return { date: new Date(wall - offset), dateOnly };
}

/**
 * Decides what "now" is for a build: the `--now` option wins, then the
 * `COFFER_NOW` environment variable, then the clock. The value is a date or a
 * date and time as in front matter; a value without an offset is read in
 * `timezone`.
 *
 * @param {object} [sources]
 * @param {string | undefined} [sources.flag] Value of `--now`.
 * @param {Record<string, string | undefined>} [sources.env] Environment variables.
 * @param {() => Date} [sources.clock] Source of the current time.
 * @param {string} [sources.timezone] IANA time zone name; `UTC` by default.
 * @returns {Date}
 * @throws {Error} When the value is not a date.
 */
export function resolveNow({
  flag,
  env = process.env,
  clock = () => new Date(),
  timezone = 'UTC',
} = {}) {
  /** @type {[string, string | undefined][]} */
  const candidates = [
    ['--now', flag],
    ['COFFER_NOW', env.COFFER_NOW],
  ];
  for (const [name, value] of candidates) {
    if (value === undefined || value.trim() === '') continue;
    const parsed = parseDateValue(value, timezone);
    if ('error' in parsed) throw new Error(`${name}: ${parsed.error}`);
    return parsed.date;
  }
  return clock();
}
