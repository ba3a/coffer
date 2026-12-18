/**
 * The plugin `projects`: its configuration, its post field, the address of its
 * index (specs/plugins.md, section 14.2).
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';

import { buildSites } from '../../src/build.js';
import { ConfigError, loadConfig, normalizeConfig } from '../../src/config.js';
import { RESERVED_OUTPUT_NAMES } from '../../src/plugins/api.js';
import projects from '../../src/plugins/projects/index.js';
import { pngBytes } from '../helpers/media.js';

const BASE = { id: 'main', baseUrl: 'https://example.org', title: 'Main' };

/** @param {Record<string, unknown>} site */
const configOf = (site) => normalizeConfig({ sites: [{ ...BASE, ...site }] }, { file: resolve('/work/coffer.yaml') });

/** @param {Record<string, unknown>} site @returns {string[]} */
const errorsOf = (site) => {
  try {
    configOf(site);
  } catch (error) {
    assert.ok(error instanceof ConfigError, String(error));
    return error.errors.map((line) => line.replace('coffer.yaml: ', ''));
  }
  return assert.fail('expected a ConfigError');
};

describe('the projects plugin', () => {
  it('declares what the specification gives it', () => {
    assert.equal(projects.name, 'projects');
    assert.equal(projects.instances, 'many');
    assert.equal(projects.shortForm, true);
    assert.deepEqual(projects.keys, ['projects']);
    assert.deepEqual(projects.urlKeys, ['projects', 'docs']);
    assert.deepEqual(Object.keys(projects.surfaces), ['project-page', 'landing-file', 'guide', 'readme-section', 'press-kit-short', 'press-kit-long']);
    assert.deepEqual(projects.uses, [{ name: 'posts', optional: true }]);
    assert.deepEqual(projects.provides, ['projects']);
    assert.deepEqual(Object.keys(projects.slots), ['nav']);
  });

  it('makes one instance of the short form, with the id of the plugin, and the options the site keeps', () => {
    const [site] = configOf({ projects: { dir: 'content/projects', latestPosts: 3 } }).sites;
    assert.deepEqual(site.projects, { dir: resolve('/work/content/projects'), latestPosts: 3 });
    const own = (site.instances ?? []).filter((/** @type {any} */ instance) => instance.plugin === 'projects');
    assert.deepEqual(own.map((/** @type {any} */ instance) => [instance.id, instance.options]), [['projects', site.projects]]);
  });

  it('has no instance without the key, and the site has no projects', () => {
    const [site] = configOf({}).sites;
    assert.equal(site.projects, null);
    assert.deepEqual((site.instances ?? []).filter((/** @type {any} */ instance) => instance.plugin === 'projects'), []);
  });

  it('keeps the messages of the configuration', () => {
    assert.deepEqual(errorsOf({ projects: {} }), ['sites[0].projects.dir: is required']);
    assert.deepEqual(errorsOf({ projects: 'here' }), ['sites[0].projects: must be a mapping']);
    assert.deepEqual(errorsOf({ projects: { dir: 'content/projects', colour: 1 } }), [
      'sites[0].projects.colour: unknown key (expected one of: dir, latestPosts)',
    ]);
    assert.deepEqual(errorsOf({ projects: { dir: 'content/projects', latestPosts: 51 } }), [
      'sites[0].projects.latestPosts: must be a whole number from 0 to 50',
    ]);
    assert.deepEqual(errorsOf({ urls: { projects: '', docs: 7 } }), ['sites[0].urls.projects: must not be empty', 'sites[0].urls.docs: must be a string']);
    assert.deepEqual(errorsOf({ projects: { dir: 'content/projects' }, urls: { projects: 'img' } }), [
      `sites[0].urls.projects: "img" is a name the build writes itself (${RESERVED_OUTPUT_NAMES.join(', ')}); choose another prefix`,
    ]);
  });

  it('refuses a list of two sections, and drops no entry silently', () => {
    assert.deepEqual(errorsOf({ projects: [{ id: 'made', dir: 'content/projects' }, { id: 'games', dir: 'content/games' }] }), [
      'sites[0].projects: a list of 2 projects sections is not supported yet; give one section',
    ]);
  });

  it('lists the problems of the section before those of the blogs that it collides with', () => {
    assert.deepEqual(errorsOf({ blogs: [{ id: 'made' }], projects: { dir: 'content/projects', latestPosts: -1 } }), [
      'sites[0].projects.latestPosts: must be a whole number from 0 to 50',
      'sites[0].urls.projects: collides with the prefix of blog "made"',
    ]);
  });

  it('keeps the key of a disabled plugin out of the site, and warns', () => {
    const [site] = configOf({ disable: ['projects'], projects: { dir: 'content/projects' }, urls: { projects: 'p' } }).sites;
    assert.equal(site.projects, null);
    assert.deepEqual(site.configWarnings, [
      'sites[0].projects: not used, because the plugin "projects" is disabled',
      'sites[0].urls.projects: not used, because the plugin "projects" is disabled',
    ]);
  });
});

