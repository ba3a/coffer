import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { createBuildInfoCollector, createManifest } from '../../src/core/manifest.js';

const header = {
  manifestVersion: 1,
  generator: { name: 'coffer', version: '1.0.0' },
  site: { id: 'demo', baseUrl: 'https://example.com', lang: 'en', timezone: 'UTC' },
  now: '2026-06-01T00:00:00.000Z',
  drafts: false,
};
const buildInfo = /** @type {import('../../src/build-info.js').BuildInfo} */ ({ builtAt: header.now });

/** @param {(dir: string) => void} run */
const inTemporary = (run) => {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-manifest-'));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe('manifest', () => {
  it('writes the keys in a fixed order, with a default for what nothing set', () => {
    const manifest = createManifest(header);
    manifest.set('buildInfo', buildInfo);
    inTemporary((dir) => {
      const written = manifest.write(dir);
      assert.equal(readFileSync(join(dir, '.coffer-manifest.json'), 'utf8'), `${JSON.stringify(written, null, 2)}\n`);
      assert.deepEqual(Object.keys(written), [
        'manifestVersion', 'generator', 'site', 'now', 'drafts', 'buildInfo', 'pages', 'posts', 'tags', 'series',
        'projects', 'cv', 'redirects', 'feeds', 'sitemap', 'videos', 'videoFiles', 'images', 'files',
      ]);
      assert.equal(written.cv, null);
      for (const key of /** @type {const} */ (['pages', 'posts', 'tags', 'series', 'projects', 'redirects', 'feeds', 'sitemap', 'videos', 'videoFiles', 'images', 'files'])) {
        assert.deepEqual(written[key], [], key);
      }
    });
  });

  it('collects the entries of a key and sorts the keys that have an order', () => {
    const manifest = createManifest(header);
    manifest.set('buildInfo', buildInfo);
    for (const url of ['/b/', '/a/']) {
      for (const key of ['pages', 'posts', 'tags', 'series', 'feeds', 'projects', 'redirects', 'files']) manifest.add(key, { url });
      manifest.add('sitemap', url);
      manifest.add('videos', { page: url, id: 'first' });
      manifest.add('videos', { page: url, id: 'second' });
    }
    inTemporary((dir) => {
      const written = /** @type {Record<string, any>} */ (manifest.write(dir));
      const urls = (/** @type {string} */ key) => written[key].map((/** @type {{ url: string }} */ entry) => entry.url);
      for (const key of ['pages', 'posts', 'tags', 'series', 'feeds']) assert.deepEqual(urls(key), ['/a/', '/b/'], key);
      for (const key of ['projects', 'redirects', 'files']) assert.deepEqual(urls(key), ['/b/', '/a/'], key);
      assert.deepEqual(written.sitemap, ['/a/', '/b/']);
      assert.deepEqual(written.videos.map((/** @type {{ page: string, id: string }} */ v) => `${v.page}${v.id}`), ['/a/first', '/a/second', '/b/first', '/b/second']);
    });
  });

  it('puts a key of its own after the fixed ones and never loses a value', () => {
    const manifest = createManifest(header);
    manifest.set('buildInfo', buildInfo);
    manifest.set('bookshelf', { books: 1 });
    manifest.set('cv', null);
    assert.throws(() => manifest.set('bookshelf', {}), /"bookshelf" is set twice/);
    assert.throws(() => manifest.set('now', ''), /"now" is set twice/);
    assert.throws(() => manifest.add('bookshelf', {}), /"bookshelf" is not a list/);
    assert.throws(() => manifest.add('cv', {}), /"cv" is not a list/);
    inTemporary((dir) => assert.equal(Object.keys(manifest.write(dir)).at(-1), 'bookshelf'));
  });

  it('is not written without the build info', () => {
    inTemporary((dir) => assert.throws(() => createManifest(header).write(dir), /no "buildInfo"/));
  });
});

describe('build info', () => {
  const now = new Date('2026-06-01T00:00:00Z');
  const at = { builtAt: now, engineVersion: '1.0.0' };

  it('has no sources and no scheduled date when nothing gives one', () => {
    const info = createBuildInfoCollector({ now });
    inTemporary((dir) => {
      const written = info.write(dir, at);
      assert.deepEqual(written.sources, {});
      assert.equal(written.nextScheduledAt, null);
      assert.equal(readFileSync(join(dir, 'build-info.json'), 'utf8'), `${JSON.stringify(written, null, 2)}\n`);
    });
  });

  it('takes the earliest date after now from the waiting posts and rebuildAt', () => {
    const info = createBuildInfoCollector({ now });
    info.waiting([
      { draft: true, date: new Date('2026-06-02T00:00:00Z') },
      { draft: false, date: new Date('2026-05-01T00:00:00Z') },
      { draft: false, date: new Date('2026-08-01T00:00:00Z') },
    ]);
    info.rebuildAt(new Date('2026-07-01T00:00:00Z'));
    info.rebuildAt(new Date('2026-09-01T00:00:00Z'));
    inTemporary((dir) => assert.equal(info.write(dir, at).nextScheduledAt, '2026-07-01T00:00:00.000Z'));
    assert.throws(() => info.rebuildAt(new Date('soon')), /not a valid date/);
  });

  it('lists the git sources by slug, with the landing file', () => {
    const info = createBuildInfoCollector({ now });
    const git = (/** @type {string} */ sha) =>
      /** @type {import('../../src/docs/sources.js').FetchedDocs} */ (/** @type {unknown} */ ({ source: { type: 'git', git: 'https://example.com/r.git', ref: 'main', sha } }));
    info.source('zeta', git('b'));
    info.source('alpha', git('a'), 'README.md');
    info.source('folder', /** @type {import('../../src/docs/sources.js').FetchedDocs} */ (/** @type {unknown} */ ({ source: { type: 'dir' } })));
    inTemporary((dir) => {
      const { sources } = info.write(dir, at);
      assert.deepEqual(Object.keys(sources), ['alpha', 'zeta']);
      assert.deepEqual(sources.alpha.landing, { file: 'README.md', sha: 'a' });
      assert.equal(sources.zeta.landing, undefined);
    });
  });
});
