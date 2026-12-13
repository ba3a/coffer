import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { after, describe, it } from 'node:test';

import * as build from '../../src/build.js';
import { BuildError } from '../../src/core/errors.js';
import { fileForUrl, outputServes, posix, writeOutput } from '../../src/core/output.js';

const out = mkdtempSync(join(tmpdir(), 'coffer-output-'));
after(() => rmSync(out, { recursive: true, force: true }));

describe('the output writer', () => {
  it('turns a path of this platform into one with forward slashes', () => {
    assert.equal(posix(['a', 'b', 'c.md'].join(sep)), 'a/b/c.md');
  });

  it('names the HTML file of an address', () => {
    assert.equal(fileForUrl('/'), 'index.html');
    assert.equal(fileForUrl('/journal/post/'), 'journal/post/index.html');
  });

  it('writes a file and the folders above it', () => {
    writeOutput(out, 'a/b/c.txt', 'text');
    assert.equal(readFileSync(join(out, 'a', 'b', 'c.txt'), 'utf8'), 'text');
  });

  it('answers a path as the host does', () => {
    writeOutput(out, 'page/index.html', '');
    writeOutput(out, 'flat.html', '');
    for (const path of ['/page/', '/page', '/flat', '/flat.html']) assert.equal(outputServes(out, path), true, path);
    for (const path of ['/flat/', '/missing', '/']) assert.equal(outputServes(out, path), false, path);
  });
});

describe('the public exports of build.js', () => {
  it('keeps BuildError, NOT_FOUND_URL and postUrl', () => {
    assert.equal(build.BuildError, BuildError);
    assert.equal(new BuildError('x').name, 'BuildError');
    assert.equal(build.NOT_FOUND_URL, '/404.html');
    assert.equal(build.postUrl(/** @type {import('../../src/config.js').BlogConfig} */ ({ prefix: 'journal' }), 'a'), '/journal/a/');
  });
});
