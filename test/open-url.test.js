import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { win32 } from 'node:path';

import { openCommand, openUrl } from '../src/open-url.js';

const URL_WITH_TOKEN = 'http://localhost:4000/__coffer/edit/?token=abc-_123';

/**
 * A stand-in for `spawn` that records its calls and ends the way a test says.
 *
 * @param {(child: EventEmitter) => void} end
 */
function fakeSpawn(end) {
  /** @type {{ command: string, args: readonly string[], options: import('node:child_process').SpawnOptions }[]} */
  const calls = [];
  let unrefs = 0;
  /** @param {string} command @param {readonly string[]} args @param {import('node:child_process').SpawnOptions} options */
  const start = (command, args, options) => {
    calls.push({ command, args, options });
    const child = Object.assign(new EventEmitter(), { unref: () => { unrefs += 1; } });
    queueMicrotask(() => end(child));
    return child;
  };
  const spawn = /** @type {import('../src/open-url.js').Spawn} */ (/** @type {unknown} */ (start));
  return { spawn, calls, unrefs: () => unrefs };
}

test('each system has its opener, and the address is one argument', () => {
  const windows = openCommand(URL_WITH_TOKEN, 'win32', { SystemRoot: 'D:/Win' });
  assert.equal(windows.command, win32.join('D:/Win', 'System32', 'rundll32.exe'));
  assert.deepEqual(windows.args, ['url.dll,FileProtocolHandler', URL_WITH_TOKEN]);
  assert.deepEqual(openCommand(URL_WITH_TOKEN, 'darwin'), { command: 'open', args: [URL_WITH_TOKEN] });
  assert.deepEqual(openCommand(URL_WITH_TOKEN, 'linux'), { command: 'xdg-open', args: [URL_WITH_TOKEN] });
});

test('the opener runs detached and without a shell', async () => {
  const fake = fakeSpawn((child) => child.emit('exit', 0));
  await openUrl(URL_WITH_TOKEN, { platform: 'linux', spawn: fake.spawn });
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0].command, 'xdg-open');
  assert.equal(fake.calls[0].options.detached, true);
  assert.equal(fake.calls[0].options.stdio, 'ignore');
  assert.ok(!fake.calls[0].options.shell);
  assert.equal(fake.unrefs(), 1);
});

test('an opener that cannot start or fails rejects', async () => {
  const missing = fakeSpawn((child) => child.emit('error', new Error('spawn xdg-open ENOENT')));
  await assert.rejects(openUrl(URL_WITH_TOKEN, { platform: 'linux', spawn: missing.spawn }), /ENOENT/);
  const failing = fakeSpawn((child) => child.emit('exit', 3));
  await assert.rejects(openUrl(URL_WITH_TOKEN, { platform: 'linux', spawn: failing.spawn }), /xdg-open exited with code 3/);
});
