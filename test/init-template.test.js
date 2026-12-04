import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

import { buildSites } from '../src/build.js';
import { checkOutput } from '../src/check/index.js';
import { loadConfig } from '../src/config.js';
import { TEMPLATE_DIR, TemplateError, listTemplateFiles, renderTemplate } from '../src/init/template.js';
import { readVersion } from '../src/version.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const NOW = new Date('2026-12-03T12:00:00Z');

const VALUES = { title: 'My blog', url: 'https://example.org', lang: 'en', timezone: 'UTC' };

const TARGETS = [
  '.gitattributes',
  '.gitignore',
  '.nvmrc',
  'bootstrap-deploy.cmd',
  'bootstrap-deploy.sh',
  'coffer.yaml',
  'content/blog/start-here/index.md',
  'content/blog/tags.yaml',
  'content/home.md',
  'package.json',
  'write.cmd',
  'write.sh',
];

/**
 * @param {(dir: string) => Promise<void> | void} body
 */
async function inTempDir(body) {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-template-'));
  try {
    await body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * @param {string} dir
 * @param {{ path: string, content: string | Buffer }[]} files
 */
function writeFiles(dir, files) {
  for (const file of files) {
    const target = join(dir, ...file.path.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.content);
  }
}

/**
 * @param {string} path
 * @param {Record<string, string>} [values]
 */
function rendered(path, values = VALUES) {
  const file = renderTemplate(values).find((entry) => entry.path === path);
  assert.ok(file, `${path} is not rendered`);
  return String(file.content);
}

test('the template lists its files under their target names', () => {
  const files = listTemplateFiles();
  assert.deepEqual(files.map((file) => file.target).sort(), TARGETS);
  const stored = Object.fromEntries(files.map((file) => [file.target, file.source]));
  assert.equal(stored['.gitignore'], '_gitignore');
  assert.equal(stored['.gitattributes'], '_gitattributes');
});

test('a rendered site builds and passes the check', async () => {
  await inTempDir(async (dir) => {
    writeFiles(dir, renderTemplate(VALUES));
    const config = loadConfig({ configPath: join(dir, 'coffer.yaml') });
    const out = join(dir, 'dist');
    const [site] = await buildSites(config, { out, now: NOW });
    assert.deepEqual(site.warnings, []);
    assert.equal(site.manifest.posts.length, 1);
    const checked = await checkOutput(config, { out });
    assert.deepEqual(checked.failures, []);
  });
});

test('the rendered package.json pins the release of this engine', () => {
  const site = JSON.parse(rendered('package.json'));
  assert.deepEqual(site.dependencies, { coffer: `git+https://github.com/ba3a/coffer.git#v${pkg.version}` });
  assert.equal(pkg.version, readVersion());
  assert.equal(site.private, true);
  assert.equal(site.type, 'module');
  assert.deepEqual(site.scripts, { build: 'coffer build', check: 'coffer check' });
  assert.deepEqual(site.engines, { node: pkg.engines.node });
});

test('the rendered configuration strips location and camera and has no optional blocks', async () => {
  const title = 'Say "hello": a {{url}} blog \\ #1';
  await inTempDir((dir) => {
    writeFiles(dir, renderTemplate({ ...VALUES, title, url: 'https://lathe.example', lang: 'de', timezone: 'Europe/Berlin' }));
    const text = readFileSync(join(dir, 'coffer.yaml'), 'utf8');
    const raw = parse(text);
    assert.deepEqual(Object.keys(raw), ['sites']);
    assert.equal(raw.sites.length, 1);
    const [site] = raw.sites;
    assert.deepEqual(site.location, { default: 'strip', camera: 'strip' });
    for (const key of ['deploy', 'analytics', 'media', 'theme']) assert.equal(key in site, false, key);
    assert.equal(site.blogs.length, 1);

    const config = loadConfig({ configPath: join(dir, 'coffer.yaml') });
    assert.equal(config.sites[0].id, 'blog');
    assert.equal(config.sites[0].title, title);
    assert.equal(config.sites[0].baseUrl, 'https://lathe.example');
    assert.equal(config.sites[0].lang, 'de');
    assert.equal(config.sites[0].timezone, 'Europe/Berlin');
    assert.equal(config.sites[0].blogs[0].dir, join(dir, 'content', 'blog'));

    const home = readFileSync(join(dir, 'content', 'home.md'), 'utf8');
    assert.equal(parse(home.split('---\n')[1]).title, title);
  });
});

test('the git files and the Node.js version match the repository', () => {
  assert.equal(rendered('.nvmrc'), readFileSync(join(root, '.nvmrc'), 'utf8'));
  const ignored = rendered('.gitignore').split('\n').filter((line) => line !== '' && !line.startsWith('#'));
  assert.deepEqual(ignored, ['node_modules/', 'dist/', '.cache/', '.coffer/']);
  const rules = (/** @type {string} */ text) => text.split(/\r?\n/).filter((line) => line !== '' && !line.startsWith('#'));
  const attributes = rules(rendered('.gitattributes'));
  assert.ok(attributes.includes('* text=auto eol=lf'));
  assert.ok(attributes.includes('*.cmd text eol=crlf'));
  const binary = rules(readFileSync(join(root, '.gitattributes'), 'utf8')).filter((line) => line.endsWith(' binary'));
  assert.deepEqual(attributes.filter((line) => line.endsWith(' binary')), binary);
});

test('an unknown placeholder is an error', async () => {
  await inTempDir((dir) => {
    writeFiles(dir, [{ path: 'coffer.yaml', content: 'title: {{nope}}\n' }]);
    assert.throws(() => renderTemplate(VALUES, { dir }), (error) => {
      assert.ok(error instanceof TemplateError);
      assert.match(error.message, /coffer\.yaml.*\{\{nope\}\}/);
      return true;
    });
  });
});

test('an unfilled placeholder is an error', () => {
  const { title: _title, ...values } = VALUES;
  assert.throws(() => renderTemplate(values), /\{\{title\}\} has no value/);
  assert.throws(() => renderTemplate({ ...VALUES, url: '' }), /\{\{url\}\} has no value/);
});

test('values are quoted in YAML and front matter, escaped in JSON and plain in text', async () => {
  await inTempDir((dir) => {
    writeFiles(dir, [
      { path: 'a.yaml', content: 't: {{title}}\n' },
      { path: 'b.md', content: '---\ntitle: {{title}}\n---\n\n{{title}}\n' },
      { path: 'c.json', content: '{ "t": "{{title}}" }\n' },
    ]);
    const files = Object.fromEntries(renderTemplate({ title: 'a "b"' }, { dir }).map((file) => [file.path, file.content]));
    assert.equal(files['a.yaml'], 't: "a \\"b\\""\n');
    assert.equal(files['b.md'], '---\ntitle: "a \\"b\\""\n---\n\na "b"\n');
    assert.equal(files['c.json'], '{ "t": "a \\"b\\"" }\n');
  });
});

test('every template file ships in the package', () => {
  const output = execSync('npm pack --dry-run --json --offline --ignore-scripts', {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const packed = new Set(JSON.parse(output)[0].files.map((/** @type {{ path: string }} */ file) => file.path));
  const sources = listTemplateFiles(TEMPLATE_DIR).map((file) => `templates/site/${file.source}`);
  assert.ok(sources.includes('templates/site/_gitignore'));
  assert.ok(sources.includes('templates/site/_gitattributes'));
  assert.deepEqual(sources.filter((source) => !packed.has(source)), []);
});
