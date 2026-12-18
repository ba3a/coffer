import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

import { BuildError, DEPLOY_EXCLUDES, MANIFEST_FILE_NAME, buildSites } from '../src/build.js';
import { parseBuildArgs, run } from '../src/cli.js';
import { ConfigError, loadConfig } from '../src/config.js';
import { PostError } from '../src/plugins/blogs/posts.js';
import { postUrl } from '../src/plugins/blogs/urls.js';
import * as engine from '../src/index.js';

const NOW = new Date('2026-06-01T12:00:00Z');

/**
 * Writes a tree of files, runs `body` with its root, and removes the tree.
 *
 * @template T
 * @param {Record<string, string>} files Relative path (forward slashes) to content.
 * @param {(root: string) => Promise<T>} body
 * @returns {Promise<T>}
 */
async function inTree(files, body) {
  const root = mkdtempSync(join(tmpdir(), 'coffer-build-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      const target = join(root, ...name.split('/'));
      mkdirSync(join(target, '..'), { recursive: true });
      writeFileSync(target, content);
    }
    return await body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/**
 * @param {string} extra Extra lines for the blog entry, indented by six spaces.
 * @returns {string}
 */
function configYaml(extra = '') {
  return [
    'sites:',
    '  - id: demo',
    '    baseUrl: https://demo.example',
    '    typography: { enabled: false }',
    '    lang: en',
    '    title: Demo',
    '    contentLicense: Some rights reserved',
    '    blogs:',
    '      - { id: notes, dir: notes, prefix: log, title: Notes }',
    extra,
    '',
  ].join('\n');
}

/**
 * @param {string} title
 * @param {string} date
 * @param {string} [extra] More front matter lines.
 * @returns {string}
 */
function post(title, date, extra = '') {
  return `---\ntitle: ${title}\ndate: ${date}\n${extra}---\n\nSome words in the body of ${title}.\n`;
}

const sixWeeks = '2026-04-20';

test('the blog index lists published posts newest first with date, summary and reading time', async () => {
  await inTree(
    {
      'coffer.yaml': configYaml(),
      'notes/old.md': post('Old post', '2025-01-05', 'summary: The old one.\n'),
      'notes/new.md': post('New post', sixWeeks, 'summary: The new one.\n'),
      'notes/middle.md': post('Middle post', '2025-09-30'),
    },
    async (root) => {
      const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
        out: join(root, 'out'),
        now: NOW,
      });
      const html = readFileSync(join(result.outDir, 'log', 'index.html'), 'utf8');
      const titles = [...html.matchAll(/<h2><a href="[^"]+">([^<]+)<\/a><\/h2>/g)].map((m) => m[1]);
      assert.deepEqual(titles, ['New post', 'Middle post', 'Old post']);
      assert.match(html, /<time datetime="2026-04-20">Apr 20, 2026<\/time>/);
      assert.match(html, /<p class="post-summary">The new one\.<\/p>/);
      assert.match(html, /1 minute/);
      assert.match(html, /<link rel="stylesheet" href="\/assets\/coffer\.css">/);
      assert.deepEqual(
        result.manifest.pages.map((entry) => entry.url),
        ['/', '/404.html', '/log/', '/log/middle/', '/log/new/', '/log/old/', '/log/search/', '/log/tags/'],
      );
    },
  );
});

test('a post URL depends on the blog prefix and the slug only', async () => {
  await inTree(
    {
      'coffer.yaml': configYaml(),
      'notes/same-slug.md': post('Tagged', '2020-02-02', 'tags: [a/b, c]\n'),
    },
    async (root) => {
      const config = loadConfig({ configPath: join(root, 'coffer.yaml') });
      const first = await buildSites(config, { out: join(root, 'out'), now: NOW });
      assert.equal(first[0].manifest.posts[0].url, '/log/same-slug/');
      assert.ok(existsSync(join(root, 'out', 'demo', 'log', 'same-slug', 'index.html')));

      writeFileSync(
        join(root, 'notes', 'same-slug.md'),
        post('Tagged', '2025-12-24', 'tags: [x/y/z]\n'),
      );
      const second = await buildSites(config, { out: join(root, 'out'), now: NOW });
      assert.equal(second[0].manifest.posts[0].url, '/log/same-slug/');
      assert.equal(postUrl(config.sites[0].blogs[0], 'same-slug'), '/log/same-slug/');
    },
  );
});

test('a blog without a prefix writes its posts and index at the site root', async () => {
  await inTree(
    {
      'coffer.yaml': configYaml().replace('prefix: log', "prefix: ''"),
      'notes/hello.md': post('Hello', '2025-05-05'),
    },
    async (root) => {
      const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
        out: join(root, 'out'),
        now: NOW,
      });
      assert.ok(existsSync(join(result.outDir, 'hello', 'index.html')));
      assert.ok(existsSync(join(result.outDir, 'index.html')));
      assert.equal(result.manifest.posts[0].url, '/hello/');
    },
  );
});

test('a rebuild removes what an earlier build left behind', async () => {
  await inTree(
    {
      'coffer.yaml': configYaml(),
      'notes/draft-one.md': post('Draft one', '2025-05-05', 'draft: true\n'),
      'notes/kept.md': post('Kept', '2025-05-06'),
    },
    async (root) => {
      const config = loadConfig({ configPath: join(root, 'coffer.yaml') });
      const out = join(root, 'out');
      const preview = await buildSites(config, { out, now: NOW, drafts: true });
      assert.ok(existsSync(join(preview[0].outDir, 'log', 'draft-one', 'index.html')));
      const normal = await buildSites(config, { out, now: NOW });
      assert.equal(existsSync(join(normal[0].outDir, 'log', 'draft-one')), false);
      assert.ok(existsSync(join(normal[0].outDir, 'log', 'kept', 'index.html')));
    },
  );
});

test('a site with no published posts still gets an index page with a message', async () => {
  await inTree(
    {
      'coffer.yaml': configYaml(),
      'notes/only-draft.md': post('Only draft', '2025-05-05', 'draft: true\n'),
    },
    async (root) => {
      const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
        out: join(root, 'out'),
        now: NOW,
      });
      const html = readFileSync(join(result.outDir, 'log', 'index.html'), 'utf8');
      assert.match(html, /No posts yet\./);
      assert.deepEqual(result.manifest.posts, []);
    },
  );
});

test('a post without enough headings has no table of contents', async () => {
  await inTree(
    { 'coffer.yaml': configYaml(), 'notes/short.md': post('Short', '2025-05-05') },
    async (root) => {
      const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
        out: join(root, 'out'),
        now: NOW,
      });
      const html = readFileSync(join(result.outDir, 'log', 'short', 'index.html'), 'utf8');
      assert.doesNotMatch(html, /class="toc"/);
      assert.doesNotMatch(html, /has-toc/);
    },
  );
});

