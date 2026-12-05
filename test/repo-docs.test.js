// Guards the links and versions of the repository documents: relative links in
// README.md, CONTRIBUTING.md and docs/, the page list of docs/README.md, the
// version agreement of package.json, package-lock.json and the changelog, and
// that the package does not ship site/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/**
 * @param {string} name Path relative to the engine's root, with forward slashes.
 * @returns {string}
 */
const read = (name) => readFileSync(join(root, ...name.split('/')), 'utf8').replace(/\r\n/g, '\n');

/**
 * The relative link targets of a Markdown text: code is left out, and so are
 * addresses with a scheme and links within the same page.
 *
 * @param {string} markdown
 * @returns {string[]} Targets without any fragment.
 */
function relativeLinks(markdown) {
  const text = markdown.replace(/^(```|~~~)[\s\S]*?^\1/gm, '').replace(/`[^`\n]*`/g, '');
  /** @type {string[]} */
  const targets = [];
  for (const match of text.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = match[1];
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#')) continue;
    targets.push(target.split('#')[0]);
  }
  return targets;
}

/**
 * @param {string} file Path of a Markdown file relative to the engine's root.
 * @param {(target: string) => boolean} [only] Selects the links to check; all by default.
 * @returns {string[]} Problems, one per link that leads nowhere.
 */
function brokenLinks(file, only = () => true) {
  const dir = dirname(join(root, ...file.split('/')));
  return relativeLinks(read(file))
    .filter(only)
    .filter((target) => !existsSync(resolve(dir, decodeURIComponent(target))))
    .map((target) => `${file}: ${target}`);
}

/** @returns {string[]} The feature pages in docs/, without the index. */
function featurePages() {
  return readdirSync(join(root, 'docs')).filter((name) => name.endsWith('.md') && name !== 'README.md');
}

test('every relative link of README.md, CONTRIBUTING.md and docs/*.md resolves', () => {
  // Pages other than the index show example Markdown whose image links are illustrations,
  // so only their links to Markdown files are checked.
  const broken = [
    ...['README.md', 'docs/README.md', 'CONTRIBUTING.md'].flatMap((file) => brokenLinks(file)),
    ...featurePages().flatMap((page) => brokenLinks(`docs/${page}`, (target) => target.endsWith('.md'))),
  ];
  assert.deepEqual(broken, []);
});

/**
 * @param {string} markdown
 * @returns {string[]} The lines of all fenced code blocks.
 */
function codeLines(markdown) {
  return [...markdown.matchAll(/^```[^\n]*\n([\s\S]*?)^```$/gm)].flatMap((match) => match[1].split('\n'));
}

test('README.md and site/landing.md give the installer command of docs/init.md', () => {
  const documented = codeLines(read('docs/init.md')).filter((line) => line.startsWith('npx '));
  assert.equal(documented.length, 1, 'docs/init.md has one installer command');
  for (const file of ['README.md', 'site/landing.md']) {
    const given = codeLines(read(file)).filter((line) => /\bnpx\b.*\binit\b/.test(line));
    assert.deepEqual(given, documented, file);
  }
});

test('README.md starts a site with the installer, the launchers and the optional deployment', () => {
  const readme = read('README.md');
  assert.doesNotMatch(readme, /copy `example\/coffer\.yaml`/);
  for (const name of ['write.cmd', 'write.sh', 'bootstrap-deploy.cmd', 'bootstrap-deploy.sh']) {
    assert.ok(readme.includes(name), `README.md does not name ${name}`);
  }
  const requirements = /^## Requirements\n([\s\S]*?)^## /m.exec(readme)?.[1] ?? '';
  assert.match(requirements, /\bgit\b/i);
  assert.match(requirements, /`gh`.*deploy|deploy.*`gh`/i);
  const links = relativeLinks(readme);
  for (const page of ['docs/init.md', 'docs/deploy.md', 'docs/starter-content.md']) {
    assert.ok(links.includes(page), `README.md does not link ${page}`);
  }
});

test('README.md and site/landing.md say what to leave out of an upload by hand', () => {
  for (const [file, notes] of [['README.md', 'docs/urls.md'], ['site/landing.md', '../docs/urls.md']]) {
    const byHand = read(file)
      .split(/\n{2,}/)
      .filter((block) => /\bupload\b/i.test(block) && /\b(yourself|by hand|(an)?other host)\b/i.test(block));
    assert.ok(byHand.length > 0, `${file} does not say how to use another host`);
    for (const block of byHand) {
      assert.ok(block.includes('`dist/blog`'), `${file} does not name the folder to upload: ${block}`);
      assert.ok(block.includes('`.coffer-manifest.json`'), `${file} does not name the file to leave out: ${block}`);
      assert.ok(block.includes(`](${notes}#hosting-notes)`), `${file} does not link the hosting notes: ${block}`);
    }
  }
});

test('docs/README.md links every page of docs/ and only pages that exist', () => {
  const pages = featurePages();
  const index = relativeLinks(read('docs/README.md'));
  for (const page of pages) {
    assert.ok(index.includes(page), `docs/README.md does not link ${page}`);
  }
  for (const target of index) {
    if (target.startsWith('../')) continue;
    assert.ok(pages.includes(target), `docs/README.md links ${target}`);
  }
});

test('the version of package.json is the version of package-lock.json and of the newest released changelog section', () => {
  const version = JSON.parse(read('package.json')).version;
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, version);
  assert.equal(lock.packages[''].version, version);
  const newest = /^## (\d+\.\d+\.\d+) - /m.exec(read('CHANGELOG.md'));
  assert.ok(newest, 'the changelog has a released section');
  assert.equal(newest[1], version);
});

test('the package does not ship the website', () => {
  /** @type {string[]} */
  const files = JSON.parse(read('package.json')).files;
  assert.ok(files.every((entry) => !/^(\.\/)?site(\/|$)/.test(entry)), 'site/ is not in "files"');
});
