/** The built-in plugin `cv` (specs/plugins.md, section 14.3). */

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { definePlugin } from '../api.js';
import { configAll } from './config.js';
import { CV_FILE_NAME } from './cv.js';
import { discover } from './discover.js';
import { finish } from './finish.js';
import { headJsonLd, navEntries } from './nav.js';
import { pages } from './pages.js';
import { prepare } from './prepare.js';
import { CV_SURFACES } from './surfaces.js';

export default definePlugin({
  name: 'cv',
  apiVersion: 1,
  instances: 'one',
  urlKeys: ['cv'],
  // The plugin runs on a site that has a cv.yaml.
  trigger: (_site, paths) => typeof paths?.contentDir === 'string' && existsSync(join(paths.contentDir, CV_FILE_NAME)),
  provides: ['person'],
  surfaces: CV_SURFACES,
  slots: { nav: navEntries, head: headJsonLd },
  configAll,
  discover,
  prepare,
  pages,
  finish,
});
