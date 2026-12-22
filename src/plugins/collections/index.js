/** The built-in plugin `collections`: content types described in YAML (specs/plugins.md, section 10). */

import { relative } from 'node:path';

import { definePlugin, posix } from '../api.js';
import { config } from './config.js';
import { COLLECTION_SURFACES } from './surfaces.js';

export default definePlugin({
  name: 'collections',
  apiVersion: 1,
  instances: 'many',
  keys: ['collections'],
  surfaces: COLLECTION_SURFACES,
  config,
  // A configured collection must not be left out of the site without a word.
  discover(ctx) {
    const { id, options } = ctx.instance;
    ctx.report.error(
      posix(relative(ctx.paths.configDir, options.dir)),
      `collection "${id}": this version of coffer does not build collections yet; remove it from "collections", or add "collections" to "disable"`,
    );
  },
});