test('a theme replaces assets and templates, and may override one block of post.njk', async () => {
  await inTree(
    {
      'coffer.yaml': configYaml('    theme: theme'),
      'theme/assets/coffer.css': 'body { color: black; }\n',
      'theme/assets/extra.js': '// extra\n',
      'theme/templates/post.njk':
        '{% extends "coffer:post.njk" %}\n{% block meta %}<p class="custom-meta">{{ post.slug }}</p>{% endblock %}\n',
      'notes/hello.md': post('Hello', '2025-05-05'),
    },
    async (root) => {
      const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
        out: join(root, 'out'),
        now: NOW,
      });
      assert.equal(readFileSync(join(result.outDir, 'assets', 'coffer.css'), 'utf8'), 'body { color: black; }\n');
      assert.ok(existsSync(join(result.outDir, 'assets', 'extra.js')));
      const html = readFileSync(join(result.outDir, 'log', 'hello', 'index.html'), 'utf8');
      assert.match(html, /<p class="custom-meta">hello<\/p>/);
      assert.match(html, /<h1>Hello<\/h1>/);
    },
  );
});

test('the language of the site selects the UI strings and the date format', async () => {
  await inTree(
    {
      'coffer.yaml': configYaml().replace('lang: en', 'lang: ru'),
      'notes/privet.md': post('Привет', '2025-05-05'),
    },
    async (root) => {
      const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
        out: join(root, 'out'),
        now: NOW,
      });
      const html = readFileSync(join(result.outDir, 'log', 'privet', 'index.html'), 'utf8');
      assert.match(html, /<html lang="ru">/);
      assert.match(html, /Опубликовано 5 мая 2025 г\./);
      assert.match(html, /1 минута/);
      assert.deepEqual(result.warnings, []);
    },
  );
});

test('the manifest file name is the only file excluded from deployment', () => {
  assert.equal(MANIFEST_FILE_NAME, '.coffer-manifest.json');
  assert.deepEqual([...DEPLOY_EXCLUDES], [MANIFEST_FILE_NAME]);
  assert.equal(engine.MANIFEST_FILE_NAME, MANIFEST_FILE_NAME);
  assert.equal(typeof engine.buildSites, 'function');
});

test('building an unknown site id or with an invalid --now is a BuildError', async () => {
  await inTree({ 'coffer.yaml': configYaml(), 'notes/a.md': post('A', '2025-05-05') }, async (root) => {
    const config = loadConfig({ configPath: join(root, 'coffer.yaml') });
    await assert.rejects(
      buildSites(config, { out: join(root, 'out'), siteIds: ['nope'] }),
      (error) => error instanceof BuildError && /unknown site "nope"/.test(error.message),
    );
    await assert.rejects(
      buildSites(config, { out: join(root, 'out'), nowFlag: 'yesterday' }),
      (error) => error instanceof BuildError && /--now/.test(error.message),
    );
  });
});

test('COFFER_NOW decides which posts are published when no --now is given', async () => {
  await inTree(
    { 'coffer.yaml': configYaml(), 'notes/later.md': post('Later', '2030-01-01') },
    async (root) => {
      const config = loadConfig({ configPath: join(root, 'coffer.yaml') });
      const before = await buildSites(config, { out: join(root, 'out'), env: { COFFER_NOW: '2029-12-31' } });
      assert.deepEqual(before[0].manifest.posts, []);
      const after = await buildSites(config, { out: join(root, 'out'), env: { COFFER_NOW: '2030-01-02' } });
      assert.equal(after[0].manifest.posts.length, 1);
    },
  );
});

test('parseBuildArgs reads --config, --out, --now and --drafts in both forms', () => {
  assert.deepEqual(parseBuildArgs([]), { drafts: false });
  assert.deepEqual(
    parseBuildArgs(['--config', 'a.yaml', '--out=public', '--drafts', '--now', '2026-01-01']),
    { drafts: true, configPath: 'a.yaml', out: 'public', now: '2026-01-01' },
  );
  assert.deepEqual(parseBuildArgs(['--out']), { error: '--out needs a value' });
  assert.deepEqual(parseBuildArgs(['--bogus']), { error: 'unexpected argument "--bogus"' });
});

/**
 * @param {string[]} argv
 */
async function runInProcess(argv) {
  let out = '';
  let err = '';
  const code = await run(argv, {
    out: (text) => {
      out += text;
    },
    err: (text) => {
      err += text;
    },
  });
  return { code, out, err };
}

test('coffer build reports a problem post with its file and exits 1', async () => {
  await inTree(
    { 'coffer.yaml': configYaml(), 'notes/broken.md': '---\ntitle: Broken\n---\n\nNo date.\n' },
    async (root) => {
      const result = await runInProcess(['build', '--config', join(root, 'coffer.yaml'), '--out', join(root, 'out')]);
      assert.equal(result.code, 1);
      assert.match(result.err, /broken\.md/);
      assert.match(result.err, /date/);
    },
  );
});

test('coffer build with a bad option exits 1 and names it', async () => {
  const result = await runInProcess(['build', '--nope']);
  assert.equal(result.code, 1);
  assert.match(result.err, /unexpected argument "--nope"/);
});

test('coffer build with a missing config file exits 1', async () => {
  const result = await runInProcess(['build', '--config', join(tmpdir(), 'coffer-no-such-file.yaml')]);
  assert.equal(result.code, 1);
  assert.match(result.err, /file not found/);
});

/** A site in Russian with a home page, for the tests of the home and 404 pages. */
const homeFiles = {
  'coffer.yaml': [
    'sites:',
    '  - id: demo',
    '    baseUrl: https://demo.example',
    '    typography: { enabled: false }',
    '    lang: ru',
    '    title: Демо',
    '    contentLicense: Все права защищены',
    '    links:',
    '      - { label: Почта, url: "mailto:me@demo.example" }',
    '    blogs:',
    '      - { id: notes, dir: notes, prefix: log, title: Записки }',
    '      - { id: other, dir: other, prefix: more, title: Другое }',
    '',
  ].join('\n'),
  'content/home.md': '---\ntitle: Привет\nlatestPosts: 2\n---\n\nЯ делаю вещи.\n',
  'notes/a.md': post('Первая', '2025-01-01'),
  'notes/b.md': post('Вторая', '2025-02-01'),
  'notes/c.md': post('Третья', '2025-03-01'),
  'other/x.md': post('Чужая', '2025-04-01'),
};

test('the home page lists as many latest posts as latestPosts says, from the first blog only', async () => {
  await inTree(homeFiles, async (root) => {
    const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
      out: join(root, 'out'),
      now: NOW,
    });
    const html = readFileSync(join(result.outDir, 'index.html'), 'utf8');
    assert.match(html, /<html lang="ru">/);
    assert.match(html, /<h1>Привет<\/h1>/);
    assert.match(html, /Я делаю вещи\./);
    assert.match(html, /<a href="mailto:me@demo\.example">Почта<\/a>/);
    assert.match(html, /<h2>Свежие записи<\/h2>/);
    const titles = [...html.matchAll(/<h3><a href="[^"]+">([^<]+)<\/a><\/h3>/g)].map((m) => m[1]);
    assert.deepEqual(titles, ['Третья', 'Вторая']);
    assert.match(html, /<a href="\/log\/">Все записи: Записки<\/a>/);
    assert.deepEqual(result.warnings, []);
  });
});

