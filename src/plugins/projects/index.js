/** The built-in plugin `projects` (specs/plugins.md, section 14.2). */

import { definePlugin } from '../api.js';
import { config, configAll } from './config.js';
import { discover } from './discover.js';
import { PROJECTS_BUILD_SERVICE, pages, prepare } from './prepare.js';
import { PROJECT_SURFACES } from './surfaces.js';

export default definePlugin({
  name: 'projects',
  apiVersion: 1,
  instances: 'many',
  // The key may be one mapping: one section, as before. The list form is not accepted yet.
  shortForm: true,
  keys: ['projects'],
  urlKeys: ['projects', 'docs'],
  surfaces: PROJECT_SURFACES,
  // The build provides the second one while it prepares the documentation; a host without it prepares nothing.
  uses: [{ name: 'posts', optional: true }, { name: PROJECTS_BUILD_SERVICE, optional: true }],
  config,
  configAll,
  discover,
  prepare,
  pages,
});
