import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { RESERVED_OUTPUT_NAMES } from '../../src/config.js';
import { BuildError } from '../../src/core/errors.js';
import { NOT_FOUND_URL, createUrlClaims } from '../../src/core/urls.js';

const setup = () => {
  /** @type {string[]} */
  const warnings = [];
  const claims = createUrlClaims({ warn: (message) => warnings.push(message) });
  return {
    warnings,
    claims,
    blog: claims.for({ plugin: 'blogs', id: 'journal' }),
    other: claims.for({ plugin: 'blogs', id: 'notes' }),
    home: claims.for({ plugin: 'home', id: 'home' }),
  };
};

/** @param {() => void} claim @param {string} message */
const fails = (claim, message) =>
  assert.throws(claim, (error) => {
    assert.ok(error instanceof BuildError);
    assert.equal(error.message, message);
    return true;
  });

describe('two strong claims', () => {
  it('fail with the default message, also from one instance', () => {
    const { blog, other } = setup();
    blog.claim('/a/', { source: 'content/a.md', type: 'post' });
    for (const [urls, source] of /** @type {const} */ ([[other, 'content/b.md'], [blog, 'content/c.md']])) {
      fails(
        () => urls.claim('/a/', { source, type: 'post' }),
        `${source}: the address /a/ is also written by content/a.md (blogs); change one of them`,
      );
    }
  });

  it('use the message of the second claim, with its three names filled in', () => {
    const { blog, home } = setup();
    blog.claim('/a/', { source: 'a.md', type: 'post', message: 'not this one' });
    fails(
      () => home.claim('/a/', { source: 'home.md', type: 'home', message: '{url}|{otherSource}|{otherPlugin}|{url}' }),
      '/a/|a.md|blogs|/a/',
    );
  });
});

describe('a claim with a judgement of its own', () => {
  it('gives the message whichever claim comes first, and is told what the other claim is', () => {
    /** @param {import('../../src/core/urls.js').OtherClaim} other */
    const inClaim = (other) => (other.type === 'post' ? '{source}: the page {url} is taken by {otherSource}' : undefined);
    const first = setup();
    first.home.claim('/a/', { source: 'home.md', type: 'home', inClaim });
    fails(() => first.blog.claim('/a/', { source: 'a.md', type: 'post' }), 'home.md: the page /a/ is taken by a.md');
    const second = setup();
    second.blog.claim('/a/', { source: 'a.md', type: 'post' });
    fails(() => second.home.claim('/a/', { source: 'home.md', type: 'home', inClaim }), 'home.md: the page /a/ is taken by a.md');
  });

  it('has no say when it has no words, and the message of the first claim is not used', () => {
    const { blog, home } = setup();
    home.claim('/a/', { source: 'home.md', type: 'home', message: 'not this one', inClaim: () => undefined });
    fails(
      () => blog.claim('/a/', { source: 'a.md', type: 'post' }),
      'a.md: the address /a/ is also written by home.md (home); change one of them',
    );
  });

  it('is told that the other claim is a prefix', () => {
    const { blog, home } = setup();
    blog.claimPrefix('/b/', { source: 'b' });
    fails(
      () => home.claim('/b/x/', { source: 'home.md', type: 'home', inClaim: (other) => (other.prefix ? 'prefix' : 'page') }),
      'prefix',
    );
  });

  it('keeps what the claim says about its file for the build', () => {
    const { home, claims } = setup();
    const inFile = () => 'x';
    home.claim('/a/', { source: 'home.md', type: 'home', inFile });
    assert.equal(claims.claimOf('/a/')?.inFile, inFile);
    assert.equal(claims.claimOf('/b/'), undefined);
  });
});

describe('a strong claim over a fallback claim', () => {
  const warning = 'content/home.md: not used';

  for (const first of ['fallback', 'strong']) {
    it(`wins and reports the warning of the fallback when the ${first} claim comes first`, () => {
      const { blog, home, warnings, claims } = setup();
      const steps = [
        () => home.claim('/', { source: 'content/home.md', type: 'home', strength: 'fallback', warning }),
        () => blog.claim('/', { source: 'blog "journal"', type: 'blog-index' }),
      ];
      if (first === 'strong') steps.reverse();
      for (const step of steps) step();
      assert.deepEqual(warnings, [warning]);
      assert.equal(blog.holds('/'), true);
      assert.equal(home.holds('/'), false);
      assert.equal(claims.isClaimed('/'), true);
    });
  }

  it('names the instance that has the address in the warning, whichever claim comes first', () => {
    for (const fallbackFirst of [true, false]) {
      const { blog, home, warnings } = setup();
      const steps = [
        () => home.claim('/', { source: '/site/content/home.md', type: 'home', strength: 'fallback', warning: '{source}: not used, because the blog "{otherId}" ({otherPlugin}, {otherSource}) has {url}' }),
        () => blog.claim('/', { source: 'blog "journal"', type: 'blog-index' }),
      ];
      for (const step of fallbackFirst ? steps : steps.reverse()) step();
      assert.deepEqual(warnings, ['/site/content/home.md: not used, because the blog "journal" (blogs, blog "journal") has /']);
    }
  });

  it('does not read the names in a path again', () => {
    const { blog, home, warnings } = setup();
    home.claim('/', { source: '/{otherId}/{url}/home.md', type: 'home', strength: 'fallback', warning: '{source} is not used' });
    blog.claim('/', { source: 'x', type: 'blog-index' });
    assert.deepEqual(warnings, ['/{otherId}/{url}/home.md is not used']);
  });

  it('leaves a fallback claim alone without a strong one', () => {
    const { home, warnings } = setup();
    home.claim('/', { source: 'content/home.md', type: 'home', strength: 'fallback', warning });
    assert.equal(home.holds('/'), true);
    assert.deepEqual(warnings, []);
  });

  it('does not let one fallback replace another', () => {
    const { home, other } = setup();
    home.claim('/', { source: 'a', type: 'home', strength: 'fallback' });
    fails(
      () => other.claim('/', { source: 'b', type: 'home', strength: 'fallback' }),
      'b: the address / is also written by a (home); change one of them',
    );
  });
});