test('without latestPosts the home page lists five posts, and zero hides the list', async () => {
  const many = Object.fromEntries(
    Array.from({ length: 7 }, (_, i) => [`notes/p${i}.md`, post(`Post ${i}`, `2025-0${i + 1}-01`)]),
  );
  await inTree(
    { ...homeFiles, ...many, 'content/home.md': '---\ntitle: Hi\n---\n\nAbout.\n' },
    async (root) => {
      const config = loadConfig({ configPath: join(root, 'coffer.yaml') });
      const [result] = await buildSites(config, { out: join(root, 'out'), now: NOW });
      const html = readFileSync(join(result.outDir, 'index.html'), 'utf8');
      assert.equal([...html.matchAll(/<h3>/g)].length, 5);

      writeFileSync(join(root, 'content', 'home.md'), '---\ntitle: Hi\nlatestPosts: 0\n---\n\nAbout.\n');
      const [none] = await buildSites(config, { out: join(root, 'out'), now: NOW });
      assert.doesNotMatch(readFileSync(join(none.outDir, 'index.html'), 'utf8'), /latest-posts/);
    },
  );
});

test('a site without home.md still gets a home page with its title, links and posts', async () => {
  const { 'content/home.md': _home, ...files } = homeFiles;
  await inTree(files, async (root) => {
    const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
      out: join(root, 'out'),
      now: NOW,
    });
    const html = readFileSync(join(result.outDir, 'index.html'), 'utf8');
    assert.match(html, /<h1>Демо<\/h1>/);
    assert.doesNotMatch(html, /class="about"/);
    assert.match(html, /Почта/);
    assert.match(html, /Третья/);
  });
});

test('404.html is written in the language of the site, with its layout and license', async () => {
  await inTree(homeFiles, async (root) => {
    const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
      out: join(root, 'out'),
      now: NOW,
    });
    const html = readFileSync(join(result.outDir, '404.html'), 'utf8');
    assert.match(html, /<html lang="ru">/);
    assert.match(html, /<h1>Страница не найдена<\/h1>/);
    assert.match(html, /<a href="\/">На главную<\/a>/);
    assert.match(html, /<title>Страница не найдена \| Демо<\/title>/);
    assert.match(html, /Материалы: Все права защищены/);
  });
});

test('a theme can override one block of home.njk and replace 404.njk', async () => {
  await inTree(
    {
      ...homeFiles,
      'coffer.yaml': `${homeFiles['coffer.yaml']}    theme: theme\n`,
      'theme/templates/home.njk':
        '{% extends "coffer:home.njk" %}\n{% block showcase %}<section class="showcase">Витрина</section>{% endblock %}\n',
      'theme/templates/404.njk':
        '{% extends "base.njk" %}\n{% block main %}<p class="lost">Потерялись</p>{% endblock %}\n',
    },
    async (root) => {
      const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
        out: join(root, 'out'),
        now: NOW,
      });
      const home = readFileSync(join(result.outDir, 'index.html'), 'utf8');
      assert.match(home, /<section class="showcase">Витрина<\/section>/);
      assert.match(home, /Третья/);
      assert.match(readFileSync(join(result.outDir, '404.html'), 'utf8'), /<p class="lost">Потерялись<\/p>/);
    },
  );
});

test('a blog at the site root keeps "/" and home.md is reported as unused', async () => {
  await inTree(
    { ...homeFiles, 'coffer.yaml': homeFiles['coffer.yaml'].replace('prefix: log', "prefix: ''") },
    async (root) => {
      const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
        out: join(root, 'out'),
        now: NOW,
      });
      const html = readFileSync(join(result.outDir, 'index.html'), 'utf8');
      assert.match(html, /<h1>Записки<\/h1>/);
      assert.equal(result.manifest.pages.filter((entry) => entry.url === '/').length, 1);
      assert.equal(result.manifest.pages.find((entry) => entry.url === '/')?.type, 'blog-index');
      assert.equal(result.warnings.length, 1);
      assert.match(result.warnings[0], /home\.md/);
      assert.ok(existsSync(join(result.outDir, '404.html')));
    },
  );
});

test('coffer build reports an invalid home.md with its file and field and exits 1', async () => {
  await inTree(
    { ...homeFiles, 'content/home.md': '---\nlatestPosts: many\n---\n\nAbout.\n' },
    async (root) => {
      const result = await runInProcess(['build', '--config', join(root, 'coffer.yaml'), '--out', join(root, 'out')]);
      assert.equal(result.code, 1);
      assert.match(result.err, /home\.md: title: is required/);
      assert.match(result.err, /home\.md: latestPosts: must be a whole number/);
    },
  );
});

/** Posts of a small tag tree: `one` is tagged a/b, `two` a/c, `three` both a/b/x and a/c. */
const tagFiles = {
  'coffer.yaml': configYaml(),
  'notes/one.md': post('One', '2026-01-01', 'tags: [a/b]\n'),
  'notes/two.md': post('Two', '2026-02-01', 'tags: [a/c]\n'),
  'notes/three.md': post('Three', '2026-03-01', 'tags: [a/b/x, a/c]\n'),
  'notes/lonely.md': post('Lonely', '2026-04-01', 'tags: [solo]\n'),
};

/**
 * @param {string} outDir
 * @param {string} url
 * @returns {string}
 */
function pageAt(outDir, url) {
  return readFileSync(join(outDir, ...url.split('/').filter(Boolean), 'index.html'), 'utf8');
}

/**
 * The titles of the posts listed on a page, in order.
 *
 * @param {string} html
 * @returns {string[]}
 */
function listed(html) {
  return [...html.matchAll(/<h2><a href="[^"]+">([^<]+)<\/a><\/h2>/g)].map((m) => m[1]);
}

/**
 * @param {string} root
 * @param {Partial<import('../src/build.js').BuildOptions>} [options]
 */
async function buildTagged(root, options = {}) {
  const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), {
    out: join(root, 'out'),
    now: NOW,
    ...options,
  });
  return result;
}

test('a tag page lists posts with the tag or any tag below it, newest first', async () => {
  await inTree(tagFiles, async (root) => {
    const result = await buildTagged(root);
    assert.deepEqual(listed(pageAt(result.outDir, '/log/tags/a/')), ['Three', 'Two', 'One']);
    assert.deepEqual(listed(pageAt(result.outDir, '/log/tags/a/b/')), ['Three', 'One']);
    assert.deepEqual(listed(pageAt(result.outDir, '/log/tags/a/b/x/')), ['Three']);
    // A post tagged a/b does not appear on a/c.
    const c = pageAt(result.outDir, '/log/tags/a/c/');
    assert.deepEqual(listed(c), ['Three', 'Two']);
    assert.doesNotMatch(c, />One</);
    assert.deepEqual(listed(pageAt(result.outDir, '/log/tags/solo/')), ['Lonely']);

    const types = Object.fromEntries(result.manifest.pages.map((entry) => [entry.url, entry.type]));
    assert.equal(types['/log/tags/'], 'tag-index');
    assert.equal(types['/log/tags/a/b/x/'], 'tag');
  });
});

test('a post tagged workshop/boxes appears on the workshop tag page', async () => {
  await inTree(
    { 'coffer.yaml': configYaml(), 'notes/box.md': post('A box', '2026-01-01', 'tags: [workshop/boxes]\n') },
    async (root) => {
      const result = await buildTagged(root);
      assert.deepEqual(listed(pageAt(result.outDir, '/log/tags/workshop/')), ['A box']);
      assert.deepEqual(listed(pageAt(result.outDir, '/log/tags/workshop/boxes/')), ['A box']);
    },
  );
});

