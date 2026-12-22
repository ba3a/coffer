/**
 * What the plugins of one site ask `coffer dev` to watch, without a build. A build asks too, as it runs; this is for
 * a site that was not built, or whose build stopped before every instance had asked.
 */

import { resolve } from 'node:path';

import { Report } from '../report.js';
import { coreSettings } from './builtin.js';
import { createHost } from './host.js';

/**
 * Runs `discover` of every instance and keeps the paths it watches. A problem of an instance is not reported here:
 * the build reports it.
 *
 * @param {import('../config.js').CofferConfig} config
 * @param {import('../config.js').SiteConfig} site
 * @returns {Promise<string[]>}
 */
export async function watchedByPlugins(config, site) {
  const plugins = config.plugins ?? [];
  /** @type {string[]} */
  const paths = [];
  const nothing = () => {};
  const host = createHost(plugins, { disable: site.disable }, {
    path: `sites[${config.sites.indexOf(site)}]`,
    instances: site.instances ?? [],
    context: {
      settings: coreSettings(site, plugins),
      paths: { configDir: config.dir, contentDir: site.contentDir, outDir: resolve(config.dir, 'dist', site.id), cacheDir: resolve(config.dir, '.cache') },
      mode: { drafts: true, now: new Date(), dev: true, edit: false },
      report: new Report(),
      watch: (path) => paths.push(path),
      members: () => ({ urls: { claim: nothing, claimPrefix: nothing }, links: { target: nothing } }),
    },
  });
  await host.beginPhase('discover').run(undefined, nothing);
  return paths;
}
