/** The built-in plugin `home` (specs/plugins.md, section 14.4). */

import { definePlugin } from '../api.js';
import { discover } from './discover.js';
import { pages } from './pages.js';
import { prepare } from './prepare.js';
import { HOME_SURFACES } from './surfaces.js';

export default definePlugin({
  name: 'home',
  apiVersion: 1,
  instances: 'one',
  trigger: 'always',
  surfaces: HOME_SURFACES,
  uses: [
    { name: 'posts', optional: true },
    { name: 'projects', optional: true },
    { name: 'person', optional: true },
  ],
  discover,
  prepare,
  pages,
});