test('a tag page links its child tags and breadcrumbs to its ancestors', async () => {
  await inTree(tagFiles, async (root) => {
    const result = await buildTagged(root);
    const b = pageAt(result.outDir, '/log/tags/a/b/');
    assert.match(b, /<h1>b<\/h1>/);
    assert.match(
      b,
      /<nav class="breadcrumbs"[^>]*>[\s\S]*<a href="\/log\/tags\/">Tags<\/a>[\s\S]*<a href="\/log\/tags\/a\/">a<\/a>[\s\S]*<li aria-current="page">b<\/li>/,
    );
    assert.match(b, /<a href="\/log\/tags\/a\/b\/x\/">x<\/a> <span class="tag-count">\(1\)<\/span>/);

    const top = pageAt(result.outDir, '/log/tags/a/');
    assert.match(top, /<a href="\/log\/tags\/a\/b\/">b<\/a> <span class="tag-count">\(2\)<\/span>/);
    assert.match(top, /<a href="\/log\/tags\/a\/c\/">c<\/a> <span class="tag-count">\(2\)<\/span>/);
    // A top-level tag has the tree as its only ancestor.
    assert.doesNotMatch(top, /<li><a href="\/log\/tags\/a\/">/);

    // The manifest says what each tag page lists.
    const manifestTag = result.manifest.tags.find((entry) => entry.path === 'a');
    assert.deepEqual(manifestTag, {
      blog: 'notes',
      path: 'a',
      url: '/log/tags/a/',
      file: 'log/tags/a/index.html',
      name: 'a',
      count: 3,
      posts: ['/log/three/', '/log/two/', '/log/one/'],
    });
  });
});

test('the tag tree page lists every node with the number of distinct posts in its subtree', async () => {
  await inTree(tagFiles, async (root) => {
    const result = await buildTagged(root);
    const html = pageAt(result.outDir, '/log/tags/');
    assert.match(html, /<h1>Tags<\/h1>/);
    /** @type {Record<string, string>} */
    const counts = {};
    const entry = /<a href="(\/log\/tags\/[^"]+)">[^<]+<\/a> <span class="tag-count">\((\d+)\)<\/span>/g;
    for (const m of html.matchAll(entry)) counts[m[1]] = m[2];
    assert.deepEqual(counts, {
      '/log/tags/a/': '3',
      '/log/tags/a/b/': '2',
      '/log/tags/a/b/x/': '1',
      '/log/tags/a/c/': '2',
      '/log/tags/solo/': '1',
    });
    // The tree is nested: x is inside the list of b.
    assert.match(
      html,
      /<a href="\/log\/tags\/a\/b\/">b<\/a>[\s\S]*<ul>[\s\S]*<a href="\/log\/tags\/a\/b\/x\/">x<\/a>/,
    );
  });
});

test('a blog without tags still has a tag tree page, saying so', async () => {
  await inTree({ 'coffer.yaml': configYaml(), 'notes/plain.md': post('Plain', '2026-01-01') }, async (root) => {
    const result = await buildTagged(root);
    assert.match(pageAt(result.outDir, '/log/tags/'), /<p class="empty">No tags yet\.<\/p>/);
    assert.deepEqual(result.manifest.tags, []);
  });
});

test('the blog index and the post page link the tags', async () => {
  await inTree(tagFiles, async (root) => {
    const result = await buildTagged(root);
    assert.match(pageAt(result.outDir, '/log/'), /<a href="\/log\/tags\/">Tags<\/a>/);
    const html = pageAt(result.outDir, '/log/three/');
    assert.match(
      html,
      /<ul class="post-tags"[^>]*>\s*<li><a href="\/log\/tags\/a\/b\/x\/">x<\/a><\/li>\s*<li><a href="\/log\/tags\/a\/c\/">c<\/a><\/li>\s*<\/ul>/,
    );
    assert.doesNotMatch(pageAt(result.outDir, '/log/tags/solo/'), /post-tags/);
  });
});

test('tags.yaml names and descriptions are shown, and a tag without one shows its slug', async () => {
  await inTree(
    {
      ...tagFiles,
      'notes/tags.yaml': 'a:\n  name: Alpha\n  description: The first letter.\na/b:\n  name: Бета\n',
    },
    async (root) => {
      const result = await buildTagged(root);
      const a = pageAt(result.outDir, '/log/tags/a/');
      assert.match(a, /<h1>Alpha<\/h1>/);
      assert.match(a, /<p class="tag-description">The first letter\.<\/p>/);
      assert.match(a, /<meta name="description" content="The first letter\.">/);
      assert.match(a, /<title>Alpha \| Demo<\/title>/);
      assert.match(a, /<a href="\/log\/tags\/a\/b\/">Бета<\/a>/);
      assert.match(a, /<a href="\/log\/tags\/a\/c\/">c<\/a>/);

      const c = pageAt(result.outDir, '/log/tags/a/c/');
      assert.match(c, /<h1>c<\/h1>/);
      assert.match(c, /<a href="\/log\/tags\/a\/">Alpha<\/a>/);
      assert.doesNotMatch(c, /tag-description/);

      const tree = pageAt(result.outDir, '/log/tags/');
      assert.match(tree, /<a href="\/log\/tags\/a\/">Alpha<\/a>/);
      assert.match(tree, /The first letter\./);
      assert.match(tree, /<a href="\/log\/tags\/a\/b\/x\/">x<\/a>/);
      assert.match(pageAt(result.outDir, '/log/three/'), /<a href="\/log\/tags\/a\/b\/x\/">x<\/a>/);
      assert.match(pageAt(result.outDir, '/log/one/'), /<a href="\/log\/tags\/a\/b\/">Бета<\/a>/);
      assert.deepEqual(result.warnings, []);
    },
  );
});

test('unknown tags.yaml keys and entries for unused tags are warnings, not errors', async () => {
  await inTree(
    {
      ...tagFiles,
      'notes/tags.yaml': 'a:\n  name: Alpha\n  colour: red\nghost:\n  name: Ghost\n',
    },
    async (root) => {
      const result = await buildTagged(root);
      assert.equal(result.warnings.length, 2);
      assert.match(result.warnings[0], /^notes[\\/]tags\.yaml: a\.colour: unknown key/);
      assert.match(result.warnings[1], /^notes[\\/]tags\.yaml: ghost: no published post uses this tag/);
      assert.equal(result.manifest.tags.some((entry) => entry.path === 'ghost'), false);
      assert.equal(existsSync(join(result.outDir, 'log', 'tags', 'ghost')), false);
    },
  );
});

test('only published posts make the tag tree', async () => {
  const files = {
    ...tagFiles,
    'notes/draft.md': post('Draft', '2026-05-01', 'draft: true\ntags: [a/b, secret]\n'),
    'notes/future.md': post('Future', '2099-01-01', 'tags: [a, later]\n'),
  };
  await inTree(files, async (root) => {
    const result = await buildTagged(root);
    assert.equal(existsSync(join(result.outDir, 'log', 'tags', 'secret')), false);
    assert.equal(existsSync(join(result.outDir, 'log', 'tags', 'later')), false);
    assert.deepEqual(listed(pageAt(result.outDir, '/log/tags/a/b/')), ['Three', 'One']);
    assert.match(
      pageAt(result.outDir, '/log/tags/'),
      /<a href="\/log\/tags\/a\/">a<\/a> <span class="tag-count">\(3\)<\/span>/,
    );

    const preview = await buildTagged(root, { drafts: true });
    assert.ok(existsSync(join(preview.outDir, 'log', 'tags', 'secret', 'index.html')));
    assert.deepEqual(listed(pageAt(preview.outDir, '/log/tags/a/b/')), ['Draft', 'Three', 'One']);
  });
});

