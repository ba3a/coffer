/** The kits that the lines of a basket fill (specs/catalogs.md, section 9.3). */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { applyKitOffer, kitOffers } from '../../src/plugins/catalogs/assets/kit-offers.js';
import { CLOSED, NOW, kit, line, offer } from './catalog-offers.js';

/** @typedef {import('./catalog-offers.js').Offer} Offer */
/** @typedef {import('./catalog-offers.js').StoredLine} StoredLine */

const PARTS = [offer('oil', 12.5, { extras: [['Scent', 1]] }), offer('wax', 5), offer('cloth', 4), offer('brush', 6, { availability: CLOSED })];
const SET = kit('set', 15, { oil: 1, wax: 1 }, { cloth: 3 });

/** @param {StoredLine[]} lines @param {Offer[]} kits */
const offersOf = (lines, ...kits) =>
  kitOffers(lines, [...PARTS, ...kits], NOW, 2).map(({ slug, n, saving, optional }) => ({ slug, n, saving, optional: optional.map((each) => each.title) }));

/** The lines after the offer of a kit. @param {StoredLine[]} lines @param {string} slug @param {Offer[]} kits */
function choose(lines, slug, ...kits) {
  const offers = [...PARTS, ...kits];
  const chosen = kitOffers(lines, offers, NOW, 2).find((each) => each.slug === slug) ?? assert.fail(`no offer of ${slug}`);
  const before = structuredClone(lines);
  const after = applyKitOffer(lines, chosen, offers, NOW, 2);
  assert.deepEqual(lines, before);
  return after;
}

describe('the example of the specification', () => {
  const lines = [line('oil', 3), line('wax', 2), line('cloth', 1)];

  it('offers two kits without the cloth, and leaves one oil and the cloth', () => {
    assert.deepEqual(offersOf(lines, SET), [{ slug: 'set', n: 2, saving: 500n, optional: [] }]);
    const after = choose(lines, 'set', SET);
    assert.deepEqual(after, [line('oil', 1), line('cloth', 1), line('set', 2)]);
    assert.deepEqual(offersOf(after, SET), []);
  });
});

describe('an optional component', () => {
  it('is in the offer with enough pieces, and its difference is in the saving', () => {
    const lines = [line('oil', 2), line('wax', 2), line('cloth', 3)];
    assert.deepEqual(offersOf(lines, SET), [{ slug: 'set', n: 2, saving: 700n, optional: ['cloth'] }]);
    assert.deepEqual(choose(lines, 'set', SET), [line('cloth', 1), line('set', 2, { optional: ['cloth'] })]);
  });

  it('is in the offer at its usual price, and not above it', () => {
    const lines = [line('oil'), line('wax'), line('cloth')];
    assert.deepEqual(offersOf(lines, kit('set', 15, { oil: 1, wax: 1 }, { cloth: 4 })), [{ slug: 'set', n: 1, saving: 250n, optional: ['cloth'] }]);
    const dear = kit('set', 15, { oil: 1, wax: 1 }, { cloth: 4.01 });
    assert.deepEqual(offersOf(lines, dear), [{ slug: 'set', n: 1, saving: 250n, optional: [] }]);
    assert.deepEqual(choose(lines, 'set', dear), [line('cloth'), line('set')]);
  });

  it('that the kit also always holds needs pieces for both', () => {
    const double = kit('double', 15, { oil: 1, wax: 1 }, { wax: 4 });
    assert.deepEqual(offersOf([line('oil', 2), line('wax', 3)], double), [{ slug: 'double', n: 2, saving: 500n, optional: [] }]);
    const lines = [line('oil', 2), line('wax', 5)];
    assert.deepEqual(offersOf(lines, double), [{ slug: 'double', n: 2, saving: 700n, optional: ['wax'] }]);
    assert.deepEqual(choose(lines, 'double', double), [line('wax', 1), line('double', 2, { optional: ['wax'] })]);
  });
});

it('needs each piece of a repeated component', () => {
  const pair = kit('pair', 25, { oil: 2, wax: 1 });
  assert.deepEqual(offersOf([line('oil', 1), line('wax', 5)], pair), []);
  const lines = [line('oil', 5), line('wax', 5)];
  assert.deepEqual(offersOf(lines, pair), [{ slug: 'pair', n: 2, saving: 1000n, optional: [] }]);
  assert.deepEqual(choose(lines, 'pair', pair), [line('oil', 1), line('wax', 3), line('pair', 2)]);
});

