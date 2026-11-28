// @ts-check
// Runs simplifyLine in a worker thread, so that a test can give it a small stack.

import { parentPort, workerData } from 'node:worker_threads';

import { simplifyLine } from '../../src/geo/gpx.js';

/**
 * @typedef {{ latitude: number, longitude: number }} Point
 * @typedef {{ lines: Point[][], tolerance: number, depth: number }} Request
 * @typedef {object} Reply
 * @property {boolean} overflows Whether a plain recursion of `depth` calls overflows this stack.
 * @property {(number | undefined)[][]} kept Per line, the input index of every kept point.
 */

/**
 * The smallest recursion there is: any recursive simplifier needs at least this much stack.
 *
 * @param {number} depth
 * @returns {number}
 */
const descend = (depth) => (depth === 0 ? 0 : 1 + descend(depth - 1));

const { lines, tolerance, depth } = /** @type {Request} */ (workerData);

let overflows = false;
try {
  descend(depth);
} catch (error) {
  if (!(error instanceof RangeError)) throw error;
  overflows = true;
}

const kept = lines.map((points) => {
  const indexes = new Map(points.map((point, index) => [point, index]));
  return simplifyLine(points, tolerance).map((point) => indexes.get(point));
});

parentPort?.postMessage({ overflows, kept });
