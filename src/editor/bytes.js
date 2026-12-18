/** The bytes of a document as the editor reads them. */

import { createHash } from 'node:crypto';

export const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

/**
 * @param {Buffer} bytes
 * @returns {string} Hex SHA-256.
 */
export function versionOf(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Splits file bytes into text without BOM, with LF line ends.
 *
 * @param {Buffer} bytes
 * @returns {{ bom: boolean, crlf: boolean, text: string }}
 */
export function decode(bytes) {
  const bom = bytes.subarray(0, 3).equals(BOM);
  const raw = bytes.subarray(bom ? 3 : 0).toString('utf8');
  const crlfCount = (raw.match(/\r\n/g) ?? []).length;
  const lfCount = (raw.match(/\n/g) ?? []).length - crlfCount;
  return { bom, crlf: crlfCount > lfCount, text: raw.replace(/\r\n/g, '\n') };
}
