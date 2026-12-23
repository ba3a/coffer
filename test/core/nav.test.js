import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createFeedLinks } from '../../src/core/feed-links.js';
import { createNav } from '../../src/core/nav.js';

describe('the navigation', () => {
  it('sorts by rank, then by the order of registration', () => {
    const nav = createNav();
    nav.add(60, { label: 'search', url: '/a/search/' });
    nav.add(30, { label: 'a', url: '/a/' });
    nav.add(0, { key: 'nav.home', url: '/' });
    nav.add(30, { label: 'b', url: '/b/' });
    assert.deepEqual(nav.entries(), [
      { key: 'nav.home', url: '/' },
      { label: 'a', url: '/a/' },
      { label: 'b', url: '/b/' },
      { label: 'search', url: '/a/search/' },
    ]);
  });
});

describe('the feed links of a page', () => {
  const link = (/** @type {string} */ id) => ({ url: `/${id}/feed.xml`, title: id });

  it('are those of its blog, then its own, then those of the other blogs', () => {
    const feeds = createFeedLinks();
    for (const id of ['a', 'b', 'c']) feeds.add(id, link(id));
    assert.deepEqual(feeds.linksFor('b', [link('tag')]), [link('b'), link('tag'), link('a'), link('c')]);
    assert.deepEqual(feeds.linksFor(null, [link('project')]), [link('project'), link('a'), link('b'), link('c')]);
  });

  it('keep every feed of an owner, in the order of registration', () => {
    const feeds = createFeedLinks();
    feeds.add('a', link('a'));
    feeds.add('b', link('b'));
    feeds.add('a', link('new'));
    assert.deepEqual(feeds.linksFor('a', [link('tag')]), [link('a'), link('new'), link('tag'), link('b')]);
    assert.deepEqual(feeds.linksFor('b'), [link('b'), link('a'), link('new')]);
  });
});
