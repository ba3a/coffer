import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { run } from '../src/cli.js';
import { loadConfig } from '../src/config.js';
import { writeSite } from '../src/init/command.js';
import { listTemplateFiles } from '../src/init/template.js';
import { readVersion } from '../src/version.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const bin = join(root, 'bin', 'coffer.js');
const TARGETS = listTemplateFiles().map((file) => file.target).sort();

/**
 * @param {(dir: string) => Promise<void> | void} body
 */
async function inTempDir(body) {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-init-'));
  try {
    await body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * @param {string[]} argv
 * @param {import('../src/cli.js').Services} [services]
 */
async function coffer(argv, services) {
  let out = '';
  let err = '';
  const code = await run(
    argv,
    {
      out: (text) => {
        out += text;
      },
      err: (text) => {
        err += text;
      },
    },
    services,
  );
  return { code, out, err };
}

/**
 * Everything below a directory, without following links.
 *
 * @param {string} dir
 * @param {string} [prefix]
 * @returns {Record<string, string>} Content by path; directories end in a slash.
 */
function tree(dir, prefix = '') {
  /** @type {Record<string, string>} */
  const found = {};
  for (const name of readdirSync(join(dir, prefix)).sort()) {
    const path = prefix + name;
    const stats = lstatSync(join(dir, path));
    if (stats.isSymbolicLink()) found[path] = `-> ${readlinkSync(join(dir, path))}`;
    else if (stats.isDirectory()) Object.assign(found, { [`${path}/`]: '' }, tree(dir, `${path}/`));
    else found[path] = readFileSync(join(dir, path), 'utf8');
  }
  return found;
}

/** @param {string} dir */
const filesOf = (dir) => Object.keys(tree(dir)).filter((path) => !path.endsWith('/')).sort();

/**
 * @param {string} dir
 * @param {Record<string, string>} files
 */
function make(dir, files) {
  for (const [path, content] of Object.entries(files)) {
    const target = join(dir, ...path.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
}

/** @param {string} dir */
async function assertBuildsAndChecks(dir) {
  const config = join(dir, 'coffer.yaml');
  const out = join(dir, 'dist');
  const built = await coffer(['build', '--config', config, '--out', out]);
  assert.equal(built.code, 0, built.err);
  assert.equal(built.err, '');
  const checked = await coffer(['check', '--config', config, '--out', out]);
  assert.equal(checked.code, 0, checked.err);
  assert.match(checked.out, /no failures/);
}

test('init into a missing directory writes the site, which builds and checks', async () => {
  await inTempDir(async (temp) => {
    const dir = join(temp, 'new', 'my-site');
    const result = await coffer(['init', dir]);
    assert.equal(result.code, 0, result.err);
    assert.equal(result.err, '');
    assert.deepEqual(filesOf(dir), TARGETS);
    // The screenshots are binary; any byte can be part of them.
    for (const path of TARGETS.filter((target) => !/\.(cmd|webp)$/.test(target))) {
      assert.ok(!readFileSync(join(dir, path), 'utf8').includes('\r'), `${path} has CR`);
    }

    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    assert.equal(manifest.dependencies.coffer, `git+https://github.com/ba3a/coffer.git#v${readVersion()}`);

    const [site] = loadConfig({ configPath: join(dir, 'coffer.yaml') }).sites;
    assert.equal(site.title, 'My blog');
    assert.equal(site.baseUrl, 'https://example.org');
    assert.equal(site.lang, 'en');
    assert.equal(site.timezone, 'UTC');

    const steps = ['cd ', process.platform === 'win32' ? '.\\write.cmd' : 'sh write.sh'];
    const positions = steps.map((step) => result.out.indexOf(step));
    assert.ok(positions.every((position) => position >= 0), result.out);
    assert.deepEqual([...positions].sort((a, b) => a - b), positions);

    // Deployment is optional: `coffer deploy setup` adds the block and the workflows.
    assert.equal(site.deploy, undefined);
    assert.ok(!existsSync(join(dir, '.github')));

    await assertBuildsAndChecks(dir);
  });
});

test('init without a directory fills the empty working directory', async () => {
  await inTempDir((dir) => {
    const result = spawnSync(process.execPath, [bin, 'init'], { cwd: dir, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(filesOf(dir), TARGETS);
    assert.doesNotMatch(result.stdout, /^\s*cd /m);
  });
});

test('init keeps other files and takes values in both option forms', async () => {
  await inTempDir(async (temp) => {
    const dir = join(temp, 'a site');
    make(dir, { 'notes.txt': 'mine\n', 'content/other.txt': 'also mine\n' });
    const result = await coffer([
      'init',
      '--title',
      'Say "hello": a blog',
      '--url=https://lathe.example',
      dir,
      '--lang=ru',
      '--timezone',
      'Europe/Berlin',
    ]);
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(filesOf(dir), [...TARGETS, 'content/other.txt', 'notes.txt'].sort());
    assert.equal(readFileSync(join(dir, 'notes.txt'), 'utf8'), 'mine\n');
    assert.ok(result.out.includes(`cd "${dir}"`), result.out);
    const [site] = loadConfig({ configPath: join(dir, 'coffer.yaml') }).sites;
    assert.equal(site.title, 'Say "hello": a blog');
    assert.equal(site.baseUrl, 'https://lathe.example');
    assert.equal(site.lang, 'ru');
    assert.equal(site.timezone, 'Europe/Berlin');
    await assertBuildsAndChecks(dir);
  });
});

/**
 * @param {string} target
 * @param {string} path
 */
function linkDirectory(target, path) {
  symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir');
}

/**
 * @type {{ rule: string, prepare: (temp: string) => void, reason: RegExp, paths: string[] }[]}
 * `site` below the temporary directory is the target of init.
 */
const REFUSALS = [
  {
    rule: 'a coffer.yaml in the directory',
    prepare: (temp) => make(temp, { 'site/coffer.yaml': 'x\n' }),
    reason: /parent of it already has a coffer\.yaml/,
    paths: ['site/coffer.yaml'],
  },
  {
    rule: 'a coffer.yaml in a parent',
    prepare: (temp) => make(temp, { 'coffer.yaml': 'x\n' }),
    reason: /parent of it already has a coffer\.yaml/,
    paths: ['coffer.yaml'],
  },
  {
    rule: 'a coffer.yaml below the directory',
    prepare: (temp) => make(temp, { 'site/old/coffer.yaml': 'x\n' }),
    reason: /below it has a coffer\.yaml/,
    paths: ['site/old/coffer.yaml'],
  },
  {
    rule: 'an existing file that init would write',
    prepare: (temp) => make(temp, { 'site/.gitignore': 'mine\n', 'site/Package.JSON': '{}\n' }),
    reason: /already taken/,
    paths: ['site/.gitignore', 'site/Package.JSON'],
  },
  {
    rule: 'a directory that is a file',
    prepare: (temp) => make(temp, { site: 'x\n' }),
    reason: /file is where the directory must be/,
    paths: ['site'],
  },
  {
    rule: 'a link on a path to be written',
    prepare: (temp) => {
      mkdirSync(join(temp, 'elsewhere'));
      mkdirSync(join(temp, 'site'));
      linkDirectory(join(temp, 'elsewhere'), join(temp, 'site', 'content'));
    },
    reason: /symbolic link or junction/,
    paths: ['site/content'],
  },
];

for (const { rule, prepare, reason, paths } of REFUSALS) {
  test(`init refuses ${rule} and changes nothing`, async () => {
    await inTempDir(async (temp) => {
      prepare(temp);
      const before = tree(temp);
      for (const extra of [[], ['--dry-run']]) {
        const result = await coffer(['init', join(temp, 'site'), ...extra]);
        assert.equal(result.code, 1);
        assert.equal(result.out, '');
        assert.match(result.err, reason);
        for (const path of paths) assert.ok(result.err.includes(join(temp, ...path.split('/'))), result.err);
        assert.deepEqual(tree(temp), before);
      }
    });
  });
}

test('init lists every reason of a refusal', async () => {
  await inTempDir(async (temp) => {
    make(temp, { 'coffer.yaml': 'x\n', 'site/old/coffer.yaml': 'x\n', 'site/package.json': '{}\n' });
    const result = await coffer(['init', join(temp, 'site')]);
    assert.equal(result.code, 1);
    assert.match(result.err, /parent of it already has/);
    assert.match(result.err, /below it has/);
    assert.match(result.err, /already taken/);
  });
});

/** @type {[string[], RegExp][]} Arguments after `init <dir>`. */
const USAGE_ERRORS = [
  [['--force'], /unexpected argument "--force"/],
  [['-n'], /unexpected argument "-n"/],
  [['--dry-run=yes'], /unexpected argument "--dry-run=yes"/],
  [['--title'], /--title needs a value/],
  [['--title='], /--title needs a value/],
  [['--title', '--dry-run'], /--title needs a value/],
  [['second'], /unexpected argument "second"/],
  [['--title', '   '], /--title: must be a non-empty string/],
  [['--url', 'http://lathe.example'], /--url: must be an absolute https URL/],
  [['--url=lathe'], /--url: must be an absolute https URL/],
  [['--lang', 'not a tag'], /--lang: must be a valid language tag/],
  [['--timezone=Mars/Olympus'], /--timezone: must be an IANA time zone/],
];

test('a usage error exits 2 and writes nothing', async () => {
  await inTempDir(async (temp) => {
    for (const [args, message] of USAGE_ERRORS) {
      const result = await coffer(['init', join(temp, 'site'), ...args]);
      assert.equal(result.code, 2, `${args.join(' ')}: ${result.err}`);
      assert.match(result.err, message);
      assert.equal(result.out, '');
      assert.deepEqual(tree(temp), {});
    }
    const empty = await coffer(['init', '']);
    assert.equal(empty.code, 2);
  });
});

test('--dry-run lists the files and writes nothing', async () => {
  await inTempDir(async (temp) => {
    const result = await coffer(['init', join(temp, 'site'), '--dry-run']);
    assert.equal(result.code, 0, result.err);
    const listed = result.out.split('\n').filter((line) => line.startsWith('  ')).map((line) => line.trim());
    assert.deepEqual(listed.sort(), TARGETS);
    assert.deepEqual(tree(temp), {});
  });
});

/**
 * A write that fails on the nth file, after it wrote a part of it.
 *
 * @param {number} nth
 * @param {() => void} [first] Runs before the failure.
 * @returns {import('../src/cli.js').Services}
 */
function failingWrite(nth, first = () => {}) {
  let calls = 0;
  return {
    init: {
      write: (file, content) => {
        calls += 1;
        if (calls < nth) {
          writeFileSync(file, content);
          return;
        }
        writeFileSync(file, content.subarray(0, 3));
        first();
        throw new Error('no space left');
      },
    },
  };
}

test('a failing write removes only what the run made', async () => {
  await inTempDir(async (temp) => {
    make(temp, { 'site/notes.txt': 'mine\n', 'site/content/other.txt': 'also mine\n' });
    mkdirSync(join(temp, 'site', 'content', 'blog'));
    const before = tree(temp);
    for (let nth = 1; nth <= TARGETS.length; nth += 1) {
      const result = await coffer(['init', join(temp, 'site')], failingWrite(nth));
      assert.equal(result.code, 1);
      assert.match(result.err, /no space left/);
      assert.equal(result.out, '');
      assert.deepEqual(tree(temp), before, `after a failure on file ${nth}`);
    }
  });
});

test('a failing write removes the directories that the run made, parents included', async () => {
  await inTempDir(async (temp) => {
    const result = await coffer(['init', join(temp, 'a', 'b', 'site')], failingWrite(TARGETS.length));
    assert.equal(result.code, 1);
    assert.deepEqual(tree(temp), {});
  });
});

test('a failing write keeps a directory that holds a file of someone else', async () => {
  await inTempDir(async (temp) => {
    const dir = join(temp, 'site');
    const result = await coffer(['init', dir], failingWrite(1, () => writeFileSync(join(dir, 'late.txt'), 'late\n')));
    assert.equal(result.code, 1);
    assert.deepEqual(tree(temp), { 'site/': '', 'site/late.txt': 'late\n' });
  });
});

test('a file that appears during the run is neither overwritten nor removed', async () => {
  await inTempDir(async (temp) => {
    const dir = join(temp, 'site');
    let calls = 0;
    const result = await coffer(['init', dir], {
      init: {
        write: (file, content) => {
          writeFileSync(file, content);
          calls += 1;
          if (calls === 1) writeFileSync(join(dir, 'package.json'), 'theirs\n');
        },
      },
    });
    assert.equal(result.code, 1);
    assert.match(result.err, /package\.json/);
    assert.deepEqual(tree(temp), { 'site/': '', 'site/package.json': 'theirs\n' });
  });
});

test('line endings follow the target name, and shell scripts are executable', async () => {
  await inTempDir((temp) => {
    const binary = Buffer.from([0, 13, 10, 13, 255]);
    writeSite(temp, [
      { path: 'a.cmd', content: 'one\ntwo\r\nthree\n' },
      { path: 'b.sh', content: 'one\r\ntwo\n' },
      { path: 'sub/c.md', content: 'one\r\ntwo\r\n' },
      { path: 'd.png', content: binary },
    ]);
    assert.equal(readFileSync(join(temp, 'a.cmd'), 'utf8'), 'one\r\ntwo\r\nthree\r\n');
    assert.equal(readFileSync(join(temp, 'b.sh'), 'utf8'), 'one\ntwo\n');
    assert.equal(readFileSync(join(temp, 'sub', 'c.md'), 'utf8'), 'one\ntwo\n');
    assert.deepEqual(readFileSync(join(temp, 'd.png')), binary);
    if (process.platform !== 'win32') {
      assert.equal(statSync(join(temp, 'b.sh')).mode & 0o777, 0o755);
      assert.equal(statSync(join(temp, 'sub', 'c.md')).mode & 0o111, 0);
    }
  });
});

test('init is listed by help and documented', async () => {
  const help = await coffer(['help']);
  assert.match(help.out, /^ {2}init \[dir\]/m);
  for (const option of ['--title', '--url', '--lang', '--timezone', '--dry-run']) assert.ok(help.out.includes(option), option);
  const read = (/** @type {string[]} */ ...path) => readFileSync(join(root, ...path), 'utf8');
  assert.ok(read('docs', 'README.md').includes('(init.md)'));
  assert.ok(existsSync(join(root, 'docs', 'init.md')));
  assert.ok(read('docs', 'init.md').includes('npx --yes "git+https://github.com/ba3a/coffer.git#semver:*" init my-site'));
  assert.match(read('CHANGELOG.md'), /`coffer init/);
});

test('init quotes a path with a backslash in the next steps, so that a POSIX shell keeps it', async () => {
  await inTempDir(async (temp) => {
    // Nested directories on Windows, one name with a backslash elsewhere.
    const dir = `${temp}/a${String.fromCharCode(92)}b`;
    const result = await coffer(['init', dir]);
    assert.equal(result.code, 0, result.err);
    assert.ok(result.out.includes(`cd "${dir}"`), result.out);
  });
});
