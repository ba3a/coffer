/** The built-in plugin `projects` (specs/plugins.md, section 14.2). */

import { definePlugin } from '../api.js';
import { docsFetchCommand } from './commands.js';
import { config, configAll } from './config.js';
import { discover } from './discover.js';
import { navEntries } from './nav.js';
import { pages } from './pages.js';
import { prepare } from './prepare.js';
import { docsSources } from './sources.js';
import { PROJECT_SURFACES } from './surfaces.js';

export default definePlugin({
  name: 'projects',
  apiVersion: 1,
  instances: 'many',
  // The key may be one mapping: one section, as before the list form.
  shortForm: true,
  keys: ['projects'],
  urlKeys: ['projects', 'docs'],
  surfaces: PROJECT_SURFACES,
  provides: ['projects'],
  uses: [{ name: 'posts', optional: true }],
  slots: { nav: navEntries },
  config,
  configAll,
  discover,
  prepare,
  pages,
  commands: { 'docs fetch': docsFetchCommand },
  docsSources,
});
