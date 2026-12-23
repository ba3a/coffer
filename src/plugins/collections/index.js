/** The built-in plugin `collections`: content types described in YAML (specs/plugins.md, section 10). */

import { definePlugin } from '../api.js';
import { config } from './config.js';
import { discover } from './discover.js';
import { itemKind } from './editor.js';
import { feedLinks, navEntries } from './nav.js';
import { pages } from './pages.js';
import { prepare } from './prepare.js';
import { COLLECTION_SURFACES } from './surfaces.js';

export default definePlugin({
  name: 'collections',
  apiVersion: 1,
  instances: 'many',
  keys: ['collections'],
  surfaces: COLLECTION_SURFACES,
  templates: './templates',
  i18n: './i18n',
  assets: './assets',
  editor: { kinds: { item: itemKind } },
  slots: { nav: navEntries, 'core.feeds': feedLinks },
  config,
  discover,
  prepare,
  pages,
});
