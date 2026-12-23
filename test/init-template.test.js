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
import { run } from '../src/cli.js';
import { loadConfig } from '../src/config.js';
import { problemsTitle } from '../src/editor/assets/problems.js';
import { SHOTS } from '../scripts/screenshots.js';
import { TEMPLATE_DIR, TemplateError, listTemplateFiles, renderTemplate } from '../src/init/template.js';
import { ReportError } from '../src/report.js';
import { readVersion } from '../src/version.js';

/** The manual posts of the new site, newest first, with words that each one must cover. */
const POSTS = [
  { slug: 'start-here', title: 'Start here', covers: ['write.cmd', 'sh write.sh', 'editor', 'Publish', 'bootstrap-deploy', 'In a git repository, when `package-lock.json`', '`package.json` too'] },
  { slug: 'write-a-post', title: 'Write a post', covers: ['title:', 'date:', 'tags:', 'draft: true', 'Scheduled', 'New post'] },
  { slug: 'add-photos', title: 'Add photos', covers: ['Drop', '+ Add images', 'Insert', ':::carousel', 'Alt text', 'Decorative'] },
  {
    slug: 'what-your-photos-reveal',
    title: 'What your photos reveal',
    covers: ['strip', 'coarse', 'keep', 'camera', 'git', 'Drafts', 'repository', 'optional', 'media:', 'coffer media push', 'A video that a post shows from its folder', '`tracks` list'],
  },
  {
    slug: 'put-the-site-online',
    title: 'Put the site online',
    covers: ['bootstrap-deploy.cmd', 'sh bootstrap-deploy.sh', 'gh auth login', 'git config --global user.email', 'baseUrl', 'private', 'Account, Cloudflare Pages, Edit', 'no other permission', 'Account ID', 'Actions minutes', '60 days', '"Actions" tab'],
  },
  {
    slug: 'when-something-fails',
    title: 'When something fails',
    covers: ['broken link', 'npm run build', 'npx coffer dev --edit --open', 'git restore package.json package-lock.json', 'gh run list --workflow deploy.yml', 'gh run list --workflow refresh.yml', '**Refresh**', 'scheduled post', 'under the preview', 'gh run view', 'gh run rerun', '--replace-secrets', 'npm ci', 'npx coffer deploy verify'],
  },
  {
    slug: 'update-coffer',
    title: 'Update coffer',
    covers: ['package.json', '#v', 'npm install', 'node_modules/coffer/CHANGELOG.md', 'npm run build', 'npm run check', 'package-lock.json', 'write.cmd', 'bootstrap-deploy'],
  },
];

const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const NOW = new Date('2026-12-03T12:00:00Z');

const VALUES = { title: 'My blog', url: 'https://example.org', lang: 'en', timezone: 'UTC' };

/** The screenshots that scripts/screenshots.js puts into the post folders. */
const SCREENSHOTS = SHOTS.map((shot) => `content/blog/${shot.post}/${shot.file}`);

const TARGETS = [
  ...SCREENSHOTS,
  '.gitattributes',
  '.gitignore',
  '.nvmrc',
  'bootstrap-deploy.cmd',
  'bootstrap-deploy.sh',
  'coffer.yaml',
  'content/blog/add-photos/index.md',
  'content/blog/put-the-site-online/index.md',
  'content/blog/start-here/index.md',
  'content/blog/tags.yaml',
  'content/blog/update-coffer/index.md',
  'content/blog/what-your-photos-reveal/index.md',
  'content/blog/when-something-fails/index.md',
  'content/blog/write-a-post/index.md',
  'content/home.md',
  'package.json',
  'write.cmd',
  'write.sh',
].sort();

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

/**
 * Builds and checks a rendered site; it must have no failure and no warning.
 *
 * @param {string} dir
 */
async function buildAndCheck(dir) {
  const config = loadConfig({ configPath: join(dir, 'coffer.yaml') });
  const out = join(dir, 'dist');
  const [site] = await buildSites(config, { out, now: NOW });
  assert.deepEqual(site.warnings, []);
  const checked = await checkOutput(config, { out });
  assert.deepEqual(checked.failures, []);
  assert.deepEqual(checked.warnings, []);
  return site;
}