describe('two kits that need the same pieces', () => {
  const care = kit('care', 13, { oil: 1, cloth: 1 });

  it('both have an offer, the largest saving first, until one is chosen', () => {
    const lines = [line('oil'), line('wax'), line('cloth')];
    const plain = kit('set', 15, { oil: 1, wax: 1 });
    assert.deepEqual(offersOf(lines, plain, care).map(({ slug, saving }) => [slug, saving]), [['care', 350n], ['set', 250n]]);
    const after = choose(lines, 'set', plain, care);
    assert.deepEqual(after, [line('cloth'), line('set')]);
    assert.deepEqual(offersOf(after, plain, care), []);
  });

  it('the other stays with the pieces that are left', () => {
    const lines = [line('oil', 3), line('wax'), line('cloth', 2)];
    const plain = kit('set', 15, { oil: 1, wax: 1 });
    assert.deepEqual(offersOf(choose(lines, 'set', plain, care), plain, care), [{ slug: 'care', n: 2, saving: 700n, optional: [] }]);
  });

  it('are in the order of the catalog with the same saving', () => {
    const [a, b] = [kit('b', 15, { oil: 1, wax: 1 }), kit('a', 14, { oil: 1, cloth: 1 })];
    const lines = [line('oil'), line('wax'), line('cloth')];
    assert.deepEqual(offersOf(lines, a, b).map(({ slug }) => slug), ['b', 'a']);
    assert.deepEqual(offersOf(lines, b, a).map(({ slug }) => slug), ['a', 'b']);
  });
});

describe('no pieces', () => {
  it('come from lines with extras, and these lines stay', () => {
    const scented = line('oil', 2, { extras: ['Scent'] });
    assert.deepEqual(offersOf([scented, line('wax', 2)], SET), []);
    const lines = [scented, line('oil', 1), line('wax', 2)];
    assert.equal(offersOf(lines, SET)[0].n, 1);
    assert.deepEqual(choose(lines, 'set', SET), [scented, line('wax', 1), line('set')]);
  });

  it('come from kits', () => {
    assert.deepEqual(offersOf([line('set', 2), line('wax', 2)], SET), []);
  });

  it('come from lines that are no longer available', () => {
    const kits = kit('brushes', 9, { wax: 1, brush: 1 });
    assert.deepEqual(offersOf([line('wax'), line('brush')], kits), []);
    assert.deepEqual(offersOf([line('oil', 1.5), line('wax')], SET), []);
    assert.deepEqual(offersOf([line('oil', 1, { extras: ['Gone'] }), line('wax')], SET), []);
  });
});

it('gives no offer of a kit that is closed or has no saving', () => {
  const lines = [line('oil'), line('wax'), line('cloth')];
  assert.deepEqual(offersOf(lines, kit('set', 15, { oil: 1, wax: 1 }, {}, { availability: CLOSED })), []);
  assert.deepEqual(offersOf(lines, kit('set', 17.5, { oil: 1, wax: 1 }, { cloth: 1 })), []);
  assert.deepEqual(offersOf(lines, kit('set', 18, { oil: 1, wax: 1 })), []);
});

describe('a choice', () => {
  it('joins a line of the same kit with the same choices', () => {
    const withCloth = line('set', 1, { optional: ['cloth'] });
    assert.deepEqual(choose([line('set', 3), withCloth, line('oil', 2), line('wax', 2)], 'set', SET), [line('set', 5), withCloth]);
    assert.deepEqual(choose([line('set', 3), withCloth, line('oil'), line('wax'), line('cloth')], 'set', SET), [line('set', 3), line('set', 2, { optional: ['cloth'] })]);
  });

  it('takes the pieces from several lines of a component', () => {
    assert.deepEqual(choose([line('oil'), line('oil', 2), line('wax', 2)], 'set', SET), [line('oil', 1), line('set', 2)]);
  });

  it('is refused when the pieces are gone', () => {
    const offers = [...PARTS, SET];
    const [chosen] = kitOffers([line('oil'), line('wax')], offers, NOW, 2);
    assert.throws(() => applyKitOffer([line('oil')], chosen, offers, NOW, 2), /too few pieces of "wax"/);
  });
});
