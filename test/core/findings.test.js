import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createFindings } from '../../src/core/findings.js';

describe('the findings of a rendered text', () => {
  /** @type {string[]} */
  const warnings = [];
  /** @type {unknown[]} */
  const changes = [];
  const report = /** @type {import('../../src/report.js').Report} */ (/** @type {unknown} */ ({ addHeadingChange: (/** @type {unknown} */ change) => changes.push(change) }));
  const { reportVideoWarnings, reportTypographyWarnings } = createFindings({ siteId: 'main', warnings, report });

  it('warns about videos and typography, and reports heading changes', () => {
    reportVideoWarnings('a.md', { videoWarnings: [{ line: 3, column: 1, message: 'no start' }] });
    reportTypographyWarnings('a.md', {
      typographyWarnings: [{ line: 4, message: 'quote', char: '"' }, { message: 'other', char: '"' }],
      typographyHeadingChanges: [{ line: 2, before: 'a b', after: 'A B' }],
    });
    reportTypographyWarnings('b.md', { typographyWarnings: [] });
    assert.deepEqual(warnings, ['a.md:3:1: no start', 'a.md:4: quote', 'a.md: other']);
    assert.deepEqual(changes, [{ site: 'main', file: 'a.md', line: 2, before: 'a b', after: 'A B' }]);
  });
});
