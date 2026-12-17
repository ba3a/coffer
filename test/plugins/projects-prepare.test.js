/**
 * The phase `prepare` of the plugin `projects`: it reads the projects and hands them to the build through the
 * temporary service `projects-build` (specs/plugins.md, section 14.2).
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { definePlugin } from '../../src/plugins/api.js';
import { createHost } from '../../src/plugins/host.js';
import projects from '../../src/plugins/projects/index.js';
import { PROJECTS_BUILD_SERVICE } from '../../src/plugins/projects/prepare.js';

const roots = /** @type {string[]} */ ([]);
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** @returns {string} A folder for the projects, with the folder of the site around it. */
const siteDir = () => {
  const root = mkdtempSync(join(tmpdir(), 'coffer-projects-prepare-'));
  roots.push(root);
  mkdirSync(join(root, 'projects'));
  return root;
};

/**
 * @param {string} root
 * @param {Record<string, unknown> | null} service What the build gives; null for a host without it.
 */
const hostOf = (root, service) => {
  /** @type {any[]} */
  const plugins = [projects];
  if (service !== null) {
    plugins.push(
      definePlugin({
        name: 'coffer-build',
        apiVersion: 1,
        instances: 'one',
        provides: [PROJECTS_BUILD_SERVICE],
        prepare: (/** @type {any} */ ctx) => ctx.services.provide(PROJECTS_BUILD_SERVICE, service),
      }),
    );
  }
  const options = { dir: join(root, 'projects'), latestPosts: 5 };
  return createHost(plugins, {}, {
    path: 'sites[0]',
    instances: [{ plugin: 'projects', id: 'projects', options }, ...(service === null ? [] : [{ plugin: 'coffer-build', id: 'coffer-build', options: undefined }])],
    context: {
      settings: { id: 'main', urls: { projects: 'projects', docs: 'docs' } },
      paths: { configDir: root, contentDir: root, outDir: join(root, 'out'), cacheDir: join(root, '.cache') },
      mode: { drafts: false, now: new Date(0), dev: false, edit: false },
      watch: () => {},
      t: (/** @type {string} */ key) => key,
      members: () => ({ urls: { claim: () => {} } }),
    },
  });
};

describe('the phase prepare of the projects', () => {
  it('gives the build the projects it read, with the documentation it prepared', async () => {
    const root = siteDir();
    /** @type {any} */
    let taken;
    const host = hostOf(root, {
      core: { pageImages: { createResolver: () => 'resolver' }, links: {}, buildInfo: {} },
      cacheRoot: join(root, '.cache'), docsOptions: {},
      take: (/** @type {unknown} */ value) => {
        taken = value;
      },
    });
    await host.runPhase('discover');
    await host.runPhase('prepare');
    assert.deepEqual(taken.projects, []);
    assert.equal(taken.docsFetched.size, 0);
    assert.equal(taken.docsPrepared.size, 0);
    assert.equal(taken.referencePrepared.size, 0);
  });

  it('fails with the error of the projects, as the build did', async () => {
    const root = siteDir();
    mkdirSync(join(root, 'projects', 'lathe'));
    writeFileSync(join(root, 'projects', 'lathe', 'project.yaml'), 'name: [\n');
    const host = hostOf(root, { core: { pageImages: { createResolver: () => null }, buildInfo: {} }, cacheRoot: join(root, '.cache'), docsOptions: {}, take: () => {} });
    await host.runPhase('discover');
    await assert.rejects(host.runPhase('prepare'), (error) => error instanceof Error && error.name === 'ProjectError');
  });

  it('prepares nothing in a host without the service of the build', async () => {
    const host = hostOf(siteDir(), null);
    await host.runPhase('discover');
    await host.runPhase('prepare');
  });
});

describe('the phase pages of the projects', () => {
  it('runs without projects and without the service of the build', async () => {
    const host = hostOf(siteDir(), null);
    await host.runPhase('discover');
    await host.runPhase('prepare');
    await host.runPhase('pages');
  });
});

describe('the build', () => {
  const source = readFileSync(fileURLToPath(new URL('../../src/build.js', import.meta.url)), 'utf8');

  it('has no docs, reference or guide code', () => {
    for (const word of ['prepareDocs', 'prepareReferences', 'fetchDocsSources', 'generateReference', 'planGuides', 'resolveGuideLinks', 'fillReadmeSections', 'readSection', 'renderText']) {
      assert.ok(!source.includes(word), `src/build.js still has ${word}`);
    }
  });

  it('has no press kit and no project picture code', () => {
    for (const word of ['preparePressKit', 'makeProjectPicture', 'publishProjectFile', 'PRESS_KIT_DIR', 'publishBrandFiles', 'readLanding', 'loadProjects(']) {
      assert.ok(!source.includes(word), `src/build.js still has ${word}`);
    }
  });
});
