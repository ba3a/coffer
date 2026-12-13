import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';

import { createSourceLinks } from '../../src/core/links.js';

const rootDir = resolve('links-fixture');
const contentDir = join(rootDir, 'content');

/** @param {string} slug */
const source = (slug) => ({ slug, kind: /** @type {const} */ ('folder'), file: join(contentDir, slug, 'index.md'), dir: join(contentDir, slug), draft: false });

/** @param {string[]} urls @param {string[]} [ids] */
const rendered = (urls, ids = []) => ({ links: urls.map((url) => ({ url, kind: /** @type {const} */ ('link'), line: 1, column: 1 })), ids });

const site = () => createSourceLinks({ rootDir, contentDir });

describe('source links', () => {
  it('rewrites links between sources and named targets, also to a source added later', () => {
    const links = site();
    const first = source('one');
    links.add(first, '/journal/one/', rendered(['../two/#part', 'project:lathe?a=1']));
    links.add(source('two'), '/journal/two/', rendered([], ['part']));
    links.project('lathe', '/projects/lathe/');

    assert.deepEqual(links.check(), []);
    assert.equal(
      links.rewrite(first, '<a href="../two/#part">2</a> <a href="project:lathe?a=1">L</a>'),
      '<a href="/journal/two/#part">2</a> <a href="/projects/lathe/?a=1">L</a>',
    );
    assert.equal(links.rewrite(source('other'), '<a href="../two/#part">2</a>'), '<a href="../two/#part">2</a>');
    assert.equal(links.rewrite(undefined, ''), '');
  });

  it('returns the findings, those about a source that is not built included', () => {
    const links = site();
    links.add(source('one'), '/journal/one/', rendered(['../two/', 'project:none']));
    links.add(source('two'), '/journal/two/', null);

    assert.deepEqual(
      links.check().map((issue) => issue.message),
      ["broken link '../two/' (the post is not published yet)", "unknown project 'none' in 'project:none' (the site has no projects)"],
    );
  });

  it('checks the links that start with a slash against the output', () => {
    const links = site();
    links.add(source('one'), '/journal/one/', rendered(['/there/', '/gone/']));
    links.check();

    assert.deepEqual(
      links.verifyOutput((path) => path === '/there/').map((issue) => issue.message),
      ["broken link '/gone/'"],
    );
  });

  it('checks once, after every source is registered', () => {
    const links = site();
    assert.throws(() => links.rewrite(source('one'), ''), /before the source links are checked/);
    assert.throws(() => links.verifyOutput(() => true), /before the source links are checked/);
    links.check();
    assert.throws(() => links.check(), /checked twice/);
    assert.throws(() => links.add(source('one'), '/a/', null), /registered after/);
    assert.throws(() => links.project('a', '/a/'), /registered after/);
  });
});