test('a rendered site builds and passes the check without a warning', async () => {
  await inTempDir(async (dir) => {
    writeFiles(dir, renderTemplate(VALUES));
    const site = await buildAndCheck(dir);
    assert.equal(site.manifest.posts.length, POSTS.length);
  });
});

test('the manual posts cover their topics, newest first', () => {
  const dates = POSTS.map(({ slug, title, covers }) => {
    const text = rendered(`content/blog/${slug}/index.md`);
    const [, head, ...rest] = text.split('---\n');
    const front = parse(head);
    const body = rest.join('---\n');
    assert.equal(front.title, title);
    assert.ok(front.summary, `${slug} has no summary`);
    assert.notEqual(front.draft, true);
    assert.ok(new Date(front.date) < NOW, `${slug} is not published`);
    for (const words of covers) assert.ok(body.includes(words), `${slug} does not mention ${words}`);
    return String(front.date);
  });
  assert.deepEqual([...dates].sort().reverse(), dates);
  assert.equal(new Set(dates).size, dates.length);
});

/** An image of the folder of the post: `![alt](file "caption")`. */
const LOCAL_IMAGE_RE = /!\[([^\]]*)\]\(([\w-]+\.webp)(?: "[^"]*")?\)/g;

/**
 * @param {string} slug
 * @returns {string} The text of a post without its code samples.
 */
const prose = (slug) =>
  rendered(`content/blog/${slug}/index.md`)
    .replace(/^```[\s\S]*?^```/gm, '')
    .replace(/`[^`\n]*`/g, '');

test('each post shows its screenshots, with alt text', () => {
  for (const { slug } of POSTS) {
    const images = [...prose(slug).matchAll(LOCAL_IMAGE_RE)];
    const expected = SHOTS.filter((shot) => shot.post === slug).map((shot) => shot.file);
    assert.deepEqual(images.map((image) => image[2]).sort(), expected.sort(), slug);
    for (const [, alt, file] of images) assert.ok(alt.trim().length >= 20, `${slug}/${file} needs alt text`);
  }
});

test('the photo post shows a carousel of its screenshots', () => {
  const carousel = /^:::carousel\[[^\]]+\]\n([\s\S]*?)^:::$/m.exec(prose('add-photos'));
  assert.ok(carousel, 'add-photos shows no carousel');
  const files = [...carousel[1].matchAll(LOCAL_IMAGE_RE)].map((image) => image[2]);
  assert.deepEqual(files, ['deck.webp', 'insert-dialog.webp', 'site-carousel.webp']);
});

test('a scheduled post is published without its draft mark', () => {
  const scheduled = rendered('content/blog/write-a-post/index.md').split('## Scheduled posts')[1];
  assert.ok(scheduled.includes('**Remove draft and publish**'));
});

test('the deployment post quotes every question of coffer deploy setup, in order', async () => {
  await inTempDir(async (dir) => {
    writeFiles(dir, renderTemplate(VALUES));
    /** @type {string[]} */
    const questions = [];
    const yes = (/** @type {string} */ question) => {
      questions.push(question);
      // Everything is confirmed but the last change, which would need a real push.
      return Promise.resolve(question !== 'Commit and push?');
    };
    /** @type {import('../src/deploy/prompt.js').Prompt} */
    const prompt = {
      ask(question, fallback) {
        questions.push(question);
        if (question.startsWith('Address')) return Promise.resolve('https://my-blog.pages.dev');
        return Promise.resolve(fallback === undefined ? 'my-blog' : '');
      },
      confirm: yes,
      askSecret(question) {
        questions.push(question);
        return Promise.resolve('made-up-value');
      },
    };
    /** @type {import('../src/deploy/strategy.js').CommandRunner} */
    const runner = async (command, args) => {
      const line = [command, ...args].join(' ');
      const answer = (/** @type {number} */ code, stdout = '', stderr = '') => ({ code, stdout, stderr });
      if (line === 'git rev-parse --show-prefix') return answer(128, '', 'fatal: not a git repository\n');
      if (line === 'git symbolic-ref --short -q HEAD') return answer(0, 'main\n');
      if (line === 'git rev-parse --verify --quiet HEAD') return answer(1);
      if (line === 'gh secret list --json name' || line.endsWith('pages project list --json')) return answer(0, '[]');
      if (line.startsWith('git ls-files -z')) return answer(0, 'coffer.yaml\0');
      if (line === 'npm install') writeFileSync(join(dir, 'package-lock.json'), '{}\n');
      return answer(0);
    };
    let err = '';
    await run(
      ['deploy', 'setup', '--config', join(dir, 'coffer.yaml')],
      { out: () => {}, err: (text) => void (err += text) },
      { deploy: { env: {}, runner, prompt } },
    );
    assert.equal(questions.at(-1), 'Commit and push?', err);

    const post = rendered('content/blog/put-the-site-online/index.md');
    let from = 0;
    for (const question of questions) {
      const at = post.indexOf(question, from);
      assert.ok(at >= 0, `the post does not quote, in order: ${question}`);
      from = at + question.length;
    }
  });
});

test('the sample of a broken link is what the build prints', async () => {
  const text = rendered('content/blog/when-something-fails/index.md');
  const sample = /^(content\/blog\/([\w-]+)\/index\.md):(\d+):1 broken link '([^']+)'$/m.exec(text);
  assert.ok(sample, 'the post shows no broken link');
  const [line, , slug, row, target] = sample;
  await inTempDir(async (dir) => {
    writeFiles(dir, renderTemplate(VALUES));
    const head = '---\ntitle: A box\ndate: 2026-01-10\n---\n';
    const body = `${'\n'.repeat(Number(row) - head.split('\n').length)}[the bowl](${target})\n`;
    writeFiles(dir, [{ path: `content/blog/${slug}/index.md`, content: head + body }]);
    await assert.rejects(buildAndCheck(dir), (error) => {
      assert.ok(error instanceof ReportError);
      assert.ok(error.message.includes(line), error.message);
      return true;
    });
  });
});

test('the failure post names the problems panel by its visible heading', () => {
  const text = rendered('content/blog/when-something-fails/index.md');
  /** @type {import('../src/editor/problems.js').Problem} */
  const problem = { kind: 'error', message: 'broken link' };
  for (const problems of [[problem], [problem, problem]]) {
    assert.ok(text.includes(`**${problemsTitle(problems, 'post')}**`), problemsTitle(problems, 'post'));
  }
  // The label of the panel is not shown on the screen.
  assert.ok(!text.includes('Problems of this post'));
});

test('the update post shows the pin of the new site', () => {
  const pin = JSON.parse(rendered('package.json')).dependencies.coffer;
  assert.ok(rendered('content/blog/update-coffer/index.md').includes(`"coffer": "${pin}"`));
});

test('docs/starter-content.md names every manual post', () => {
  const page = readFileSync(join(root, 'docs', 'starter-content.md'), 'utf8');
  for (const { slug, title } of POSTS) {
    assert.ok(page.includes(title), `${title} is missing`);
    assert.ok(page.includes(slug), `${slug} is missing`);
  }
});

test('docs/init.md lists every file that init writes', () => {
  const page = readFileSync(join(root, 'docs', 'init.md'), 'utf8').replace(/\r\n/g, '\n');
  const list = /^## What it writes\n\n```\n([\s\S]*?)\n```$/m.exec(page);
  assert.ok(list, 'docs/init.md has no list of files');
  assert.deepEqual(list[1].split('\n').sort(), TARGETS);
});

test('no page of the new site links to a post', () => {
  for (const file of renderTemplate(VALUES).filter((entry) => entry.path.endsWith('.md'))) {
    // Code samples are not links, and neither is an image of the folder of the post.
    const text = String(file.content).replace(/^```[\s\S]*?^```/gm, '').replace(/`[^`\n]*`/g, '').replace(LOCAL_IMAGE_RE, '');
    assert.doesNotMatch(text, /\]\(|\]\[|^\[[^\]]+\]:|<a\s/m, `${file.path} has a link`);
  }
});

for (const { slug } of POSTS) {
  test(`the site still builds after the post ${slug} is deleted`, async () => {
    await inTempDir(async (dir) => {
      writeFiles(dir, renderTemplate(VALUES));
      rmSync(join(dir, 'content', 'blog', slug), { recursive: true });
      const site = await buildAndCheck(dir);
      assert.equal(site.manifest.posts.length, POSTS.length - 1);
    });
  });
}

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
