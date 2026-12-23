/**
 * The projects sections (specs/plugins.md, sections 14.2 and 15.2): the list form of the `projects` key, one section
 * per entry. The plan names this file `sections.test.js`; it keeps the name it was made with.
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';

import { buildSites } from '../../src/build.js';
import { ConfigError, loadConfig, normalizeConfig } from '../../src/config.js';
import { run } from '../../src/cli.js';
import { watchedPaths } from '../../src/dev.js';
import { watchedByPlugins } from '../../src/plugins/watch.js';
import { RESERVED_OUTPUT_NAMES } from '../../src/plugins/api.js';
import { rebuildNeeded } from '../../src/rebuild-needed.js';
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

  it('refuses two sections with one prefix, also in other letter case', () => {
    const message = ['sites[0].projects[1].prefix: duplicates sites[0].projects[0].prefix'];
    assert.deepEqual(errorsOf({ projects: [{ id: 'a', dir: 'content/a', prefix: 'x' }, { id: 'b', dir: 'content/b', prefix: 'x' }] }), message);
    assert.deepEqual(errorsOf({ projects: [{ id: 'a', dir: 'content/a' }, { id: 'b', dir: 'content/b', prefix: 'a' }] }), message);
    assert.deepEqual(errorsOf({ projects: [{ id: 'a', dir: 'content/a' }, { id: 'b', dir: 'content/b', prefix: 'A' }] }), message);
  });

  it('reports a written urls.projects once, also with no section', () => {
    const message = 'sites[0].urls.projects: not used with a list of projects sections; give each section a "prefix"';
    assert.deepEqual(errorsOf({ projects: [], urls: { projects: '' } }), [message]);
    assert.deepEqual(errorsOf({ projects: [{ id: 'a', dir: 'content/a' }], urls: { projects: 7 } }), [message]);
  });

  it('keeps every section, in the order of the list, and names each that collides with a blog', () => {
    const projects = [{ id: 'made', dir: 'content/made' }, { id: 'games', dir: 'content/games', prefix: 'play' }];
    const site = load({ projects });
    assert.deepEqual(site.instances.filter((/** @type {any} */ i) => i.plugin === 'projects').map((/** @type {any} */ i) => i.id), ['made', 'games']);
    assert.equal(site.urls.projects, 'made');
    assert.deepEqual(errorsOf({ projects, blogs: [{ id: 'notes', dir: 'content/notes', prefix: 'play' }] }), [
      'sites[0].projects[1].prefix: collides with the prefix of blog "notes"',
    ]);
    // With the plugin off the key is not used, and the warning says so.
    const off = load({ disable: ['projects'], projects });
    assert.equal(off.projects, null);
    assert.equal(off.configWarnings.length, 1);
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

/** A project folder of the kind `game`, with a text. @param {string} dir @param {string} name @param {string} [more] */
const game = (dir, name, more = '') => ({
  [`${dir}/project.yaml`]: `name: ${name}\npitch: A ${name}.\nkind: game\nstatus: idea\ncard: card.png\nfeatured: true\n${more}`,
  [`${dir}/index.md`]: `About ${name}.\n`,
  [`${dir}/card.png`]: pngBytes(Buffer.alloc(16 * 16 * 4, 128), 16, 16),
});

const BLOG = '    blogs: [{ id: notes, dir: content/notes, prefix: notes }]\n';
const TWO = '    projects:\n      - { id: made, dir: content/made }\n      - { id: games, dir: content/games, prefix: play, title: My games, latestPosts: 1 }\n';

/** @param {string} title @param {string} date @param {string} front */
const post = (title, date, front) => `---\ntitle: ${title}\ndate: ${date}\n${front}\n---\n\nText.\n`;

/** @param {Record<string, string | Buffer>} files @param {string} [keys] @param {string} [projects] */
async function buildTwo(files = {}, keys = BLOG, projects = TWO) {
  return build(projects, keys, {
    ...game('content/made/lathe', 'Lathe', 'tag: shared\n'),
    ...game('content/games/tumble', 'Tumble', 'tag: shared\n'),
    'content/notes/one.md': post('One', '2025-01-01', 'projects: [tumble]'),
    'content/notes/two.md': post('Two', '2025-01-02', 'tags: [shared]'),
    ...files,
  });
}

/** @param {Promise<unknown>} run @returns {Promise<string[]>} */
const failuresOf = async (run) => {
  try {
    await run;
  } catch (error) {
    return /** @type {{ errors: string[] }} */ (error).errors;
  }
  return assert.fail('expected the build to fail');
};

