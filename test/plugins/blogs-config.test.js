/**
 * The configuration of the built-in plugin `blogs` (specs/plugins.md, sections
 * 4 and 14.1). The messages of the blog settings are in test/config.test.js.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

import { ConfigError, normalizeConfig } from '../../src/config.js';
import { SURFACES } from '../../src/core/surfaces.js';
import blogs from '../../src/plugins/blogs/index.js';
import catalogs from '../../src/plugins/catalogs/index.js';
import collections from '../../src/plugins/collections/index.js';
import cv from '../../src/plugins/cv/index.js';
import home from '../../src/plugins/home/index.js';
import projects from '../../src/plugins/projects/index.js';
import { definePlugin } from '../../src/plugins/api.js';

const BASE = { id: 'main', baseUrl: 'https://example.org', title: 'Main' };

/** @param {Record<string, unknown>} site @param {import('../../src/plugins/api.js').Plugin[]} [plugins] */
const configOf = (site, plugins) => normalizeConfig({ sites: [{ ...BASE, ...site }] }, { file: resolve('coffer.yaml'), plugins });

/** @param {Record<string, unknown>} site @returns {any} */
const load = (site) => configOf(site).sites[0];

/** @param {Record<string, unknown>[]} sites @param {import('../../src/plugins/api.js').Plugin[]} [plugins] */
const errorsOfSites = (sites, plugins) => {
  try {
    normalizeConfig({ sites }, { file: resolve('coffer.yaml'), plugins });
  } catch (error) {
    assert.ok(error instanceof ConfigError, String(error));
    return error.errors.map((line) => line.replace('coffer.yaml: ', ''));
  }
  assert.fail('expected a ConfigError');
};

/** @param {Record<string, unknown>} site */
const errorsOf = (site) => errorsOfSites([{ ...BASE, ...site }]);

const DIFFER = 'sites[0].urls.series: must differ from sites[0].urls.tags';

/** @param {any} value */
const deepFreeze = (value) => {
  if (typeof value === 'object' && value !== null) Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
};

