import { tokensEqual } from './token.js';

/** Path below which every editor route lives. */
export const EDIT_PATH = '/__coffer/edit';

/** Name of the cookie that holds the token of this run. */
export const COOKIE_NAME = 'coffer_editor';

/** Header that every write must carry. */
export const WRITE_HEADER = 'x-coffer-editor';

/** Methods that never change anything. */
const SAFE_METHODS = new Set(['GET', 'HEAD']);

/**
 * Whether a path is an editor path.
 *
 * @param {string} pathname
 * @returns {boolean}
 */
export function isEditorPath(pathname) {
  return pathname === EDIT_PATH || pathname.startsWith(`${EDIT_PATH}/`);
}

/**
 * Reads one cookie from a `Cookie` header.
 *
 * @param {string | undefined} header
 * @param {string} name
 * @returns {string | undefined}
 */
export function readCookie(header, name) {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return undefined;
}

/**
 * Whether the request carries the cookie with the token.
 *
 * @param {import('node:http').IncomingMessage} request
 * @param {string} token
 * @returns {boolean}
 */
export function hasValidCookie(request, token) {
  return tokensEqual(readCookie(request.headers.cookie, COOKIE_NAME), token);
}

/**
 * Whether a write request passes the extra checks: the header
 * `X-Coffer-Editor: 1` and an `Origin` equal to the server's own origin (the
 * one the browser used to reach it, from the `Host` header).
 *
 * @param {import('node:http').IncomingMessage} request
 * @returns {boolean}
 */
export function isSameOriginWrite(request) {
  if (request.headers[WRITE_HEADER] !== '1') return false;
  const host = request.headers.host;
  const origin = request.headers.origin;
  if (typeof host !== 'string' || host === '' || typeof origin !== 'string') return false;
  return origin === `http://${host}`;
}

/**
 * Whether a method may change something.
 *
 * @param {string} method
 * @returns {boolean}
 */
export function isWriteMethod(method) {
  return !SAFE_METHODS.has(method);
}

/**
 * The `Set-Cookie` value that stores the token. It is `HttpOnly` and
 * `SameSite=Strict`, and only sent to the editor paths.
 *
 * @param {string} token
 * @returns {string}
 */
export function cookieHeader(token) {
  return `${COOKIE_NAME}=${token}; Path=${EDIT_PATH}; HttpOnly; SameSite=Strict`;
}