const root = mkdtempSync(join(tmpdir(), 'coffer-projects-plugin-'));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

/**
 * Builds a site with a blog and one project; the post names `box`.
 *
 * @param {string} site More keys of the site.
 * @param {string} [front] More front matter of the post.
 */
async function build(site, front = 'projects: [box]\n') {
  const dir = mkdtempSync(join(root, 'site-'));
  const files = {
    'coffer.yaml': `sites:\n  - id: main\n    baseUrl: https://example.org\n    title: Main\n    blogs: [{ id: notes, dir: content/notes }]\n${site}`,
    'content/notes/one.md': `---\ntitle: One\ndate: 2025-01-01\n${front}---\n\nText.\n`,
    'content/projects/box/project.yaml': 'name: Box\npitch: A box.\nkind: game\nstatus: idea\ncard: card.png\n',
    'content/projects/box/index.md': 'About the box.\n',
    'content/projects/box/card.png': pngBytes(Buffer.alloc(16 * 16 * 4, 128), 16, 16),
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  const [result] = await buildSites(loadConfig({ configPath: join(dir, 'coffer.yaml') }), { out: join(dir, 'dist') });
  return /** @type {NonNullable<typeof result>} */ (result);
}

/** @param {Promise<unknown>} run @returns {Promise<string[]>} */
async function errorsOfBuild(run) {
  try {
    await run;
  } catch (error) {
    assert.ok(error instanceof Error && 'errors' in error, `expected a build error, got ${error}`);
    return /** @type {string[]} */ (error.errors);
  }
  return assert.fail('the build should have failed');
}

describe('the post field projects', () => {
  it('lets a post name a project of the site', async () => {
    const result = await build('    projects: { dir: content/projects }\n');
    assert.ok(result.manifest.pages.some((page) => page.url === '/notes/one/'));
  });

  it('fails the build for a post that names a project when the site has none', async () => {
    assert.deepEqual(await errorsOfBuild(build('')), ["content/notes/one.md projects: unknown project 'box' (the site has no projects)"]);
  });

  it('fails the same way when the plugin is disabled, and does not drop the name', async () => {
    const site = '    disable: [projects]\n    projects: { dir: content/projects }\n';
    assert.deepEqual(await errorsOfBuild(build(site)), ["content/notes/one.md projects: unknown project 'box' (the site has no projects)"]);
  });

  it('refuses a value that is no list of slugs, with the key and the place', async () => {
    const site = '    projects: { dir: content/projects }\n';
    assert.deepEqual(await errorsOfBuild(build(site, 'projects: box\n')), ['content/notes/one.md projects: must be a list']);
    assert.deepEqual(await errorsOfBuild(build(site, 'projects: [box, 3]\n')), ['content/notes/one.md projects[1]: must be a string']);
    assert.deepEqual(await errorsOfBuild(build(site, 'projects: [Box]\n')), [
      'content/notes/one.md projects[0]: "Box" must be the slug of a project (lower-case letters, digits, "-" and "_", starting with a letter or a digit)',
    ]);
  });
});

/**
 * Builds a site of the given files and keys, and reads what it wrote.
 *
 * @param {{ site?: string, blogs?: boolean, files?: Record<string, string> }} [options] More keys of the site; whether it has a blog with a post about `box`; more files.
 */
async function buildPlain({ site = '', blogs = true, files = {} } = {}) {
  const dir = mkdtempSync(join(root, 'plain-'));
  const all = {
    'coffer.yaml': `sites:\n  - id: main\n    baseUrl: https://example.org\n    title: Main\n${blogs ? '    blogs: [{ id: notes, dir: content/notes }]\n' : ''}    projects: { dir: content/projects }\n${site}`,
    'content/notes/one.md': '---\ntitle: One\ndate: 2025-01-01\nprojects: [box]\n---\n\nText.\n',
    'content/projects/box/project.yaml': 'name: Box\npitch: A box.\nkind: game\nstatus: idea\ncard: card.png\n',
    'content/projects/box/index.md': 'About the box.\n',
    'content/projects/box/card.png': pngBytes(Buffer.alloc(16 * 16 * 4, 128), 16, 16),
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  const [result] = await buildSites(loadConfig({ configPath: join(dir, 'coffer.yaml') }), { out: join(dir, 'dist') });
  const made = /** @type {NonNullable<typeof result>} */ (result);
  return { ...made, read: (/** @type {string} */ file) => readFileSync(join(made.outDir, file), 'utf8') };
}

describe('the pages of the projects', () => {
  it('build on a site with projects and no blogs, with no feed of a project', async () => {
    const built = await buildPlain({ blogs: false });
    assert.deepEqual(built.manifest.pages.filter((page) => page.url.startsWith('/made/')).map((page) => [page.url, page.type]), [
      ['/made/', 'project-index'],
      ['/made/box/', 'project'],
    ]);
    assert.deepEqual(built.manifest.projects.map((project) => [project.slug, project.url, project.feed, project.posts]), [['box', '/made/box/', null, []]]);
    assert.deepEqual(built.manifest.feeds, []);
    assert.match(built.read('made/box/index.html'), /About the.box/);
    assert.match(built.read('made/index.html'), /href="\/made\/box\/"/);
    assert.match(built.read('index.html'), /<a href="\/made\/">/);
  });

  it('list the posts of a project, give it a feed and add its block to a post', async () => {
    const built = await buildPlain();
    const [project] = built.manifest.projects;
    assert.deepEqual([project.posts, project.feed], [['/notes/one/'], '/made/box/feed.xml']);
    assert.deepEqual(
      built.manifest.feeds.filter((feed) => feed.type === 'project').map((feed) => [feed.url, feed.project, feed.blog, feed.entries]),
      [['/made/box/feed.xml', 'box', null, 1]],
    );
    assert.match(built.read('notes/one/index.html'), /href="\/made\/box\/"/);
    assert.match(built.read('made/box/index.html'), /One/);
    assert.match(built.read('made/box/feed.xml'), /<title>One<\/title>/);
  });

  it('name the project, the file and the blog when a blog takes the address of the page', async () => {
    const files = { 'content/other/two.md': '---\ntitle: Two\ndate: 2025-01-01\n---\n\nText.\n' };
    const site = '    blogs: [{ id: notes, dir: content/notes }, { id: other, dir: content/other, prefix: made/box }]\n';
    assert.deepEqual(await errorsOfBuild(buildPlain({ site, blogs: false, files })), [
      'content/projects/box/project.yaml the project page /made/box/ is written to made/box/index.html, which blog-index /made/box/ also uses; rename the project folder or change "urls.projects" or the blog prefix',
    ]);
  });

  it('say which projects exist when a post names another one', async () => {
    const files = { 'content/notes/one.md': '---\ntitle: One\ndate: 2025-01-01\nprojects: [ghost]\n---\n\nText.\n' };
    assert.deepEqual(await errorsOfBuild(buildPlain({ files })), ["content/notes/one.md projects: unknown project 'ghost' (registered: box)"]);
  });
});

/**
 * Builds a site that fails and returns every error of its report, as `file message`, in the order they were reported.
 *
 * @param {{ site?: string, files: Record<string, string> }} options
 * @returns {Promise<string[]>}
 */
async function reportedErrors({ site = '', files }) {
  const dir = mkdtempSync(join(root, 'order-'));
  const all = {
    'coffer.yaml': `sites:\n  - id: main\n    baseUrl: https://example.org\n    title: Main\n    blogs: [{ id: notes, dir: content/notes }]\n    projects: { dir: content/projects }\n${site}`,
    'content/projects/box/project.yaml': 'name: Box\npitch: A box.\nkind: game\nstatus: idea\ncard: card.png\n',
    'content/projects/box/index.md': 'About the box.\n',
    'content/projects/box/card.png': pngBytes(Buffer.alloc(16 * 16 * 4, 128), 16, 16),
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  /** @type {import('../../src/report.js').ReportData | undefined} */
  let data;
  await assert.rejects(buildSites(loadConfig({ configPath: join(dir, 'coffer.yaml') }), { out: join(dir, 'dist'), onReport: (report) => (data = report) }));
  return (data?.errors ?? []).map((issue) => `${issue.file ?? ''} ${issue.message}`.trim());
}

describe('the order of the errors of the posts and the projects', () => {
  const ghost = "content/notes/one/index.md projects: unknown project 'ghost' (registered: box)";

  it('reports a project that no project has before the map problems of the post', async () => {
    const errors = await reportedErrors({
      files: { 'content/notes/one/index.md': '---\ntitle: One\ndate: 2025-01-01\nprojects: [ghost]\n---\n\n::map{tracks="gone.gpx"}\n' },
    });
    assert.equal(errors.filter((error) => error === ghost).length, 1, errors.join('\n'));
    assert.equal(errors.length, 2, errors.join('\n'));
    assert.equal(errors[0], ghost);
    assert.match(errors[1], /::map tracks: "gone\.gpx"/);
  });

  it('keeps a project that no project has when the icon of the site is wrong', async () => {
    const errors = await reportedErrors({
      site: '    icon: missing.png\n',
      files: { 'content/notes/one/index.md': '---\ntitle: One\ndate: 2025-01-01\nprojects: [ghost]\n---\n\nText.\n' },
    });
    assert.deepEqual(errors.slice(0, 1), [ghost]);
    assert.match(errors.join('\n'), /icon: "missing\.png" is not in the output/);
  });
});
