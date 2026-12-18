/**
 * The list form of the `projects` key (specs/plugins.md, section 14.2): one section per entry, and a refusal of
 * two or more until the build can write them.
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';

import { buildSites } from '../../src/build.js';
import { ConfigError, loadConfig, normalizeConfig } from '../../src/config.js';
import { RESERVED_OUTPUT_NAMES } from '../../src/plugins/api.js';
import { pngBytes } from '../helpers/media.js';

const BASE = { id: 'main', baseUrl: 'https://example.org', title: 'Main' };

/** @param {Record<string, unknown>} site */
const load = (site) => /** @type {any} */ (normalizeConfig({ sites: [{ ...BASE, ...site }] }, { file: resolve('/work/coffer.yaml') }).sites[0]);

/** @param {Record<string, unknown>} site @returns {string[]} */
const errorsOf = (site) => {
  try {
    load(site);
  } catch (error) {
    assert.ok(error instanceof ConfigError, String(error));
    return error.errors.map((line) => line.replace('coffer.yaml: ', ''));
  }
  return assert.fail('expected a ConfigError');
};

const root = mkdtempSync(join(tmpdir(), 'coffer-sections-'));
after(() => rmSync(root, { recursive: true, force: true }));

describe('the short form', () => {
  it('is one section with the id "projects", and its output has no new key', () => {
    const site = load({ projects: { dir: 'content/projects', latestPosts: 3 }, urls: { projects: 'built' } });
    assert.deepEqual(site.projects, { dir: resolve('/work/content/projects'), latestPosts: 3 });
    assert.equal(site.urls.projects, 'built');
    assert.deepEqual(site.instances.filter((/** @type {any} */ i) => i.plugin === 'projects').map((/** @type {any} */ i) => i.id), ['projects']);
  });

  it('keeps its messages, also for a value that is no mapping or list', () => {
    assert.deepEqual(errorsOf({ projects: 'here' }), ['sites[0].projects: must be a mapping']);
    assert.deepEqual(errorsOf({ projects: 5 }), ['sites[0].projects: must be a mapping']);
    assert.deepEqual(errorsOf({ projects: { id: 'x', dir: 'content/p' } }), ['sites[0].projects.id: unknown key (expected one of: dir, latestPosts)']);
    assert.deepEqual(errorsOf({ projects: { dir: 'content/p', prefix: 'x' } }), ['sites[0].projects.prefix: unknown key (expected one of: dir, latestPosts)']);
  });
});

