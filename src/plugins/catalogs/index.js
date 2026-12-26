/** The built-in plugin `catalogs`: a showcase of things that a person makes (specs/catalogs.md). */

import { definePlugin } from '../api.js';
import { config } from './config.js';
import { discover } from './discover.js';
import { itemKind } from './editor.js';
import { navEntries } from './nav.js';
import { pages } from './pages.js';
import { prepare } from './prepare.js';
import { CATALOG_SURFACES } from './surfaces.js';

export default definePlugin({
  name: 'catalogs',
  apiVersion: 1,
  instances: 'many',
  keys: ['catalogs'],
  uses: [{ name: 'posts', optional: true }],
  surfaces: CATALOG_SURFACES,
  templates: './templates',
  i18n: './i18n',
  assets: './assets',
  slots: { nav: navEntries },
  config,
  discover,
  prepare,
  pages,
  editor: { kinds: { item: itemKind } },
});
