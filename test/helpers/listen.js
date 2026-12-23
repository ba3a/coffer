/**
 * Starts the in-process server of a test that also runs a blocking call, such
 * as `execFileSync` of git. A server closes a connection that is idle for 5 s.
 * After a longer blocking call, `fetch` sends the next request on that
 * connection and fails with ECONNRESET. So the server keeps it open. The test
 * must call `closeAllConnections` before `close`.
 *
 * @param {import('node:http').Server} server
 * @returns {Promise<string>} The origin of the server.
 */
export async function listen(server) {
  server.keepAliveTimeout = 0;
  await new Promise((done) => server.listen(0, '127.0.0.1', () => done(undefined)));
  return `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
}
