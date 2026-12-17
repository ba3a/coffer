/** The built-in plugin `projects` (specs/plugins.md, section 14.2). */

import { definePlugin } from '../api.js';
import { config, configAll } from './config.js';
import { discover } from './discover.js';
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
  uses: [{ name: 'posts', optional: true }],
  config,
  configAll,
  discover,
});
