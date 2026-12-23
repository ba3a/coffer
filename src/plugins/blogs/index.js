/** The built-in plugin `blogs` (specs/plugins.md, section 14.1). */

import { definePlugin } from '../api.js';
import { newCommand } from './commands.js';
import { config, configAll } from './config.js';
import { discover } from './discover.js';
import { oldPostAddress, postKind } from './editor/kind.js';
import { postExtensions } from './extensions.js';
import { feedLinks, navEntries } from './nav.js';
import { pages } from './pages.js';
import { prepare } from './prepare.js';
import { BLOG_SURFACES } from './surfaces.js';

export default definePlugin({
  name: 'blogs',
  apiVersion: 1,
  instances: 'many',
  keys: ['blogs'],
  urlKeys: ['tags', 'series'],
  surfaces: BLOG_SURFACES,
  provides: ['posts'],
  extensions: { posts: postExtensions },
  extendedBy: '*',
  slots: { nav: navEntries, 'core.feeds': feedLinks },
  config,
  configAll,
  discover,
  prepare,
  pages,
  commands: { new: newCommand },
  editor: { kinds: { post: postKind }, redirect: oldPostAddress },
});
