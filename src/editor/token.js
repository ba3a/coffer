import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Makes the token of one `coffer dev --edit` run: 32 random bytes as 43
 * base64url characters.
 *
 * @returns {string}
 */
export function generateToken() {
  return randomBytes(32).toString('base64url');
}

/**
 * Compares two tokens in constant time. A value that is not a string never matches.
 *
 * @param {unknown} given
 * @param {string} expected
 * @returns {boolean}
 */
export function tokensEqual(given, expected) {
  if (typeof given !== 'string') return false;
  // Hashing gives both sides the same length, so the comparison does not leak the length.
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * Whether a listen address only accepts connections from this machine.
 * No address means the default, `localhost`.
 *
 * @param {string | undefined} host
 * @returns {boolean}
 */
export function isLoopbackHost(host) {
  if (host === undefined) return true;
  const name = host.replace(/^\[|\]$/g, '').toLowerCase();
  return name === 'localhost' || name.endsWith('.localhost') || name === '::1' || /^127(\.\d{1,3}){3}$/.test(name);
}
