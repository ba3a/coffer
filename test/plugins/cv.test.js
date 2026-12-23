/**
 * The plugin "cv" (specs/plugins.md, section 14.3): its configuration, its
 * claims and their messages, its parts of the page, and the services and
 * members that it needed.
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import { buildSites } from '../../src/build.js';
import { ConfigError, loadConfig } from '../../src/config.js';
import cv from '../../src/plugins/cv/index.js';
import { TINY_PNG } from '../helpers/images.js';

const root = mkdtempSync(join(tmpdir(), 'coffer-cv-plugin-'));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

const CV = 'basics:\n  name: Tove Marlowe\n  label: Joiner\nwork:\n  - { name: Marlowe Workshop, position: Joiner, startDate: 2021-04 }\n';

/** @param {{ extra?: string, files?: Record<string, string | Buffer>, cv?: string | null }} [options] */
function site({ extra = '', files = {}, cv: cvSource = CV } = {}) {
  const dir = mkdtempSync(join(root, 'site-'));
  mkdirSync(join(dir, 'content'), { recursive: true });
  writeFileSync(join(dir, 'coffer.yaml'), `sites:\n  - id: main\n    baseUrl: https://tove.example\n    title: Tove\n${extra}`);
  if (cvSource !== null) writeFileSync(join(dir, 'content', 'cv.yaml'), cvSource);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return {
    dir,
    config: () => loadConfig({ configPath: join(dir, 'coffer.yaml') }),
    build: () => buildSites(loadConfig({ configPath: join(dir, 'coffer.yaml') }), { out: join(dir, 'dist') }),
    read: (/** @type {string} */ file) => readFileSync(join(dir, 'dist', 'main', file), 'utf8'),
  };
}

/** A project that is published at /made/lathe/. */
const PROJECT = {
  'content/projects/lathe/project.yaml': 'name: Lathe\npitch: Turns wood.\nkind: tool\nstatus: released\ncard: card.png\nrepo: https://github.example/me/lathe\n',
  'content/projects/lathe/index.md': 'Text.\n',
  'content/projects/lathe/card.png': TINY_PNG,
};

describe('the plugin', () => {
  it('owns the key "urls.cv", provides the person and runs only for a site with a cv.yaml', () => {
    assert.equal(cv.name, 'cv');
    assert.deepEqual([...cv.urlKeys], ['cv']);
    assert.deepEqual([...cv.provides], ['person']);
    assert.deepEqual(Object.keys(cv.surfaces), ['cv-page']);
    assert.deepEqual(Object.keys(cv.slots).sort(), ['head', 'nav']);
    assert.equal(typeof cv.trigger, 'function');
    const dir = mkdtempSync(join(root, 'trigger-'));
    const trigger = /** @type {(site: object, paths?: object) => boolean} */ (cv.trigger);
    assert.equal(trigger({}, { configDir: dir, contentDir: dir }), false);
    assert.equal(trigger({}, undefined), false);
    writeFileSync(join(dir, 'cv.yaml'), CV);
    assert.equal(trigger({}, { configDir: dir, contentDir: dir }), true);
  });

  it('makes no instance for a site without a cv.yaml, and one for a site with it', () => {
    const none = site({ cv: null }).config();
    assert.equal((none.sites[0].instances ?? []).some((/** @type {any} */ i) => i.plugin === 'cv'), false);
    const some = site().config();
    assert.equal((some.sites[0].instances ?? []).some((/** @type {any} */ i) => i.plugin === 'cv'), true);
  });
});

describe('urls.cv', () => {
  it('is checked with the messages of the core, at the path of the key', () => {
    for (const [value, message] of /** @type {const} */ ([
      ['5', 'must be a string'],
      ['"/x"', 'must not start or end with a slash'],
    ])) {
      assert.throws(
        () => site({ extra: `    urls: { cv: ${value} }\n` }).config(),
        (/** @type {any} */ error) => error instanceof ConfigError && error.errors.some((/** @type {string} */ line) => line.includes('sites[0].urls.cv') && line.includes(message)),
        value,
      );
    }
  });

  it('is checked also for a site without a cv.yaml', () => {
    assert.throws(() => site({ cv: null, extra: '    urls: { cv: "/x" }\n' }).config(), ConfigError);
  });
});