describe('the blogs plugin', () => {
  it('declares what the specification gives it', () => {
    assert.equal(blogs.name, 'blogs');
    assert.equal(blogs.instances, 'many');
    assert.deepEqual(blogs.keys, ['blogs']);
    assert.deepEqual(blogs.urlKeys, ['tags', 'series']);
    assert.deepEqual(blogs.provides, ['posts']);
    assert.equal(blogs.extendedBy, '*');
    assert.deepEqual(Object.keys(blogs.surfaces), ['post-body', 'post-cover']);
    assert.equal(SURFACES['post-cover'].text, false);
    assert.equal(SURFACES['post-body'].text, true);
  });

  it('is loaded without being given, next to the plugins that are', () => {
    const other = definePlugin({ name: 'shelf', apiVersion: 1, instances: 'one' });
    assert.deepEqual(configOf({}).plugins, [blogs, collections, catalogs, projects, cv, home]);
    assert.deepEqual(configOf({}, [other]).plugins, [blogs, collections, catalogs, projects, cv, home, other]);
  });

  it('refuses a given plugin of its name', () => {
    const other = definePlugin({ name: 'blogs', apiVersion: 1, instances: 'many' });
    assert.throws(() => configOf({}, [other]), { errors: ['coffer.yaml: two plugins are named "blogs"'] });
  });

  it('makes one instance for each blog, whose options are the entry of site.blogs', () => {
    const site = load({ typography: { keep: ['a'] }, blogs: [{ id: 'notes' }, { id: 'log', typography: { keep: ['b'] } }] });
    // The plugin "home" always has an instance.
    const own = site.instances.filter((/** @type {any} */ i) => i.plugin === 'blogs');
    assert.deepEqual(own.map((/** @type {any} */ i) => [i.plugin, i.id]), [['blogs', 'notes'], ['blogs', 'log']]);
    assert.deepEqual(own.map((/** @type {any} */ i) => i.options), site.blogs);
    assert.deepEqual(site.blogs[1].resolvedTypography.keep, ['a', 'b']);
  });

  it('does not change what it reads', () => {
    const raw = deepFreeze({ sites: [{ ...BASE, urls: { tags: 't' }, blogs: [{ id: 'notes', index: { type: 'full', pageSize: 2 }, typography: { keep: ['a'] } }] }] });
    assert.doesNotThrow(() => normalizeConfig(raw, { file: resolve('coffer.yaml') }));
  });

  it('checks a disabled blog, and makes no instance of it', () => {
    const site = load({ disable: ['blogs'], blogs: [{ id: 'notes' }] });
    assert.deepEqual(site.blogs, []);
    assert.deepEqual(site.instances.map((/** @type {any} */ i) => i.plugin), ['home']);
    assert.deepEqual(errorsOf({ disable: ['blogs'], blogs: [{ id: 'a', prefix: 'x' }, { id: 'b', prefix: 'x' }] }), [
      'sites[0].blogs[1].prefix: duplicates sites[0].blogs[0].prefix',
    ]);
  });

  it('keeps tags and series apart, whatever the blogs are', () => {
    const urls = { tags: 'series' };
    assert.deepEqual(errorsOf({ urls }), [DIFFER]);
    assert.deepEqual(errorsOf({ urls, blogs: [] }), [DIFFER]);
    assert.deepEqual(errorsOf({ urls, blogs: [{ id: 'a' }] }), [DIFFER]);
    assert.deepEqual(errorsOf({ urls, disable: ['blogs'] }), [DIFFER]);
    assert.deepEqual(errorsOf({ urls, blogs: [{ id: 'a', prefix: 7 }] }), ['sites[0].blogs[0].prefix: must be a string', DIFFER]);
    assert.deepEqual(errorsOf({ urls, blogs: 'a' }), ['sites[0].blogs: must be a list', DIFFER]);
  });

  it('lists a collision with the projects next to the problems of another blog', () => {
    assert.deepEqual(errorsOf({ blogs: [{ id: 'made' }, { id: 'b', prefix: 7 }] }), [
      'sites[0].blogs[1].prefix: must be a string',
      'sites[0].urls.projects: collides with the prefix of blog "made"',
    ]);
  });

  it('leaves src/config.js with no check of a blog', () => {
    const source = readFileSync(new URL('../../src/config.js', import.meta.url), 'utf8');
    for (const word of ['normalizeBlogs', 'readBlogIndex', 'shareHashtags', 'newPostTemplate', 'pageSize', 'urls.tags']) {
      assert.ok(!source.includes(word), `src/config.js names ${word}`);
    }
  });
});

