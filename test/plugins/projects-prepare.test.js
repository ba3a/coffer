/**
 * The phases `prepare` and `pages` of the plugin `projects`, in a host that gives it the members of the build
 * (`ctx.engine` and the others) as stubs (specs/plugins.md, section 14.2).
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { createHost } from '../../src/plugins/host.js';
import projects from '../../src/plugins/projects/index.js';
import { stateOf } from '../../src/plugins/projects/state.js';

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
 * @param {{ instances?: number, section?: Record<string, string> }} [options] How many instances of the plugin the host
 * makes, and the keys that a section of the list form adds to their options.
 */
const hostOf = (root, { instances = 1, section = {} } = {}) => {
  /** What the plugin gave to the build. @type {{ pages: any[], manifest: [string, unknown][], claims: [string, any][], rendered: string[] }} */
  const given = { pages: [], manifest: [], claims: [], rendered: [] };
  const site = {
    id: 'main',
    title: 'Main',
    description: 'A site.',
    lang: 'en',
    urls: { projects: 'projects', docs: 'docs' },
    feeds: { limit: null },
    resolvedTypography: { enabled: false },
  };
  const engine = {
    site,
    cache: { root: join(root, '.cache') },
    pageImages: { createResolver: () => 'resolver' },
    links: {},
    buildInfo: {},
    writePage: (/** @type {any} */ page) => {
      given.pages.push(page);
      return `${page.url.slice(1)}index.html`;
    },
    nav: () => [],
    feedLinks: () => [],
    metaFor: (/** @type {object} */ page) => page,
    card: () => '/cards/x.png',
    hasString: () => false,
    feeds: [],
  };
  const options = { dir: join(root, 'projects'), latestPosts: 5, ...section };
  const host = createHost([projects], {}, {
    path: 'sites[0]',
    instances: Array.from({ length: instances }, (_, index) => ({ plugin: 'projects', id: index === 0 ? 'projects' : `more${index}`, options })),
    context: {
      settings: site,
      paths: { configDir: root, contentDir: root, outDir: join(root, 'out'), cacheDir: join(root, '.cache') },
      mode: { drafts: false, now: new Date(0), dev: false, edit: false },
      watch: () => {},
      t: (/** @type {string} */ key) => key,
      members: () => ({
        urls: { claim: (/** @type {string} */ url, /** @type {any} */ claim) => given.claims.push([url, claim]) },
        engine,
        templates: { basePath: '', render: (/** @type {string} */ name) => (given.rendered.push(name), '<html></html>') },
        manifest: { set: (/** @type {string} */ key, /** @type {unknown} */ value) => given.manifest.push([key, value]) },
        media: { pageAssets: () => ({}) },
      }),
    },
  });
  return { host, given };
};

describe('the phase prepare of the projects', () => {
  it('keeps the projects it read, and provides the service projects', async () => {
    const { host } = hostOf(siteDir());
    await host.runPhase('discover');
    await host.runPhase('prepare');
    const [service] = host.services('projects');
    assert.deepEqual(service.section, { id: 'projects', title: 'projects.title', url: '/projects/' });
    assert.deepEqual(service.showcase(), []);
  });

  it('fails with the error of the projects, as the build did', async () => {
    const root = siteDir();
    mkdirSync(join(root, 'projects', 'lathe'));
    writeFileSync(join(root, 'projects', 'lathe', 'project.yaml'), 'name: [\n');
    const { host } = hostOf(root);
    await host.runPhase('discover');
    await assert.rejects(host.runPhase('prepare'), (error) => error instanceof Error && error.name === 'ProjectError');
  });

  it('claims the address of the index with the words of its collisions', async () => {
    const { host, given } = hostOf(siteDir());
    await host.runPhase('discover');
    const [[url, claim]] = given.claims;
    assert.equal(url, '/projects/');
    assert.equal(claim.type, 'project-index');
    assert.equal(
      claim.inFile({ url, file: 'projects/index.html', others: ['post /projects/'] }),
      'the projects index /projects/ is written to projects/index.html, which post /projects/ also uses; rename the project folder or change "urls.projects" or the blog prefix',
    );
  });

  it('names the prefix of a section of a list in the collision of its index', async () => {
    // Every page of a blog claims its address, so no build writes a second page over the index: the claim is asked.
    const { host, given } = hostOf(siteDir(), { section: { id: 'games', prefix: 'projects' } });
    await host.runPhase('discover');
    const [[url, claim]] = given.claims;
    assert.equal(
      claim.inFile({ url, file: 'projects/index.html', others: ['post /projects/'] }),
      'the projects index /projects/ is written to projects/index.html, which post /projects/ also uses; rename the project folder or change the "prefix" of the projects section "games" or the blog prefix',
    );
  });
});

describe('the phase pages of the projects', () => {
  it('writes the index and gives the manifest an empty list, without projects', async () => {
    const { host, given } = hostOf(siteDir());
    await host.runPhase('discover');
    await host.runPhase('prepare');
    await host.runPhase('pages');
    assert.deepEqual(given.pages.map((page) => [page.url, page.type, page.title]), [['/projects/', 'project-index', 'projects.title']]);
    assert.deepEqual(given.rendered, ['project-index.njk']);
    assert.deepEqual(given.manifest, [['projects', []]]);
  });

  it('keeps what each instance read apart from the others', async () => {
    const { host } = hostOf(siteDir(), { instances: 2 });
    await host.runPhase('discover');
    await host.runPhase('prepare');
    const [first, second] = host.instances;
    assert.notEqual(stateOf({ instance: first }), stateOf({ instance: second }));
    assert.equal(stateOf({ instance: first }), stateOf({ instance: first }));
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