describe('the list form', () => {
  it('takes one section with its id, prefix, title and latestPosts', () => {
    const site = load({ projects: [{ id: 'games', dir: 'content/games', prefix: 'play', title: 'Games', latestPosts: 2 }] });
    assert.deepEqual(site.projects, { id: 'games', dir: resolve('/work/content/games'), prefix: 'play', title: 'Games', latestPosts: 2 });
    assert.equal(site.urls.projects, 'play');
  });

  it('gives the id as the prefix by default, and the UI string as the title', () => {
    const site = load({ projects: [{ id: 'made', dir: 'content/made' }] });
    assert.deepEqual(site.projects, { id: 'made', dir: resolve('/work/content/made'), prefix: 'made', latestPosts: 5 });
    assert.equal(load({ projects: [{ id: 'games', dir: 'content/games' }] }).urls.projects, 'games');
  });

  it('is no section for an empty list, and a docs prefix is still checked', () => {
    const site = load({ projects: [] });
    assert.equal(site.projects, null);
    assert.deepEqual(errorsOf({ projects: [], urls: { docs: '' } }), ['sites[0].urls.docs: must not be empty']);
  });

  it('refuses urls.projects, whatever the value', () => {
    const message = 'sites[0].urls.projects: not used with a list of projects sections; give each section a "prefix"';
    assert.deepEqual(errorsOf({ projects: [{ id: 'a', dir: 'content/a' }], urls: { projects: 'x' } }), [message]);
    assert.deepEqual(errorsOf({ projects: [{ id: 'a', dir: 'content/a' }], urls: { projects: 'made' } }), [message]);
    // A disabled plugin does not use the key, and the build warns about it.
    const site = load({ disable: ['projects'], projects: [{ id: 'a', dir: 'content/a' }], urls: { projects: 'x' } });
    assert.equal(site.projects, null);
  });

  it('reports the id like the other lists', () => {
    assert.deepEqual(errorsOf({ projects: [{ dir: 'content/a' }] }), ['sites[0].projects[0].id: is required']);
    assert.deepEqual(errorsOf({ projects: [{ id: 'a', dir: 'content/a' }, { id: 'a', dir: 'content/b', prefix: 'b' }] }), [
      'sites[0].projects[1].id: duplicates sites[0].projects[0].id',
      'sites[0].projects: a list of 2 projects sections is not supported yet; give one section',
    ]);
    assert.deepEqual(errorsOf({ projects: ['x'] }), ['sites[0].projects[0]: must be a mapping']);
  });

  it('reports the keys and values of a section with their path', () => {
    assert.deepEqual(errorsOf({ projects: [{ id: 'a' }] }), ['sites[0].projects[0].dir: is required']);
    assert.deepEqual(errorsOf({ projects: [{ id: 'a', dir: 'content/a', colour: 1 }] }), [
      'sites[0].projects[0].colour: unknown key (expected one of: id, dir, prefix, title, latestPosts)',
    ]);
    assert.deepEqual(errorsOf({ projects: [{ id: 'a', dir: 'content/a', latestPosts: 99 }] }), [
      'sites[0].projects[0].latestPosts: must be a whole number from 0 to 50',
    ]);
    assert.deepEqual(errorsOf({ projects: [{ id: 'a', dir: 'content/a', title: '' }] }), ['sites[0].projects[0].title: must be a non-empty string']);
    assert.deepEqual(errorsOf({ projects: [{ id: 'a', dir: 'content/a', prefix: 3 }] }), ['sites[0].projects[0].prefix: must be a string']);
    assert.deepEqual(errorsOf({ contentDir: 'content', projects: [{ id: 'a', dir: 'elsewhere/a' }] }), [
      'sites[0].projects[0].dir: must be a folder inside contentDir: the links and images of a project page are resolved against the content directory, and a folder outside it cannot be reached',
    ]);
  });

  it('applies the rules of urls.projects to each prefix', () => {
    const [problem] = errorsOf({ projects: [{ id: 'a', dir: 'content/a', prefix: '' }] });
    assert.match(problem, /^sites\[0\]\.projects\[0\]\.prefix: /);
    // A name such as `_redirects` is no valid address, so the rule of the address reports it first.
    for (const name of RESERVED_OUTPUT_NAMES.filter((entry) => !entry.startsWith('_'))) {
      assert.deepEqual(errorsOf({ projects: [{ id: 'a', dir: 'content/a', prefix: `${name}/x` }] }), [
        `sites[0].projects[0].prefix: "${name}" is a name the build writes itself (${RESERVED_OUTPUT_NAMES.join(', ')}); choose another prefix`,
      ]);
    }
    assert.deepEqual(errorsOf({ projects: [{ id: 'assets', dir: 'content/a' }] }), [
      `sites[0].projects[0].prefix: "assets" is a name the build writes itself (${RESERVED_OUTPUT_NAMES.join(', ')}); choose another prefix`,
    ]);
  });

  it('refuses a prefix that is a blog prefix, and takes the default urls.projects that equals one', () => {
    const blogs = [{ id: 'notes', dir: 'content/notes', prefix: 'play' }];
    assert.deepEqual(errorsOf({ blogs, projects: [{ id: 'games', dir: 'content/games', prefix: 'play' }] }), [
      'sites[0].projects[0].prefix: collides with the prefix of blog "notes"',
    ]);
    // `urls.projects` is not used, so its default `made` does not collide with a blog of that prefix.
    load({ blogs: [{ id: 'made', dir: 'content/notes' }], projects: [{ id: 'games', dir: 'content/games' }] });
    // The plugin is off: no address is claimed.
    load({ disable: ['projects'], blogs, projects: [{ id: 'games', dir: 'content/games', prefix: 'play' }] });
  });

  it('refuses two sections with one prefix, and keeps the message of the id for the other', () => {
    assert.deepEqual(
      errorsOf({ projects: [{ id: 'a', dir: 'content/a', prefix: 'x' }, { id: 'b', dir: 'content/b', prefix: 'x' }] }),
      ['sites[0].projects[1].prefix: duplicates sites[0].projects[0].prefix', 'sites[0].projects: a list of 2 projects sections is not supported yet; give one section'],
    );
    assert.deepEqual(errorsOf({ projects: [{ id: 'a', dir: 'content/a' }, { id: 'b', dir: 'content/b', prefix: 'a' }] }), [
      'sites[0].projects[1].prefix: duplicates sites[0].projects[0].prefix',
      'sites[0].projects: a list of 2 projects sections is not supported yet; give one section',
    ]);
  });

  it('refuses two or more valid sections: none is dropped', () => {
    assert.deepEqual(errorsOf({ projects: [{ id: 'a', dir: 'content/a' }, { id: 'b', dir: 'content/b' }] }), [
      'sites[0].projects: a list of 2 projects sections is not supported yet; give one section',
    ]);
    assert.deepEqual(errorsOf({ projects: [{ id: 'a', dir: 'content/a' }, { id: 'b', dir: 'content/b' }, { id: 'c', dir: 'content/c' }] }), [
      'sites[0].projects: a list of 3 projects sections is not supported yet; give one section',
    ]);
    // With the plugin off the key is not used, and the warning says so.
    const site = load({ disable: ['projects'], projects: [{ id: 'a', dir: 'content/a' }, { id: 'b', dir: 'content/b' }] });
    assert.equal(site.projects, null);
    assert.equal(site.configWarnings.length, 1);
  });
});

/**
 * @param {string} projects The `projects` key of the site.
 * @param {string} [urls] More keys of the site.
 * @param {Record<string, string>} [more] More files of the site; `project.yaml` of the one project gets the text of the key `docs`.
 */