test('a blog without a prefix keeps its tag pages under the tags segment of the site', async () => {
  await inTree(
    { ...tagFiles, 'coffer.yaml': configYaml().replace('prefix: log', "prefix: ''") },
    async (root) => {
      const result = await buildTagged(root);
      assert.deepEqual(listed(pageAt(result.outDir, '/tags/a/b/')), ['Three', 'One']);
      assert.ok(existsSync(join(result.outDir, 'tags', 'index.html')));
    },
  );
});

test('the tags segment follows the urls.tags setting', async () => {
  await inTree(
    {
      ...tagFiles,
      'coffer.yaml': configYaml().replace('    blogs:', '    urls:\n      tags: themes\n    blogs:'),
    },
    async (root) => {
      const result = await buildTagged(root);
      assert.deepEqual(listed(pageAt(result.outDir, '/log/themes/a/b/')), ['Three', 'One']);
      assert.match(pageAt(result.outDir, '/log/three/'), /href="\/log\/themes\/a\/c\/"/);
    },
  );
});

test('a post whose slug is the tags segment is a build error', async () => {
  await inTree(
    { 'coffer.yaml': configYaml(), 'notes/tags.md': post('Tags', '2026-01-01') },
    async (root) => {
      await assert.rejects(
        buildTagged(root),
        (error) => error instanceof BuildError && /slug: "tags" is the address of the tag pages/.test(error.message),
      );
    },
  );
});

test('an alias that is the tags segment collides with the tag tree page', async () => {
  await inTree(
    { 'coffer.yaml': configYaml(), 'notes/one.md': post('One', '2026-01-01', 'aliases: [tags]\n') },
    async (root) => {
      await assert.rejects(buildTagged(root), (error) => error instanceof BuildError && /\/log\/tags\//.test(error.message));
    },
  );
});

test('coffer build reports an invalid tags.yaml with its file and exits 1', async () => {
  await inTree({ ...tagFiles, 'notes/tags.yaml': 'a:\n  name: 5\n' }, async (root) => {
    const result = await runInProcess(['build', '--config', join(root, 'coffer.yaml'), '--out', join(root, 'out')]);
    assert.equal(result.code, 1);
    assert.match(result.err, /tags\.yaml: a\.name: must be a non-empty string/);
  });
});

/** @param {string} root A tree with the folder `notes`. */
const ignoresCase = (root) => existsSync(join(root, 'NOTES'));

test('aliases that differ only in case build', async () => {
  await inTree(
    { 'coffer.yaml': configYaml(), 'notes/one.md': post('One', '2026-01-01', 'aliases: [Old, old]\n') },
    async (root) => {
      const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), { out: join(root, 'out'), now: NOW });
      for (const slug of ['Old', 'old']) assert.match(pageAt(result.outDir, `/log/${slug}/`), /url=\/log\/one\//);
    },
  );
});

test('an alias that differs from the slug of its own post only in case keeps the post', async () => {
  await inTree(
    { 'coffer.yaml': configYaml(), 'notes/one.md': post('One', '2026-01-01', 'aliases: [One]\n') },
    async (root) => {
      const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), { out: join(root, 'out'), now: NOW });
      assert.match(pageAt(result.outDir, '/log/one/'), /Some words in the body of One/);
      assert.match(readFileSync(join(result.outDir, '_redirects'), 'utf8'), /^\/log\/One\/ \/log\/one\/ 301$/m);
      const warned = result.warnings.filter((warning) => warning.includes('/log/One/'));
      if (ignoresCase(root)) {
        assert.equal(warned.length, 1);
        assert.match(warned[0], /one\.md: alias for \/log\/One\/: .*no redirect page is written/);
      } else {
        assert.deepEqual(warned, []);
        assert.match(pageAt(result.outDir, '/log/One/'), /url=\/log\/one\//);
      }
    },
  );
});

test('aliases of two posts that differ only in case fail where they are one file', async () => {
  await inTree(
    {
      'coffer.yaml': configYaml(),
      'notes/one.md': post('One', '2026-01-01', 'aliases: [Old]\n'),
      'notes/two.md': post('Two', '2026-01-02', 'aliases: [old]\n'),
    },
    async (root) => {
      const building = buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), { out: join(root, 'out'), now: NOW });
      if (ignoresCase(root)) await assert.rejects(building, /alias for \/log\/old\/ would replace log\/old\/index\.html/);
      else await building;
    },
  );
});

// Series -----------------------------------------------------------------

/**
 * The series navigation blocks of a post page, in page order (top, then end).
 *
 * @param {string} html
 * @returns {string[]}
 */