describe('building two sections', () => {
  /** @type {Awaited<ReturnType<typeof build>>} */
  let built;
  before(async () => {
    built = await buildTwo();
  });

  it('writes an index and the pages of each at its prefix, with its title', () => {
    assert.deepEqual(
      built.manifest.pages.filter((page) => page.type.startsWith('project')).map((page) => [page.url, page.type]),
      [['/made/', 'project-index'], ['/made/lathe/', 'project'], ['/play/', 'project-index'], ['/play/tumble/', 'project']],
    );
    assert.match(built.read('made/index.html'), /<title>Projects[^<]*<\/title>/);
    assert.match(built.read('play/index.html'), /<title>My games/);
    assert.doesNotMatch(built.read('play/index.html'), /href="\/made\/lathe\/"/);
    assert.match(built.read('play/tumble/index.html'), /class="all-projects"><a href="\/play\/"/);
  });

  it('has a nav entry for each, in the order of the sections', () => {
    const nav = /<nav[^>]*>([\s\S]*?)<\/nav>/.exec(built.read('index.html'))?.[1] ?? '';
    assert.match(nav, /href="\/made\/"[^>]*>\s*Projects[\s\S]*href="\/play\/"[^>]*>\s*My games/);
  });

  it('lists every project in the manifest, sections in config order, with "section"', () => {
    assert.deepEqual(
      built.manifest.projects.map((project) => [project.slug, project.section, project.url]),
      [['lathe', 'made', '/made/lathe/'], ['tumble', 'games', '/play/tumble/']],
    );
  });

  it('takes the showcase and its link from the first section', () => {
    const home = built.read('index.html');
    assert.match(home, /href="\/made\/lathe\/"/);
    assert.doesNotMatch(home, /href="\/play\/tumble\/"/);
    assert.match(home, /class="all-projects"><a href="\/made\/"/);
  });

  it('lets a post be about a project of any section, with the blocks and feeds of all', () => {
    const one = built.read('notes/one/index.html');
    assert.match(one, /href="\/play\/tumble\/"/);
    assert.match(one, /href="\/play\/tumble\/feed\.xml"/);
    assert.doesNotMatch(one, /href="\/made\/lathe\/"/);
    // A tag that two sections share gives both blocks, in the order of the sections.
    const two = built.read('notes/two/index.html');
    assert.ok(two.indexOf('/made/lathe/feed.xml') !== -1 && two.indexOf('/made/lathe/feed.xml') < two.indexOf('/play/tumble/feed.xml'), two);
    assert.match(built.read('play/tumble/feed.xml'), /One/);
  });

  it('applies latestPosts to its own section', () => {
    const latest = (/** @type {string} */ html) => [...html.matchAll(/href="\/notes\/(one|two)\/"/g)].map((found) => found[1]);
    assert.deepEqual(latest(built.read('play/tumble/index.html')), ['two']);
    assert.deepEqual(latest(built.read('made/lathe/index.html')), ['two']);
  });

  it('lists every registered project for a post that names none of them', async () => {
    const lines = await failuresOf(buildTwo({ 'content/notes/one.md': post('One', '2025-01-01', 'projects: [nope]') }));
    assert.ok(lines.some((line) => line.endsWith("projects: unknown project 'nope' (registered: lathe, tumble)")), lines.join('\n'));
  });

  it('refuses a slug that two sections have', async () => {
    const lines = await failuresOf(buildTwo(game('content/games/lathe', 'Other')));
    assert.equal(lines.length, 1, lines.join('\n'));
    const [first, second] = [/content[\\/]made[\\/]lathe[\\/]project\.yaml/, /content[\\/]games[\\/]lathe[\\/]project\.yaml/];
    const found = /^(.*): the project "lathe" is also in the section "made" \((.*)\); rename one of the folders$/.exec(lines[0]);
    assert.match(found?.[1] ?? lines[0], second);
    assert.match(found?.[2] ?? '', first);
  });

  it('names the problems of every section at once', async () => {
    const lines = await failuresOf(
      buildTwo({ 'content/made/bad/project.yaml': 'name: Bad\n', 'content/games/worse/project.yaml': 'name: Worse\n' }),
    );
    assert.ok(lines.some((line) => /made[\\/]bad/.test(line)) && lines.some((line) => /games[\\/]worse/.test(line)), lines.join('\n'));
  });

  it('resolves a project link in a guide of an earlier section to a later one', async () => {
    const made = await buildTwo({
      'content/made/box/project.yaml': 'name: Box\npitch: A box.\nkind: tool\nstatus: idea\ncard: card.png\nrepo: https://github.com/me/box\ndocs:\n  source: { path: ../../../tool }\n  guides:\n    - { dir: docs }\n',
      'content/made/box/index.md': 'About.\n',
      'content/made/box/card.png': pngBytes(Buffer.alloc(16 * 16 * 4, 128), 16, 16),
      'tool/docs/start.md': '# Start\n\nSee [the game](project:tumble).\n',
    });
    assert.match(made.read('made/box/docs/start/index.html'), /href="\/play\/tumble\/"/);
    assert.match(made.read('made/box/docs/index.html'), /<li><a href="\/made\/">Projects</);
  });

  it('keeps the CV collision message for the index of a later section', async () => {
    const run = buildTwo({ 'content/cv.yaml': 'basics: { name: Ann }\n' }, `${BLOG}    urls: { cv: play }\n`);
    await assert.rejects(run, /the CV page \/play\/ is at the address of a blog or of the projects; set "urls\.cv"/);
  });
});