describe('the order of the problems', () => {
  /** A plugin that is not built in: its problems end the list of its site. */
  const shelf = definePlugin({
    name: 'shelf',
    apiVersion: 1,
    instances: 'one',
    config: (_raw, /** @type {any} */ ctx) => ctx.problems.add('dir', 'is required'),
  });

  const broken = {
    ...BASE,
    id: 'a b',
    colour: 'red',
    links: [7],
    shelf: {},
    blogs: [
      { id: 'a b', x: 1, 'urls.tags': 1, 'urls.series': 1, '.x': 1, '[0]': 1, '': 1, dir: 7, prefix: 'made' },
      7,
      { y: 1 },
      { id: 7, lang: '??' },
      { id: 'b', prefix: 'made', title: 7 },
      { id: 'b', prefix: '/x', newPostTemplate: 7, shareSummary: 1, shareHashtags: true, typography: 7 },
      { id: 'c', prefix: 'made', index: { type: 'full', pageSize: 0, z: 1 }, shareHashtags: true },
      { id: 'd', prefix: 'made' },
    ],
    typography: 7,
    urls: { projects: 'made', docs: 7, tags: 'series', cv: '', other: 'x' },
    location: 7,
    feeds: 7,
    images: { webpQuality: 0 },
    tracks: 7,
    map: 7,
    analytics: 7,
    video: 7,
    deploy: 7,
    maxMediaFileBytes: -1,
    projects: { dir: '..', latestPosts: -1 },
  };

  /** Without a valid language of the site, only a blog with its own claims its prefix. */
  const noLang = {
    ...BASE,
    id: 'second',
    lang: '??',
    urls: { series: 'tags' },
    location: 7,
    blogs: [{ id: 'e', prefix: 'made' }, 7, { id: 'f', prefix: 'made', lang: 'en' }],
  };

  const unknown = (/** @type {string} */ key) =>
    `sites[0].blogs[0].${key}: unknown key (expected one of: id, dir, prefix, title, newPostTemplate, shareSummary, shareHashtags, index, lang, typography)`;

  // The list of coffer 0.5.3, before the blogs were a plugin.
  it('lists every problem at its place, with its path', () => {
    assert.deepEqual(errorsOfSites([broken, noLang], [shelf]), [
      'sites[0]: unknown key "colour" (no loaded plugin owns it; loaded plugins: blogs, collections, catalogs, projects, cv, home, shelf)',
      'sites[0].id: must be made of letters, digits, ".", "_" and "-"',
      'sites[0].feeds: must be a mapping',
      'sites[0].links[0]: must be a mapping with "label" and "url"',
      unknown('x'),
      unknown('urls.tags'),
      unknown('urls.series'),
      unknown('.x'),
      unknown('[0]'),
      unknown(''),
      'sites[0].blogs[0].id: must be made of letters, digits, ".", "_" and "-"',
      'sites[0].blogs[0].dir: must be a non-empty string',
      'sites[0].blogs[1]: must be a mapping',
      'sites[0].blogs[2].y: unknown key (expected one of: id, dir, prefix, title, newPostTemplate, shareSummary, shareHashtags, index, lang, typography)',
      'sites[0].blogs[2].id: is required',
      'sites[0].blogs[3].id: must be a non-empty string',
      'sites[0].blogs[3].lang: must be a valid language tag such as "en" or "ru"',
      'sites[0].blogs[4].prefix: duplicates sites[0].blogs[0].prefix',
      'sites[0].blogs[4].title: must be a non-empty string',
      'sites[0].blogs[5].id: duplicates sites[0].blogs[4].id',
      'sites[0].blogs[5].prefix: must not start or end with a slash',
      'sites[0].blogs[5].newPostTemplate: must be a non-empty string',
      'sites[0].blogs[5].shareSummary: must be true or false',
      'sites[0].blogs[5].shareHashtags: only has an effect together with "shareSummary: true"',
      'sites[0].blogs[5].typography: must be a mapping',
      'sites[0].blogs[6].prefix: duplicates sites[0].blogs[0].prefix',
      'sites[0].blogs[6].shareHashtags: only has an effect together with "shareSummary: true"',
      'sites[0].blogs[6].index.z: unknown key (expected one of: type, pageSize) (blog "c")',
      'sites[0].blogs[6].index.pageSize: must be a positive whole number (blog "c")',
      'sites[0].blogs[7].prefix: duplicates sites[0].blogs[0].prefix',
      'sites[0].typography: must be a mapping',
      'sites[0].urls.other: unknown key (expected one of: projects, docs, tags, series, cv)',
      'sites[0].urls.docs: must be a string',
      'sites[0].urls.cv: must not be empty',
      'sites[0].urls.series: must differ from sites[0].urls.tags',
      'sites[0].location: must be a mapping',
      'sites[0].images.webpQuality: must be an integer from 1 to 100',
      'sites[0].tracks: must be a mapping',
      'sites[0].map: must be a mapping',
      'sites[0].analytics: must be a mapping',
      'sites[0].video: must be a mapping',
      'sites[0].deploy: must be a mapping',
      'sites[0].maxMediaFileBytes: must be a positive integer (bytes), or null for no limit',
      'sites[0].projects.latestPosts: must be a whole number from 0 to 50',
      'sites[0].projects.dir: must be a folder inside contentDir: the links and images of a project page are resolved against the content directory, and a folder outside it cannot be reached',
      'sites[0].urls.projects: collides with the prefix of blog "c"',
      'sites[0].urls.projects: collides with the prefix of blog "d"',
      'sites[0].shelf.dir: is required',
      'sites[1].lang: must be a valid language tag such as "en" or "ru"',
      'sites[1].blogs[1]: must be a mapping',
      'sites[1].blogs[2].prefix: duplicates sites[1].blogs[0].prefix',
      'sites[1].urls.series: must differ from sites[1].urls.tags',
      'sites[1].location: must be a mapping',
      'sites[1].urls.projects: collides with the prefix of blog "f"',
    ]);
  });
});
