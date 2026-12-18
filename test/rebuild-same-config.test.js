/**
 * One loaded configuration is built more than once: by a caller of `buildSites`, and by the Publish check of
 * `coffer dev --edit`. A later build reads the content again; nothing of an earlier build stays.
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';

import { buildSites } from '../src/build.js';
import { loadConfig } from '../src/config.js';
import { pngBytes } from './helpers/media.js';

const root = mkdtempSync(join(tmpdir(), 'coffer-rebuild-'));
after(() => rmSync(root, { recursive: true, force: true }));

const NOW = new Date('2026-01-01T00:00:00Z');
const PNG = pngBytes(Buffer.alloc(16 * 16 * 4, 128), 16, 16);
const ICON = pngBytes(Buffer.alloc(128 * 128 * 4, 128), 128, 128);

/** A site with every built-in plugin and two projects sections. */
const CONFIG = `sites:
  - id: main
    baseUrl: https://example.org
    title: Main
    icon: assets/icon.png
    logo: assets/icon.png
    theme: theme
    blogs: [{ id: notes, dir: content/notes, prefix: notes }]
    projects:
      - { id: made, dir: content/made }
      - { id: games, dir: content/games, prefix: play }
`;

/** @param {string} dir @param {string} name @param {string} text */
const project = (dir, name, text) => ({
  [`${dir}/project.yaml`]: `name: ${name}\npitch: A ${name}.\nkind: game\nstatus: idea\ncard: card.png\nfeatured: true\n`,
  [`${dir}/index.md`]: `${text}\n`,
  [`${dir}/card.png`]: PNG,
});

/** @param {string} title @param {string} front */
const post = (title, front) => `---\ntitle: ${title}\ndate: 2025-01-01\n${front}\n---\n\nText.\n`;

/** @param {string} dir @param {Record<string, string | Buffer>} files */
function write(dir, files) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
}

function site() {
  const dir = mkdtempSync(join(root, 'site-'));
  write(dir, {
    'coffer.yaml': CONFIG,
    'theme/assets/icon.png': ICON,
    'content/cv.yaml': 'basics: { name: Ann }\n',
    'content/notes/one.md': post('One', 'projects: [tumble]'),
    ...project('content/made/lathe', 'Lathe', 'See [the game](project:tumble).'),
    ...project('content/games/tumble', 'Tumble', 'About.'),
  });
  return dir;
}

/** @param {string} dir */
const load = (dir) => loadConfig({ configPath: join(dir, 'coffer.yaml') });

/**
 * @param {ReturnType<typeof load>} config
 * @param {string} out
 */
async function build(config, out) {
  const [result] = await buildSites(config, { out, now: NOW });
  return /** @type {NonNullable<typeof result>} */ (result);
}

/** Every file of an output folder, by its path. @param {string} dir @returns {Map<string, Buffer>} */
const filesOf = (dir) =>
  new Map(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .sort()
      .map((file) => [file.slice(dir.length).replaceAll('\\', '/'), readFileSync(file)]),
  );

describe('a second build of one loaded configuration', () => {
  it('writes what a build of a newly loaded configuration writes', async () => {
    const dir = site();
    const config = load(dir);
    await build(config, join(dir, 'first'));

    write(dir, {
      // A new project, with a link; a new name; a new link target; a changed post and CV.
      ...project('content/games/kite', 'Kite', 'See [the lathe](project:lathe).'),
      ...project('content/made/lathe', 'Big Lathe', 'See [the kite](project:kite).'),
      'content/notes/one.md': post('One again', 'projects: [kite]'),
      'content/cv.yaml': 'basics: { name: Bea }\n',
    });
    rmSync(join(dir, 'content/games/tumble'), { recursive: true });

    const again = await build(config, join(dir, 'again'));
    assert.deepEqual(
      again.manifest.projects.map((entry) => [entry.slug, entry.section]),
      [['lathe', 'made'], ['kite', 'games']],
    );
    const lathe = readFileSync(join(again.outDir, 'made/lathe/index.html'), 'utf8');
    assert.match(lathe, /Big Lathe/);
    assert.match(lathe, /href="\/play\/kite\/"/);
    assert.match(readFileSync(join(again.outDir, 'play/kite/index.html'), 'utf8'), /href="\/made\/lathe\/"/);

    const fresh = await build(load(dir), join(dir, 'fresh'));
    const [made, expected] = [filesOf(again.outDir), filesOf(fresh.outDir)];
    assert.deepEqual([...made.keys()], [...expected.keys()]);
    // `builtAt` is the time of the wall clock.
    const text = (/** @type {Buffer | undefined} */ bytes) => bytes?.toString().replace(/"builtAt": "[^"]*"/g, '');
    for (const [file, bytes] of expected) {
      // The zip of the DOCX has the time of its making.
      if (!file.endsWith('.docx')) assert.equal(text(made.get(file)), text(bytes), file);
    }
  });

  it('checks the slugs of the sections again', async () => {
    const dir = site();
    const config = load(dir);
    await build(config, join(dir, 'first'));
    write(dir, project('content/games/lathe', 'Other', 'About.'));
    await assert.rejects(build(config, join(dir, 'again')), /the project "lathe" is also in the section "made"/);
  });

  it('gets the configuration as it was loaded, since a build does not write to it', async () => {
    const dir = site();
    const config = load(dir);
    const loaded = structuredClone(config.sites);
    await build(config, join(dir, 'first'));
    assert.deepStrictEqual(config.sites, loaded);
  });
});