describe('the commands', () => {
  /** A site whose two sections each have a tool with a git docs source. @returns {string} Its configuration file. */
  const site = (/** @type {string} */ games = 'engine') => {
    const dir = mkdtempSync(join(root, 'commands-'));
    const tool = (/** @type {string} */ name) =>
      `name: ${name}\npitch: A tool.\nkind: tool\nstatus: idea\ncard: card.png\nrepo: https://github.com/me/${name}\ndocs:\n  source: { git: 'https://github.com/me/${name}.git', ref: main }\n  guides:\n    - { dir: docs }\n`;
    const files = {
      'coffer.yaml': `sites:\n  - id: main\n    baseUrl: https://docs.example.net\n    title: Main\n    projects: [{ id: made, dir: content/made }, { id: games, dir: content/games }]\n`,
      'content/made/lathe/project.yaml': tool('lathe'),
      'content/made/lathe/index.md': 'About.\n',
      'content/made/lathe/card.png': 'x',
      [`content/games/${games}/project.yaml`]: tool(games),
      [`content/games/${games}/index.md`]: 'About.\n',
      [`content/games/${games}/card.png`]: 'x',
    };
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    return join(dir, 'coffer.yaml');
  };

  /** @param {string} file */
  const ask = (file) => {
    /** @type {string[]} */
    const asked = [];
    const git = {
      exec: async (/** @type {string[]} */ args) => {
        asked.push(args.find((arg) => arg.startsWith('https://')) ?? '');
        return { code: 0, stdout: `${'a'.repeat(40)}\trefs/heads/main\n`, stderr: '', timedOut: false };
      },
    };
    const http = { fetch: async () => new Response(JSON.stringify({ builtAt: '2026-01-01T00:00:00.000Z', engineVersion: '1', sources: {}, nextScheduledAt: null })) };
    return { asked, run: rebuildNeeded({ config: loadConfig({ configPath: file }), http, git }) };
  };

  it('rebuild-needed asks the sources of every section', async () => {
    const { asked, run } = ask(site());
    const answer = await run;
    assert.deepEqual([...new Set(asked)].sort(), ['https://github.com/me/engine.git', 'https://github.com/me/lathe.git'], JSON.stringify(answer));
  });

  it('docs fetch reads every section', async () => {
    const out = { text: '', add: (/** @type {string} */ text) => { out.text += text; } };
    await run(['docs', 'fetch', '--config', site(), '--project', 'nope'], { out: out.add, err: out.add });
    assert.match(out.text, /no project "nope" with a docs source \(2 project\(s\) read\)/);
  });

  it('refuse a slug that two sections have', async () => {
    const file = site('lathe');
    await assert.rejects(ask(file).run, /the project "lathe" is also in the section "made"/);
    const out = { text: '', add: (/** @type {string} */ text) => { out.text += text; } };
    assert.equal(await run(['docs', 'fetch', '--config', file], { out: out.add, err: out.add }), 1);
    assert.match(out.text, /the project "lathe" is also in the section "made"/);
  });
});

describe('the watch list', () => {
  it('has the folder of every section', async () => {
    const file = resolve('/work/coffer.yaml');
    const config = normalizeConfig({ sites: [{ ...BASE, projects: [{ id: 'a', dir: 'content/a' }, { id: 'b', dir: 'content/b' }] }] }, { file });
    const paths = watchedPaths(config, await watchedByPlugins(config, config.sites[0]));
    assert.ok(paths.includes(resolve('/work/content/a')) && paths.includes(resolve('/work/content/b')), paths.join('\n'));
  });
});
