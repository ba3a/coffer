import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { listen } from './helpers/listen.js';

test('a request after a long blocking call reaches the server', async () => {
  const server = createServer((request, response) => {
    request.resume().on('end', () => response.end('ok'));
  });
  const url = await listen(server);
  const post = async () => (await fetch(url, { method: 'POST', body: 'x' })).text();
  try {
    await post();
    await new Promise((done) => setTimeout(done, 20));
    // Longer than the default idle timeout of a server and its margin.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 6500);
    assert.equal(await post(), 'ok');
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});

test('a test with a server and a blocking call starts the server with listen()', () => {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const helper = join(root, 'helpers', 'listen.js');
  /**
   * The text of a file and of the test modules that it imports, but not of listen.js.
   *
   * @param {string} file
   * @param {Set<string>} [seen]
   * @returns {string}
   */
  const withImports = (file, seen = new Set()) => {
    if (seen.has(file) || file === helper || !existsSync(file) || !file.startsWith(root.endsWith(sep) ? root : root + sep)) return '';
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    const imported = [...text.matchAll(/\bfrom '(\.[^']*\.js)'/g)].map(([, path]) => withImports(resolve(dirname(file), path), seen));
    return [text, ...imported].join('\n');
  };
  const wrong = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.test.js') && file !== 'listen.test.js')
    .filter((file) => {
      // A helper can hold the server or the blocking call.
      const text = withImports(join(root, file));
      // Only an HTTP server has the idle timeout.
      return /'node:http'/.test(text) && /\b(execFileSync|execSync|spawnSync)\(/.test(text) && /\.listen\(/.test(text);
    });
  assert.deepEqual(wrong, []);
});
