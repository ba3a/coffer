/**
 * The dev routes of `coffer dev`: `GET /__coffer/bookshelf/books` lists the
 * books, and `POST` adds one from a JSON object. coffer checks who may write.
 */

import { scanBooks } from './books.js';
import { prepareBooks, writeBooks } from './write.js';

/** The most bytes of one new book. */
const LIMIT = 64 * 1024;

/** @param {import('node:http').ServerResponse} response @param {number} status @param {unknown} body */
function send(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(`${JSON.stringify(body)}\n`);
}

/** @param {import('node:http').IncomingMessage} request @returns {Promise<string | undefined>} Undefined above the limit. */
async function bodyOf(request) {
  /** @type {Buffer[]} */
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    // The rest is read and dropped, so that the answer arrives.
    if (size <= LIMIT) chunks.push(chunk);
  }
  return size > LIMIT ? undefined : Buffer.concat(chunks).toString('utf8');
}

/** @param {any} router @param {any} ctx */
export function routes(router, ctx) {
  const { dir } = ctx.instances[0].options;
  const { timezone } = ctx.site;

  router.get('/books', (/** @type {any} */ _request, /** @type {any} */ response) => {
    // A book that is wrong is listed with its problems.
    send(response, 200, scanBooks(dir, timezone).map(({ slug, values, problems }) => ({ slug, ...values, problems })));
  });

  router.post('/books', async (/** @type {any} */ request, /** @type {any} */ response) => {
    const text = await bodyOf(request);
    if (text === undefined) return send(response, 413, { errors: ['the book is too large'] });
    let item;
    try {
      item = JSON.parse(text);
    } catch {
      return send(response, 400, { errors: ['the body is not JSON'] });
    }
    const { books, problems, conflict } = prepareBooks([item], { dir, contentDir: ctx.paths.contentDir, timezone });
    if (problems.length > 0) return send(response, conflict ? 409 : 400, { errors: problems });
    writeBooks(dir, books);
    return send(response, 201, { slug: books[0].slug });
  });
}