describe('a page inside the prefix of another instance', () => {
  const inside = 'b.md: the address /journal/x/ is also written by blog "journal" (blogs); change one of them';

  it('fails, while the owner claims below its prefix', () => {
    const { blog, other } = setup();
    blog.claimPrefix('/journal/', { source: 'blog "journal"' });
    blog.claim('/journal/', { source: 'blog "journal"', type: 'blog-index' });
    blog.claim('/journal/y/', { source: 'y.md', type: 'post' });
    fails(() => other.claim('/journal/x/', { source: 'b.md', type: 'post' }), inside);
    other.claim('/journalism/', { source: 'c.md', type: 'post' });
  });

  it('fails when the page was claimed before the prefix', () => {
    const { blog, other } = setup();
    other.claim('/journal/x/', { source: 'b.md', type: 'post' });
    fails(
      () => blog.claimPrefix('/journal/', { source: 'blog "journal"' }),
      'blog "journal": the address /journal/x/ is also written by b.md (blogs); change one of them',
    );
  });

  it('is allowed below a longer prefix of its own, whatever the order', () => {
    for (const order of [['/a/', '/a/b/'], ['/a/b/', '/a/']]) {
      const { blog, other } = setup();
      const owners = new Map([['/a/', blog], ['/a/b/', other]]);
      for (const prefix of order) owners.get(prefix)?.claimPrefix(prefix, { source: prefix });
      other.claim('/a/b/c/', { source: 'c.md', type: 'post' });
      assert.throws(() => blog.claim('/a/b/d/', { source: 'd.md', type: 'post' }), BuildError);
    }
  });

  it('fails for a second owner of one prefix', () => {
    const { blog, other } = setup();
    blog.claimPrefix('/journal/', { source: 'one' });
    fails(
      () => other.claimPrefix('/journal/', { source: 'two', message: '{otherSource} has {url}' }),
      'one has /journal/',
    );
  });
});

describe('a reserved name', () => {
  it('cannot be claimed as a page, below it or as a prefix', () => {
    const { blog } = setup();
    for (const name of RESERVED_OUTPUT_NAMES) {
      const url = name.includes('.') ? `/${name}` : `/${name}/`;
      if (name !== 'feed.xml') {
        fails(
          () => blog.claim(url, { source: 'x.md', type: 'post' }),
          `x.md: the address ${url} is also written by coffer (core); change one of them`,
        );
      }
      assert.throws(() => blog.claimPrefix(`/${name}/`, { source: 'x' }), BuildError, name);
    }
    assert.throws(() => blog.claim('/assets/x/', { source: 'x.md', type: 'post' }), BuildError);
  });

  it('keeps the feed of a blog at the root and pages deeper down', () => {
    const { blog } = setup();
    blog.claim('/feed.xml', { source: 'blog', type: 'feed' });
    blog.claim('/journal/assets/', { source: 'a.md', type: 'post' });
  });

  it('includes the 404 page, which the core claims', () => {
    const { blog, claims } = setup();
    claims.core.claim(NOT_FOUND_URL, { source: 'coffer', type: 'not-found' });
    fails(
      () => blog.claim(NOT_FOUND_URL, { source: 'x.md', type: 'post' }),
      'x.md: the address /404.html is also written by coffer (core); change one of them',
    );
  });
});

describe('a claim "inPrefix"', () => {
  it('may lie below the prefix of another instance of its plugin, but not of another plugin', () => {
    const { blog, other, home } = setup();
    other.claimPrefix('/page/', { source: 'content/page' });
    home.claimPrefix('/series/', { source: 'home.md' });
    blog.claim('/page/2/', { source: 'a', type: 'blog-index', inPrefix: true });
    fails(
      () => blog.claim('/page/3/', { source: 'b', type: 'post' }),
      'b: the address /page/3/ is also written by content/page (blogs); change one of them',
    );
    fails(
      () => blog.claim('/series/x/', { source: 'c', type: 'series', inPrefix: true }),
      'c: the address /series/x/ is also written by home.md (home); change one of them',
    );
    fails(
      () => other.claim('/page/2/', { source: 'd', type: 'post' }),
      'd: the address /page/2/ is also written by a (blogs); change one of them',
    );
  });
});