async function build(projects, urls = '', { docs = '', ...more } = {}) {
  const dir = mkdtempSync(join(root, 'site-'));
  const files = {
    'coffer.yaml': `sites:\n  - id: main\n    baseUrl: https://example.org\n    title: Main\n${projects}${urls}`,
    // Only a tool may have documentation.
    'content/projects/box/project.yaml': `name: Box\npitch: A box.\nkind: ${docs === '' ? 'game' : 'tool'}\nstatus: idea\ncard: card.png\n${docs === '' ? '' : `repo: https://github.com/me/box\n${docs}`}`,
    'content/projects/box/index.md': 'About the box.\n',
    'content/projects/box/card.png': pngBytes(Buffer.alloc(16 * 16 * 4, 128), 16, 16),
    ...more,
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  const [result] = await buildSites(loadConfig({ configPath: join(dir, 'coffer.yaml') }), { out: join(dir, 'dist') });
  const made = /** @type {NonNullable<typeof result>} */ (result);
  return { ...made, read: (/** @type {string} */ file) => readFileSync(join(made.outDir, file), 'utf8') };
}

describe('building a list of one section', () => {
  it('writes the pages at the prefix, with the title in the index and the navigation', async () => {
    const built = await build('    projects:\n      - { id: games, dir: content/projects, prefix: play, title: My games }\n');
    assert.deepEqual(
      built.manifest.pages.filter((page) => page.url.startsWith('/play/')).map((page) => [page.url, page.type]),
      [['/play/', 'project-index'], ['/play/box/', 'project']],
    );
    assert.equal(built.manifest.pages.some((page) => page.url.startsWith('/made/')), false);
    assert.match(built.read('play/index.html'), /<title>My games/);
    assert.match(built.read('play/index.html'), /<a [^>]*href="\/play\/"[^>]*>\s*My games/);
  });

  it('writes the same files as the short form with the same prefix', async () => {
    const short = await build('    projects: { dir: content/projects }\n', '    urls: { projects: play }\n');
    const listed = await build('    projects: [{ id: games, dir: content/projects, prefix: play }]\n');
    assert.deepEqual(listed.manifest.pages.map((page) => page.url), short.manifest.pages.map((page) => page.url));
    assert.equal(listed.read('play/box/index.html'), short.read('play/box/index.html'));
    assert.equal(listed.read('play/index.html'), short.read('play/index.html'));
  });
});

const DOCS = {
  docs: 'docs:\n  source: { path: ../../../tool }\n  guides:\n    - { dir: docs }\n',
  'tool/docs/start.md': '# Start\n\nText.\n',
};

describe('the documentation breadcrumb', () => {
  const crumb = (/** @type {string} */ html) => /<nav class="docs-breadcrumbs"[^>]*>\s*<ol>\s*<li><a href="([^"]*)">([^<]*)</.exec(html)?.slice(1);

  it('has the title of the section, and the UI string without one', async () => {
    const titled = await build('    projects: [{ id: games, dir: content/projects, prefix: play, title: My games }]\n', '', DOCS);
    assert.deepEqual(crumb(titled.read('play/box/docs/index.html')), ['/play/', 'My games']);
    const plain = await build('    projects: [{ id: games, dir: content/projects, prefix: play }]\n', '', DOCS);
    assert.deepEqual(crumb(plain.read('play/box/docs/index.html')), ['/play/', 'Projects']);
  });
});

describe('a collision of a list section', () => {
  const PROJECTS = '    projects: [{ id: games, dir: content/projects, prefix: play }]\n';
  const ADVICE = 'rename the project folder or change the "prefix" of the projects section "games" or the blog prefix';
  const POST = '---\ntitle: Play\ndate: 2025-01-01\n---\n\nText.\n';

  /**
   * @param {string} blogs The `blogs` key of the site.
   * @param {Record<string, string>} files
   * @returns {Promise<string[]>} The messages of the failed build.
   */
  const collisionsOf = async (blogs, files) => {
    try {
      await build(PROJECTS, blogs, files);
    } catch (error) {
      return /** @type {{ errors: string[] }} */ (error).errors.filter((line) => line.includes(' is written to '));
    }
    return assert.fail('expected the build to fail');
  };

  /** @param {string[]} lines @param {string} page */
  const assertAdvice = (lines, page) => {
    const line = lines.find((entry) => entry.includes(page));
    assert.ok(line?.endsWith(ADVICE), lines.join('\n'));
    assert.doesNotMatch(lines.join('\n'), /urls\.projects/);
  };

  it('names the prefix of the section for a project page and a documentation page', async () => {
    const blogs = '    blogs: [{ id: a, dir: content/a, prefix: play/box }, { id: b, dir: content/b, prefix: play/box/docs }]\n';
    const lines = await collisionsOf(blogs, { ...DOCS, 'content/a/one.md': POST, 'content/b/two.md': POST });
    assertAdvice(lines, 'the project page /play/box/ ');
    assertAdvice(lines, 'the documentation page /play/box/docs/ ');
  });
});
