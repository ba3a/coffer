#!/usr/bin/env node
const argv = process.argv.slice(2);
const io = {
  out: (/** @type {string} */ text) => void process.stdout.write(text),
  err: (/** @type {string} */ text) => void process.stderr.write(text),
};
// `write` runs `npm install`, which replaces this engine: it must not load the
// other commands, whose native modules would lock files on Windows.
process.exitCode = argv[0] === 'write'
  ? await (await import('../src/write/command.js')).runWrite(argv.slice(1), io)
  : await (await import('../src/cli.js')).run(argv, io);