describe('the claims', () => {
  it('say that a reserved name is taken', async () => {
    const built = site({ extra: '    urls: { cv: img }\n' });
    await assert.rejects(
      built.build(),
      /^BuildError: content\/cv\.yaml: the CV page \/img\/ is at a name the build writes itself; set "urls\.cv" of the site "main"$/,
    );
  });

  it('say that the address of a blog is taken, also below its prefix', async () => {
    for (const address of ['notes', 'notes/cv']) {
      const built = site({
        extra: `    urls: { cv: ${address} }\n    blogs:\n      - { id: notes, dir: content/notes, prefix: notes, title: Notes }\n`,
        files: { 'content/notes/a.md': '---\ntitle: A\ndate: 2024-01-01\n---\nText\n' },
      });
      await assert.rejects(built.build(), new RegExp(`the CV page /${address}/ is at the address of a blog or of the projects; set "urls.cv" of the site "main"`), address);
    }
  });

  it('say that the address of the projects is taken', async () => {
    const built = site({
      extra: '    urls: { cv: made }\n    projects: { dir: content/projects }\n',
      files: { ...PROJECT },
    });
    await assert.rejects(built.build(), /the CV page \/made\/ is at the address of a blog or of the projects/);
  });

  it('name the file that two pages share, also when the other page is a post that comes second', async () => {
    const built = site({
      extra: '    blogs:\n      - { id: root, dir: content/root, prefix: "", title: Root }\n',
      files: { 'content/root/cv.md': '---\ntitle: CV post\ndate: 2024-01-01\n---\nText\n' },
    });
    await assert.rejects(
      built.build(),
      /the CV page \/cv\/ is written to cv\/index\.html, which post \/cv\/ also uses; set "urls\.cv" or rename the other page/,
    );
  });

  it('name the file that a page of a list of a blog at the root shares', async () => {
    const post = (/** @type {string} */ day) => `---\ntitle: P${day}\ndate: 2024-01-0${day}\n---\nText\n`;
    const built = site({
      extra: '    urls: { cv: page/2 }\n    blogs:\n      - { id: root, dir: content/root, prefix: "", title: Root, index: { type: full, pageSize: 1 } }\n',
      files: { 'content/root/a.md': post('1'), 'content/root/b.md': post('2') },
    });
    await assert.rejects(
      built.build(),
      /the CV page \/page\/2\/ is written to page\/2\/index\.html, which blog-index \/page\/2\/ also uses; set "urls\.cv" or rename the other page/,
    );
  });

  it('name the file that two pages share', async () => {
    const built = site({
      extra: '    urls: { cv: made/lathe }\n    projects: { dir: content/projects }\n',
      files: { ...PROJECT },
    });
    await assert.rejects(built.build(), /the CV page \/made\/lathe\/ is written to made\/lathe\/index\.html, which project \/made\/lathe\/ also uses; set "urls\.cv" or rename the other page/);
  });
});

describe('the page', () => {
  it('is the same with the JSON-LD in the head, once, and with the entry of the navigation', async () => {
    const built = site();
    await built.build();
    const page = built.read('cv/index.html');
    assert.equal(page.match(/<script type="application\/ld\+json">/g)?.length, 1);
    assert.ok(page.indexOf('application/ld+json') < page.indexOf('</head>'));
    assert.match(page, /<a href="\/cv\/">CV<\/a>/);
  });

  it('puts the JSON-LD of the person on the CV page and not on another page', async () => {
    const built = site({ files: { 'content/about.md': 'x' } });
    await built.build();
    const notFound = built.read('404.html');
    assert.doesNotMatch(notFound, /"@type":"Person"|"@type": "Person"/);
  });

  it('is not made, with no download, when the plugin is disabled', async () => {
    const built = site({ extra: '    disable: [cv]\n' });
    await built.build();
    assert.throws(() => built.read('cv/index.html'));
  });
});
