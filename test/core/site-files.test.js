import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import * as build from '../../src/build.js';
import { BuildError } from '../../src/core/errors.js';
import {
  ENGINE_ASSETS_DIR,
  ROOT_ICON_FILES,
  checkRootIcon,
  checkSitePicture,
  copyAssets,
  readSiteFile,
} from '../../src/core/site-files.js';

/** @typedef {import('../../src/config.js').SiteConfig} SiteConfig */

const root = mkdtempSync(join(tmpdir(), 'coffer-site-files-'));
after(() => rmSync(root, { recursive: true, force: true }));
const out = join(root, 'out');
mkdirSync(out);

const site = /** @type {SiteConfig} */ ({ id: 'main', baseUrl: 'https://example.com', theme: null });

/**
 * The first bytes of a PNG file: the signature and the header chunk.
 *
 * @param {number} width
 * @param {number} height
 * @returns {Buffer}
 */
function png(width, height) {
  const bytes = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

writeFileSync(join(out, 'square.png'), png(128, 128));
writeFileSync(join(out, 'small.png'), png(64, 64));
writeFileSync(join(out, 'wide.png'), png(200, 128));
writeFileSync(join(out, 'favicon.ico'), Buffer.from([0, 0, 1, 0, 1, 0]));
writeFileSync(join(out, 'text.png'), 'not a picture');

/**
 * @param {string} message
 * @returns {(error: unknown) => boolean}
 */
const buildError = (message) => (error) => error instanceof BuildError && error.message === message;

describe('the theme assets', () => {
  it('copies the engine assets and then those of the theme', () => {
    const theme = join(root, 'theme');
    mkdirSync(join(theme, 'assets'), { recursive: true });
    writeFileSync(join(theme, 'assets', 'coffer.css'), 'theme');
    writeFileSync(join(theme, 'assets', 'own.txt'), 'own');
    const target = join(root, 'copied');
    copyAssets({ ...site, theme }, target);
    assert.equal(readFileSync(join(target, 'assets', 'coffer.css'), 'utf8'), 'theme');
    assert.equal(readFileSync(join(target, 'assets', 'own.txt'), 'utf8'), 'own');
    assert.deepEqual(readFileSync(join(target, 'assets', 'viewer.js')), readFileSync(join(ENGINE_ASSETS_DIR, 'viewer.js')));
  });

  it('is still exported by build.js', () => {
    assert.equal(build.ENGINE_ASSETS_DIR, ENGINE_ASSETS_DIR);
  });
});

describe('the files that site settings name', () => {
  it('reads a file of the output, or names the setting and the site', () => {
    assert.deepEqual(readSiteFile(site, out, 'icon', 'square.png'), png(128, 128));
    assert.throws(
      () => readSiteFile(site, out, 'icon', 'none.png'),
      buildError('site "main": icon: "none.png" is not in the output; put the file in the "assets" folder of the theme'),
    );
  });

  it('checks the files of the root icons', () => {
    assert.deepEqual(ROOT_ICON_FILES, { favicon: 'favicon.ico', appleTouchIcon: 'apple-touch-icon.png' });
    assert.ok(checkRootIcon(site, out, 'favicon', 'favicon.ico'));
    assert.ok(checkRootIcon(site, out, 'favicon', 'square.png'));
    assert.ok(checkRootIcon(site, out, 'appleTouchIcon', 'square.png'));
    assert.throws(() => checkRootIcon(site, out, 'favicon', 'text.png'), buildError('site "main": favicon: "text.png" is not an ICO or PNG file'));
    assert.throws(
      () => checkRootIcon(site, out, 'appleTouchIcon', 'favicon.ico'),
      buildError('site "main": appleTouchIcon: "favicon.ico" is not a PNG file'),
    );
  });

  it('checks the pictures and returns their addresses', () => {
    assert.equal(checkSitePicture(site, out, 'icon', 'square.png', true), 'https://example.com/square.png');
    assert.equal(checkSitePicture(site, out, 'logo', 'wide.png', false), 'https://example.com/wide.png');
    assert.throws(() => checkSitePicture(site, out, 'logo', 'text.png', false), buildError('site "main": logo: "text.png" is not a PNG file'));
    assert.throws(
      () => checkSitePicture(site, out, 'icon', 'wide.png', true),
      buildError('site "main": icon: "wide.png" must be square, but it is 200 x 128 px'),
    );
    assert.throws(
      () => checkSitePicture(site, out, 'icon', 'small.png', true),
      buildError('site "main": icon: "small.png" must be at least 128 x 128 px, but it is 64 x 64 px'),
    );
  });
});