function seriesBlocks(html) {
  return [...html.matchAll(/<nav class="series-nav [^>]*>[\s\S]*?<\/nav>/g)].map((m) => m[0]);
}

const seriesFiles = {
  'coffer.yaml': configYaml(),
  'notes/series.yaml': 'trip:\n  name: Alps trip\n  description: Ten days on foot.\n',
  'notes/one.md': post('Day one', '2026-01-01', 'series: trip\n'),
  'notes/two.md': post('Day two', '2026-01-02', 'series: trip\n'),
  'notes/three.md': post('Day three', '2026-01-03', 'series: trip\n'),
  'notes/alone.md': post('Not in it', '2026-01-04'),
};

test('every part shows the series name, "part n of m" and its neighbours at the top and at the end', async () => {
  await inTree(seriesFiles, async (root) => {
    const result = await buildTagged(root);
    const html = pageAt(result.outDir, '/log/two/');
    const middle = seriesBlocks(html);
    assert.equal(middle.length, 2);
    for (const block of middle) {
      assert.match(block, /<a href="\/log\/series\/trip\/">Alps trip<\/a>/);
      assert.match(block, /Part 2 of 3/);
      assert.match(block, /<a rel="prev" href="\/log\/one\/">[\s\S]*Previous part[\s\S]*Day one<\/a>/);
      assert.match(block, /<a rel="next" href="\/log\/three\/">[\s\S]*Next part[\s\S]*Day three<\/a>/);
    }
    assert.ok(html.indexOf('series-nav-top') < html.indexOf('class="post-body"'), 'top block precedes the text');
    assert.ok(html.indexOf('series-nav-bottom') > html.indexOf('class="post-body"'), 'bottom block follows the text');

    const first = seriesBlocks(pageAt(result.outDir, '/log/one/'));
    assert.match(first[0], /Part 1 of 3/);
    assert.doesNotMatch(first[0], /Previous part/);
    assert.match(first[0], /rel="next" href="\/log\/two\/"/);
    const last = seriesBlocks(pageAt(result.outDir, '/log/three/'));
    assert.match(last[1], /Part 3 of 3/);
    assert.doesNotMatch(last[1], /Next part/);
    assert.match(last[1], /rel="prev" href="\/log\/two\/"/);

    assert.deepEqual(seriesBlocks(pageAt(result.outDir, '/log/alone/')), []);
  });
});

test('the series page lists all parts in order with the name, description and part numbers', async () => {
  await inTree(seriesFiles, async (root) => {
    const result = await buildTagged(root);
    const html = pageAt(result.outDir, '/log/series/trip/');
    assert.match(html, /<h1>Alps trip<\/h1>/);
    assert.match(html, /Ten days on foot\./);
    assert.match(html, /3 parts/);
    assert.deepEqual(listed(html), ['Day one', 'Day two', 'Day three']);
    assert.match(html, /Part 1 of 3[\s\S]*Part 2 of 3[\s\S]*Part 3 of 3/);
    assert.match(html, /<meta name="description" content="Ten days on foot\.">/);

    assert.deepEqual(result.manifest.series, [
      {
        blog: 'notes',
        slug: 'trip',
        url: '/log/series/trip/',
        file: 'log/series/trip/index.html',
        name: 'Alps trip',
        count: 3,
        posts: ['/log/one/', '/log/two/', '/log/three/'],
      },
    ]);
    assert.deepEqual(
      result.manifest.pages.find((page) => page.url === '/log/series/trip/'),
      { url: '/log/series/trip/', file: 'log/series/trip/index.html', type: 'series', title: 'Alps trip' },
    );
    const byUrl = Object.fromEntries(result.manifest.posts.map((entry) => [entry.url, entry.series]));
    assert.deepEqual(byUrl['/log/two/'], { slug: 'trip', number: 2, count: 3 });
    assert.equal(byUrl['/log/alone/'], null);
  });
});

test('explicit seriesPosition overrides date order on the post pages and the series page', async () => {
  await inTree(
    {
      'coffer.yaml': configYaml(),
      'notes/old.md': post('Old', '2026-01-01', 'series: s\nseriesPosition: 3\n'),
      'notes/mid.md': post('Mid', '2026-01-02', 'series: s\nseriesPosition: 1\n'),
      'notes/new.md': post('New', '2026-01-03', 'series: s\nseriesPosition: 2\n'),
      'notes/free.md': post('Free', '2025-01-03', 'series: s\n'),
    },
    async (root) => {
      const result = await buildTagged(root);
      assert.deepEqual(listed(pageAt(result.outDir, '/log/series/s/')), ['Mid', 'New', 'Old', 'Free']);
      const mid = seriesBlocks(pageAt(result.outDir, '/log/mid/'))[0];
      assert.match(mid, /Part 1 of 4/);
      assert.match(mid, /rel="next" href="\/log\/new\/"/);
      const free = seriesBlocks(pageAt(result.outDir, '/log/free/'))[0];
      assert.match(free, /Part 4 of 4/);
      assert.match(free, /rel="prev" href="\/log\/old\/"/);
      // Without series.yaml the series is shown by its slug.
      assert.match(pageAt(result.outDir, '/log/series/s/'), /<h1>s<\/h1>/);
    },
  );
});

test('only published posts are parts of a series, so a future part joins on its day', async () => {
  const files = {
    'coffer.yaml': configYaml(),
    'notes/one.md': post('One', '2026-01-01', 'series: s\n'),
    'notes/two.md': post('Two', '2026-01-02', 'series: s\n'),
    'notes/later.md': post('Later', '2099-01-01', 'series: s\n'),
    'notes/hidden.md': post('Hidden', '2026-01-03', 'series: s\ndraft: true\n'),
  };
  await inTree(files, async (root) => {
    const result = await buildTagged(root);
    assert.match(seriesBlocks(pageAt(result.outDir, '/log/two/'))[0], /Part 2 of 2/);
    assert.deepEqual(listed(pageAt(result.outDir, '/log/series/s/')), ['One', 'Two']);
    assert.equal(existsSync(join(result.outDir, 'log', 'later')), false);

    const preview = await buildTagged(root, { drafts: true });
    assert.match(seriesBlocks(pageAt(preview.outDir, '/log/two/'))[0], /Part 2 of 4/);
    assert.deepEqual(listed(pageAt(preview.outDir, '/log/series/s/')), ['One', 'Two', 'Hidden', 'Later']);

    const due = await buildTagged(root, { now: new Date('2099-02-01T00:00:00Z') });
    const block = seriesBlocks(pageAt(due.outDir, '/log/two/'))[0];
    assert.match(block, /Part 2 of 3/);
    assert.match(block, /rel="next" href="\/log\/later\/"/);
  });
});

test('the series pages follow urls.series, and the series block follows the language', async () => {
  const russian = configYaml('    urls: { series: cycles }').replace('lang: en', 'lang: ru');
  await inTree({ ...seriesFiles, 'coffer.yaml': russian }, async (root) => {
    const result = await buildTagged(root);
    const middle = seriesBlocks(pageAt(result.outDir, '/log/two/'))[0];
    assert.match(middle, /href="\/log\/cycles\/trip\/"/);
    assert.match(middle, /Часть 2 из 3/);
    assert.match(middle, /Предыдущая часть/);
    assert.match(pageAt(result.outDir, '/log/cycles/trip/'), /3 части/);
  });
});

test('series.yaml entries for unused series and duplicate positions are warnings, not errors', async () => {
  await inTree(
    {
      'coffer.yaml': configYaml(),
      'notes/series.yaml': 'ghost:\n  name: Ghost\n  colour: red\n',
      'notes/a.md': post('A', '2026-01-01', 'series: s\nseriesPosition: 1\n'),
      'notes/b.md': post('B', '2026-01-02', 'series: s\nseriesPosition: 1\n'),
    },
    async (root) => {
      const result = await buildTagged(root);
      const all = result.warnings.join('\n');
      assert.match(all, /notes[\\/]series\.yaml: ghost\.colour: unknown key/);
      assert.match(all, /notes[\\/]series\.yaml: ghost: no published post is in this series/);
      assert.match(all, /notes[\\/]b\.md: seriesPosition: 1 is also used by notes[\\/]a\.md in the series "s"/);
    },
  );
});

test('a theme can override the series block of a post', async () => {
  await inTree(
    {
      ...seriesFiles,
      'coffer.yaml': configYaml('    theme: theme'),
      'theme/templates/post.njk':
        '{% extends "coffer:post.njk" %}\n{% block series_bottom %}<p class="mine">end of {{ series.name }}</p>{% endblock %}\n',
    },
    async (root) => {
      const result = await buildTagged(root);
      const html = pageAt(result.outDir, '/log/two/');
      assert.match(html, /<p class="mine">end of Alps trip<\/p>/);
      assert.equal(seriesBlocks(html).length, 1);
    },
  );
});

test('coffer build reports an invalid series.yaml with its file and exits 1', async () => {
  await inTree({ ...seriesFiles, 'notes/series.yaml': 'trip:\n  name: 5\n' }, async (root) => {
    const result = await runInProcess(['build', '--config', join(root, 'coffer.yaml'), '--out', join(root, 'out')]);
    assert.equal(result.code, 1);
    assert.match(result.err, /series\.yaml: trip\.name: must be a non-empty string/);
  });
});

test('a post with a series that is not a slug fails the build with the file and field', async () => {
  await inTree(
    { 'coffer.yaml': configYaml(), 'notes/a.md': post('A', '2026-01-01', 'series: My trip\n') },
    async (root) => {
      const result = await runInProcess(['build', '--config', join(root, 'coffer.yaml'), '--out', join(root, 'out')]);
      assert.equal(result.code, 1);
      assert.match(result.err, /a\.md: series: "My trip" must be a slug/);
    },
  );
});

test('a site with no posts at all and a theme folder without templates builds, checks and falls back to the default theme', async () => {
  await inTree(
    {
      'coffer.yaml': [
        'sites:',
        '  - id: quiet',
        '    baseUrl: https://quiet.example',
        '    typography: { enabled: false }',
        '    lang: ru',
        '    title: Quiet',
        '    description: Nothing yet.',
        '    contentDir: content',
        '    theme: themes/quiet',
        '    blogs:',
        '      - { id: blog, dir: content, prefix: "", title: Blog }',
        '',
      ].join('\n'),
      'content/.gitkeep': '',
      'themes/quiet/README.md': 'A placeholder: this folder holds no templates yet.\n',
    },
    async (root) => {
      const config = loadConfig({ configPath: join(root, 'coffer.yaml') });
      const [result] = await buildSites(config, { out: join(root, 'out'), now: NOW });
      assert.deepEqual(result.manifest.posts, []);
      const index = readFileSync(join(result.outDir, 'index.html'), 'utf8');
      assert.match(index, /<html lang="ru">/);
      assert.match(index, /<link rel="canonical" href="https:\/\/quiet\.example\/">/);
      assert.match(index, /<link rel="stylesheet" href="\/assets\/coffer\.css/);
      assert.ok(existsSync(join(result.outDir, '404.html')));
      assert.ok(existsSync(join(result.outDir, 'feed.xml')));
      assert.ok(existsSync(join(result.outDir, 'sitemap.xml')));
      const checked = await engine.checkOutput(config, { out: join(root, 'out'), w3c: false });
      assert.deepEqual(checked.failures, []);
    },
  );
});

/**
 * @param {string} root
 * @returns {Promise<import('../src/build.js').Manifest>}
 */
async function manifestOf(root) {
  const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), { out: join(root, 'out'), now: NOW });
  return result.manifest;
}

/** @param {import('../src/build.js').Manifest} manifest */
const indexOfPosts = (manifest) => Object.fromEntries(manifest.posts.map((entry) => [entry.slug, entry.index]));

test('the manifest gives every post its effective index: the post value wins, else the blog value', async () => {
  const posts = {
    'notes/own-summary.md': post('Own summary', '2025-01-01', 'index: summary\n'),
    'notes/own-full.md': post('Own full', '2025-01-02', 'index: full\n'),
    'notes/plain.md': post('Plain', '2025-01-03'),
  };
  await inTree({ 'coffer.yaml': configYaml().replace('title: Notes }', 'title: Notes, index: full }'), ...posts }, async (root) => {
    assert.deepEqual(indexOfPosts(await manifestOf(root)), { 'own-summary': 'summary', 'own-full': 'full', plain: 'full' });
  });
  await inTree({ 'coffer.yaml': configYaml().replace('title: Notes }', 'title: Notes, index: summary }'), ...posts }, async (root) => {
    assert.deepEqual(indexOfPosts(await manifestOf(root)), { 'own-summary': 'summary', 'own-full': 'full', plain: 'summary' });
  });
  await inTree({ 'coffer.yaml': configYaml(), ...posts }, async (root) => {
    assert.deepEqual(indexOfPosts(await manifestOf(root)), { 'own-summary': 'summary', 'own-full': 'full', plain: 'summary' });
  });
});

test('a post with an invalid index fails the build and names the post', async () => {
  await inTree({ 'coffer.yaml': configYaml(), 'notes/odd.md': post('Odd', '2025-01-01', 'index: everything\n') }, async (root) => {
    await assert.rejects(manifestOf(root), (error) => error instanceof PostError && /odd\.md: index: must be "summary" or "full"/.test(error.message));
  });
});

/**
 * A plain PNG of the given size.
 *
 * @param {number} width
 * @param {number} height
 * @returns {Promise<Buffer>}
 */
function png(width, height) {
  return sharp({ create: { width, height, channels: 3, background: '#336699' } }).png().toBuffer();
}

/**
 * Builds a site whose theme holds the given files below `assets/brand/`, with
 * the given site settings.
 *
 * @param {string} settings Extra site settings, one line each, indented by four spaces.
 * @param {Record<string, Buffer | string>} brand File name to content.
 * @returns {Promise<string>} A feed of the built site.
 */
async function buildWithBrand(settings, brand) {
  const yaml = configYaml().replace('    lang: en\n', `    lang: en\n    theme: theme\n${settings}`);
  return inTree({ 'coffer.yaml': yaml, 'notes/hello.md': post('Hello', '2025-05-05') }, async (root) => {
    mkdirSync(join(root, 'theme', 'assets', 'brand'), { recursive: true });
    for (const [name, content] of Object.entries(brand)) {
      writeFileSync(join(root, 'theme', 'assets', 'brand', name), content);
    }
    const config = loadConfig({ configPath: join(root, 'coffer.yaml') });
    const [result] = await buildSites(config, { out: join(root, 'out'), now: NOW });
    return readFileSync(join(result.outDir, result.manifest.feeds[0].file), 'utf8');
  });
}

test('a square PNG icon of 128 px or more and a PNG logo are accepted and their addresses are in the feeds', async () => {
  const feed = await buildWithBrand('    icon: assets/brand/icon.png\n    logo: assets/brand/logo.png\n', {
    'icon.png': await png(128, 128),
    'logo.png': await png(400, 200),
  });
  assert.match(feed, /<icon>https:\/\/demo\.example\/assets\/brand\/icon\.png<\/icon>/);
  assert.match(feed, /<logo>https:\/\/demo\.example\/assets\/brand\/logo\.png<\/logo>/);
});

test('a site without icon and logo has no addresses for them', async () => {
  const feed = await buildWithBrand('', {});
  assert.doesNotMatch(feed, /<icon>|<logo>/);
});

test('an icon that is missing, not a PNG, not square or smaller than 128 px fails the build and names the setting and the site', async () => {
  const cases = /** @type {[string, Record<string, Buffer | string>, string][]} */ ([
    ['missing', {}, 'site "demo": icon: "assets/brand/icon.png" is not in the output; put the file in the "assets" folder of the theme'],
    ['not a PNG', { 'icon.png': 'GIF89a not a png at all, only text' }, 'site "demo": icon: "assets/brand/icon.png" is not a PNG file'],
    ['not square', { 'icon.png': await png(256, 192) }, 'site "demo": icon: "assets/brand/icon.png" must be square, but it is 256 x 192 px'],
    ['64 px', { 'icon.png': await png(64, 64) }, 'site "demo": icon: "assets/brand/icon.png" must be at least 128 x 128 px, but it is 64 x 64 px'],
  ]);
  for (const [name, brand, message] of cases) {
    await assert.rejects(
      buildWithBrand('    icon: assets/brand/icon.png\n', brand),
      (error) => error instanceof BuildError && error.message.includes(message) && !error.message.includes('content directory'),
      name,
    );
  }
});

test('a logo that is missing or not a PNG fails the build and names the setting and the site', async () => {
  await assert.rejects(
    buildWithBrand('    logo: assets/brand/logo.png\n', {}),
    (error) => error instanceof BuildError && error.message.includes('site "demo": logo: "assets/brand/logo.png" is not in the output'),
  );
  await assert.rejects(
    buildWithBrand('    logo: assets/brand/logo.png\n', { 'logo.png': '<svg xmlns="http://www.w3.org/2000/svg"/>' }),
    (error) => error instanceof BuildError && error.message.includes('site "demo": logo: "assets/brand/logo.png" is not a PNG file'),
  );
});

test('an icon path with .. fails when the configuration is loaded', async () => {
  await assert.rejects(
    buildWithBrand('    icon: ../icon.png\n', {}),
    (error) => error instanceof ConfigError && error.message.includes('sites[0].icon: must not contain ".." segments'),
  );
});

/** The first bytes of an ICO file, then filler. */
const ICO = Buffer.concat([Buffer.from([0, 0, 1, 0, 1, 0]), Buffer.from('not a real icon, but it starts like one')]);

/**
 * Builds a site as `buildWithBrand` does and runs `body` with the output
 * directory of the site and its manifest, before the tree is removed.
 *
 * @param {string} settings
 * @param {Record<string, Buffer | string>} brand
 * @param {(site: string, manifest: import('../src/build.js').Manifest) => Promise<void>} body
 * @param {Record<string, string>} [files] More files of the tree.
 */
async function withRootIcons(settings, brand, body, files = {}) {
  const yaml = configYaml().replace('    lang: en\n', `    lang: en\n    theme: theme\n${settings}`);
  await inTree({ 'coffer.yaml': yaml, 'notes/hello.md': post('Hello', '2025-05-05'), ...files }, async (root) => {
    mkdirSync(join(root, 'theme', 'assets', 'brand'), { recursive: true });
    for (const [name, content] of Object.entries(brand)) {
      writeFileSync(join(root, 'theme', 'assets', 'brand', name), content);
    }
    const [result] = await buildSites(loadConfig({ configPath: join(root, 'coffer.yaml') }), { out: join(root, 'out'), now: NOW });
    await body(result.outDir, result.manifest);
  });
}

test('favicon and appleTouchIcon are copied to the root with the bytes of the source and listed in the manifest', async () => {
  const touch = await png(180, 180);
  await withRootIcons(
    '    favicon: assets/brand/favicon.ico\n    appleTouchIcon: assets/brand/touch.png\n',
    { 'favicon.ico': ICO, 'touch.png': touch },
    async (outDir, manifest) => {
      assert.ok(readFileSync(join(outDir, 'favicon.ico')).equals(ICO));
      assert.ok(readFileSync(join(outDir, 'apple-touch-icon.png')).equals(touch));
      assert.deepEqual(manifest.files, [
        { setting: 'favicon', source: 'assets/brand/favicon.ico', url: '/favicon.ico', file: 'favicon.ico' },
        { setting: 'appleTouchIcon', source: 'assets/brand/touch.png', url: '/apple-touch-icon.png', file: 'apple-touch-icon.png' },
      ]);
      // They are files, not pages: neither the manifest pages nor the sitemap list them.
      assert.ok(!manifest.pages.some((page) => page.file.includes('favicon') || page.file.includes('apple-touch')));
      assert.ok(!manifest.sitemap.some((url) => url.includes('favicon') || url.includes('apple-touch')));
      assert.doesNotMatch(readFileSync(join(outDir, 'sitemap.xml'), 'utf8'), /favicon|apple-touch/);
      // The check knows them: it passes, and fails when a copy changed.
      const { checkSite } = await import('../src/check/index.js');
      assert.deepEqual((await checkSite(outDir, 'demo')).failures, []);
      writeFileSync(join(outDir, 'favicon.ico'), 'changed');
      assert.match(
        (await checkSite(outDir, 'demo')).failures.map((failure) => `${failure.file}: ${failure.message}`).join('\n'),
        /favicon\.ico: \/favicon\.ico is not a copy of assets\/brand\/favicon\.ico, the file the favicon setting names/,
      );
      rmSync(join(outDir, 'apple-touch-icon.png'));
      assert.match(
        (await checkSite(outDir, 'demo')).failures.map((failure) => `${failure.file}: ${failure.message}`).join('\n'),
        /apple-touch-icon\.png: the manifest lists \/apple-touch-icon\.png \(the appleTouchIcon setting\), but the file is missing/,
      );
    },
  );
});

test('a PNG file is accepted as the favicon, and a site without the settings has no root icons', async () => {
  const picture = await png(32, 32);
  await withRootIcons('    favicon: assets/brand/favicon.png\n', { 'favicon.png': picture }, async (outDir, manifest) => {
    assert.ok(readFileSync(join(outDir, 'favicon.ico')).equals(picture));
    assert.equal(existsSync(join(outDir, 'apple-touch-icon.png')), false);
    assert.deepEqual(manifest.files.map((file) => file.url), ['/favicon.ico']);
  });
  await withRootIcons('', {}, async (outDir, manifest) => {
    assert.equal(existsSync(join(outDir, 'favicon.ico')), false);
    assert.equal(existsSync(join(outDir, 'apple-touch-icon.png')), false);
    assert.deepEqual(manifest.files, []);
  });
});

test('a favicon or touch icon that is missing or of the wrong kind fails the build and names the setting and the site', async () => {
  const cases = /** @type {[string, string, Record<string, Buffer | string>, string][]} */ ([
    ['favicon missing', 'favicon: assets/brand/favicon.ico', {}, 'site "demo": favicon: "assets/brand/favicon.ico" is not in the output; put the file in the "assets" folder of the theme'],
    ['favicon text', 'favicon: assets/brand/favicon.ico', { 'favicon.ico': 'GIF89a nothing' }, 'site "demo": favicon: "assets/brand/favicon.ico" is not an ICO or PNG file'],
    ['touch missing', 'appleTouchIcon: assets/brand/touch.png', {}, 'site "demo": appleTouchIcon: "assets/brand/touch.png" is not in the output'],
    ['touch ICO', 'appleTouchIcon: assets/brand/touch.png', { 'touch.png': ICO }, 'site "demo": appleTouchIcon: "assets/brand/touch.png" is not a PNG file'],
  ]);
  for (const [name, setting, brand, message] of cases) {
    await assert.rejects(
      buildWithBrand(`    ${setting}\n`, brand),
      (error) => error instanceof BuildError && error.message.includes(message),
      name,
    );
  }
});

test('favicon must be an .ico or .png path and appleTouchIcon a .png path when the configuration is loaded', async () => {
  for (const [setting, value, message] of [
    ['favicon', 'assets/brand/favicon.gif', 'sites[0].favicon: must be a ".ico" or ".png" file, but "assets/brand/favicon.gif" is not'],
    ['appleTouchIcon', 'assets/brand/touch.ico', 'sites[0].appleTouchIcon: must be a ".png" file, but "assets/brand/touch.ico" is not'],
    ['appleTouchIcon', '/assets/touch.png', 'sites[0].appleTouchIcon: must not start with "/"'],
  ]) {
    await assert.rejects(
      buildWithBrand(`    ${setting}: ${value}\n`, {}),
      (error) => error instanceof ConfigError && error.message.includes(message),
      `${setting}: ${value}`,
    );
  }
});

test('a page at the target of a root icon fails the build and names the setting, the source and the page', async () => {
  const brand = { 'favicon.ico': ICO };
  await assert.rejects(
    withRootIcons(
      '',
      brand,
      async () => {},
      { 'coffer.yaml': configYaml().replace('    lang: en\n', '    lang: en\n    theme: theme\n    favicon: assets/brand/favicon.ico\n').replace('prefix: log', 'prefix: favicon.ico') },
    ),
    (error) =>
      error instanceof BuildError &&
      error.message.includes('site "demo": favicon: "assets/brand/favicon.ico" would be copied to /favicon.ico, where the post page /favicon.ico/hello/ is already'),
  );
});
